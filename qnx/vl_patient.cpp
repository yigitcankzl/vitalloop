// vl-patient: the virtual patient (test bench), paced by a QNX timer pulse.
//   /dev/vitals    blocking stream: each read returns the next frame (one per control cycle)
//   /dev/patient   write "reset", "speed N" (sim seconds per wall second), "late S" (the next reset starts at S with a
//                  patient who bled untreated until then), "fault NAME", "model NAME" (a model
//                  hot-update request, passed to the guardian in the frame); read the current frame.
//                  Test-bench control, served on a separate channel so the security policy can type it apart
//                  (controllers cannot reach it).
// Each cycle it reads the infusion rate from /dev/pump0, advances physiology one second and wakes every
// reader blocked on /dev/vitals by replying to it (replies are deferred until the frame exists).
//   vl-patient [speed] [severity] [bleed_end_s]
// Bedside (Pulse build, core/bedside.hpp): "bed icu|ward|none" on /dev/patient picks the bed for the next reset.
//   icu   the bleeding trauma patient is intubated and ventilated; the ventilator settings come from the pump's vent=
//         channel (the guardian's output). Bench events: sedation (midazolam 40 ug/min), ards (exacerbation 0.6).
//   ward  a post-operative patient breathing on their own, not bleeding, on a PCA (fentanyl): the pump's pca= channel
//         gives the basal rate and the bolus count; the patient presses for a bolus every 10 min (every minute while the
//         pca-runaway fault is on). Bench event: sedation (midazolam 3 mg IV, then 80 ug/min).
//   The pump's sedhold=1 (the guardian's interlock) stops the midazolam; its sedrate= (the rate the guardian accepted
//   against the drug library: the previous rate while a new order waits for a confirmation) caps it.
// Line faults (both builds): "fault air-in-line" / "fault occlusion" make the pump's line sensors detect air or a
// downstream occlusion for 60 s (written to the pump as "sensor air=.. occlusion=..", resent whenever the pump's report
// disagrees, e.g. after a pump restart). The pump stops itself on air; while it reports occlusion=1 the patient gets no
// fluid. pump= in the frame is the flow delivered; pump_air= and pump_occlusion= are the pump's report.
#include <time.h>

#include <cstring>
#include <map>
#include <memory>
#include <mutex>
#include <thread>
#include <vector>

#include "../sim/world.hpp"
#include "../core/bedside.hpp"
#ifdef VL_PULSE
#include "../core/pulse_patient.hpp"
using PatientT = vl::PulsePatient;  // run with Pulse's data directory as the working directory
#else
using PatientT = vl::Patient;
#endif
#include "../core/anesthesia.hpp"
#include "common.hpp"

using namespace vl;
using namespace vl::qnx;

static iofunc_attr_t vitals_attr, ctl_attr;
static Scenario sc;
static std::unique_ptr<PatientT> p;
static double t = 0, speed = 10, pump = 0, pressor = 0;
static double aline = 0, nibp = std::nan(""), nibp_t = -1;  // sensor readings: arterial line, cuff (every minute)
static std::string pump_info = "pump_writer=0 pump_alarm=none pump_pid=0 pump_air=0 pump_occlusion=0 pump_vent_stale=0";  // from the pump's status line
static Fault fault = Fault::None;
static double fault_at = -1;
static std::string pending;  // event to publish with the next frame
static std::string last_event;  // repeated in every frame with its time, so a reader that skips frames loses nothing
static double last_event_t = -1;
static std::string model_req = "none";  // latest model hot-update request from the bench, and when it was made
static double model_req_t = -1;
static std::string frame;
static unsigned long seq = 0;
static std::map<iofunc_ocb_t*, unsigned long> seen;  // last frame each reader got
struct Waiter { rcvid_t rcvid; iofunc_ocb_t* ocb; size_t nbytes; };
static std::vector<Waiter> waiters;
static int pump_fd = -1;
static timer_t timer;
static std::mutex mu;  // the bench-control channel runs in its own thread
static double last_tick = 0, tick_end = 0;  // wall clock at the start and at the end of the last tick
static double late = 0;
static unsigned long run_id = 0;
static std::string bedmode = "none", bedmode_next = "none";  // bedside scenario (Pulse only)
static double mida_order = 0, mida_applied = 0, fent_basal = 0, pbw_kg = NAN;
// The operating room's anesthetic (bed=or, core/anesthesia.hpp): BIS from the Eleveld model fed the propofol delivered,
// Pulse given the same infusion for the circulation; induced after the bench's `induction` (the anesthetist's bolus)
static EleveldPK anes;
static double propofol = 0, vaso = 0;  // ug/min, as the pump runs them
static bool induced = false;
static double tear = 0;
static bool ventilated_bed();  // a vessel torn by the surgical arm (vl-arm: "tear S"): Pulse hemorrhage severity, until clamped
static double adm_kg = NAN;  // admission weight for the guardian's volume cap (unknown: the guardian keeps 4 L)
static int boluses_seen = 0, pca_demand = 0;
static VentSettings vent_applied;  // incremented on every reset: readers detect a new scenario even when t jumps forward  // late start: the patient arrives in shock, untreated until then (scenario starts at t=late)
constexpr uint64_t kPumpTimeout = 100000000;  // ns: a pump that does not answer in time is treated as hung

