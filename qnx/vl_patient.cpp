// vl-patient: the virtual patient (test bench), paced by a QNX timer pulse.
//   /dev/vitals    blocking stream: each read returns the next frame (one per control cycle)
//   /dev/patient   write "reset", "speed N" (sim seconds per wall second), "fault NAME"; read the current frame.
//                  Test-bench control, served on a separate channel so the security policy can type it apart
//                  (controllers cannot reach it).
// Each cycle it reads the infusion rate from /dev/pump0, advances physiology one second and wakes every
// reader blocked on /dev/vitals by replying to it (replies are deferred until the frame exists).
//   vl-patient [speed] [severity] [bleed_end_s]
#include <time.h>

#include <cstring>
#include <map>
#include <memory>
#include <mutex>
#include <thread>
#include <vector>

#include "../sim/world.hpp"
#ifdef VL_PULSE
#include "../core/pulse_patient.hpp"
using PatientT = vl::PulsePatient;  // run with Pulse's data directory as the working directory
#else
using PatientT = vl::Patient;
#endif
#include "common.hpp"

using namespace vl;
using namespace vl::qnx;

static iofunc_attr_t vitals_attr, ctl_attr;
static Scenario sc;
static std::unique_ptr<PatientT> p;
static double t = 0, speed = 10, pump = 0;
static double aline = 0, nibp = std::nan(""), nibp_t = -1;  // sensor readings: arterial line, cuff (every minute)
static std::string pump_info = "pump_writer=0 pump_alarm=none pump_pid=0";  // from the pump's status line
static Fault fault = Fault::None;
static double fault_at = -1;
static std::string pending;  // event to publish with the next frame
static std::string last_event;  // repeated in every frame with its time, so a reader that skips frames loses nothing
static double last_event_t = -1;
static std::string frame;
static unsigned long seq = 0;
static std::map<iofunc_ocb_t*, unsigned long> seen;  // last frame each reader got
struct Waiter { rcvid_t rcvid; iofunc_ocb_t* ocb; size_t nbytes; };
static std::vector<Waiter> waiters;
static int pump_fd = -1;
static timer_t timer;
static std::mutex mu;  // the bench-control channel runs in its own thread
static double last_tick = 0;

static double now() { timespec ts; clock_gettime(CLOCK_MONOTONIC, &ts); return ts.tv_sec + ts.tv_nsec * 1e-9; }

static bool fault_active() { return fault != Fault::None && t >= fault_at && t < fault_at + fault_length(fault); }

static void set_speed(double s) {
    speed = std::clamp(s, 1.0, 200.0);
    long ns = long(1e9 / speed);
    itimerspec its{};
    its.it_value.tv_sec = its.it_interval.tv_sec = ns / 1000000000;
    its.it_value.tv_nsec = its.it_interval.tv_nsec = ns % 1000000000;
    timer_settime(timer, 0, &its, nullptr);
}

static void reset() {
    p = std::make_unique<PatientT>();
    t = 0; pump = 0; fault = Fault::None; fault_at = -1;
    aline = p->map; nibp = p->map; nibp_t = 0;
    last_event.clear(); last_event_t = -1;
    pending = "scenario reset";
}

static void publish() {
    if (!pending.empty()) { last_event = pending; last_event_t = t; pending.clear(); }
    char b[768];
    std::snprintf(b, sizeof b,
        "t=%.0f map=%.1f map_true=%.1f nibp=%.1f nibp_t=%.0f hr=%.0f spo2=%.1f hb=%.2f vol=%.0f lost=%.0f bleed=%.1f pump=%.1f alive=%d "
        "fault=%s fault_at=%.0f fault_active=%d end=%d pid=%d %s event_t=%.0f event=%s\n",
        t, aline, p->map, nibp, nibp_t, p->hr, p->spo2, p->hb(), p->volume(), p->lost, p->bleeding, pump, p->alive ? 1 : 0,
        name(fault), fault_at, fault_active() ? 1 : 0, t >= sc.duration || !p->alive ? 1 : 0, int(getpid()),
        pump_info.c_str(), last_event_t, last_event.c_str());
    frame = b;
    ++seq;
    for (auto& w : waiters) {
        size_t n = std::min(frame.size(), w.nbytes);
        MsgReply(w.rcvid, long(n), frame.data(), n);
        seen[w.ocb] = seq;
    }
    waiters.clear();
}

static int on_tick(message_context_t*, int, unsigned, void*) {
    std::lock_guard<std::mutex> lk(mu);
    double w = now();
    if (w - last_tick < 0.5 / speed) return 0;  // drop pulses queued while a slow reset held the lock
    last_tick = w;
    if (t >= sc.duration || !p->alive) return 0;  // the run is over: hold the last frame
    std::string ps = read_dev(pump_fd);  // "<rate> writer=.. alarm=.. pid=.."
    pump = std::strtod(ps.c_str(), nullptr);
    if (!std::isfinite(pump)) pump = 0;
    char wr[16] = "0", al[16] = "none", pp[16] = "0";
    if (const char* q = std::strstr(ps.c_str(), "writer=")) std::sscanf(q, "writer=%15s alarm=%15s pid=%15s", wr, al, pp);
    char info[64];
    std::snprintf(info, sizeof info, "pump_writer=%s pump_alarm=%s pump_pid=%s", wr, al, pp);
    pump_info = info;
    static bool alarmed = false;  // announce the pump's own silence alarm once per transition
    if ((std::strcmp(al, "silence") == 0) != alarmed) {
        alarmed = !alarmed;
        pending += std::string(pending.empty() ? "" : " · ") +
                   (alarmed ? "pump stopped itself: no command for 2 s (alarm)" : "pump commanded again");
    }
    double bleed = (t >= sc.bleed_start && t < sc.bleed_end) ? sc.bleed_rate : 0;
    for (int i = 0; i < 10; ++i) p->step(0.1, bleed, pump);
    t += 1;
    // Sensors. Controllers only see the arterial line (map=); sensor faults corrupt it without telling anyone.
    bool in = fault_active();
    aline = p->map + (in && fault == Fault::SensorDrift ? 25 : 0);
    if (in && fault == Fault::SensorArtifact) aline = 25;
    if (std::fmod(t, 60) == 0) { nibp = p->map; nibp_t = t; }
    if (!p->alive) pending += std::string(pending.empty() ? "" : " · ") + "patient died";
    publish();
    return 0;
}

