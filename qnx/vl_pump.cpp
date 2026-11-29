// vl-pump: simulated infusion pump as a resource manager.
//   echo 120 4 > /dev/pump0   set the fluid rate in mL/min (clamped to the pump's hardware limit) and, optionally,
//                             the second channel: norepinephrine in ug/min (syringe channel, 0-100)
//   cat /dev/pump0            "<rate> writer=<pid> alarm=<none|silence> pid=<pump pid> pressor=<ug/min> ... air=0|1 occlusion=0|1 vent_stale=<s>"
//                             (vent_stale: seconds since the ventilator settings were last sent, 0 before any)
// It holds its last rate, but like a real pump it stops and raises an alarm when its commander goes
// silent for kSilence seconds (a dead or stuck guardian must not leave fluid running).
// Bedside channels (core/bedside.hpp), after the two rates: "vent=FiO2,PEEP,tidal,rate pca=basal,boluses[,bolus ug] sedhold=0|1".
// Each is kept until it is sent again. On silence the fluid, pressor and PCA stop (fail-safe) and the sedative is held;
// the ventilator keeps its last settings (fail-operational: a ventilator must not stop because its commander did).
// Only the guardian should write it; the security policy enforces that (policy/vitalloop.pol).
//   echo hang > /dev/pump0    test bench only (pump-hang fault): the firmware stops answering for good. Clients time
//                             out (TimerTimeout), the kernel's server-monitor sees the pump ignore the unblock and
//                             kills it, SLM restarts it.
// Line sensors, as on a real pump (hazards H23, H24; core/pump_line.hpp): an air-in-line detector and a downstream
// pressure sensor on the fluid channel, reported as air= and occlusion=. On air the pump stops itself (its own
// interlock: rate 0, and it will not run while air is detected); on an occlusion it holds its rate but delivers
// nothing until the line opens (the bench gives the patient no fluid while occlusion=1). The guardian alarms on both.
//   echo sensor air=1 occlusion=0 > /dev/pump0   test bench only (air-in-line / occlusion faults): what the sensors
//                             detect. Not a command: the writer and the silence timer are left alone.
// Host link (test bench; scripts/run-qemu.sh VL_SER2, qnx/vl_hostlink.cpp, tests/host_timed_faults.py): on every change
// of the fluid rate, of the pump's own stop (silence alarm or air interlock) or of its commander (a new writer pid: a
// restarted guardian), one line "<seq> <rate> <stop> <gen>\n" goes out on /dev/ser2, so the host times a fault's reaction
// on its own clock. gen counts commander changes (mod 10); seq starts at 1 in each pump process (a restart shows as seq 1
// with gen 0). A line is at most 16 bytes, the UART's transmit FIFO (the driver runs with -T16), so the driver can hand it to
// the UART in one go. Written O_NONBLOCK under a kernel timeout: a full buffer or a stuck serial driver drops the line (the host
// sees the gap in seq), never stalls the pump. The default bed only.
#include <time.h>
#include <unistd.h>

#include "../core/vitalloop.hpp"
#include "common.hpp"

using namespace vl::qnx;

constexpr double kSilence = 2.0;  // seconds of wall time without a command

static double rate = 0, pressor = 0, last_write = 0, vent_write = 0;  // vent_write: when vent= last arrived
static bool vent_held = false;  // logged once per silence: the ventilator runs on its last settings
static std::string vent = "none", pca = "0.000,0", sedrate = "none";  // sedrate: the midazolam rate the guardian allows (ug/min)
// The operating room (bed=or): propofol and vasopressin, ug/min. On the guardian's silence propofol keeps running (stopping
// a general anesthetic mid-surgery risks awareness, as for the ventilated patient's sedative); vasopressin stops with the
// other pressor.
static std::string propofol = "0", vaso = "0";
static int sedhold = 0;
static pid_t writer = 0;
static bool alarmed = false;
static bool air = false, occlusion = false;  // line sensors (set by the bench)
static iofunc_attr_t attr;
static int hostlink = -1;  // /dev/ser2, write-only and non-blocking; -1: no host link

static double now() { timespec ts; clock_gettime(CLOCK_MONOTONIC, &ts); return ts.tv_sec + ts.tv_nsec * 1e-9; }

