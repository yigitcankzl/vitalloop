// vl-hostlink: the bench's fault-injection line from the host over the second serial port (COM2, /dev/ser2).
// The host (tests/host_timed_faults.py, through the QEMU socket of scripts/run-qemu.sh VL_SER2=<path>) writes one
// injection per line, "fault NAME" as the bench channel /dev/patient takes it; this process forwards each such line to
// /dev/patient. With vl-pump writing a short line to /dev/ser2 on every change of its rate, stop or commander, the host
// times a fault's reaction on its own clock: from its write to the first actuator line after it. Neither io-sock nor
// the dashboard's HTTP server is in that path, and nothing in it depends on the guest's clock.
// Only "fault NAME" lines are forwarded (no reset, speed or scenario change over the cable), at most kMaxPerSecond a
// second: this runs at the pump's priority (45), so a flood on the port must not turn into a flood on the bench.
// /dev/ser2 belongs to its own devc-ser8250 (type vl_ser2_t, scripts/build-image.sh). Without it (an image built before
// the host link, or an aarch64 image) this process says so once and idles: nothing else depends on it.
#include <termios.h>

#include <cctype>

#include "common.hpp"

using namespace vl::qnx;

constexpr const char* kHostLink = "/dev/ser2";
constexpr int kMaxPerSecond = 10;

static double now() { timespec ts; clock_gettime(CLOCK_MONOTONIC, &ts); return ts.tv_sec + ts.tv_nsec * 1e-9; }

// "fault NAME", NAME of letters, digits, '-', '_' and '=' (the bench's fault names), nothing else on the line
static bool injection(const std::string& s) {
    if (s.rfind("fault ", 0) != 0 || s.size() <= 6 || s.size() > 70) return false;
    for (size_t i = 6; i < s.size(); ++i)
        if (!std::isalnum(static_cast<unsigned char>(s[i])) && !std::strchr("-_=", s[i])) return false;
    return true;
}

int main() {
    pin_cpu();
    set_prio(kPrioPump, false);  // test equipment, like the bench: the same priority with VL_FLAT_PRIO
    if (!bed().empty()) {  // one serial port: the default bed only (ICU mode's bed 2 has no host link)
        std::fprintf(stderr, "vl-hostlink: bed %s has no host link; idle\n", bed().c_str());
        for (;;) pause();
    }
    int ser = open(kHostLink, O_RDONLY);
    if (ser == -1) {
        std::fprintf(stderr, "vl-hostlink: no host link (%s: %s); idle\n", kHostLink, strerror(errno));
        for (;;) pause();
    }
    termios tio;  // raw, no echo: an echoed injection would reach the host as if it were an actuator line
    if (tcgetattr(ser, &tio) == 0) {
        tio.c_lflag &= ~(ICANON | ECHO | ECHOE | ECHOK | ECHONL | ISIG | IEXTEN);
        tio.c_iflag &= ~(ICRNL | INLCR | IGNCR | IXON | IXOFF);
        tio.c_cc[VMIN] = 1;
        tio.c_cc[VTIME] = 0;
        if (tcsetattr(ser, TCSANOW, &tio) == -1) std::perror("vl-hostlink: tcsetattr");
    }
    int pctl = open_or_die(kPatientCtl, O_WRONLY);  // root-only (0600): opened before the uid drop
    if (const char* uid = std::getenv("VL_UID")) {  // as vl-pump: give up root once the devices are open; fail closed
        uid_t u = uid_t(std::atoi(uid));
        { gid_t g = gid_t(u); if (setgroups(1, &g) == -1) std::perror("setgroups (refused by the policy; supplementary groups kept)"); }
        if (setgid(u) == -1 || setuid(u) == -1) { std::perror("vl-hostlink: drop privileges"); return 1; }
    }
    std::fprintf(stderr, "vl-hostlink: forwarding fault injections from %s to %s\n", kHostLink, kPatientCtl);
    std::string line;
    double window = now();
    int sent = 0, dropped = 0;
    char buf[128];
    for (;;) {
        ssize_t n = read(ser, buf, sizeof buf);
        if (n < 0 && errno == EINTR) continue;
        if (n <= 0) { std::fprintf(stderr, "vl-hostlink: read %s: %s\n", kHostLink, n < 0 ? strerror(errno) : "end of file"); return 1; }
        for (ssize_t i = 0; i < n; ++i) {
            char c = buf[i];
            if (c != '\n' && c != '\r') { if (line.size() < 128) line += c; continue; }
            if (line.empty()) continue;
            std::string l;
            l.swap(line);
            if (!injection(l)) {
                std::fprintf(stderr, "vl-hostlink: ignored a line that is not \"fault NAME\" (%zu bytes)\n", l.size());
                continue;
            }
            const double t = now();
            if (t - window >= 1.0) { window = t; sent = 0; }
            if (sent >= kMaxPerSecond) { ++dropped; continue; }
            ++sent;
            if (write(pctl, l.data(), l.size()) < 0) {  // the bench restarted: SLM restarts this process, which reopens it as root
                std::fprintf(stderr, "vl-hostlink: %s: %s\n", kPatientCtl, strerror(errno));
                return 1;
            }
            std::fprintf(stderr, "vl-hostlink: %s at %.6f s (monotonic), %d dropped over the rate cap before\n", l.c_str(), t, dropped);
            dropped = 0;
        }
    }
}