// One message to the pump with a kernel timeout, so a hung pump cannot stall the simulated body. On a timeout the
// kernel also sends the pump an unblock pulse, which a hung pump never answers: that is what server-monitor acts on.
// A dead pump (restarted by SLM) is reopened on the next call.
static std::string pump_io(const char* write_this = nullptr) {
    if (pump_fd == -1) pump_fd = open(kPump, O_RDWR);
    if (pump_fd == -1) return "";
    uint64_t to = kPumpTimeout;
    TimerTimeout(CLOCK_MONOTONIC, _NTO_TIMEOUT_SEND | _NTO_TIMEOUT_REPLY, nullptr, &to, nullptr);
    char b[256];
    ssize_t n = write_this ? pwrite(pump_fd, write_this, std::strlen(write_this), 0) : pread(pump_fd, b, sizeof b, 0);
    if (n < 0 && errno != ETIMEDOUT) { close(pump_fd); pump_fd = -1; }
    return n > 0 && !write_this ? std::string(b, size_t(n)) : "";
}

// the ICU bed and the operating room (general anesthesia) are ventilated
static bool ventilated_bed() { return bedmode == "icu" || bedmode == "or"; }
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
#ifdef VL_PULSE
    // A late start loads a Pulse state saved after `late` s of untreated bleeding (tests/pulse_collect VL_SAVE).
    p = late > 0 ? std::make_unique<PatientT>("./states/VitalLoopShock@" + std::to_string(int(late)) + "s.json")
                 : std::make_unique<PatientT>();
#else
    p = std::make_unique<PatientT>();
    for (double s = sc.bleed_start; s < late; s += 1) p->step(1.0, sc.bleed_rate, 0);
#endif
    t = late; pump = 0; pressor = 0; fault = Fault::None; fault_at = -1; tear = 0;
    anes = EleveldPK{}; propofol = vaso = 0; induced = false;
    bedmode = bedmode_next; mida_order = mida_applied = fent_basal = 0; boluses_seen = 0; pca_demand = 0;
#ifdef VL_PULSE
    pbw_kg = bedmode == "none" ? NAN : pbw(p->height_cm(), p->male());
    adm_kg = late > 0 ? NAN : p->weight_kg();  // a late start begins mid-bleed: its weight is not the admission weight
    if (ventilated_bed()) { vent_applied = {0.4, 5, 6 * pbw_kg, 14}; p->ventilate(vent_applied); }
#endif
    ++run_id;
    aline = p->map; nibp = p->map; nibp_t = 0;
    last_event.clear(); last_event_t = -1;
    model_req = "none"; model_req_t = -1;
    pending = "scenario reset";
}

#ifdef VL_PULSE
static double rr() { return p->rr; }
static double etco2() { return p->etco2; }
static double plateau() { return std::isfinite(p->plateau) ? p->plateau : NAN; }
static double vte() { return p->vte; }
static double pip() { return p->pip; }
#else
static double pip() { return NAN; }
static double vte() { return NAN; }
static double rr() { return NAN; }
static double etco2() { return NAN; }
static double plateau() { return NAN; }
#endif

