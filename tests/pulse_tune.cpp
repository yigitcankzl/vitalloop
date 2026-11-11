// Fault-free tuning runs on the Pulse patient (host).
//   pulse_tune <kp> <ki> <target> [fallback_only 0|1]
// Prints one CSV line: kp,ki,target,fallback_only,alive,hypo_pct,nadir,peak_while_infusing,fluid_mL,switches
// hypo_pct = share of time with MAP < 65 from the start of bleeding on. Run from Pulse's install/bin.
#include <cstdio>
#include <cstdlib>
#include "../core/pulse_patient.hpp"
#include "../sim/world.hpp"

int main(int argc, char** argv) {
    if (argc < 4) { std::fprintf(stderr, "usage: %s kp ki target [fallback_only]\n", argv[0]); return 2; }
    vl::WorldT<vl::PulsePatient> w;
    w.g.size_cap(w.p.weight_kg());
    w.sc.bleed_rate = 1.0;
    w.sc.bleed_end = 1500;
    w.pc.kp = std::atof(argv[1]);
    w.pc.ki = std::atof(argv[2]);
    w.pc.target = std::atof(argv[3]);
    w.primary_enabled = !(argc > 4 && argv[4][0] == '1');
    int n = 0, hypo = 0, switches = 0;
    double nadir = 1e9, peak_inf = 0, fluid = 0;
    while (w.t < w.sc.duration && w.p.alive) {
        w.tick();
        fluid += w.pump / 60.0;
        if (!w.event.empty()) ++switches;
        if (w.t >= w.sc.bleed_start) {
            ++n;
            hypo += w.p.map < 65;
            nadir = std::min(nadir, w.p.map);
            if (w.pump > 0) peak_inf = std::max(peak_inf, w.p.map);
        }
    }
    std::printf("%g,%g,%g,%d,%d,%.1f,%.1f,%.1f,%.0f,%d\n", w.pc.kp, w.pc.ki, w.pc.target, !w.primary_enabled,
                w.p.alive ? 1 : 0, 100.0 * hypo / n, nadir, peak_inf, fluid, switches);
}
