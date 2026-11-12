// vl-knee: a powered knee exoskeleton on a seated patient (test bench, core/exo.hpp), simulated at 1 kHz of wall time.
//   echo "<N m>" > /dev/knee0    the motor torque: only the guardian may connect (the security policy); without a
//                                command for kSilence (20 ms) the joint brakes (it locks: a freeze mid-movement)
//   cat /dev/kneestate           "ms=<ms of exercise> run=<n> running=0|1 q=<rad> qd=<rad/s> min= max= injured=0|1
//                                 freezes=<n> silence=0|1 fault= fault_at= t=": read by the guardian and the knee's AI
// The exercise starts with the bench event `exercise` and runs in wall time; a reset puts the leg back, hanging.
#include <ctime>
#include <mutex>
#include <thread>

#include "../core/exo.hpp"
#include "common.hpp"

using namespace vl;
using namespace vl::qnx;

constexpr int kPrioKnee = 48;          // bench: above every device process, below the patient (50) and frame reader (49)
constexpr double kSilence = 0.020;     // s without a command: the joint brakes

static std::mutex mu;
static KneeModel knee;
static double cmd = 0;
static double cmd_at = -1, run = -1, pt = 0, fault_at = -1;
static long ms = 0;
static bool running = false, silence = false;
static std::string fault = "none", state;
static iofunc_attr_t cmd_attr, state_attr;

static double now() { timespec ts; clock_gettime(CLOCK_MONOTONIC, &ts); return ts.tv_sec + ts.tv_nsec * 1e-9; }

static void reset_knee() {  // caller holds mu
    knee = KneeModel{};
    ms = 0; running = false; silence = false; cmd = 0; cmd_at = -1;
}

static void publish() {  // caller holds mu
    char b[320];
    std::snprintf(b, sizeof b, "ms=%ld run=%.0f running=%d q=%.5f qd=%.4f min=%.4f max=%.4f injured=%d freezes=%ld silence=%d fault=%s fault_at=%.0f t=%.0f\n",
                  ms, run, running, knee.q, knee.qd, knee.min_q, knee.max_q, knee.injured, knee.freezes, silence, fault.c_str(), fault_at, pt);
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
    if (ocb->attr != &cmd_attr) return EBADF;
    std::string s;
    if ((st = write_text(ctp, msg, s)) != EOK) return st;
    double c;
    if (std::sscanf(s.c_str(), "%lf", &c) != 1 || !std::isfinite(c)) return EINVAL;
    std::lock_guard<std::mutex> lk(mu);
    cmd = c; cmd_at = now();
    return EOK;
}

// The patient's frames: the run (a reset puts the leg back), the patient's time and the bench event (exercise starts it;
// the knee's AI reads its faults from the state line).
static void follow_frames() {
    set_prio(kPrioKnee - 10, false);
    int vf = open_wait(kVitals, O_RDONLY);
    char buf[2048];
    for (;;) {
        ssize_t n = read(vf, buf, sizeof buf - 1);
        if (n <= 0) { close(vf); vf = open_wait(kVitals, O_RDONLY); continue; }
        std::string line(buf, size_t(n));
        const double r = num(line, "run"), t = num(line, "t");
        if (!std::isfinite(t)) continue;
        std::lock_guard<std::mutex> lk(mu);
        if (r != run) { run = r; reset_knee(); }
        pt = t;
        fault = num(line, "fault_active") == 1 ? field(line, "fault") : "none";
        fault_at = num(line, "fault_at");
        if (fault == "exercise" && !running) running = true;  // the exercise starts; it stays started for the run
        publish();
    }
}

int main() {
    pin_cpu();
    set_prio(kPrioKnee, false);
    { std::lock_guard<std::mutex> lk(mu); reset_knee(); publish(); }
    // two channels, one security type each (a channel has one type): the command channel, which only the guardian may
    // connect to, and the read-only state
    static Server cmd_srv, state_srv;
    cmd_srv.iofuncs.write = io_write;
    cmd_srv.attach(ns_path("knee0").c_str(), &cmd_attr, 0600);
    state_srv.iofuncs.read = io_read;
    state_srv.attach(ns_path("kneestate").c_str(), &state_attr, 0444);
    std::thread([] { cmd_srv.run(); }).detach();
    std::thread([] { state_srv.run(); }).detach();
    std::thread(follow_frames).detach();

    timespec next; clock_gettime(CLOCK_MONOTONIC, &next);
    for (;;) {
        next_tick(next);
        std::lock_guard<std::mutex> lk(mu);
        if (running) {
            silence = cmd_at < 0 || now() - cmd_at > kSilence;  // a silent commander: the joint brakes
            knee.step(cmd, 0.001, silence);
            ++ms;
        }
        publish();
    }
}