// Bedside channels from the pump's status line (vent=, pca=, sedhold=), applied to the body, and the bed's own events.
static void bedside(const std::string& ps, bool pump_silent) {
#ifdef VL_PULSE
    if (bedmode == "none") return;
    auto tok = [&](const char* key) {
        size_t at = ps.find(key);
        if (at == std::string::npos) return std::string();
        at += std::strlen(key);
        return ps.substr(at, ps.find_first_of(" \n", at) - at);
    };
    VentSettings vs;
    if (ventilated_bed() && std::sscanf(tok("vent=").c_str(), "%lf,%lf,%lf,%lf", &vs.fio2, &vs.peep, &vs.tv, &vs.rr) == 4 &&
        std::isfinite(vs.fio2) && vs.tv > 0 && (vs.fio2 != vent_applied.fio2 || vs.peep != vent_applied.peep || vs.tv != vent_applied.tv || vs.rr != vent_applied.rr)) {
        vent_applied = vs;  // what the ventilator delivers is whatever reached it (bounded or not)
        p->ventilate(vs);
    }
    double basal = 0;
    int boluses = boluses_seen;
    static double bolus_ug = 25;  // the guardian's programmed PCA bolus (third pca= field; the drug library's default 25 ug)
    if (std::sscanf(tok("pca=").c_str(), "%lf,%d,%lf", &basal, &boluses, &bolus_ug) >= 1) {
        if (!std::isfinite(basal) || pump_silent) basal = 0;
        basal = std::clamp(basal, 0.0, 50.0);  // ponytail: a syringe channel's own limit
        if (basal != fent_basal) { p->drug("Fentanyl", basal); fent_basal = basal; }
        if (!std::isfinite(bolus_ug) || bolus_ug < 0 || bolus_ug > 100) bolus_ug = 25;  // ponytail: a syringe channel's own limit
        if (boluses > boluses_seen) p->bolus("Fentanyl", bolus_ug * std::min(boluses - boluses_seen, 4));
        boluses_seen = boluses;  // also when it went down (the guardian restarted its count)
    }
    bool hold = tok("sedhold=") == "1";
    // the pump runs the rate the guardian accepted (sedrate=, absent from an older guardian: the order)
    double accepted = mida_order;
    if (std::string sr = tok("sedrate="); !sr.empty() && sr != "none") {
        char* end;
        const double x = std::strtod(sr.c_str(), &end);
        if (!*end && std::isfinite(x)) accepted = std::clamp(x, 0.0, mida_order);
    }
    double mida = hold ? 0 : accepted;
    if (mida != mida_applied) { p->drug("Midazolam", mida); mida_applied = mida; }
    static bool leak_on = false;  // a bench leak lasts as long as the fault (5 min)
    bool leak_now = fault == Fault::VentLeak && fault_active();
    if (leak_on && !leak_now) p->leak(0);
    leak_on = leak_now;
    // the ward patient presses for a bolus every 10 min, every minute while the PCA's controller runs away
    bool runaway = fault == Fault::PcaRunaway && fault_active();
    pca_demand = bedmode == "ward" && int(t) % (runaway ? 60 : 600) == 300 % (runaway ? 60 : 600) ? 1 : 0;
#else
    (void)ps; (void)pump_silent;
#endif
}

