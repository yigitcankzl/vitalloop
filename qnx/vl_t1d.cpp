// vl-t1d: a person with type 1 diabetes and their insulin pump (test bench, core/insulin.hpp: the UVA/Padova model,
// simglucose's adult#001). It follows the patient bench's frames and advances one minute of this person's day per frame
// (so a 24-hour day takes 1440 frames: under five minutes of wall time at 5x), with breakfast 50 g at 7:00, lunch 70 g
// at 12:00 and dinner 80 g at 19:00, each entered on the pump (announced) and eaten over 10 minutes.
//   echo "<U/min>" > /dev/insulin0   the insulin rate: only the guardian may connect (the security policy). A command is
//                                    delivered for the next minute only, never repeated (vl::PumpCommand: a meal bolus
//                                    held over missed frames was given again on each); without a fresh command the pump
//                                    gives the scheduled basal, and reports silence after 3 minutes without one.
//   cat /dev/t1dstate                "t=<frame> run=<n> min=<minute of the day> bg= cgm= meal=<g entered this minute>
//                                     cho=<g/min eaten> insulin=<U/min delivered> silence=0|1 fault= fault_at=": read by the
//                                     guardian and the insulin AI
#include <mutex>
#include <thread>

#include "../core/insulin.hpp"
#include "common.hpp"

using namespace vl;
using namespace vl::qnx;

static std::mutex mu;
static T1DPatient pt;
static PumpCommand cmd;  // the last command, delivered once (core/insulin.hpp)
static double run = -1, minute = 0, meal = 0, cho = 0, delivered = 0, fault_at = -1, ft = 0;
static bool silence = false;
static std::string fault = "none", state;
static iofunc_attr_t pump_attr, state_attr;

static void publish() {  // caller holds mu
    char b[320];
    std::snprintf(b, sizeof b, "t=%.0f run=%.0f min=%.0f bg=%.1f cgm=%.1f meal=%.0f cho=%.1f insulin=%.4f silence=%d fault=%s fault_at=%.0f\n",
                  ft, run, minute, pt.bg(), pt.cgm(), meal, cho, delivered, int(silence), fault.c_str(), fault_at);
    state = b;
}

static int io_read(resmgr_context_t* ctp, io_read_t* msg, iofunc_ocb_t* ocb) {
    int st = iofunc_read_verify(ctp, msg, ocb, nullptr);
    if (st != EOK) return st;
    std::string s;
    { std::lock_guard<std::mutex> lk(mu); s = state; }
    return reply_text(ctp, msg, ocb, s);
}

static int io_write(resmgr_context_t* ctp, io_write_t* msg, iofunc_ocb_t* ocb) {
    int st = iofunc_write_verify(ctp, msg, ocb, nullptr);
    if (st != EOK) return st;
    if (ocb->attr != &pump_attr) return EBADF;
    std::string s;
    if ((st = write_text(ctp, msg, s)) != EOK) return st;
    char* end;
    const double r = std::strtod(s.c_str(), &end);
    if (end == s.c_str() || !std::isfinite(r) || r < 0 || r > 20) return EINVAL;  // the pump's own range (U/min)
    std::lock_guard<std::mutex> lk(mu);
    cmd.write(r);
    return EOK;
}

int main() {
    pin_cpu();
    set_prio(kPrioPatient - 3, false);  // bench (47): below the patient (50), frame reader (49) and arm (48)
    { std::lock_guard<std::mutex> lk(mu); publish(); }
    static Server pump_srv, state_srv;  // one security type per channel
    pump_srv.iofuncs.write = io_write;
    pump_srv.attach(ns_path("insulin0").c_str(), &pump_attr, 0600);
    state_srv.iofuncs.read = io_read;
    state_srv.attach(ns_path("t1dstate").c_str(), &state_attr, 0444);
    std::thread([] { pump_srv.run(); }).detach();
    std::thread([] { state_srv.run(); }).detach();
    const int meals[3][2] = {{420, 50}, {720, 70}, {1140, 80}};
    int vf = open_wait(kVitals, O_RDONLY);
    char buf[2048];
    double last_t = -1;
    for (;;) {
        ssize_t n = read(vf, buf, sizeof buf - 1);
        if (n <= 0) { close(vf); vf = open_wait(kVitals, O_RDONLY); continue; }
        std::string line(buf, size_t(n));
        const double r = num(line, "run"), t = num(line, "t");
        if (!std::isfinite(t) || t == last_t) continue;
        last_t = t;
        std::lock_guard<std::mutex> lk(mu);
        if (r != run) { run = r; pt = T1DPatient{}; minute = 0; cmd = PumpCommand{}; cmd.basal = pt.p.basal(); }
        ft = t;
        fault = num(line, "fault_active") == 1 ? field(line, "fault") : "none";
        fault_at = num(line, "fault_at");
        if (minute >= 1440) { publish(); continue; }  // the day is over
        meal = cho = 0;
        for (auto& m : meals) {
            if (minute >= m[0] && minute < m[0] + 10) cho = m[1] / 10.0;
            if (minute == m[0]) meal = m[1];
        }
        delivered = cmd.step();     // the fresh command for this minute, else the scheduled basal: never a held bolus again
        silence = cmd.silence();    // no fresh command for 3 frames
        pt.step(delivered, cho, 1);
        ++minute;
        publish();
    }
}