// The host link's actuator line (see the top), when something it shows has changed.
static void report() {
    static unsigned seq = 0, gen = 0;
    static pid_t last_writer = 0;
    static char last[16] = "";
    if (hostlink == -1) return;
    if (writer != last_writer) { last_writer = writer; gen = (gen + 1) % 10; }
    char state[16];
    std::snprintf(state, sizeof state, "%.1f %d %u", rate, int(alarmed || air), gen);
    if (seq > 0 && std::strcmp(state, last) == 0) return;
    std::memcpy(last, state, sizeof last);
    seq = seq % 99999 + 1;
    char b[24];
    const int n = std::snprintf(b, sizeof b, "%u %s\n", seq, state);  // "99999 250.0 1 9\n": 16 bytes at most
    timeout_next(2000000);  // 2 ms for the message to the serial driver; a full buffer answers EAGAIN at once
    if (write(hostlink, b, size_t(n)) < 0 && errno != EAGAIN && errno != ETIMEDOUT) {
        std::fprintf(stderr, "vl-pump: host link: %s; closed\n", strerror(errno));
        close(hostlink);
        hostlink = -1;
    }
}

static int io_read(resmgr_context_t* ctp, io_read_t* msg, iofunc_ocb_t* ocb) {
    int st = iofunc_read_verify(ctp, msg, ocb, nullptr);
    if (st != EOK) return st;
    char b[256];
    std::snprintf(b, sizeof b, "%.3f writer=%d alarm=%s pid=%d pressor=%.3f vent=%s pca=%s sedhold=%d sedrate=%s propofol=%s vaso=%s air=%d occlusion=%d vent_stale=%.1f\n", rate,
                  int(writer), alarmed ? "silence" : "none", int(getpid()), pressor, vent.c_str(), pca.c_str(), sedhold, sedrate.c_str(), propofol.c_str(), vaso.c_str(), int(air),
                  int(occlusion), vent == "none" ? 0.0 : now() - vent_write);
    return reply_text(ctp, msg, ocb, b);
}

static int io_write(resmgr_context_t* ctp, io_write_t* msg, iofunc_ocb_t* ocb) {
    int st = iofunc_write_verify(ctp, msg, ocb, nullptr);
    if (st != EOK) return st;
    std::string s;
    if ((st = write_text(ctp, msg, s)) != EOK) return st;
    if (s.rfind("hang", 0) == 0) {  // simulated firmware hang: never reply, never serve the silence timer again
        std::fprintf(stderr, "vl-pump: firmware hang (bench fault), pid %d\n", int(getpid()));
        for (;;) pause();
    }
    int a, o;
    if (std::sscanf(s.c_str(), "sensor air=%d occlusion=%d", &a, &o) == 2) {  // bench: what the line sensors detect
        if (bool(a) != air || bool(o) != occlusion)
            std::fprintf(stderr, "vl-pump: line sensors: air=%d occlusion=%d%s\n", a != 0, o != 0, a && !air && rate > 0 ? ", stopping" : "");
        air = a != 0;
        occlusion = o != 0;
        if (air) rate = 0;  // the pump's own interlock
        report();
        return EOK;
    }
    char* end;
    double r = std::strtod(s.c_str(), &end);
    if (end == s.c_str() || !std::isfinite(r)) return EINVAL;  // reject the command, keep the current rate
    rate = air ? 0 : std::clamp(r, 0.0, vl::kPumpMax);  // no fluid while air is detected, whoever asks
    double ne = std::strtod(end, &end);  // optional second channel; absent or invalid: 0
    pressor = std::isfinite(ne) ? std::clamp(ne, 0.0, 100.0) : 0;
    auto tok = [&](const char* key) {  // "key=value" up to the next space, or "" when absent
        size_t at = s.find(key);
        if (at == std::string::npos) return std::string();
        at += std::strlen(key);
        return s.substr(at, s.find_first_of(" \n", at) - at);
    };
    if (auto v = tok("vent="); !v.empty() && v.size() < 40) {
        if (vent_held) std::fprintf(stderr, "vl-pump: ventilator settings updated again after %.1f s on held settings\n", now() - vent_write);
        vent = v;
        vent_write = now();
        vent_held = false;
    }
    if (auto v = tok("pca="); !v.empty() && v.size() < 40) pca = v;
    if (auto v = tok("sedhold="); !v.empty()) sedhold = v == "1";
    if (auto v = tok("sedrate="); !v.empty() && v.size() < 16) sedrate = v;
    if (auto v = tok("propofol="); !v.empty() && v.size() < 16) propofol = v;
    if (auto v = tok("vaso="); !v.empty() && v.size() < 16) vaso = v;
    writer = ctp->info.pid;
    last_write = now();
    alarmed = false;
    report();
    return EOK;
}

