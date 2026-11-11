// Virtual cohort run (FDA PCLC guidance §VI.B: distributions over virtual patients, not one case): one Pulse patient,
// one fault at a given time, guardian on or off, neural primary. Prints one CSV line:
//   state,severity,fault,fault_at,guard,alive,hypotension_pct,MAP_nadir,MAP_peak_after_bleed,fluid_mL,time_in_band_pct
//   pulse_cohort <state.json> <severity> <fault|none> <fault_at s> <guard 0|1>     (run from Pulse's install/bin)
// The guardian's volume cap is sized to the patient's weight; VL_UNDER_HR=<bpm> sets the tachycardia rule's threshold
// (Guardian::under_hr; inf turns it off). Guardian events go to stderr.
// tests/cohort.py runs the whole campaign and summarises it.
#include <cstdio>
#include <cstdlib>
#include <exception>
#include "../core/pulse_patient.hpp"
#include "../sim/world.hpp"

int main(int argc, char** argv) {
    if (argc < 6) { std::fprintf(stderr, "usage: %s state severity fault fault_at guard\n", argv[0]); return 2; }
    setenv("VL_STATE", argv[1], 1);
    double sev = std::atof(argv[2]), fault_at = std::atof(argv[4]);
    vl::Fault f = vl::parse_fault(argv[3]);
    bool guard = argv[5][0] == '1';
    char tag[512];
    std::snprintf(tag, sizeof tag, "%s,%s,%s,%s,%s", argv[1], argv[2], argv[3], argv[4], argv[5]);
    try {
        vl::WorldT<vl::PulsePatient> w;
        w.sc.bleed_rate = sev;
        w.sc.bleed_end = 1500;
        w.guarded = guard;
        w.neural = true;
        w.g.size_cap(w.p.weight_kg());
        std::fprintf(stderr, "%s: %.2f kg, blood volume %.0f mL, volume cap %.0f mL\n", tag, w.p.weight_kg(), w.p.v0, w.g.volume_cap);
        if (const char* h = std::getenv("VL_UNDER_HR")) w.g.under_hr = std::atof(h);
        int n = 0, hypo = 0, band = 0;
        double nadir = 1e9, peak = 0, fluid = 0;
        while (w.t < w.sc.duration && w.p.alive) {
            if (f != vl::Fault::None && w.t == fault_at) w.inject(f);
            w.tick();
            if (!w.event.empty()) std::fprintf(stderr, "%.0f %s\n", w.t, w.event.c_str());
            fluid += w.pump / 60;
            if (w.t >= 60) { ++n; hypo += w.p.map < 65; band += w.p.map >= 65 && w.p.map <= 85; nadir = std::min(nadir, w.p.map); }
            if (w.t >= w.sc.bleed_end) peak = std::max(peak, w.p.map);
        }
        std::printf("%s,%d,%.1f,%.1f,%.1f,%.0f,%.1f\n", tag, w.p.alive ? 1 : 0, 100.0 * hypo / std::max(n, 1), nadir,
                    peak, fluid, 100.0 * band / std::max(n, 1));
    } catch (const std::exception& e) {  // Pulse refuses some extreme patients (e.g. a scalar out of range)
        std::printf("%s,error,,,,,\n", tag);
        std::fprintf(stderr, "%s: %s\n", tag, e.what());
    }
}
