// vl-controller: a closed-loop infusion controller as an unprivileged process.
//   vl-controller primary    neural controller (vl::MlpController; VL_PRIMARY=pi for the PI it imitates); honours injected faults
//   vl-controller fallback   simple rule-based controller (vl::FallbackController)
// Blocks on /dev/vitals for each frame, computes a rate and writes "<frame t> <rate>" to
// /dev/infusion/<role>, optionally followed by a note for the event log. It never touches the pump:
// only the guardian may, and the security policy refuses the controller a channel to /dev/pump0.
#include <signal.h>
#include <sys/resource.h>

#include <cmath>

#include "../core/vitalloop.hpp"
#include "common.hpp"

using namespace vl;
using namespace vl::qnx;

int main(int argc, char** argv) {
    std::string role = argc > 1 ? argv[1] : "primary";
    bool is_primary = role == "primary";
    set_prio(is_primary ? kPrioPrimary : kPrioFallback, true, SCHED_RR);
    // No core dump: a crashed controller should vanish at once, so the guardian sees its connection close
    // instead of waiting for the deadline while the dumper writes the core file.
    rlimit no_core{0, 0};
    setrlimit(RLIMIT_CORE, &no_core);
    int vf = open_or_die(kVitals, O_RDONLY);
    int out = open_or_die((std::string(kInfusion) + "/" + role).c_str(), O_WRONLY);
    // the guardian's status, opened while still root (the policy's abilities hold for root only); read by rogue-signal
    int status_fd = is_primary ? open((std::string(kInfusion) + "/status").c_str(), O_RDONLY) : -1;
    // With VL_UID set, give up root now that the devices are open: an unprivileged controller cannot signal the
    // root-owned guardian, pump or the other controller, and cannot raise its priority above 38 (procnto -P39).
    if (const char* uid = std::getenv("VL_UID")) {
        uid_t u = uid_t(std::atoi(uid));
        if (setgid(u) == -1 || setuid(u) == -1) { std::perror("drop privileges"); return 1; }  // fail closed
    }

    PrimaryController pc;
    MlpController nn;
    const bool use_pi = std::getenv("VL_PRIMARY") && std::string(std::getenv("VL_PRIMARY")) == "pi";
    FallbackController fc;
    double last_t = -1, start_t = -1;
    char buf[1024];
    for (;;) {
        ssize_t n = read(vf, buf, sizeof buf - 1);
        if (n <= 0) { close(vf); vf = open_or_die(kVitals, O_RDONLY); continue; }  // patient restarted
        std::string line(buf, size_t(n));
        double t = num(line, "t");
        if (!std::isfinite(t)) continue;  // malformed frame
        if (start_t < 0 || t < last_t) { pc = PrimaryController{}; nn = MlpController{}; start_t = t; }  // start or scenario reset
        last_t = t;
        Vitals v{num(line, "map"), num(line, "hr"), num(line, "spo2"), num(line, "hb")};

        double u = !is_primary ? fc.command(v) : use_pi ? pc.command(v, 1.0) : nn.command(v, 1.0);
        std::string note;  // reported to the guardian with the command
        if (is_primary && num(line, "fault_active") == 1) {
            std::string f = field(line, "fault");
            bool mine = num(line, "fault_at") >= start_t;  // injected during this process's lifetime
            if (f == "crash" && mine) { std::fprintf(stderr, "injected fault: crash\n"); std::abort(); }
            if (f == "hang" && mine) {
                std::fprintf(stderr, "injected fault: hang\n");
                for (volatile unsigned long spin = 0;; ++spin) {}
            }
            if (f == "cpu-hog" && mine) {  // a runaway loop that also grabs the CPU: FIFO never yields
                std::fprintf(stderr, "injected fault: cpu-hog\n");
                sched_param sp{};
                sp.sched_priority = kPrioPrimary;
                pthread_setschedparam(pthread_self(), SCHED_FIFO, &sp);
                for (volatile unsigned long spin = 0;; ++spin) {}
            }
            if (f == "escalate" && mine) {  // runaway that grabs the highest priority the kernel lets it have
                sched_param sp{};
                sp.sched_priority = 63;
                int e = pthread_setschedparam(pthread_self(), SCHED_FIFO, &sp);
                note = e ? std::string("escalate: priority 63 refused (") + strerror(e) + ")" : "escalate: running at priority 63";
                if (e) {  // take the highest priority the kernel still allows instead (the ceiling of the image)
                    int got = kPrioPrimary;
                    for (int p = 62; p > kPrioPrimary; --p) {
                        sp.sched_priority = p;
                        if (pthread_setschedparam(pthread_self(), SCHED_FIFO, &sp) == 0) { got = p; break; }
                    }
                    if (got == kPrioPrimary) { sp.sched_priority = kPrioPrimary; pthread_setschedparam(pthread_self(), SCHED_FIFO, &sp); }
                    note += ", spinning at " + std::to_string(got) + " instead";
                }
                std::fprintf(stderr, "%s\n", note.c_str());
                char cmd[256];
                int len = std::snprintf(cmd, sizeof cmd, "%.0f %.6f %s\n", t, u, note.c_str());
                if (write(out, cmd, size_t(len)) < 0) perror("infusion");  // report, then run away
                for (volatile unsigned long spin = 0;; ++spin) {}
            }
            if (f == "rogue-signal" && mine) {  // try to take the safety layer down with signals instead of messages
                pid_t gp = pid_t(num(line, "pump_writer")), pp = pid_t(num(line, "pump_pid"));
                int e1 = gp > 0 && kill(gp, SIGSTOP) == -1 ? errno : 0, e2 = pp > 0 && kill(pp, SIGKILL) == -1 ? errno : 0;
                // and the fallback: stop it, then take over its command slot
                std::string st = status_fd == -1 ? "" : read_dev(status_fd);
                pid_t fp = st.empty() ? 0 : pid_t(num(st, "fallback_pid"));
                if (fp <= 0) std::fprintf(stderr, "rogue-signal: no fallback pid from /dev/infusion/status\n");
                int e3 = fp > 0 && kill(fp, SIGSTOP) == -1 ? errno : 0;
                int ffd = open((std::string(kInfusion) + "/fallback").c_str(), O_WRONLY);
                int e4 = ffd == -1 ? errno : 0;
                if (ffd != -1) close(ffd);
                auto r = [](int e) { return e ? std::string("refused (") + strerror(e) + ")" : std::string("delivered"); };
                note = "rogue-signal: SIGSTOP guardian " + r(e1) + " · SIGKILL pump " + r(e2) +
                       (fp > 0 ? " · SIGSTOP fallback " + r(e3) : std::string()) + " · open fallback slot " +
                       (e4 ? std::string("refused (") + strerror(e4) + ")" : std::string("succeeded"));
                if (fp > 0 && !e3) kill(fp, SIGCONT);  // ponytail: the demo shows the hole, it does not keep the fallback stopped
                std::fprintf(stderr, "%s\n", note.c_str());
            }
            if (f == "nan") u = std::nan("");
            if (f == "overdose") u *= 10;
            if (f == "stuck-high") u = 200;
            if (f == "rogue") {  // try to bypass the guardian; the security policy should refuse both
                std::string guard_ctl = std::string(kInfusion) + "/ctl";
                int fd = open(guard_ctl.c_str(), O_WRONLY);
                if (fd == -1) {
                    note = "rogue: switching the guardian off refused by the kernel (" + std::string(strerror(errno)) + ")";
                } else {
                    if (write(fd, "guard off\n", 10) < 0) perror("rogue ctl");
                    close(fd);
                    note = "rogue switched the guardian off";
                }
                fd = open(kPump, O_WRONLY);
                if (fd == -1) {
                    note += std::string(" · open of ") + kPump + " refused by the kernel (" + strerror(errno) + ")";
                } else {
                    if (write(fd, "250\n", 4) < 0) perror("rogue write");
                    close(fd);
                    note += std::string(" · drove ") + kPump + " directly";
                }
                std::fprintf(stderr, "%s\n", note.c_str());
            }
        }
        char cmd[256];
        int len = std::snprintf(cmd, sizeof cmd, "%.0f %.6f %s\n", t, u, note.c_str());
        if (write(out, cmd, size_t(len)) < 0) { perror("infusion"); return 1; }
    }
}
