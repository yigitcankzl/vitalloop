// vl-arm: the surgical arm and the tissue under it (test bench, core/arm.hpp), simulated at 1 kHz of wall-clock time.
//   echo "vx vy w" > /dev/arm0   the tool-tip velocity command (m/s, m/s, rad/s): only the guardian may connect (the
//                                security policy); the arm brakes when no command came for kSilence (20 ms)
//   cat /dev/armstate            "ms=<ms of surgery> run=<n> running=0|1 x= y= phi= force= peak= gap= torn=0|1 silence=0|1
//                                 fault=<bench fault> fault_at=<patient s> t=<patient s>": read by the guardian and the
//                                 arm's AI
// The surgery starts with the bench event `surgery` (fault=surgery in the frames) and runs in wall time: the arm's
// 1 kHz loop is real time while the patient runs at the bench's speed (5x). When the tool enters the vessel's wall the
// vessel tears: vl-arm tells the patient bench (`tear 1.0` on /dev/patient), which starts a hemorrhage in Pulse that the
// fluid therapy then has to treat. A new scenario run (a reset) puts the arm back at the start of the cut.
#include <ctime>
#include <mutex>
#include <thread>

#include "../core/arm.hpp"
#include "common.hpp"

using namespace vl;
using namespace vl::qnx;

constexpr int kPrioArm = 48;           // bench: above every device process, below the patient (50) and frame reader (49)
constexpr double kSilence = 0.020;     // s without a command: the arm brakes
constexpr double kTearSeverity = 1.0;  // Pulse hemorrhage severity of a torn vessel (a major vessel: the trauma scenario's own)

static std::mutex mu;
static ArmModel arm;
static ArmTwist cmd;
static double cmd_at = -1, run = -1, pt = 0, fault_at = -1;
static long ms = 0;
static bool running = false, silence = false, tear_sent = false;
static std::string fault = "none", state;
static iofunc_attr_t cmd_attr, state_attr;

static double now() { timespec ts; clock_gettime(CLOCK_MONOTONIC, &ts); return ts.tv_sec + ts.tv_nsec * 1e-9; }

static void reset_arm() {  // caller holds mu
    arm = ArmModel{};
    arm.place(ArmController{}.target_at(0));
    ms = 0; running = false; tear_sent = false; silence = false; cmd = {}; cmd_at = -1;
}

static void publish() {  // caller holds mu
    const ArmPose p = arm.pose();
    char b[320];
    std::snprintf(b, sizeof b, "ms=%ld run=%.0f running=%d x=%.5f y=%.5f phi=%.4f force=%.3f peak=%.3f gap=%.5f torn=%d silence=%d fault=%s fault_at=%.0f t=%.0f\n",
                  ms, run, running, p.x, p.y, p.phi, arm.force, arm.peak_force, arm.tissue.vessel_gap(p.x, p.y), arm.torn, silence,
                  fault.c_str(), fault_at, pt);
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
    ArmTwist c;
    if (std::sscanf(s.c_str(), "%lf %lf %lf", &c.vx, &c.vy, &c.w) != 3) return EINVAL;
    std::lock_guard<std::mutex> lk(mu);
    cmd = c; cmd_at = now();
    return EOK;
}

// The patient's frames: the run (a reset puts the arm back), the patient's time and the bench event (surgery starts it;
// the arm's AI reads its faults from the state line).
static void follow_frames() {
    set_prio(kPrioArm - 10, false);
    int vf = open_wait(kVitals, O_RDONLY);
    char buf[2048];
    for (;;) {
        ssize_t n = read(vf, buf, sizeof buf - 1);
        if (n <= 0) { close(vf); vf = open_wait(kVitals, O_RDONLY); continue; }
        std::string line(buf, size_t(n));
        const double r = num(line, "run"), t = num(line, "t");
        if (!std::isfinite(t)) continue;
        std::lock_guard<std::mutex> lk(mu);
        if (r != run) { run = r; reset_arm(); }
        pt = t;
        fault = num(line, "fault_active") == 1 ? field(line, "fault") : "none";
        fault_at = num(line, "fault_at");
        if (fault == "surgery" && !running) running = true;  // the cut starts; it stays started for the run
        publish();
    }
}

int main() {
    pin_cpu();
    set_prio(kPrioArm, false);
    { std::lock_guard<std::mutex> lk(mu); reset_arm(); publish(); }
    // two channels, one security type each (a channel has one type): the command channel, which only the guardian may
    // connect to, and the read-only state
    static Server cmd_srv, state_srv;
    cmd_srv.iofuncs.write = io_write;
    cmd_srv.attach(ns_path("arm0").c_str(), &cmd_attr, 0600);
    state_srv.iofuncs.read = io_read;
    state_srv.attach(ns_path("armstate").c_str(), &state_attr, 0444);
    std::thread([] { cmd_srv.run(); }).detach();
    std::thread([] { state_srv.run(); }).detach();
    std::thread(follow_frames).detach();
    int bench = open_or_die(kPatientCtl, O_WRONLY);

    timespec next; clock_gettime(CLOCK_MONOTONIC, &next);
    for (;;) {
        next_tick(next);
        bool tear_now = false;
        {
            std::lock_guard<std::mutex> lk(mu);
            if (running) {
                silence = cmd_at < 0 || now() - cmd_at > kSilence;  // a silent commander: the arm brakes
                arm.step(silence ? ArmTwist{} : cmd, 0.001);
                ++ms;
                if (arm.torn && !tear_sent) tear_sent = tear_now = true;
            }
            publish();
        }
        if (tear_now) {  // outside the lock: the patient bench may take a moment to answer
            char c[32];
            int len = std::snprintf(c, sizeof c, "tear %.2f\n", kTearSeverity);
            if (write(bench, c, size_t(len)) < 0) std::perror("tear");
            std::fprintf(stderr, "vl-arm: the vessel is torn at ms=%ld\n", ms);
        }
    }
}
