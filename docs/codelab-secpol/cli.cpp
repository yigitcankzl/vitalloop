// cli: reads /dev/codelab as root, drops root, then reads it again.
// usage: cli [-u uid] [-k] [-t name]     (default uid 2002)
//          -k       keep the descriptor opened as root and reread it, instead of reopening after the drop
//          -t name  before dropping, switch type with secpol_transition_type(NULL, name, 0) (derive_type)
//        cli -s pid                     (step 5) as root: read pid's CPU time, then send it SIGTERM
#include <errno.h>
#include <fcntl.h>
#include <grp.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>
#include <secpol/secpol.h>

static int open_dev(const char* who) {
    int fd = open("/dev/codelab", O_RDONLY);
    if (fd == -1) printf("cli %s: open /dev/codelab: %s\n", who, strerror(errno));
    return fd;
}

static int show(const char* who, int fd) {
    char buf[128];
    ssize_t n = lseek(fd, 0, SEEK_SET) == -1 ? -1 : read(fd, buf, sizeof buf - 1);
    if (n < 0) { printf("cli %s: read: %s\n", who, strerror(errno)); return 1; }
    buf[n] = 0;
    printf("cli %s: %s", who, buf);
    return 0;
}

// Step 5: look into and signal a process of another uid (xprocess_query and signal).
static int stop(pid_t pid) {
    clockid_t clk;
    timespec ts;
    int e = clock_getcpuclockid(pid, &clk);
    if (e) printf("cli: clock_getcpuclockid(%d): %s\n", int(pid), strerror(e));
    else if (clock_gettime(clk, &ts) == -1) printf("cli: CPU time of %d: %s\n", int(pid), strerror(errno));
    else printf("cli: CPU time of %d: %ld.%09ld s\n", int(pid), long(ts.tv_sec), long(ts.tv_nsec));
    if (kill(pid, SIGTERM) == -1) { printf("cli: kill(%d, SIGTERM): %s\n", int(pid), strerror(errno)); return 1; }
    printf("cli: sent SIGTERM to %d\n", int(pid));
    return 0;
}

int main(int argc, char** argv) {
    setvbuf(stdout, nullptr, _IOLBF, 0);
    int uid = 2002, keep = 0, c;
    const char* tname = nullptr;
    while ((c = getopt(argc, argv, "u:kt:s:")) != -1) {
        if (c == 'u') uid = atoi(optarg);
        else if (c == 'k') keep = 1;
        else if (c == 't') tname = optarg;
        else if (c == 's') return stop(pid_t(atoi(optarg)));
        else { fprintf(stderr, "usage: cli [-u uid] [-k] [-t name] | cli -s pid\n"); return 2; }
    }

    int fd = open_dev("as root");
    if (fd == -1 || show("as root", fd)) return 1;
    if (!keep) { close(fd); fd = -1; }

    if (tname) {
        if (secpol_transition_type(nullptr, tname, 0) == -1)
            printf("cli: secpol_transition_type(%s): %s\n", tname, strerror(errno));
        else {
            const char* name = secpol_get_type_name(nullptr, secpol_type_id());
            printf("cli: now type %s\n", name ? name : "?");
        }
    }

    if (setgroups(0, nullptr) == -1) printf("cli: setgroups: %s (supplementary groups kept)\n", strerror(errno));
    if (setgid(gid_t(uid)) == -1 || setuid(uid_t(uid)) == -1) {
        printf("cli: drop to uid %d: %s\n", uid, strerror(errno));
        return 1;
    }
    printf("cli: dropped to uid %d\n", int(getuid()));

    char who[32];
    snprintf(who, sizeof who, "as uid %d", uid);
    if (fd == -1 && (fd = open_dev(who)) == -1) return 1;
    return show(who, fd);
}
