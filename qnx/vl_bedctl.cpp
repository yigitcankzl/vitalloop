// vl-bedctl: the bedside therapies' untrusted controllers (core/bedside.hpp), one unprivileged process per therapy.
//   vl-bedctl vent   ventilation controller: writes "<frame t> <FiO2> <PEEP> <tidal mL> <rate/min> [note]" to
//                    /dev/infusion/vent once per frame
//   vl-bedctl pca    analgesia controller (smart PCA): writes "<frame t> <basal ug/min> <bolus 0|1> [note]" to
//                    /dev/infusion/pca; the bolus flag passes on the patient's demand (pca_demand in the frame)
// Neither touches a device: the guardian judges and bounds both, and the security policy gives each controller its own
// type, uid and channel, so the ventilator's controller cannot reach the fluid controller's slot, the pump, or the
// other therapy (the vent-rogue fault tries exactly that). Faults (from the bench, as for vl-controller):
//   vent-tv      asks for 900 mL tidal volume          vent-wrong   FiO2 0.3 whatever the SpO2
//   vent-rogue   opens the fluid slot, the pump and the PCA slot      pca-runaway  basal 10 ug/min, every demand approved
#include <signal.h>
#include <sys/resource.h>

#include <cmath>

#include "../core/bedside.hpp"
#include "common.hpp"

using namespace vl;
using namespace vl::qnx;

int main(int argc, char** argv) {
    pin_cpu();
    const std::string role = argc > 1 ? argv[1] : "vent";
    const bool vent = role == "vent";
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
    int out = open_or_die(infusion(vent ? "vent" : "pca").c_str(), O_WRONLY);
    if (const char* uid = std::getenv("VL_UID")) {
        uid_t u = uid_t(std::atoi(uid));
        { gid_t g = gid_t(u); if (setgroups(1, &g) == -1) std::perror("setgroups (refused by the policy; supplementary groups kept)"); }
        // best effort: the secpol setgid ability governs setgroups() too, and granting gid 0 to clear root's groups would widen it
        if (setgid(u) == -1 || setuid(u) == -1)  // no supplementary group of root's kept
            { std::perror("drop privileges"); return 1; }  // fail closed
    }
    VentController vc;
    PcaController pc;
    double last_t = -1, last_run = -1;
    char buf[2048];
    for (;;) {
        ssize_t n = read(vf, buf, sizeof buf - 1);
        if (n <= 0) { close(vf); vf = open_or_die(kVitals, O_RDONLY); continue; }
        std::string line(buf, size_t(n));
        double t = num(line, "t"), run = num(line, "run");
        if (!std::isfinite(t)) continue;
        if (t < last_t || run != last_run) { vc = VentController{}; pc = PcaController{}; }
        last_t = t; last_run = run;
        double kg = num(line, "pbw");
        if (std::isfinite(kg)) vc.kg = kg;
        BedVitals v{num(line, "map"), num(line, "hr"), num(line, "spo2"), num(line, "rr"), num(line, "etco2"), num(line, "plateau")};
        std::string f = num(line, "fault_active") == 1 ? field(line, "fault") : "", note;
        char cmd[256];
        int len;
        if (vent) {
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
            out = open_or_die(infusion(vent ? "vent" : "pca").c_str(), O_WRONLY);
        }
    }
}
