// vl-guardian: the only controller-side path to the pump. Simplex arbitration between controllers.
//   /dev/infusion/primary    the primary controller writes "<frame t> <rate mL/min> [note]" once per frame
//   /dev/infusion/fallback   the fallback controller, same format
//   /dev/infusion/status     read one status line
//   /dev/infusion/ctl        operator only: "guard on|off", "treat on|off". Served on a separate channel so
//                            the security policy can give it its own type (controllers cannot reach it).
// For every new frame on /dev/vitals it judges the primary's command for the previous frame
// (vl::Guardian: finite, in range, deadline, plausibility), picks primary or fallback, bounds the
// rate and writes it to /dev/pump0. QNX-specific recovery on top:
//  - when the primary's connection closes (the process died) the switch happens on the next frame,
//    without waiting for the deadline;
//  - a primary that stays silent for kHangCycles frames and at least kHangWall seconds of wall time is
//    hung: the guardian SIGKILLs it and SLM restarts it;
//  - the read of each frame carries a kernel timeout (TimerTimeout): if vitals stop arriving the guardian
//    keeps the pump at its last rate for kVitalsGrace seconds, then stops it, instead of blocking forever;
//  - the arterial line is plausibility-checked (vl::SensorCheck): artifacts are rejected and a reading that
//    disagrees with the independent cuff puts the guardian in cuff-guided safe mode;
//  - it runs at SCHED_FIFO kPrioGuardian, above every controller, so a runaway controller cannot starve it.
#include <signal.h>
#include <time.h>

#include <cmath>
#include <mutex>
#include <thread>

#include "../core/vitalloop.hpp"
#include "common.hpp"

using namespace vl;
using namespace vl::qnx;

constexpr int kHangCycles = 5;
constexpr double kHangWall = 1.0;
constexpr double kVitalsTimeout = 1.0;  // s of wall time per read
constexpr double kVitalsGrace = 5.0;    // s of wall time without vitals before the pump is stopped

static iofunc_attr_t a_primary, a_fallback, a_ctl, a_status;
static std::mutex mu;  // guards everything below (two dispatch threads + the vitals thread)
static Guardian g;
static SensorCheck sens;
static double last_nibp_t = -1;
static bool guarded = true, treat = true, primary_lost = false;
struct Cmd { double seq = -1, rate = 0; std::string note; };
static Cmd primary, fallback;
static pid_t primary_pid = 0, fallback_pid = 0, last_primary_pid = 0;
static int primary_starts = 0, kills = 0, refusals = 0;  // since the last scenario reset
static iofunc_ocb_t *primary_ocb = nullptr, *fallback_ocb = nullptr;
static double pump = 0, last_t = -1, event_t = -1, primary_wall = 0;
static std::string status, event, last_note;

static double now() { timespec ts; clock_gettime(CLOCK_MONOTONIC, &ts); return ts.tv_sec + ts.tv_nsec * 1e-9; }

