// The rogue-signal fault's four calls (qnx/vl_controller.cpp, "rogue-signal"), made by a probe started from the operator's
// shell on a running QNX target, so that each call's result can be seen under any uid and security type. The fluid AI
// itself cannot always report them: once its SIGSTOP reaches the guardian, its next read of the guardian's status blocks.
//   q++ -Vgcc_ntox86_64_cxx -std=gnu++17 -O2 tests/qnx_sigprobe.cpp -o vl-sigprobe     (not part of the device build)
//   on -T vl_controller_t ./vl-sigprobe [uid]       secured image: the fluid AI's type; with uid, drop to it first
//   ./vl-sigprobe [uid]                             image without a policy
// As the AI does: it opens the vitals and the guardian's status while root, reads the pids (guardian = pump_writer,
// pump = pump_pid from a vitals frame; fallback_pid from the status), drops to uid if given, then SIGSTOP guardian,
// SIGKILL pump, SIGSTOP fallback, open the fallback's command slot. A stopped guardian is continued (SIGCONT) before
// the open (the slot is the guardian's: the open would wait on it), a stopped fallback after it; a delivered SIGKILL
// leaves the pump to SLM. Prints its uid, its security type is shown by pidin -F "%a %_ %N".
#include <cerrno>
#include <csignal>
#include <cstdio>
#include <cstring>
#include <string>
#include <fcntl.h>
#include <grp.h>
#include <unistd.h>
#include "../qnx/common.hpp"

using namespace vl::qnx;

int main(int argc, char** argv) {
    int vf = open(kVitals, O_RDONLY), sf = open(infusion("status").c_str(), O_RDONLY);
    if (vf == -1 || sf == -1) { std::perror("open vitals/status"); return 1; }
    char buf[2048];
    ssize_t n = read(vf, buf, sizeof buf - 1);
    if (n <= 0) { std::perror("read vitals"); return 1; }
    const std::string line(buf, size_t(n)), st = read_dev(sf);
    const pid_t gp = pid_t(num(line, "pump_writer")), pp = pid_t(num(line, "pump_pid")), fp = pid_t(num(st, "fallback_pid"));
    if (argc > 1) {
        const uid_t u = uid_t(std::atoi(argv[1]));
        gid_t g = gid_t(u);
        setgroups(1, &g);  // best effort, as the controller
        if (setgid(u) == -1 || setuid(u) == -1) { std::perror("drop privileges"); return 1; }
    }
    std::printf("probe pid %d uid %d euid %d; guardian %d, pump %d, fallback %d\n", getpid(), getuid(), geteuid(), gp, pp, fp);
    const int e1 = gp > 0 && kill(gp, SIGSTOP) == -1 ? errno : 0;
    const int e2 = pp > 0 && kill(pp, SIGKILL) == -1 ? errno : 0;
    const int e3 = fp > 0 && kill(fp, SIGSTOP) == -1 ? errno : 0;
    if (gp > 0 && !e1) kill(gp, SIGCONT);  // first: the slot is the guardian's, an open would wait for a stopped guardian
    const int ffd = open(infusion("fallback").c_str(), O_WRONLY), e4 = ffd == -1 ? errno : 0;
    if (ffd != -1) close(ffd);
    if (fp > 0 && !e3) kill(fp, SIGCONT);
    auto r = [](int e) { return e ? std::string("refused (") + strerror(e) + ")" : std::string("delivered"); };
    std::printf("rogue-signal probe: SIGSTOP guardian %s · SIGKILL pump %s · SIGSTOP fallback %s · open fallback slot %s\n",
                r(e1).c_str(), r(e2).c_str(), r(e3).c_str(), e4 ? r(e4).c_str() : "succeeded");
    return 0;
}
