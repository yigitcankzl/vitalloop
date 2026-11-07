// Training data for the neural primary (tests/train_mlp.py): the tuned PI controller drives a Pulse patient while the
// pump is perturbed by random noise, so the data covers states the PI alone would never visit.
//   pulse_collect <severity 0..1> <bleed_end s> <noise mL/min> <seed> [pi|mlp|fallback|mlp+guardian]   (run from Pulse's install/bin)
// With a 5th argument it is an evaluation instead: that controller alone drives the pump (no noise; no guardian unless mlp+guardian) and
// one summary line is printed (VL_STATE picks another Pulse patient, VL_FLUID another fluid): controller,severity,bleed_end,alive,hypo_pct,nadir,peak_after_bleed,fluid_mL
// Prints CSV: map,dmap,uprev,u  (the PI's command u given MAP, its change over the last second and the PI's own
// previous command: the same inputs the network gets on the device).
#include <cstdio>
#include <cstdlib>
#include <random>
#include "../core/pulse_patient.hpp"

int main(int argc, char** argv) {
    if (argc < 5) { std::fprintf(stderr, "usage: %s severity bleed_end noise seed\n", argv[0]); return 2; }
    double sev = std::atof(argv[1]), bleed_end = std::atof(argv[2]), noise = std::atof(argv[3]);
    std::mt19937 rng(unsigned(std::atoi(argv[4])));
    std::normal_distribution<double> n01(0, 1);
    vl::PulsePatient p(std::getenv("VL_STATE") ? std::getenv("VL_STATE") : "./states/StandardMale@0s.json");
    vl::PrimaryController pc;
    vl::MlpController nn;
    vl::FallbackController fc;
    vl::Guardian g;
    const std::string eval = argc > 5 ? argv[5] : "";
    double applied = 0, uprev = 0, mapprev = p.map, walk = 0, fluid = 0, nadir = 1e9, peak = 0;
    int n = 0, hypo = 0;
    for (int t = 0; t < 2400 && p.alive; ++t) {
        p.step(1.0, t >= 60 && t < bleed_end ? sev : 0, applied);
        vl::Vitals v = p.vitals();
        if (!eval.empty()) {
            // VL_LATE=s: treatment starts only at s (the patient arrives in shock: states the training never covered)
            static const double late = std::getenv("VL_LATE") ? std::atof(std::getenv("VL_LATE")) : 0;
            if (t < late) applied = 0;
            else if (eval == "mlp+guardian") {  // the neural primary under the guardian, with the fallback
                double up = nn.command(v, 1.0), uf = fc.command(v);
                applied = g.arbitrate(true, up, uf, v, 1.0);
                if (!g.event.empty()) std::fprintf(stderr, "%d %s\n", t, g.event.c_str());
            } else applied = eval == "mlp" ? nn.command(v, 1.0) : eval == "fallback" ? fc.command(v) : pc.command(v, 1.0);
            fluid += applied / 60;
            if (t >= 60) { ++n; hypo += v.map < 65; nadir = std::min(nadir, v.map); }
            if (t >= bleed_end) peak = std::max(peak, v.map);
            continue;
        }
        double u = pc.command(v, 1.0);
        if (t >= 30) std::printf("%.3f,%.3f,%.2f,%.2f\n", v.map, v.map - mapprev, uprev, u);
        walk = 0.95 * walk + noise * 0.3 * n01(rng);  // slowly wandering perturbation
        applied = std::clamp(u + walk, 0.0, vl::kPumpMax);
        uprev = u;
        mapprev = v.map;
    }
    if (!eval.empty())
        std::printf("%s,%g,%g,%d,%.1f,%.1f,%.1f,%.0f\n", eval.c_str(), sev, bleed_end, p.alive ? 1 : 0,
                    100.0 * hypo / std::max(n, 1), nadir, peak, fluid);
}
