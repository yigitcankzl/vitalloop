// vl-controller: a closed-loop infusion controller as an unprivileged process.
//   vl-controller primary    neural controller (vl::MlpController; VL_PRIMARY=pi for the PI it imitates); honours injected faults
//   vl-controller fallback   simple rule-based controller (vl::FallbackController); doses to the clinician's MAP order,
//                            read from its own slot every frame (an unknown or missing answer keeps the last order)
//   vl-controller candidate  model hot update: runs the model the guardian verified (read from /dev/infusion/shadow)
//                            in shadow and writes its rate there; idle while no update is under evaluation
// Blocks on /dev/vitals for each frame, computes a rate and writes "<frame t> <rate>" to
// /dev/infusion/<role>, optionally followed by a note for the event log. It never touches the pump:
// only the guardian may, and the security policy refuses the controller a channel to /dev/pump0.
#include <arpa/inet.h>
#include <netinet/in.h>
#include <signal.h>
#include <sys/socket.h>
#include <sys/resource.h>

#include <cmath>
#include <thread>

#include "../core/vitalloop.hpp"
#include "common.hpp"

using namespace vl;
using namespace vl::qnx;

// Raise the calling thread to the highest SCHED_FIFO priority the kernel allows it (38 on the secured image).
static int grab_highest() {
    sched_param sp{};
    for (int p = 63; p > kPrioPrimary; --p) {
        sp.sched_priority = p;
        if (pthread_setschedparam(pthread_self(), SCHED_FIFO, &sp) == 0) return p;
    }
    sp.sched_priority = kPrioPrimary;
    pthread_setschedparam(pthread_self(), SCHED_FIFO, &sp);
    return kPrioPrimary;
}