static int io_read(resmgr_context_t* ctp, io_read_t* msg, iofunc_ocb_t* ocb) {
    int nonblock = 0;
    int st = iofunc_read_verify(ctp, msg, ocb, &nonblock);
    if (st != EOK) return st;
    std::lock_guard<std::mutex> lk(mu);
    if (ocb->attr == &ctl_attr) return reply_text(ctp, msg, ocb, frame);
    if ((msg->i.xtype & _IO_XTYPE_MASK) != _IO_XTYPE_NONE) return ENOSYS;
    auto it = seen.find(ocb);
    if (seq > 0 && (it == seen.end() || it->second != seq)) {  // a frame this reader hasn't seen yet
        size_t n = std::min(frame.size(), size_t(msg->i.nbytes));
        MsgReply(ctp->rcvid, long(n), frame.data(), n);
        seen[ocb] = seq;
        return _RESMGR_NOREPLY;
    }
    if (nonblock) return EAGAIN;
    waiters.push_back({ctp->rcvid, ocb, size_t(msg->i.nbytes)});  // reply when the next frame exists
    return _RESMGR_NOREPLY;
}

static int io_write(resmgr_context_t* ctp, io_write_t* msg, iofunc_ocb_t* ocb) {
    int st = iofunc_write_verify(ctp, msg, ocb, nullptr);
    if (st != EOK) return st;
    if (ocb->attr != &ctl_attr) return EBADF;
    std::string cmd;
    if ((st = write_text(ctp, msg, cmd)) != EOK) return st;
    std::lock_guard<std::mutex> lk(mu);
    char arg[64] = "";
    if (cmd.rfind("reset", 0) == 0) reset();
    else if (std::sscanf(cmd.c_str(), "speed %63s", arg) == 1) set_speed(std::atof(arg));
    else if (std::sscanf(cmd.c_str(), "fault %63s", arg) == 1) {
        fault = parse_fault(arg);
        fault_at = t;
        pending = std::string("fault injected: ") + name(fault);
    } else return EINVAL;
    return EOK;
}

// A blocked reader was signalled or killed: release it.
static int io_unblock(resmgr_context_t* ctp, io_pulse_t* msg, iofunc_ocb_t* ocb) {
    int st = iofunc_unblock_default(ctp, msg, ocb);
    if (st != _RESMGR_DEFAULT) return st;
    std::lock_guard<std::mutex> lk(mu);
    for (auto it = waiters.begin(); it != waiters.end(); ++it)
        if (it->rcvid == ctp->rcvid) { MsgError(it->rcvid, EINTR); waiters.erase(it); break; }
    return _RESMGR_NOREPLY;
}

static int io_close_ocb(resmgr_context_t* ctp, void* reserved, iofunc_ocb_t* ocb) {
    {
        std::lock_guard<std::mutex> lk(mu);
        seen.erase(ocb);
        for (auto it = waiters.begin(); it != waiters.end();) it = it->ocb == ocb ? waiters.erase(it) : it + 1;
    }
    return iofunc_close_ocb_default(ctp, reserved, ocb);
}

int main(int argc, char** argv) {
#ifdef VL_PULSE
    sc.bleed_rate = 1.0;   // Pulse hemorrhage severity
    sc.bleed_end = 1500;   // 24 min of bleeding: lethal without treatment
#endif
    if (argc > 2) sc.bleed_rate = std::atof(argv[2]);
    if (argc > 3) sc.bleed_end = std::atof(argv[3]);
    set_prio(kPrioPatient, false);  // the simulated body never waits for the device's CPU
    reset();
    pending.clear();
    pump_fd = open_or_die(kPump, O_RDONLY);

    Server srv;
    srv.iofuncs.read = io_read;
    srv.iofuncs.write = io_write;
    srv.iofuncs.unblock = io_unblock;
    srv.iofuncs.close_ocb = io_close_ocb;
    srv.attach(kVitals, &vitals_attr, 0444);
    static Server bench;  // test-bench control channel
    bench.iofuncs.read = io_read;
    bench.iofuncs.write = io_write;
    bench.attach(kPatientCtl, &ctl_attr, 0666);
    std::thread([] { bench.run(); }).detach();

    // The bench clock: a periodic timer delivering a pulse to our own channel.
    int code = pulse_attach(srv.dpp, MSG_FLAG_ALLOC_PULSE, 0, on_tick, nullptr);
    int coid = message_connect(srv.dpp, MSG_FLAG_SIDE_CHANNEL);
    sigevent ev;
    SIGEV_PULSE_INIT(&ev, coid, kPrioPatient, code, 0);
    if (code == -1 || coid == -1 || timer_create(CLOCK_MONOTONIC, &ev, &timer) == -1) { perror("timer"); return 1; }
    set_speed(argc > 1 ? std::atof(argv[1]) : speed);
    { std::lock_guard<std::mutex> lk(mu); publish(); }  // frame for t=0
    srv.run();
}
