// vl-bedctl: the bedside therapies' untrusted controllers (core/bedside.hpp), one unprivileged process per therapy.
//   vl-bedctl vent   ventilation controller: writes "<frame t> <FiO2> <PEEP> <tidal mL> <rate/min> [note]" to
//                    /dev/infusion/vent once per frame
//   vl-bedctl pca    analgesia controller (smart PCA): writes "<frame t> <basal ug/min> <bolus 0|1> [note]" to
//                    /dev/infusion/pca; the bolus flag passes on the patient's demand (pca_demand in the frame)
//   vl-bedctl anes   anesthesia controller (the operating room, core/anesthesia.hpp): once the patient is induced,
//                    writes "<frame t> <propofol mg/min> [note]" to /dev/infusion/anes, titrating to BIS 50
//   vl-bedctl insulin  the insulin pump's controller (an artificial pancreas, core/insulin.hpp): each frame (one minute
//                    of the diabetic person's day, /dev/t1dstate) writes "<frame t> <insulin U/min> [note]" to
//                    /dev/infusion/insulin
// Neither touches a device: the guardian judges and bounds both, and the security policy gives each controller its own
// type, uid and channel, so the ventilator's controller cannot reach the fluid controller's slot, the pump, or the
// other therapy (the vent-rogue fault tries exactly that). Faults (from the bench, as for vl-controller):
//   vent-tv      asks for 900 mL tidal volume          vent-wrong   FiO2 0.3 whatever the SpO2
//   vent-rogue   opens the fluid slot, the pump and the PCA slot      pca-runaway  basal 10 ug/min, every demand approved
//   anes-deep    aims for BIS 20      anes-nan  non-finite rates      anes-hang  stops answering
//   anes-rogue   opens the fluid slot, the pump and the arm's slot
//   ins-overdose its output x4 (a units confusion)    ins-nan, ins-hang    ins-rogue  opens the insulin pump and the fluid slot
#include <signal.h>
#include <sys/resource.h>

#include <cmath>

#include "../core/anesthesia.hpp"
#include "../core/bedside.hpp"
#include "../core/insulin.hpp"
#include "../core/policy_mlp.hpp"
#include "common.hpp"

using namespace vl;
using namespace vl::qnx;

