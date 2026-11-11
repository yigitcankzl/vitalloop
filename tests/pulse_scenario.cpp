// Severe hemorrhage on the Pulse Physiology Engine, with or without VitalLoop treatment.
//   pulse_scenario <severity 0..1> <treat 0|1> [bleed_end_s]
// Run from Pulse's install/bin (Pulse loads its data relative to the working directory).
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include "../core/pulse_patient.hpp"
#include "../sim/world.hpp"

int main(int argc, char** argv) {
    if (argc < 3) { std::fprintf(stderr, "usage: %s <severity> <treat 0|1> [bleed_end_s]\n", argv[0]); return 2; }
    auto t0 = std::chrono::steady_clock::now();
    vl::WorldT<vl::PulsePatient> w;
    w.g.size_cap(w.p.weight_kg());
    w.sc.bleed_rate = std::atof(argv[1]);  // Pulse hemorrhage severity
    w.treat = argv[2][0] == '1';
    if (argc > 3) w.sc.bleed_end = std::atof(argv[3]);
    double nadir = 1e9;
    while (w.t < w.sc.duration && w.p.alive) {
        w.tick();
        if (w.t >= 300) nadir = std::min(nadir, w.p.map);
        if (int(w.t) % 300 == 0)
            std::printf("t=%4.0f map=%5.1f hr=%5.1f spo2=%5.1f hb=%5.2f vol=%5.0f bleed=%5.1f lost=%5.0f pump=%5.1f\n",
                        w.t, w.p.map, w.p.hr, w.p.spo2, w.p.hb(), w.p.vol, w.p.bleeding, w.p.lost, w.pump);
    }
    double secs = std::chrono::duration<double>(std::chrono::steady_clock::now() - t0).count();
    std::printf("severity=%.2f treat=%d alive=%d nadir=%.1f lost=%.0f wall=%.1fs (%.0fx realtime)\n",
                w.sc.bleed_rate, w.treat, w.p.alive, nadir, w.p.lost, secs, w.t / secs);
    return w.p.alive ? 0 : 1;
}