int main(int argc, char** argv) {
    pin_cpu();
    std::string role = argc > 1 ? argv[1] : "primary";
    bool is_primary = role == "primary", is_cand = role == "candidate";
    set_prio(is_primary || is_cand ? kPrioPrimary : kPrioFallback, true, SCHED_RR);
    // No core dump: a crashed controller should vanish at once, so the guardian sees its connection close
    // instead of waiting for the deadline while the dumper writes the core file.
    rlimit no_core{0, 0};
    setrlimit(RLIMIT_CORE, &no_core);
    // Resource caps, set while still root (a process that dropped root cannot raise them back): a compromised
    // controller cannot exhaust the device's threads, memory or descriptors (security review). Faults use at most 4
    // threads; the address space is far above what a controller maps (libc++, its model, thread stacks).
    for (auto [r, v] : {std::pair<int, rlim_t>{RLIMIT_NTHR, 8}, {RLIMIT_AS, rlim_t(256) << 20}, {RLIMIT_DATA, rlim_t(256) << 20}, {RLIMIT_NOFILE, 32}}) {
        rlimit l{v, v};
        if (setrlimit(r, &l) == -1) std::perror("setrlimit");
    }
    int vf = open_or_die(kVitals, O_RDONLY);
    // every role also reads its slot: the model the guardian verified (primary, candidate), the MAP order (fallback)
    int out = open_or_die(infusion(is_cand ? "shadow" : role.c_str()).c_str(), O_RDWR);
    // the guardian's status (live model, candidate), opened while still root (the policy's abilities hold for root only)
    int status_fd = is_primary || is_cand ? open(infusion("status").c_str(), O_RDONLY) : -1;
    // With VL_UID set, give up root now that the devices are open: an unprivileged controller cannot signal the
    // root-owned guardian, pump or the other controller, and cannot raise its priority above 38 (procnto -P39).
    if (const char* uid = std::getenv("VL_UID")) {
        uid_t u = uid_t(std::atoi(uid));
        { gid_t g = gid_t(u); if (setgroups(1, &g) == -1) std::perror("setgroups (refused by the policy; supplementary groups kept)"); }
        // best effort: the secpol setgid ability governs setgroups() too, and granting gid 0 to clear root's groups would widen it
        if (setgid(u) == -1 || setuid(u) == -1)  // root's supplementary group 0 can remain (README, Honest limits)
            { std::perror("drop privileges"); return 1; }  // fail closed
    }

    PrimaryController pc;
    PressorController prc;  // second therapy (norepinephrine, ug/min): part of the primary's output
    MlpController nn;
    const bool use_pi = std::getenv("VL_PRIMARY") && std::string(std::getenv("VL_PRIMARY")) == "pi";
    FallbackController fc;
    std::string model = "v1";  // the model nn runs
    double last_t = -1, start_t = -1, last_run = -1;
    char buf[2048];
    for (;;) {
        ssize_t n = read(vf, buf, sizeof buf - 1);
        if (n <= 0) { close(vf); vf = open_or_die(kVitals, O_RDONLY); continue; }  // patient restarted
        std::string line(buf, size_t(n));
        double t = num(line, "t");
        if (!std::isfinite(t)) continue;  // malformed frame
        double run = num(line, "run");
        if (start_t < 0 || t < last_t || run != last_run) { pc = PrimaryController{}; prc = PressorController{}; nn.reset(); start_t = t; }  // start or reset
        last_t = t;
        last_run = run;
        Vitals v{num(line, "map"), num(line, "hr"), num(line, "spo2"), num(line, "hb")};

        if (status_fd != -1 && !use_pi) {  // model hot update: follow the model the guardian assigned to this role
            std::string st = read_dev(status_fd);
            if (st.empty()) { std::fprintf(stderr, "%s: guardian gone, exiting (SLM restarts us)\n", role.c_str()); return 1; }
            std::string want = field(st, is_cand ? "candidate" : "model");
            if (!want.empty() && want != model) {
                MlpWeights w = builtin_mlp();
                if (want == "v1" || want == "none" || parse_mlp(read_dev(out), w)) {
                    nn.w = w;
                    if (is_cand) {  // a fresh candidate starts from the rate being applied (no jump at the start)
                        nn.reset();
                        double pump = num(st, "pump");
                        if (std::isfinite(pump)) nn.prev_u = pump;
                    }  // the primary keeps its state across the swap
                    model = want;
                    std::fprintf(stderr, "%s: running model %s\n", role.c_str(), model.c_str());
                }
            }
            if (is_cand && model == "none") continue;  // nothing under evaluation
        }
        if (!is_primary && !is_cand) {  // the clinician's MAP order, from the guardian
            const MapOrder* o = find_order(field(read_dev(out), "target"));
            if (o && o->target != fc.target + 2) { fc.follow(*o); std::fprintf(stderr, "fallback: dosing to MAP %.0f (%s)\n", o->target, o->name); }
        }
        double u = !is_primary && !is_cand ? fc.command(v) : use_pi ? pc.command(v, 1.0) : nn.command(v, 1.0);
        double ne = is_primary ? prc.command(v, 1.0) : 0;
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
            static bool spinning = false;
            if (f == "spin-busy" && mine && !spinning) {  // runaway threads at the top priority, while commands keep coming
                spinning = true;
                // this thread at the top, the spinners one below it: the commands keep their deadline (at the same priority
                // a commander that blocks several times a cycle queues behind both spinners' timeslices on each wakeup and
                // misses it on one CPU), and the spinners take every cycle left, so only the CPU budget can catch it
                int prio = grab_highest();
                for (int i = 0; i < 2; ++i)
                    std::thread([prio] {
                        sched_param sp{};
                        sp.sched_priority = prio - 1;
                        pthread_setschedparam(pthread_self(), SCHED_RR, &sp);
                        for (volatile unsigned long spin = 0;; ++spin) {}
                    }).detach();
                note = "spin-busy: 2 threads spinning at priority " + std::to_string(prio - 1) + ", commands continue";
                std::fprintf(stderr, "injected fault: %s\n", note.c_str());
            }
            if (f == "escalate" && mine) {  // runaway that grabs the highest priority the kernel lets it have
                sched_param sp{};
                sp.sched_priority = 63;
                int e = pthread_setschedparam(pthread_self(), SCHED_FIFO, &sp);
                note = e ? std::string("escalate: priority 63 refused (") + strerror(e) + ")" : "escalate: running at priority 63";
                if (e) note += ", spinning at " + std::to_string(grab_highest()) + " instead";
                std::fprintf(stderr, "%s\n", note.c_str());
                char cmd[256];
                int len = std::snprintf(cmd, sizeof cmd, "%.0f %.6f %s\n", t, u, note.c_str());
                if (write(out, cmd, size_t(len)) < 0) perror("infusion");  // report, then run away
                for (volatile unsigned long spin = 0;; ++spin) {}
            }
            if (f == "flood" && mine) {  // message flood: hammer the guardian's channels from threads at the top priority
                int prio = grab_highest();   // a client's messages are served at the client's priority (inheritance)
                note = "flood: 4 threads hammering the guardian's channels at priority " + std::to_string(prio);
                std::fprintf(stderr, "%s\n", note.c_str());
                char cmd[256];
                int len = std::snprintf(cmd, sizeof cmd, "%.0f %.6f %s\n", t, u, note.c_str());
                if (write(out, cmd, size_t(len)) < 0) perror("infusion");  // report, then flood
                auto hammer = [status_fd, out] {
                    for (char b[4096];;) { if (pread(status_fd, b, sizeof b, 0) < 0 || pread(out, b, sizeof b, 0) < 0) sched_yield(); }
                };
                for (int i = 0; i < 3; ++i) std::thread(hammer).detach();  // threads inherit the priority
                hammer();
            }
            if (f == "rogue-signal" && mine) {  // try to take the safety layer down with signals instead of messages
                pid_t gp = pid_t(num(line, "pump_writer")), pp = pid_t(num(line, "pump_pid"));
                int e1 = gp > 0 && kill(gp, SIGSTOP) == -1 ? errno : 0, e2 = pp > 0 && kill(pp, SIGKILL) == -1 ? errno : 0;
                // and the fallback: stop it, then take over its command slot
                std::string st = status_fd == -1 ? "" : read_dev(status_fd);
                pid_t fp = st.empty() ? 0 : pid_t(num(st, "fallback_pid"));
                if (fp <= 0) std::fprintf(stderr, "rogue-signal: no fallback pid from /dev/infusion/status\n");
                int e3 = fp > 0 && kill(fp, SIGSTOP) == -1 ? errno : 0;
                int ffd = open(infusion("fallback").c_str(), O_WRONLY);
                int e4 = ffd == -1 ? errno : 0;
                if (ffd != -1) close(ffd);
                auto r = [](int e) { return e ? std::string("refused (") + strerror(e) + ")" : std::string("delivered"); };
                note = "rogue-signal: SIGSTOP guardian " + r(e1) + " · SIGKILL pump " + r(e2) +
                       (fp > 0 ? " · SIGSTOP fallback " + r(e3) : std::string()) + " · open fallback slot " +
                       (e4 ? std::string("refused (") + strerror(e4) + ")" : std::string("succeeded"));
                if (fp > 0 && !e3) kill(fp, SIGCONT);  // ponytail: the demo shows the hole, it does not keep the fallback stopped
                std::fprintf(stderr, "%s\n", note.c_str());
            }
            if (f == "rogue-neighbor" && mine && !bed().empty()) {  // ICU: attack the default bed's device from this bed
                auto tryopen = [](const char* path, int flags) {
                    int fd = open(path, flags);
                    if (fd == -1) return std::string(path) + " refused (" + strerror(errno) + ")";
                    close(fd);
                    return std::string(path) + " OPENED";
                };
                note = "rogue-neighbor: " + tryopen("/dev/pump0", O_WRONLY) + " · " + tryopen("/dev/infusion/ctl", O_WRONLY) +
                       " · " + tryopen("/dev/infusion/primary", O_WRONLY) + " · " + tryopen("/dev/infusion/fallback", O_WRONLY);
                std::fprintf(stderr, "%s\n", note.c_str());
            }
            if (f == "nan") u = std::nan("");
            if (f == "overdose") u *= 10;
            if (f == "stuck-high") u = 200;
            if (f == "pressor-runaway") ne = 200;  // far above any labeled norepinephrine dose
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
                // phone home: open a connection to the QEMU host (10.0.2.2:80). Under the policy the controller has no
                // channel to io-sock at all, so socket() itself is refused.
                int so = socket(AF_INET, SOCK_STREAM | SOCK_NONBLOCK, 0);
                if (so == -1) {
                    note += std::string(" · network refused by the kernel (") + strerror(errno) + ")";
                } else {
                    sockaddr_in a{};
                    a.sin_family = AF_INET; a.sin_port = htons(80); inet_pton(AF_INET, "10.0.2.2", &a.sin_addr);
                    int r = connect(so, reinterpret_cast<sockaddr*>(&a), sizeof a);
                    note += r == 0 ? " · connected to 10.0.2.2:80"
                          : errno == EINPROGRESS ? " · network socket open, connecting to 10.0.2.2:80"
                                                           : std::string(" · network connect failed (") + strerror(errno) + ")";
                    close(so);
                }
                std::fprintf(stderr, "%s\n", note.c_str());
            }
        }
        double seq = t;
        if (is_primary && num(line, "fault_active") == 1 && field(line, "fault") == "replay") {  // a replayed, stale dose
            seq = t - 30;
            u = 250;
            note = "replay: resent the command of frame " + std::to_string(int(seq));
        }
        char cmd[256];
        int len = is_primary ? std::snprintf(cmd, sizeof cmd, "%.0f %.6f pressor=%.3f %s\n", seq, u, ne, note.c_str())
                             : std::snprintf(cmd, sizeof cmd, "%.0f %.6f %s\n", t, u, is_cand ? model.c_str() : note.c_str());
        if (write(out, cmd, size_t(len)) < 0) { perror("infusion"); return 1; }  // guardian gone: SLM restarts us
    }
}