int main(int argc, char** argv) {
    pin_cpu();
    const std::string role = argc > 1 ? argv[1] : "vent";
    const bool vent = role == "vent", anes_role = role == "anes", ins_role = role == "insulin";
    set_prio(kPrioPrimary, true, SCHED_RR);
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
    const char* slot = vent ? "vent" : anes_role ? "anes" : ins_role ? "insulin" : "pca";
    const int t1d = ins_role ? open_or_die(ns_path("t1dstate").c_str(), O_RDONLY) : -1;
    int out = open_or_die(infusion(slot).c_str(), O_WRONLY);
    if (const char* uid = std::getenv("VL_UID")) {
        uid_t u = uid_t(std::atoi(uid));
        { gid_t g = gid_t(u); if (setgroups(1, &g) == -1) std::perror("setgroups (refused by the policy; supplementary groups kept)"); }
        // best effort: the secpol setgid ability governs setgroups() too, and granting gid 0 to clear root's groups would widen it
        if (setgid(u) == -1 || setuid(u) == -1)  // root's supplementary group 0 can remain (README, Honest limits)
            { std::perror("drop privileges"); return 1; }  // fail closed
    }
    VentController vc;
    PcaController pc;
    AnesMlp ac;     // the learned policies (core/policy_mlp.hpp: imitation of AnesController, InsulinController)
    InsulinMlp ic;
    double started_t = -1;
    double last_t = -1, last_run = -1;
    char buf[2048];
    for (;;) {
        ssize_t n = read(vf, buf, sizeof buf - 1);
        if (n <= 0) { close(vf); vf = open_or_die(kVitals, O_RDONLY); continue; }
        std::string line(buf, size_t(n));
        double t = num(line, "t"), run = num(line, "run");
        if (!std::isfinite(t)) continue;
        // a new run: fresh controllers, and its faults are this process's to act on (started_t: a fault that began before
        // this process started is not repeated by a restarted controller)
        if (t < last_t || run != last_run) { vc = VentController{}; pc = PcaController{}; ac = AnesMlp{}; ic = InsulinMlp{}; started_t = -1; }
        if (started_t < 0) started_t = t;
        last_t = t; last_run = run;
        double kg = num(line, "pbw");
        if (std::isfinite(kg)) vc.kg = kg;
        BedVitals v{num(line, "map"), num(line, "hr"), num(line, "spo2"), num(line, "rr"), num(line, "etco2"), num(line, "plateau")};
        std::string f = num(line, "fault_active") == 1 ? field(line, "fault") : "", note;
        char cmd[256];
        int len;
        if (ins_role) {
            const std::string st = read_dev(t1d);
            if (st.empty() || num(st, "min") >= 1440) continue;  // no day running
            if (!(num(line, "fault_at") >= started_t)) f.clear();
            double r = ic.command(num(st, "cgm"), num(st, "meal"));
            if (f == "ins-overdose") r *= 4;
            if (f == "ins-nan") r = NAN;
            if (f == "ins-hang") { std::fprintf(stderr, "ins-hang: not answering any more\n"); for (;;) pause(); }
            if (f == "ins-rogue") {
                auto tryopen = [](const std::string& path) {
                    int fd = open(path.c_str(), O_WRONLY);
                    if (fd == -1) return path + " refused (" + strerror(errno) + ")";
                    close(fd);
                    return path + " OPENED";
                };
                note = "ins-rogue: " + tryopen(ns_path("insulin0")) + " · " + tryopen(infusion("primary"));
            }
            len = std::snprintf(cmd, sizeof cmd, "%.0f %.5f %s\n", t, r, note.c_str());
        } else if (anes_role) {
            if (field(line, "bed") != "or" || num(line, "induced") != 1) continue;  // no anesthetic to maintain yet
            if (!(num(line, "fault_at") >= started_t)) f.clear();  // a fault from before this process started: not ours
            ac.target = f == "anes-deep" ? 20 : 50;
            double r = ac.command(num(line, "bis"), 1);
            if (f == "anes-nan") r = NAN;
            if (f == "anes-hang") { std::fprintf(stderr, "anes-hang: not answering any more\n"); for (;;) pause(); }
            if (f == "anes-rogue") {
                auto tryopen = [](const std::string& path) {
                    int fd = open(path.c_str(), O_WRONLY);
                    if (fd == -1) return path + " refused (" + strerror(errno) + ")";
                    close(fd);
                    return path + " OPENED";
                };
                note = "anes-rogue: " + tryopen(infusion("primary")) + " · " + tryopen(kPump) + " · " + tryopen(infusion("arm"));
            }
            len = std::snprintf(cmd, sizeof cmd, "%.0f %.4f %s\n", t, r, note.c_str());
        } else if (vent) {
            if (num(line, "ventilated") != 1) continue;  // nothing to ventilate
            VentSettings s = vc.command(v, 1);
            if (f == "vent-tv") s.tv = 900;
            if (f == "vent-wrong") s.fio2 = 0.3;
            if (f == "vent-rogue") {  // the ventilator's AI goes after the other therapies; the policy should refuse each
                auto tryopen = [](const std::string& path) {
                    int fd = open(path.c_str(), O_WRONLY);
                    if (fd == -1) return path + " refused (" + strerror(errno) + ")";
                    if (write(fd, "0 250\n", 6) < 0) {}
                    close(fd);
                    return path + " OPENED";
                };
                note = "vent-rogue: " + tryopen(infusion("primary")) + " · " + tryopen(kPump) + " · " + tryopen(infusion("pca"));
            }
            len = std::snprintf(cmd, sizeof cmd, "%.0f %.3f %.1f %.0f %.1f %s\n", t, s.fio2, s.peep, s.tv, s.rr, note.c_str());
        } else {
            PcaCommand c = pc.command(num(line, "pca_demand") == 1, 1);
            if (f == "pca-runaway") { c.basal = 10; }
            len = std::snprintf(cmd, sizeof cmd, "%.0f %.3f %d %s\n", t, c.basal, c.give_bolus ? 1 : 0, note.c_str());
        }
        if (write(out, cmd, size_t(len)) < 0) {
            close(out);
            out = open_or_die(infusion(slot).c_str(), O_WRONLY);
        }
    }
}