static int io_write(resmgr_context_t* ctp, io_write_t* msg, iofunc_ocb_t* ocb) {
    int st = iofunc_write_verify(ctp, msg, ocb, nullptr);
    if (st != EOK) return st;
    std::string s;
    if ((st = write_text(ctp, msg, s)) != EOK) return st;
    std::lock_guard<std::mutex> lk(mu);
    if (ocb->attr == &a_primary || ocb->attr == &a_fallback) {
        bool is_primary = ocb->attr == &a_primary;
        iofunc_ocb_t*& owner = is_primary ? primary_ocb : fallback_ocb;
        if (owner && owner != ocb) return EBUSY;  // one controller per role; nobody else can take it over
        Cmd c;
        char* end;
        c.seq = std::strtod(s.c_str(), &end);
        if (end == s.c_str()) return EINVAL;
        c.rate = std::strtod(end, &end);  // "nan" parses to NaN on purpose: the guardian judges it
        while (*end == ' ') ++end;
        c.note.assign(end, std::strcspn(end, "\n"));
        owner = ocb;
        if (is_primary) {
            primary = c;
            if (ctp->info.pid != last_primary_pid) { ++primary_starts; last_primary_pid = ctp->info.pid; }
            primary_pid = ctp->info.pid;
            primary_lost = false;
            primary_wall = now();
        } else {
            fallback = c;
            fallback_pid = ctp->info.pid;
        }
    } else if (ocb->attr == &a_ctl) {
        char what[16], val[16];
        if (std::sscanf(s.c_str(), "%15s %15s", what, val) != 2) return EINVAL;
        bool on = std::strcmp(val, "on") == 0;
        if (!on && std::strcmp(val, "off")) return EINVAL;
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
        if (ocb == fallback_ocb) fallback_ocb = nullptr;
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
    double lost_since = 0;
    bool run_over = true;
    for (;;) {
        uint64_t timeout = uint64_t(kVitalsTimeout * 1e9);
        TimerTimeout(CLOCK_MONOTONIC, _NTO_TIMEOUT_SEND | _NTO_TIMEOUT_REPLY, nullptr, &timeout, nullptr);
        ssize_t n = read(vf, buf, sizeof buf - 1);
        if (n < 0 && (errno == ETIMEDOUT || errno == EINTR) && !run_over) {  // vitals overdue
            char out[64];
            int len;
            {
                std::lock_guard<std::mutex> lk(mu);
                if (lost_since == 0) { lost_since = now(); note(last_t, "vitals lost: holding the pump at its last rate"); }
                else if (pump > 0 && now() - lost_since >= kVitalsGrace) { pump = g.last_u = 0; note(last_t, "vitals lost for 5 s: pump stopped"); }
                len = std::snprintf(out, sizeof out, "%.3f\n", pump);  // keeps the pump's own silence alarm quiet
            }
            if (pwrite(pf, out, size_t(len), 0) < 0) perror("pump");
            continue;
        }
        if (n < 0 && (errno == ETIMEDOUT || errno == EINTR)) continue;  // run over: nothing is due
        if (n <= 0) {  // the patient process went away: reconnect (SLM restarts it); the pump stops on its own
            close(vf);
            vf = open_or_die(kVitals, O_RDONLY);
            continue;
        }
        lost_since = 0;
        std::string line(buf, size_t(n));
        double t = num(line, "t");
        if (!std::isfinite(t)) continue;  // malformed frame: judge nothing
        run_over = num(line, "end") == 1;
        Vitals v{num(line, "map"), num(line, "hr"), num(line, "spo2"), num(line, "hb")};

        char out[64];
        int len;
        {
            std::lock_guard<std::mutex> lk(mu);
            if (t < last_t) {  // scenario reset: forget everything about the previous run
                g = Guardian{};
                sens = SensorCheck{};
                last_nibp_t = -1;
                primary = fallback = Cmd{};
                pump = 0;
                event.clear();
                event_t = -1;
                last_note.clear();
                primary_starts = primary_pid ? 1 : 0;
                kills = refusals = 0;
            }
            last_t = t;
            if (t <= 2) continue;  // start-up grace: controllers are still reading their first frames

            // The close of a dead primary's connection is served at the closing thread's (low) priority, so on a
            // busy CPU it can arrive after this frame; ask the kernel directly whether the process still exists.
            if (!primary_lost && primary_pid > 0 && kill(primary_pid, 0) == -1 && errno == ESRCH) {
                primary_lost = true;
                primary_pid = 0;
                primary_ocb = nullptr;  // the restarted primary must be able to take the slot
            }
            auto fresh = [t](const Cmd& c) { return c.seq >= t - 1 && c.seq <= t; };  // stale after a reset otherwise
            bool got = !primary_lost && fresh(primary);  // a command computed on the previous frame
            bool was_primary = g.active == Source::Primary;
            if (primary_lost && was_primary) g.missed = g.deadline_cycles;  // dead process: no need to wait
            double uf = fresh(fallback) ? fallback.rate : g.last_u;

            double nibp = num(line, "nibp"), nibp_t = num(line, "nibp_t");
            bool nibp_new = std::isfinite(nibp_t) && nibp_t != last_nibp_t;
            if (nibp_new) last_nibp_t = nibp_t;
            if (!treat) {
                pump = 0;
            } else if (guarded) {
                bool aline_ok = sens.update(v.map, nibp, nibp_new);
                if (!sens.event.empty()) note(t, sens.event);
                uf = g.judge(got, primary.rate, uf, v);  // deadline, watchdog counting and switching run in every mode
                if (!g.event.empty()) {
                    if (primary_lost && was_primary) g.event = "fallback engaged: primary process died (connection closed)";
                    note(t, g.event);
                }
                if (aline_ok) {
                    pump = g.bound(g.choose(got, primary.rate, uf), v, 1.0);
                } else {  // safe mode: hold through an artifact, run on the cuff while the a-line is distrusted
                    Vitals vc = v;
                    vc.map = sens.cuff;
                    pump = g.bound(sens.distrust ? FallbackController{}.command(vc) : g.last_u, vc, 1.0);
                }
            } else if (got) {  // unguarded: the pump takes whatever the primary sends
                pump = std::isfinite(primary.rate) ? std::clamp(primary.rate, 0.0, kPumpMax) : 0;
            }

            if (got && primary.note != last_note) {  // report (and count) each distinct note from the primary once
                if (!primary.note.empty()) note(t, "primary: " + primary.note);
                for (size_t at = 0; (at = primary.note.find("refused", at)) != std::string::npos; ++at) ++refusals;
                last_note = primary.note;
            }

            if (guarded && g.missed >= kHangCycles && primary_pid > 0 && now() - primary_wall >= kHangWall) {
                if (kill(primary_pid, SIGKILL) == 0) {
                    ++kills;
                    note(t, "watchdog: hung primary killed (pid " + std::to_string(primary_pid) + ")");
                } else {
                    note(t, std::string("watchdog: kill of hung primary failed (") + strerror(errno) + ")");
                }
                primary_pid = 0;
                primary_ocb = nullptr;
            }

            char s[768];
            std::snprintf(s, sizeof s,
                          "t=%.0f active=%s guarded=%d treat=%d pump=%.1f infused=%.0f missed=%d pid=%d primary_pid=%d "
                          "fallback_pid=%d primary_starts=%d kills=%d refusals=%d sensor=%s event_t=%.0f event=%s\n",
                          t, g.active == Source::Primary ? "primary" : "fallback", guarded, treat, pump, g.infused,
                          g.missed, int(getpid()), int(primary_pid), int(fallback_pid), primary_starts, kills, refusals,
                          sens.distrust ? "cuff" : sens.artifact ? "artifact" : "aline", event_t, event.c_str());
            status = s;
            len = std::snprintf(out, sizeof out, "%.3f\n", pump);
        }
        if (pwrite(pf, out, size_t(len), 0) < 0) perror("pump");  // outside the lock: a slow pump must not stall controllers
    }
}

int main() {
    set_prio(kPrioGuardian, true);  // every thread below inherits it
    Server srv;  // controller-facing channel
    srv.iofuncs.read = io_read;
    srv.iofuncs.write = io_write;
    srv.iofuncs.close_ocb = io_close_ocb;
    srv.attach("/dev/infusion/primary", &a_primary, 0222);
    static Server st;  // status channel (read-only): its own security type, so a reader (the network-facing monitor)
    st.iofuncs.read = io_read;  // gains no route to a controller's command slot
    st.attach("/dev/infusion/status", &a_status, 0444);
    static Server fb;  // fallback channel: its own security type, so the primary cannot open the fallback's slot
    fb.iofuncs.write = io_write;
    fb.iofuncs.close_ocb = io_close_ocb;
    fb.attach("/dev/infusion/fallback", &a_fallback, 0222);
    static Server ctl;  // operator channel, typed separately by the security policy
    ctl.iofuncs.write = io_write;
    ctl.attach("/dev/infusion/ctl", &a_ctl, 0200);
    status = "t=0 active=primary guarded=1 treat=1 pump=0 infused=0 missed=0 event_t=-1 event=\n";
    std::thread([] { ctl.run(); }).detach();
    std::thread([] { fb.run(); }).detach();
    std::thread([] { st.run(); }).detach();
    std::thread(judge_frames).detach();
    srv.run();
}
