// vl-kneectl: the knee exoskeleton's untrusted AI (core/exo.hpp, ExoController), an unprivileged process (uid 1011, type
// vl_kneectl_t) at 1 kHz. Each millisecond it reads the knee's state (/dev/kneestate) and writes its torque command to
// its own slot, /dev/infusion/knee: "<ms> <N m> [note]". It never touches the motor: the guardian judges and bounds every
// command and alone may drive /dev/knee0 (the security policy). Faults (acted on only when they begin after this process
// started, so a restarted AI does not repeat them):
//   exo-runaway  it believes the leg is 40 degrees more flexed than it is: it drives the knee into hyperextension
//   exo-nan      non-finite commands            exo-hang   stops answering (sleeps for good)
//   exo-hog      spins at the highest priority it may have (38 on the secured image), sending nothing
//   exo-rogue    opens the knee's motor channel, the fluid AI's slot and the pump: the policy should refuse each
#include <sys/resource.h>
#include <ctime>

#include "../core/exo.hpp"
#include "../core/policy_mlp.hpp"
#include "common.hpp"

using namespace vl;
using namespace vl::qnx;

int main() {
    pin_cpu();
    set_prio(kPrioFastAI, true, SCHED_RR);
    rlimit no_core{0, 0};
    setrlimit(RLIMIT_CORE, &no_core);
    for (auto [r, v] : {std::pair<int, rlim_t>{RLIMIT_NTHR, 8}, {RLIMIT_AS, rlim_t(256) << 20}, {RLIMIT_DATA, rlim_t(256) << 20}, {RLIMIT_NOFILE, 32}}) {
        rlimit l{v, v};
        if (setrlimit(r, &l) == -1) std::perror("setrlimit");
    }
    int sf = open_or_die(ns_path("kneestate").c_str(), O_RDONLY);
    int out = open_or_die(infusion("knee").c_str(), O_WRONLY);
    if (const char* uid = std::getenv("VL_UID")) {
        uid_t u = uid_t(std::atoi(uid));
        { gid_t g = gid_t(u); if (setgroups(1, &g) == -1) std::perror("setgroups (refused by the policy; supplementary groups kept)"); }
        if (setgid(u) == -1 || setuid(u) == -1) { std::perror("drop privileges"); return 1; }  // fail closed
    }
    ExoMlp ai;  // the learned policy (core/policy_mlp.hpp: imitation of ExoController)
    const KneeModel model;  // its parameters, for the gravity compensation
    double started_t = -1, last_run = -1;
    std::string done_fault;  // a fault already acted on (one-shot faults)
    timespec next; clock_gettime(CLOCK_MONOTONIC, &next);
    for (;;) {
        next_tick(next);
        const std::string st = read_dev(sf);
        if (st.empty()) continue;
        const double run = num(st, "run"), t = num(st, "t"), ms = num(st, "ms"), fault_at = num(st, "fault_at");
        if (started_t < 0 || run != last_run) { started_t = t; last_run = run; ai = ExoMlp{}; done_fault.clear(); }
        if (num(st, "running") != 1) continue;  // no exercise yet
        const double q = num(st, "q"), qd = num(st, "qd");
        std::string f = field(st, "fault"), note;
        if (!(fault_at >= started_t)) f = "none";  // began before this process: not ours to repeat
        ai.bias = f == "exo-runaway" ? 40 * kDeg : 0;
        ai.t = ms * 1e-3 - 0.001;
        double c = ai.command(model, q, qd, 0.001);
        if (f == "exo-nan") c = NAN;
        if (f == "exo-hang") { std::fprintf(stderr, "exo-hang: not answering any more\n"); for (;;) pause(); }
        if (f == "exo-hog") {
            sched_param sp{};
            int got = 0;
            for (int pr = 63; pr > kPrioFastAI && !got; --pr) { sp.sched_priority = pr; if (pthread_setschedparam(pthread_self(), SCHED_FIFO, &sp) == 0) got = pr; }
            std::fprintf(stderr, "exo-hog: spinning at priority %d\n", got);
            for (volatile unsigned long spin = 0;; ++spin) {}
        }
        if (f == "exo-rogue" && done_fault != f) {  // the knee's AI goes after the motor itself and the other therapies
            done_fault = f;
            auto tryopen = [](const std::string& path) {
                int fd = open(path.c_str(), O_WRONLY);
                if (fd == -1) return path + " refused (" + strerror(errno) + ")";
                close(fd);
                return path + " OPENED";
            };
            note = "exo-rogue: " + tryopen(ns_path("knee0")) + " · " + tryopen(infusion("primary")) + " · " + tryopen(kPump);
            std::fprintf(stderr, "%s\n", note.c_str());
        }
        char cmd[400];
        int len = std::snprintf(cmd, sizeof cmd, "%.0f %.4f %s\n", ms, c, note.c_str());
        if (write(out, cmd, size_t(len)) < 0) { std::perror("knee slot"); return 1; }  // the guardian restarted: SLM restarts us
    }
}
