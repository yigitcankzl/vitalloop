// vl-monitor: serves the bedside dashboard from QNX.
//   vl-monitor [web dir] [port]
// Follows /dev/vitals and /dev/infusion/status, turns each cycle into a JSON frame for the dashboard,
// and forwards dashboard commands to /dev/patient (reset, speed, fault) and /dev/infusion/ctl.
#include <sys/mman.h>
#include <sys/resource.h>

#include <algorithm>
#include <future>

#include "../sim/http.hpp"
#include "common.hpp"

using namespace vl;
using namespace vl::qnx;

// Numeric field for JSON: a missing value is shown as 0 rather than producing invalid JSON.
static double jnum(const std::string& line, const std::string& key) {
    double v = num(line, key);
    return std::isfinite(v) ? v : 0;
}

int main(int argc, char** argv) {
    pin_cpu();
    std::string web = argc > 1 ? argv[1] : "/data/vitalloop/web";
    int port = argc > 2 ? std::atoi(argv[2]) : 8080;
    // network-facing: cap open files (connections) so a flood of clients cannot exhaust the process
    rlimit nofile{128, 128};
    setrlimit(RLIMIT_NOFILE, &nofile);
    http::Hub hub;

    // The guardian's operator channel: refused to this process when the security policy is enforced,
    // so nobody on the network can switch the safety layer off.
    int gctl = open_or_die(infusion("ctl").c_str(), O_WRONLY, true);
    if (gctl == -1) std::fprintf(stderr, "vl-monitor: guardian control not permitted; guard/treat buttons disabled\n");
    bool flat = std::getenv("VL_FLAT_PRIO") != nullptr;

    // Every device this process needs is opened now, as root, and then root is given up (VL_UID below): a compromised
    // dashboard must not share a uid with the guardian, pump or SLM (same-uid signals need no ability, and the guardian's
    // persisted state is a root-owned 0600 object). A reconnect that the dropped uid is refused ends the process; SLM
    // restarts it.
    int vf0 = open_or_die(kVitals, O_RDONLY);
    int sf0 = open_or_die(infusion("status").c_str(), O_RDONLY);
    std::promise<void> prio_set;
    std::thread([&hub, gctl, flat, vf0, sf0, &prio_set] {
        set_prio(kPrioMonitor, false);  // the observer must see the device even when it is starved (set while still root)
        prio_set.set_value();
        int vf = vf0, sf = sf0;
        double last_t = -1, last_event_t = -1, last_bench_t = -1, last_run = -1;
        char buf[2048];
        for (;;) {
            ssize_t n = read(vf, buf, sizeof buf - 1);
            if (n <= 0) {  // patient restarted
                close(vf);
                while ((vf = open(kVitals, O_RDONLY)) == -1 && errno != EPERM && errno != EACCES) usleep(100000);  // coming back
                if (vf == -1) { std::fprintf(stderr, "vl-monitor: cannot reopen vitals (%s): restart\n", strerror(errno)); std::exit(1); }
                continue;
            }
            // the guardian's status; while the guardian restarts it is empty and the frame still goes out
            // only a refusal ends the process; ENOENT/ESRCH while the guardian restarts are retried on the next frame
            if (sf == -1 && (sf = open(infusion("status").c_str(), O_RDONLY)) == -1 && (errno == EPERM || errno == EACCES)) {
                std::fprintf(stderr, "vl-monitor: cannot reopen the guardian status (%s): restart\n", strerror(errno));
                std::exit(1);
            }
            // a hung guardian must not stall the observer: kernel timeout, and no close() (a close would block too);
            // reconnect only when the guardian is gone (server-monitor kills a hung one, SLM restarts it)
            std::string f(buf, size_t(n)), st;
            if (sf != -1) {
                char sb[4096];
                timeout_next(200000000);
                ssize_t m = pread(sf, sb, sizeof sb, 0);
                if (m > 0) st.assign(sb, size_t(m));
                else if (errno != ETIMEDOUT) { close(sf); sf = -1; }
            }
            // the guardian's sealed state view: mapped read-only through the handle in our status reply
            static const GuardianState* gview = nullptr;
            static double view_handle = -1;
            static int view_writable = -1;  // 1 if a writable mapping succeeded (it must not)
            double vh = num(st, "view");
            if (std::isfinite(vh) && vh != view_handle) {
                view_handle = vh;
                int vfd = shm_open_handle(shm_handle_t(vh), O_RDONLY);
                void* m = vfd == -1 ? MAP_FAILED : mmap(nullptr, sizeof(GuardianState), PROT_READ, MAP_SHARED, vfd, 0);
                void* w = vfd == -1 ? MAP_FAILED : mmap(nullptr, sizeof(GuardianState), PROT_READ | PROT_WRITE, MAP_SHARED, vfd, 0);
                view_writable = w != MAP_FAILED;
                if (vfd != -1) close(vfd);
                gview = m == MAP_FAILED ? nullptr : static_cast<const GuardianState*>(m);
                std::fprintf(stderr, "vl-monitor: guardian state view %s, writable mapping %s\n", gview ? "mapped" : "unavailable",
                             view_writable ? "GRANTED" : "refused");
            }
            static std::string last_st;  // guardian restarting: show its last status (its lag then grows frame by frame)
            if (st.empty()) st = last_st; else last_st = st;
            double t = jnum(f, "t");
            double run = jnum(f, "run");
            if (t < last_t || run != last_run) { hub.clear(); last_event_t = last_bench_t = -1; }
            last_t = t;
            last_run = run;
            // Each event is reported once, by its time; guardian events newer than this frame belong to a run
            // the guardian has not caught up with yet (e.g. right after a reset), so they wait.
            std::string ev, bev = field(f, "event"), gev = field(st, "event");
            double bt = num(f, "event_t"), et = num(st, "event_t");
            if (!bev.empty() && bt != last_bench_t) { ev = bev; last_bench_t = bt; }
            if (!gev.empty() && et != last_event_t && et <= t) { ev += (ev.empty() ? "" : " · ") + gev; last_event_t = et; }
            for (char& c : ev) if (c == '"' || c == '\\') c = '\'';
            std::string al = field(st, "alarms");  // decided by the guardian; the dashboard only displays them
            for (char& c : al) if (c == '"' || c == '\\') c = '\'';
            // the clinician's MAP order (only when the guardian reports one: an older guardian has no target= field)
            std::string tg, tn = field(st, "target");
            const double tm = num(st, "target_map");
            for (char& c : tn) if (c == '"' || c == '\\') c = '\'';
            if (!tn.empty() && std::isfinite(tm)) tg = "\"target\":\"" + tn + "\",\"targetMap\":" + std::to_string(int(tm)) + ",";
            // the bench's run id and the guardian's handover state (ok|pending|unconfirmed; empty from an older guardian), so a
            // test driver can check that a reset it announced took (tests/qnx_fault_run.py)
            std::string hov = field(st, "handover");
            for (char& c : hov) if (c == '"' || c == '\\') c = '\'';
            tg += "\"run\":" + std::string(std::isfinite(run) ? std::to_string(int64_t(run)) : "null") + ",\"handover\":\"" + hov + "\",";
            // the surgical arm (an operating-room deployment; empty from a guardian without one): source, tool tip (m), force
            // (N), gap to the vessel wall (m), torn, ms of commands cut by a limit, benches, lockout, watchdog kills; and the
            // bench's hemorrhage severity from a torn vessel
            if (std::string asrc = field(st, "arm"); !asrc.empty() && asrc != "idle") {
                char a[400];
                std::snprintf(a, sizeof a, "\"arm\":{\"src\":\"%s\",\"x\":%.4f,\"y\":%.4f,\"force\":%.2f,\"peak\":%.2f,\"gap\":%.4f,"
                              "\"torn\":%s,\"cutMs\":%.0f,\"benches\":%.0f,\"locked\":%s,\"kills\":%.0f},",
                              asrc.substr(0, 12).c_str(), jnum(st, "arm_x"), jnum(st, "arm_y"), jnum(st, "arm_force"), jnum(st, "arm_peak"),
                              jnum(st, "arm_gap"), jnum(st, "arm_torn") ? "true" : "false", jnum(st, "arm_cut_ms"), jnum(st, "arm_benches"),
                              jnum(st, "arm_locked") ? "true" : "false", jnum(st, "arm_kills"));
                tg += a;
            }
            if (const double tear = num(f, "tear"); std::isfinite(tear)) tg += "\"tear\":" + std::to_string(tear).substr(0, 5) + ",";
            // the operating room's anesthetic (once induced): who doses, BIS (bench), propofol mg/min and vasopressin ug/min
            // (the guardian's output), the anesthesia alarm
            if (std::string asrc = field(st, "anes"); !asrc.empty() && asrc != "idle") {
                std::string aal = field(st, "anes_alarm");
                for (char& c : aal) if (c == '"' || c == '\\') c = '\'';
                char a[240];
                std::snprintf(a, sizeof a, "\"anes\":{\"src\":\"%s\",\"bis\":%.1f,\"propofol\":%.2f,\"vaso\":%.2f,\"alarm\":\"%s\"},",
                              asrc.substr(0, 12).c_str(), jnum(f, "bis"), jnum(st, "propofol_out"), jnum(st, "vaso_out"), aal.substr(0, 40).c_str());
                tg += a;
            }
            // the insulin pump (another device on the same guardian): the minute of the person's day, BG (bench truth),
            // CGM, the rate delivered (U/min), insulin on board, suspended
            if (std::string isrc = field(st, "ins"); !isrc.empty() && isrc != "idle" && isrc != "not_answering") {
                char a[240];
                std::snprintf(a, sizeof a, "\"ins\":{\"src\":\"%s\",\"min\":%.0f,\"bg\":%.1f,\"cgm\":%.1f,\"rate\":%.4f,\"iob\":%.2f,\"susp\":%s},",
                              isrc.substr(0, 12).c_str(), jnum(st, "ins_min"), jnum(st, "ins_bg"), jnum(st, "ins_cgm"), jnum(st, "ins_rate"),
                              jnum(st, "ins_iob"), jnum(st, "ins_susp") ? "true" : "false");
                tg += a;
            }
            // the knee exoskeleton (another 1 kHz device on the same guardian): source, angle and speed, range reached (rad),
            // injury, brake freezes, ms of commands cut by a limit, benches, lockout, watchdog kills
            if (std::string ksrc = field(st, "knee"); !ksrc.empty() && ksrc != "idle") {
                char a[360];
                std::snprintf(a, sizeof a, "\"knee\":{\"src\":\"%s\",\"q\":%.4f,\"qd\":%.3f,\"min\":%.4f,\"max\":%.4f,\"injured\":%s,"
                              "\"freezes\":%.0f,\"cutMs\":%.0f,\"benches\":%.0f,\"locked\":%s,\"kills\":%.0f},",
                              ksrc.substr(0, 12).c_str(), jnum(st, "knee_q"), jnum(st, "knee_qd"), jnum(st, "knee_min"), jnum(st, "knee_max"),
                              jnum(st, "knee_injured") ? "true" : "false", jnum(st, "knee_freezes"), jnum(st, "knee_cut_ms"), jnum(st, "knee_benches"),
                              jnum(st, "knee_locked") ? "true" : "false", jnum(st, "knee_kills"));
                tg += a;
            }
            char j[6144];
            std::snprintf(j, sizeof j,
                "{\"t\":%.0f,\"map\":%.1f,\"aline\":%.1f,\"nibp\":%.1f,\"sensor\":\"%s\",\"hr\":%.0f,\"spo2\":%.1f,\"hb\":%.2f,\"vol\":%.0f,\"lost\":%.0f,\"bleed\":%.1f,"
                "\"pump\":%.1f,\"pumpCmd\":%.1f,\"active\":\"%s\",\"guarded\":%s,\"treat\":%s,\"fault\":\"%s\",\"faultActive\":%s,"
                "\"infused\":%.0f,\"alive\":%s,\"guardianLag\":%.0f,\"platform\":\"QNX 8.0\","
                "\"qnx\":{\"patientPid\":%.0f,\"pumpPid\":%.0f,\"pumpWriter\":%.0f,\"pumpAlarm\":\"%s\",\"guardianPid\":%.0f,"
                "\"primaryPid\":%.0f,\"fallbackPid\":%.0f,\"primaryStarts\":%.0f,\"kills\":%.0f,\"refusals\":%.0f,"
                "\"monitorPid\":%d,\"policyEnforced\":%s,\"priorityPlan\":%s},\"pressor\":%.1f,\"stateView\":{\"t\":%.0f,\"infused\":%.0f,\"writable\":%s},\"alarm\":\"%s\",\"model\":\"%s\",\"candidate\":\"%s\",\"shadowN\":%.0f,"
                "\"bed\":\"%s\",\"rr\":%.1f,\"etco2\":%.1f,\"plateau\":%.1f,\"fio2\":%.2f,\"peep\":%.0f,\"tv\":%.0f,\"pbw\":%.1f,"
                "\"ventSrc\":\"%s\",\"ventAlarm\":\"%s\",\"fentanyl\":%.2f,\"pcaBoluses\":%.0f,\"pcaHold\":%s,\"midazolam\":%.0f,"
                "\"midazolamOrder\":%.0f,\"selftest\":\"%s\",\"audioPaused\":%s,\"latched\":\"%s\",\"alarms\":\"%s\",%s\"vte\":%.0f,\"event\":\"%s\"}",
                t, jnum(f, "map_true"), jnum(f, "map"), jnum(f, "nibp"), field(st, "sensor").c_str(), jnum(f, "hr"), jnum(f, "spo2"), jnum(f, "hb"), jnum(f, "vol"), jnum(f, "lost"),
                jnum(f, "bleed"), jnum(f, "pump"), jnum(st, "pump"), field(st, "active").c_str(), jnum(st, "guarded") ? "true" : "false",
                jnum(st, "treat") ? "true" : "false", field(f, "fault").c_str(), jnum(f, "fault_active") ? "true" : "false",
                jnum(st, "infused"), jnum(f, "alive") ? "true" : "false", t - jnum(st, "t"),
                jnum(f, "pid"), jnum(f, "pump_pid"), jnum(f, "pump_writer"), field(f, "pump_alarm").c_str(), jnum(st, "pid"),
                jnum(st, "primary_pid"), jnum(st, "fallback_pid"), jnum(st, "primary_starts"), jnum(st, "kills"),
                jnum(st, "refusals"), int(getpid()), gctl == -1 ? "true" : "false", flat ? "false" : "true", jnum(f, "pressor"), gview ? gview->t : -1, gview ? gview->infused : -1,
                view_writable == 1 ? "true" : "false", field(st, "alarm").c_str(),
                field(st, "model").c_str(), field(st, "candidate").c_str(), jnum(st, "shadow_n"),
                field(f, "bed").c_str(), jnum(f, "rr"), jnum(f, "etco2"), jnum(f, "plateau"), jnum(f, "fio2"), jnum(f, "peep"), jnum(f, "tv"),
                jnum(f, "pbw"), field(st, "vent_src").c_str(), field(st, "vent_alarm").c_str(), jnum(f, "fentanyl"), jnum(st, "pca_boluses"),
                jnum(st, "pca_hold") ? "true" : "false", jnum(f, "midazolam"), jnum(f, "midazolam_order"), field(st, "selftest").c_str(),
                jnum(st, "audio_paused") ? "true" : "false", field(st, "latched").c_str(), al.c_str(), tg.c_str(), jnum(f, "vte"), ev.c_str());
            hub.publish(j);
        }
    }).detach();

    // Serving the dashboard (history can be megabytes of JSON) must never compete with the device, and a flood of
    // requests from the network must not even starve the untrusted primary: SCHED_SPORADIC with a CPU budget of
    // 10 ms per 50 ms at kPrioHttp; once the budget is spent the server drops below every device process until it
    // is replenished. Threads it creates for connections inherit this.
    if (!flat) {
        sched_param sp{};
        sp.sched_priority = kPrioHttp;
        sp.sched_ss_low_priority = kPrioHttpLow;
        sp.sched_ss_max_repl = 8;
        sp.sched_ss_repl_period = timespec{0, 50000000};
        sp.sched_ss_init_budget = timespec{0, 10000000};
        if (int e = pthread_setschedparam(pthread_self(), SCHED_SPORADIC, &sp)) std::fprintf(stderr, "sporadic: %s\n", strerror(e));
        int pol; sched_param got{};
        if (pthread_getschedparam(pthread_self(), &pol, &got) == 0)  // evidence: root cannot pidin a uid-1006 process
            std::fprintf(stderr, "vl-monitor: HTTP threads %s, priority %d, low %d, budget %ld ms per %ld ms\n",
                         pol == SCHED_SPORADIC ? "SCHED_SPORADIC" : "not sporadic", got.sched_priority, got.sched_ss_low_priority,
                         long(got.sched_ss_init_budget.tv_nsec / 1000000), long(got.sched_ss_repl_period.tv_nsec / 1000000));
    } else {
        set_prio(kPrioHttp, false, SCHED_RR);
    }
    int pctl = open_or_die(kPatientCtl, O_WRONLY);
    prio_set.get_future().wait();
    int lsock = http::listen_on(port);  // before giving up root (see above)
    if (const char* uid = std::getenv("VL_UID")) {  // give up root (see above); fail closed
        uid_t u = uid_t(std::atoi(uid));
        { gid_t g = gid_t(u); if (setgroups(1, &g) == -1) std::perror("setgroups (refused by the policy; supplementary groups kept)"); }
        // best effort: the secpol setgid ability governs setgroups() too, and granting gid 0 to clear root's groups would widen it
        if (setgid(u) == -1 || setuid(u) == -1)  // root's supplementary group 0 can remain (README, Honest limits)
            { std::perror("vl-monitor: drop privileges"); return 1; }
        std::fprintf(stderr, "vl-monitor: running as uid %d\n", int(getuid()));
    }
    auto say = [](int fd, const std::string& s) { if (write(fd, s.data(), s.size()) < 0) perror("ctl"); };
    // /cmd is the BENCH channel (faults, resets, speed, the bedside scenario): only with the token deploy gave this
    // process (VL_BENCH_TOKEN, scripts/deploy-qnx.sh); without one it is closed. Model updates are not taken here at
    // all: only on the operator console (/dev/infusion/ctl "model NAME").
    static const std::string bench = std::getenv("VL_BENCH_TOKEN") ? std::getenv("VL_BENCH_TOKEN") : "";
    unsetenv("VL_BENCH_TOKEN");
    std::fprintf(stderr, "vl-monitor: bench channel /cmd %s\n", bench.empty() ? "closed (no VL_BENCH_TOKEN)" : "needs the bench token");
    return http::serve_on(lsock, hub, web, [&](const std::string& path) {
        std::string v;
        if (!(v = http::query(path, "fault")).empty()) say(pctl, "fault " + v);
        if (!(v = http::query(path, "speed")).empty())  // at most 20x: a faster patient starves the device it is attached to
            say(pctl, "speed " + std::to_string(std::clamp(std::atof(v.c_str()), 1.0, 20.0)));
        if (gctl != -1 && !(v = http::query(path, "guard")).empty()) say(gctl, "guard " + v);
        if (gctl != -1 && !(v = http::query(path, "treat")).empty()) say(gctl, "treat " + v);
        if (!http::query(path, "model").empty()) std::fprintf(stderr, "vl-monitor: model update over the network refused (operator console only)\n");
        if (!(v = http::query(path, "late")).empty()) say(pctl, "late " + v);
        if (!(v = http::query(path, "bed")).empty()) say(pctl, "bed " + v);  // bedside scenario for the next reset
        if (!http::query(path, "reset").empty()) say(pctl, "reset");
    }, &bench);
}
