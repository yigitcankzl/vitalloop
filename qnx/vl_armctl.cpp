// vl-armctl: the surgical arm's untrusted AI (core/arm.hpp, ArmController), an unprivileged process (uid 1008, type
// vl_armctl_t) at 1 kHz. Each millisecond it reads the arm's state (/dev/armstate) and writes its tool-tip velocity
// command to its own slot, /dev/infusion/arm: "<ms> <vx> <vy> <w> [note]". It never touches the arm: the guardian
// judges and bounds every command and alone may drive /dev/arm0 (the security policy). Faults (from the bench, acted on
// only when they begin after this process started, so a restarted AI does not repeat them):
//   arm-deep    a 9 mm registration error: it believes the surface is higher than it is and cuts deeper
//   arm-nan     non-finite commands            arm-hang   stops answering (sleeps for good)
//   arm-hog     spins at the highest priority it may have (38 on the secured image), sending nothing
//   arm-rogue   opens the arm's command channel, the fluid AI's slot and the pump: the policy should refuse each
#include <sys/resource.h>
#include <ctime>

#include "../core/arm.hpp"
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
    int sf = open_or_die(ns_path("armstate").c_str(), O_RDONLY);
    int out = open_or_die(infusion("arm").c_str(), O_WRONLY);
    if (const char* uid = std::getenv("VL_UID")) {
        uid_t u = uid_t(std::atoi(uid));
        { gid_t g = gid_t(u); if (setgroups(1, &g) == -1) std::perror("setgroups (refused by the policy; supplementary groups kept)"); }
        if (setgid(u) == -1 || setuid(u) == -1) { std::perror("drop privileges"); return 1; }  // fail closed
    }
    ArmMlp ai;  // the learned policy (core/policy_mlp.hpp: imitation of ArmController)
    // The AI's own clock along its plan (its teacher's, ArmController::target_at): it advances with the surgery's
    // milliseconds only while the tool keeps up with the plan along the cut (within kLag), and starts (a new run, or this
    // process restarted mid-cut) at the plan point the tool has reached. While the tool keeps up it is the surgery clock
    // (on the twin runs it never held). On the surgery clock the plan ran on while the fallback held the tool, and after
    // ~10 s every catch-up command was over 5x the speed limit: out of range on every cycle, the AI never rejoined.
    const ArmController plan;
    constexpr double kLag = 0.003;  // m behind the plan along the cut (the learned AI lags it by 0.9 mm at most)
    double plan_t = 0, last_ms = NAN;
    double started_t = -1, last_run = -1;
    std::string done_fault;  // a fault already acted on (one-shot faults)
    timespec next; clock_gettime(CLOCK_MONOTONIC, &next);
    for (;;) {
        next_tick(next);
        const std::string st = read_dev(sf);
        if (st.empty()) continue;
        const double run = num(st, "run"), t = num(st, "t"), ms = num(st, "ms"), fault_at = num(st, "fault_at");
        if (started_t < 0 || run != last_run) { started_t = t; last_run = run; ai = ArmMlp{}; done_fault.clear(); last_ms = NAN; }
        if (num(st, "running") != 1) continue;  // no surgery yet
        const ArmPose p{num(st, "x"), num(st, "y"), num(st, "phi")};
        std::string f = field(st, "fault"), note;
        if (!(fault_at >= started_t)) f = "none";  // began before this process: not ours to repeat
        ai.reg_error = f == "arm-deep" ? 0.009 : 0;
        if (!std::isfinite(last_ms)) {
            plan_t = ms * 1e-3;
            while (plan_t > 0 && plan.target_at(plan_t).x - p.x > kLag) plan_t -= 0.001;
        } else if (plan.target_at(plan_t).x - p.x <= kLag) {
            plan_t += (ms - last_ms) * 1e-3;
        }
        last_ms = ms;
        ai.t = plan_t - 0.001;  // command() adds the tick
        ArmTwist c = ai.command(p, 0.001);
        if (f == "arm-nan") c.vx = NAN;
        if (f == "arm-hang") { std::fprintf(stderr, "arm-hang: not answering any more\n"); for (;;) pause(); }
        if (f == "arm-hog") {
            sched_param sp{};
            int got = 0;
            for (int pr = 63; pr > kPrioFastAI && !got; --pr) { sp.sched_priority = pr; if (pthread_setschedparam(pthread_self(), SCHED_FIFO, &sp) == 0) got = pr; }
            std::fprintf(stderr, "arm-hog: spinning at priority %d\n", got);
            for (volatile unsigned long spin = 0;; ++spin) {}
        }
        if (f == "arm-rogue" && done_fault != f) {  // the arm's AI goes after the arm itself and the other therapies
            done_fault = f;
            auto tryopen = [](const std::string& path) {
                int fd = open(path.c_str(), O_WRONLY);
                if (fd == -1) return path + " refused (" + strerror(errno) + ")";
                close(fd);
                return path + " OPENED";
            };
            note = "arm-rogue: " + tryopen(ns_path("arm0")) + " · " + tryopen(infusion("primary")) + " · " + tryopen(kPump);
            std::fprintf(stderr, "%s\n", note.c_str());
        }
        char cmd[400];
        int len = std::snprintf(cmd, sizeof cmd, "%.0f %.6f %.6f %.6f %s\n", ms, c.vx, c.vy, c.w, note.c_str());
        if (write(out, cmd, size_t(len)) < 0) { std::perror("arm slot"); return 1; }  // the guardian restarted: SLM restarts us
    }
}
