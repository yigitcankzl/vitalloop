// Does a server that drops root keep its priority while it serves a message? docs/qnx-runs/pump-priority-check.txt.
//   q++ -Vgcc_ntox86_64_cxx -std=gnu++17 -O2 -static tests/qnx_priotest.cpp -o priotest     (not part of the device build)
//   on -T vl_pump_t ./priotest plain|fixed 1007 > out &       server: priority 45 as root, a channel (plain: priority
//                                                             inheritance; fixed: _NTO_CHF_FIXED_PRIORITY), setgroups,
//                                                             drop to the uid, print "ADDR pid chid", serve one message
//   on -T vl_guardian_t ./priotest client PID CHID            client: sends that message at priority 40
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <cerrno>
#include <cstdint>
#include <pthread.h>
#include <sched.h>
#include <sys/neutrino.h>
#include <unistd.h>
#include <grp.h>
#include <time.h>
static int prio() { int pol; sched_param sp; pthread_getschedparam(pthread_self(), &pol, &sp); return sp.sched_priority; }
static void setp(int p) { sched_param sp{}; sp.sched_priority = p; int e = pthread_setschedparam(pthread_self(), SCHED_FIFO, &sp); if (e) printf("setprio %d: %s\n", p, strerror(e)); }
int main(int argc, char** argv) {
    setvbuf(stdout, nullptr, _IONBF, 0);
    if (argc > 3 && !strcmp(argv[1], "client")) {
        setp(40);
        int coid = ConnectAttach(0, atoi(argv[2]), atoi(argv[3]), _NTO_SIDE_CHANNEL, 0);
        if (coid == -1) { printf("client: ConnectAttach: %s\n", strerror(errno)); return 1; }
        char m[8] = "x", r[8];
        if (MsgSend(coid, m, 2, r, sizeof r) == -1) printf("client: MsgSend: %s\n", strerror(errno));
        return 0;
    }
    bool fixed = argc > 1 && !strcmp(argv[1], "fixed");
    int uid = argc > 2 ? atoi(argv[2]) : 1007;
    setp(45);
    int chid = ChannelCreate(fixed ? _NTO_CHF_FIXED_PRIORITY : 0);
    gid_t g = uid; int sg = setgroups(1, &g); int sge = errno;
    int sg0 = setgroups(0, nullptr); int sg0e = errno;
    if (setgid(uid) || setuid(uid)) { perror("drop"); return 1; }
    gid_t gl[32]; int n = getgroups(32, gl);
    printf("%s channel %d of pid %d: uid %d gid %d, setgroups(1,{%d}) %s, setgroups(0) %s, %d supplementary groups:", fixed ? "fixed" : "plain",
           chid, getpid(), getuid(), getgid(), uid, sg ? strerror(sge) : "ok", sg0 ? strerror(sg0e) : "ok", n);
    for (int i = 0; i < n; ++i) printf(" %d", gl[i]);
    printf("\nbefore receive: priority %d\n", prio());
    printf("ADDR %d %d\n", getpid(), chid);
    uint64_t ns = 10000000000ULL; TimerTimeout(CLOCK_MONOTONIC, _NTO_TIMEOUT_RECEIVE, nullptr, &ns, nullptr);
    char b[8]; int rcv = MsgReceive(chid, b, sizeof b, nullptr);
    if (rcv == -1) { printf("receive: %s\n", strerror(errno)); return 1; }
    printf("while serving the priority-40 client: priority %d\n", prio());
    MsgReply(rcv, 0, b, 2);
    return 0;
}