static int on_check(message_context_t*, int, unsigned, void*) {
    if (vent != "none" && !vent_held && now() - vent_write > kSilence) {  // fail-operational: keep them, say so
        std::fprintf(stderr, "vl-pump: no ventilator update for %.1f s, holding the last settings (vent=%s)\n", kSilence, vent.c_str());
        vent_held = true;
    }
    // anything still flowing: fluid, pressor, a PCA basal, or a sedative for a patient breathing alone (the ward bed,
    // where the guardian holds fluid and pressor at 0 but the PCA basal runs)
    bool flowing = rate > 0 || pressor > 0 || std::atof(pca.c_str()) > 0 || std::atof(vaso.c_str()) > 0 ||
                   (vent == "none" && !sedhold && sedrate != "none" && std::atof(sedrate.c_str()) > 0);
    if (flowing && now() - last_write > kSilence) {
        std::fprintf(stderr, "vl-pump: no command for %.1f s, stopping (was %.1f mL/min)\n", kSilence, rate);
        rate = pressor = 0;
        vaso = "0";  // propofol is kept (see above)
        if (std::atof(propofol.c_str()) > 0) std::fprintf(stderr, "vl-pump: anesthetic kept running (propofol=%s ug/min)\n", propofol.c_str());
        size_t comma = pca.find(',');
        pca = "0.000" + (comma == std::string::npos ? std::string(",0") : pca.substr(comma));  // basal off, bolus count kept
        // the sedative: a ventilated patient keeps it (stopping it risks awareness and self-extubation, and the
        // ventilator holds its settings, fail-operational); a patient breathing alone has it held
        if (vent != "none") std::fprintf(stderr, "vl-pump: ventilated patient: sedation kept running (sedhold=%d sedrate=%s)\n", sedhold, sedrate.c_str());
        else sedhold = 1;
        alarmed = true;
        report();
    }
    return 0;
}

int main() {
    pin_cpu();
    set_prio(kPrioPump, true);
    // Fixed priority: the pump serves the guardian (40), the bench (50) and its own 250 ms pulse at its own 45, also
    // after its drop to uid 1007 (with inheritance, -P39 capped it at 38 while serving). The flat twin keeps inheritance.
    Server srv(!std::getenv("VL_FLAT_PRIO"));
    srv.iofuncs.read = io_read;
    srv.iofuncs.write = io_write;
    // 0600, owner root (attached before the uid drop): its clients are root (the guardian, the bench's patient), and
    // DAC now backs the policy. Under the policy a non-root opener is still refused by secpol first (EPERM, at connect).
    srv.attach(kPump, &attr, 0600);

    // Silence watchdog: a 250 ms periodic timer pulse on the pump's own channel.
    int code = pulse_attach(srv.dpp, MSG_FLAG_ALLOC_PULSE, 0, on_check, nullptr);
    int coid = message_connect(srv.dpp, MSG_FLAG_SIDE_CHANNEL);
    sigevent ev;
    SIGEV_PULSE_INIT(&ev, coid, std::getenv("VL_FLAT_PRIO") ? SIGEV_PULSE_PRIO_INHERIT : kPrioPump, code, 0);
    timer_t timer;
    itimerspec its{};
    its.it_value.tv_nsec = its.it_interval.tv_nsec = 250000000;
    if (code == -1 || coid == -1 || timer_create(CLOCK_MONOTONIC, &ev, &timer) == -1 || timer_settime(timer, 0, &its, nullptr) == -1) {
        perror("timer");
        return 1;
    }
    // The host link (see the top), opened as root before the drop. Missing, or refused (no vl_ser2_t channel in the
    // policy): the pump runs without it. ICU mode's bed 2 (VL_NS) never opens it: one serial port, one pump on it.
    if (bed().empty() && (hostlink = open("/dev/ser2", O_WRONLY | O_NONBLOCK)) == -1)
        std::fprintf(stderr, "vl-pump: no host link (/dev/ser2: %s)\n", strerror(errno));
    report();  // this pump process's first line: seq 1
    // With VL_UID set, give up root once the device is attached, the priority set and the timer armed: a compromised
    // pump then holds no root abilities. server-monitor needs `signal` and `xprocess_query` for this uid to kill it.
    if (const char* uid = std::getenv("VL_UID")) {
        uid_t u = uid_t(std::atoi(uid));
        { gid_t g = gid_t(u); if (setgroups(1, &g) == -1) std::perror("setgroups (refused by the policy; supplementary groups kept)"); }
        // best effort: the secpol setgid ability governs setgroups() too, and granting gid 0 to clear root's groups would widen it
        if (setgid(u) == -1 || setuid(u) == -1)  // root's supplementary group 0 can remain (README, Honest limits)
            { perror("drop privileges"); return 1; }  // fail closed
    }
    srv.run();
}
