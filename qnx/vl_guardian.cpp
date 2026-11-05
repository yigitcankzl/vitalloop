// vl-guardian: the only process allowed to drive the pump. Simplex arbitration between controllers.
//   /dev/infusion/primary    primary controller writes "<frame t> <rate mL/min> [note]" once per frame
//   /dev/infusion/fallback   fallback controller, same format
//   /dev/infusion/ctl        write "guard on|off", "treat on|off"
//   /dev/infusion/status     read one status line
// For every new frame on /dev/vitals it judges the primary's command for the previous frame
// (vl::Guardian: finite, in range, deadline, plausibility), picks primary or fallback, bounds the
// rate and writes it to /dev/pump0. QNX-specific recovery on top:
//  - when the primary's connection closes (the process died) the switch happens on the next frame,
//    without waiting for the deadline;
//  - a primary that stays silent for kHangCycles frames is hung: the guardian SIGKILLs it and SLM
//    restarts it.
#include <signal.h>

#include <cmath>
#include <mutex>
#include <thread>

#include "../core/vitalloop.hpp"
#include "common.hpp"

using namespace vl;
using namespace vl::qnx;

constexpr int kHangCycles = 5;

static iofunc_attr_t a_primary, a_fallback, a_ctl, a_status;
static std::mutex mu;  // guards everything below (dispatch thread + vitals thread)
static Guardian g;
static bool guarded = true, treat = true, primary_lost = false;
struct Cmd { double seq = -1, rate = 0; std::string note; };
static Cmd primary, fallback;
static pid_t primary_pid = 0;
static iofunc_ocb_t* primary_ocb = nullptr;
static double pump = 0, last_t = -1, event_t = -1;
static std::string status, event;

static int io_write(resmgr_context_t* ctp, io_write_t* msg, iofunc_ocb_t* ocb) {
    int st = iofunc_write_verify(ctp, msg, ocb, nullptr);
    if (st != EOK) return st;
    std::string s = write_text(ctp, msg);
    std::lock_guard<std::mutex> lk(mu);
    if (ocb->attr == &a_primary || ocb->attr == &a_fallback) {
        Cmd c;
        char* end;
        c.seq = std::strtod(s.c_str(), &end);
        c.rate = std::strtod(end, &end);  // "nan" parses to NaN on purpose
        while (*end == ' ') ++end;
        c.note.assign(end, std::strcspn(end, "\n"));
        if (ocb->attr == &a_primary) {
            primary = c;
            primary_pid = ctp->info.pid;
            primary_ocb = ocb;
            primary_lost = false;
        } else {
            fallback = c;
        }
    } else if (ocb->attr == &a_ctl) {
        char what[16], val[16];
        if (std::sscanf(s.c_str(), "%15s %15s", what, val) != 2) return EINVAL;
        bool on = std::strcmp(val, "on") == 0;
        if (!std::strcmp(what, "guard")) guarded = on;
        else if (!std::strcmp(what, "treat")) treat = on;
        else return EINVAL;
    } else {
        return EBADF;
    }
    return EOK;
}

static int io_read(resmgr_context_t* ctp, io_read_t* msg, iofunc_ocb_t* ocb) {
    int st = iofunc_read_verify(ctp, msg, ocb, nullptr);
    if (st != EOK) return st;
    if (ocb->attr != &a_status) return EBADF;
    std::string s;
    { std::lock_guard<std::mutex> lk(mu); s = status; }
    return reply_text(ctp, msg, ocb, s);
}

static int io_close_ocb(resmgr_context_t* ctp, void* reserved, iofunc_ocb_t* ocb) {
    {
        std::lock_guard<std::mutex> lk(mu);
        if (ocb == primary_ocb) { primary_lost = true; primary_ocb = nullptr; primary_pid = 0; }
    }
    return iofunc_close_ocb_default(ctp, reserved, ocb);
}

static void note(double t, const std::string& e) {
    event = event.empty() || event_t != t ? e : event + " · " + e;
    event_t = t;
}

// One arbitration per frame. Runs in its own thread, blocked on /dev/vitals between frames.
static void judge_frames() {
    int vf = open_or_die(kVitals, O_RDONLY);
    int pf = open_or_die(kPump, O_WRONLY);
    char buf[1024];
    for (;;) {
        ssize_t n = read(vf, buf, sizeof buf - 1);
        if (n <= 0) { usleep(100000); continue; }
        std::string line(buf, size_t(n));
        double t = num(line, "t");
        Vitals v{num(line, "map"), num(line, "hr"), num(line, "spo2"), num(line, "hb")};

        std::lock_guard<std::mutex> lk(mu);
        if (t < last_t) {  // scenario reset
            g = Guardian{};
            primary = fallback = Cmd{};
            pump = 0;
        }
        last_t = t;
        if (t == 0) continue;  // nothing to judge yet

        auto fresh = [t](const Cmd& c) { return c.seq >= t - 1 && c.seq <= t; };  // stale after a reset otherwise
        bool got = !primary_lost && fresh(primary);  // a command computed on the previous frame
        bool was_primary = g.active == Source::Primary;
        if (primary_lost && was_primary) g.missed = g.deadline_cycles;  // dead process: no need to wait
        double uf = fresh(fallback) ? fallback.rate : g.last_u;

        if (!treat) {
            pump = 0;
        } else if (guarded) {
            pump = g.arbitrate(got, primary.rate, uf, v, 1.0);
            if (!g.event.empty()) {
                if (primary_lost && was_primary) g.event = "fallback engaged: primary process died (connection closed)";
                note(t, g.event);
            }
        } else if (got) {  // unguarded: the pump takes whatever the primary sends
            pump = std::isfinite(primary.rate) ? std::clamp(primary.rate, 0.0, kPumpMax) : 0;
        }

        static std::string last_note;  // report each distinct note from the primary once
        if (got && primary.note != last_note) {
            if (!primary.note.empty()) note(t, "primary: " + primary.note);
            last_note = primary.note;
        }

        if (guarded && g.missed >= kHangCycles && primary_pid > 0) {
            if (kill(primary_pid, SIGKILL) == 0) note(t, "watchdog: hung primary killed (pid " + std::to_string(primary_pid) + ")");
            primary_pid = 0;
        }

        char b[64];
        int len = std::snprintf(b, sizeof b, "%.3f\n", pump);
        if (pwrite(pf, b, size_t(len), 0) < 0) perror("pump");

        char s[512];
        std::snprintf(s, sizeof s, "t=%.0f active=%s guarded=%d treat=%d pump=%.1f infused=%.0f missed=%d event_t=%.0f event=%s\n",
                      t, g.active == Source::Primary ? "primary" : "fallback", guarded, treat, pump, g.infused,
                      g.missed, event_t, event.c_str());
        status = s;
    }
}

int main() {
    Server srv;
    srv.iofuncs.read = io_read;
    srv.iofuncs.write = io_write;
    srv.iofuncs.close_ocb = io_close_ocb;
    srv.attach("/dev/infusion/primary", &a_primary, 0222);
    srv.attach("/dev/infusion/fallback", &a_fallback, 0222);
    srv.attach("/dev/infusion/ctl", &a_ctl, 0222);
    srv.attach("/dev/infusion/status", &a_status, 0444);
    status = "t=0 active=primary guarded=1 treat=1 pump=0 infused=0 missed=0 event_t=-1 event=\n";
    std::thread(judge_frames).detach();
    srv.run();
}