static void publish() {
    if (!pending.empty()) { last_event = pending; last_event_t = t; pending.clear(); }
    char b[1600];
    std::snprintf(b, sizeof b,
        "t=%.0f run=%lu map=%.1f map_true=%.1f nibp=%.1f nibp_t=%.0f hr=%.0f spo2=%.1f hb=%.2f vol=%.0f lost=%.0f bleed=%.1f pump=%.1f pressor=%.1f alive=%d "
        "fault=%s fault_at=%.0f fault_active=%d end=%d pid=%d %s model_req=%s model_req_t=%.0f "
        "kg=%.2f bed=%s ventilated=%d pbw=%.1f rr=%.1f etco2=%.1f plateau=%.1f fio2=%.2f peep=%.0f tv=%.0f vrr=%.0f pca_demand=%d fentanyl=%.2f "
        "midazolam_order=%.0f midazolam=%.0f vte=%.0f pip=%.1f tear=%.2f induced=%d bis=%.1f propofol=%.0f vaso=%.2f event_t=%.0f event=%s\n",
        t, run_id, aline, p->map, nibp, nibp_t, p->hr, p->spo2, p->hb(), p->volume(), p->lost, p->bleeding, pump, pressor, p->alive ? 1 : 0,
        name(fault), fault_at, fault_active() ? 1 : 0, t >= sc.duration || !p->alive ? 1 : 0, int(getpid()),
        pump_info.c_str(), model_req.c_str(), model_req_t, adm_kg, bedmode.c_str(), ventilated_bed() ? 1 : 0, pbw_kg, rr(), etco2(), plateau(),
        vent_applied.fio2, vent_applied.peep, vent_applied.tv, vent_applied.rr, pca_demand, fent_basal, mida_order, mida_applied, vte(), pip(), tear, int(induced), anes.bis(), propofol, vaso, last_event_t, last_event.c_str());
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
    // The patient runs above the whole device (50). A tick that costs more than its period (Pulse on a slowed or swapping
    // host) ran back to back and starved everything below it on a 1-CPU target: frames missing from the recording,
    // guardian lag 100-170, pump and vitals timeouts, ssh and /cmd unanswered (evidence session of 12 Nov). Leave the
    // device at least half a period after every tick: the simulation then runs slower than real time instead.
    if (w - tick_end < 0.5 / speed) return 0;
    last_tick = w;
    struct TickEnd { ~TickEnd() { tick_end = now(); } } tick_end_guard;
    if (t >= sc.duration || !p->alive) return 0;  // the run is over: hold the last frame
    std::string ps = pump_io();  // "<rate> writer=.. alarm=.. pid=.."; "" while the pump is hung or restarting
    // The line sensors for this cycle (bench line faults): tell the pump when its report differs, then read it again.
    const bool want_air = fault == Fault::AirInLine && fault_active(), want_occl = fault == Fault::Occlusion && fault_active();
    auto flag = [](const std::string& s, const char* k) { return num(" " + s, k) == 1; };
    if (!ps.empty() && (flag(ps, "air") != want_air || flag(ps, "occlusion") != want_occl)) {
        char sv[48];
        std::snprintf(sv, sizeof sv, "sensor air=%d occlusion=%d\n", int(want_air), int(want_occl));
        pump_io(sv);
        ps = pump_io();
    }
    static bool pump_lost = false;
    if (ps.empty() != pump_lost) {
        pump_lost = ps.empty();
        pending += std::string(pending.empty() ? "" : " · ") + (pump_lost ? "pump not answering" : "pump answering again");
    }
    if (ps.empty()) ps = "0 writer=0 alarm=noresp pid=0";  // ponytail: a hung pump is treated as stopped
    pump = std::strtod(ps.c_str(), nullptr);
    if (!std::isfinite(pump)) pump = 0;
    double ne = num(" " + ps, "pressor");  // second pump channel: norepinephrine ug/min
    if (!std::isfinite(ne)) ne = 0;
    if (ne != pressor) { p->drug("Norepinephrine", ne); pressor = ne; }
    if (const double pf = num(" " + ps, "propofol"); std::isfinite(pf) && pf != propofol) { p->drug("Propofol", pf); propofol = pf; }
    if (const double va = num(" " + ps, "vaso"); std::isfinite(va) && va != vaso) { p->drug("Vasopressin", va); vaso = va; }
    char wr[16] = "0", al[16] = "none", pp[16] = "0";
    if (const char* q = std::strstr(ps.c_str(), "writer=")) std::sscanf(q, "writer=%15s alarm=%15s pid=%15s", wr, al, pp);
    const bool air = flag(ps, "air"), occl = flag(ps, "occlusion");
    char info[160];
    std::snprintf(info, sizeof info, "pump_writer=%s pump_alarm=%s pump_pid=%s pump_air=%d pump_occlusion=%d pump_vent_stale=%.1f", wr, al, pp,
                  int(air), int(occl), num(" " + ps, "vent_stale"));
    pump_info = info;
    static bool air_on = false, occl_on = false;  // announce each line-sensor transition once
    if (air != air_on) {
        air_on = air;
        pending += std::string(pending.empty() ? "" : " · ") + (air ? "pump: air in line detected, pump stopped itself" : "pump: line clear of air");
    }
    if (occl != occl_on) {
        occl_on = occl;
        pending += std::string(pending.empty() ? "" : " · ") +
                   (occl ? "pump: occlusion (downstream pressure high), holding: no flow delivered" : "pump: occlusion cleared, delivering again");
    }
    if (occl) pump = 0;  // held: the rate stays set on the pump, nothing reaches the patient
    static bool alarmed = false;  // announce the pump's own silence alarm once per transition
    if ((std::strcmp(al, "silence") == 0) != alarmed) {
        alarmed = !alarmed;
        pending += std::string(pending.empty() ? "" : " · ") +
                   (alarmed ? "pump stopped itself: no command for 2 s (alarm)" : "pump commanded again");
    }
    bedside(ps, std::strcmp(al, "silence") == 0);
    // no scenario bleed on the ward or in the operating room (bed=or: only a vessel the surgical arm tears bleeds)
    double bleed = bedmode == "ward" || bedmode == "or" ? 0 : (t >= sc.bleed_start && t < sc.bleed_end) ? sc.bleed_rate : 0;
#ifdef VL_PULSE
    bleed = std::max(bleed, tear);
#else
    bleed = std::max(bleed, tear * 400);  // the simplified model bleeds in mL/min
#endif
    for (int i = 0; i < 10; ++i) p->step(0.1, bleed, pump);
    anes.step(propofol / 1000, 1);  // mg/min, one second
    t += 1;
    // Sensors. Controllers only see the arterial line (map=); sensor faults corrupt it without telling anyone.
    bool in = fault_active();
    aline = p->map + (in && fault == Fault::SensorDrift ? 25 : 0);
    if (in && fault == Fault::SensorArtifact) aline = 25;
    if (std::fmod(t, 60) == 0) { nibp = p->map; nibp_t = t; }
    if (!p->alive) pending += std::string(pending.empty() ? "" : " · ") + "patient died";
    if (fault == Fault::VitalsLoss && fault_active()) return 0;  // the monitor delivers nothing; the body goes on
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
    else if (std::sscanf(cmd.c_str(), "late %63s", arg) == 1) late = std::max(0.0, std::atof(arg));  // for the next reset
    else if (std::sscanf(cmd.c_str(), "bed %63s", arg) == 1) bedmode_next = arg;  // icu | ward | or | none, for the next reset
    else if (std::sscanf(cmd.c_str(), "tear %63s", arg) == 1) {  // vl-arm: the tool entered the vessel's wall
        const double was = tear;
        tear = std::clamp(std::atof(arg), 0.0, 1.0);
        char e[120];
        std::snprintf(e, sizeof e, tear > 0 ? "vessel torn by the surgical arm: hemorrhage (severity %.2f)" : "torn vessel clamped: hemorrhage stopped", tear);
        if (tear != was) pending = e;
    }
    else if (std::sscanf(cmd.c_str(), "fault %63s", arg) == 1) {
        fault = parse_fault(arg);
        fault_at = t;
        if (fault == Fault::Pneumothorax) p->pneumothorax(kPneumothoraxSeverity);  // clinical bench events act on the body
        if (fault == Fault::Decompress) p->decompress();
        if (fault == Fault::Anesthesia) p->drug("Propofol", kPropofolDose);
        if (fault == Fault::Induction && !induced) {  // the anesthetist induces: 2 mg/kg propofol
            anes.kg = std::isfinite(adm_kg) ? adm_kg : 77.19;
            anes.bolus(2 * anes.kg);
#ifdef VL_PULSE
            p->bolus("Propofol", 2 * anes.kg * 1000);
#endif
            induced = true;
        }
        if (fault == Fault::Clamp && tear > 0) { tear = 0; pending = "torn vessel clamped by the surgeon: hemorrhage stopped"; }
        if (fault == Fault::PumpHang) pump_io("hang\n");  // returns after the timeout; the pump never answers again
#ifdef VL_PULSE
        if (fault == Fault::Ards) p->ards(0.6);
        if (fault == Fault::VentLeak) p->leak(0.6);
        if (fault == Fault::AirwayObstruction) p->airway_obstruction(0.9);
        if (fault == Fault::Naloxone) { p->airway_obstruction(0); p->bolus("Naloxone", 400); }
        if (fault == Fault::Sedation) {  // the clinician's order; the guardian's interlock may hold it (sedhold)
            mida_order = bedmode == "ward" ? 80 : 40;
            if (bedmode == "ward") p->bolus("Midazolam", 3000);
        }
#endif
        pending = std::string("fault injected: ") + name(fault);
    } else if (std::sscanf(cmd.c_str(), "model %17s", arg) == 1) {
        model_req = arg;
        model_req_t = t;
        pending = std::string("model update requested: ") + arg;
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
    pin_cpu();
#ifdef VL_PULSE
    sc.bleed_rate = 1.0;   // Pulse hemorrhage severity
    sc.bleed_end = 1500;   // 24 min of bleeding: lethal without treatment
#endif
    if (argc > 2) sc.bleed_rate = std::atof(argv[2]);
    if (argc > 3) sc.bleed_end = std::atof(argv[3]);
    set_prio(kPrioPatient, false);  // the simulated body never waits for the device's CPU
    reset();
    pending.clear();
    open_or_die(kPump, O_RDONLY);  // wait for the pump; pump_io() keeps its own connection

    Server srv;
    srv.iofuncs.read = io_read;
    srv.iofuncs.write = io_write;
    srv.iofuncs.unblock = io_unblock;
    srv.iofuncs.close_ocb = io_close_ocb;
    srv.attach(kVitals, &vitals_attr, 0444);
    static Server bench;  // test-bench control channel
    bench.iofuncs.read = io_read;
    bench.iofuncs.write = io_write;
    bench.attach(kPatientCtl, &ctl_attr, 0600);  // the bench channel: root only (the monitor opens it before dropping root)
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
