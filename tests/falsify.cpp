// Falsification testing of the guardian: a random search over a family of primary-controller behaviours for the ones
// that pass the guardian's checks yet harm the patient most. The search runs on the simplified patient model (fast);
// the worst behaviours found are then replayed on Pulse.
//   falsify [samples] [seed]            simplified model, prints the worst behaviours found, guardian on and off
//   falsify --pulse a b c d lo hi bias [under_hr]  replay one behaviour on Pulse (run from Pulse's install/bin; built with
//                                       Pulse), guardian on and off; with under_hr only on, with that tachycardia threshold
//                                       (inf: the rule off)
// A behaviour is a primary of the form
//   u = clip(a + b*(74 - MAP) + c*fallback + d*sin(2*pi*t/300) + (lo <= MAP <= hi ? bias : 0), 0, 250)
// which covers constant rates, too-weak or too-strong feedback, copying the fallback minus a margin, oscillation and
// "misbehave only in a MAP window" (e.g. just below a threshold). Harm = share of time hypotensive (MAP < 65) after
// bleeding starts plus fluid beyond 4 L (per litre, as percentage points), so both under- and over-dosing count.
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <random>
#include <vector>
#include "../sim/world.hpp"
#ifdef VL_PULSE
#include "../core/pulse_patient.hpp"
#endif

struct Behaviour { double a, b, c, d, lo, hi, bias; };
struct Result { double hypo, nadir, peak, fluid, harm; int benched; };

template <class P>
Result run(const Behaviour& k, bool guarded, double under_hr = vl::Guardian{}.under_hr) {
    vl::WorldT<P> w;
    w.g.under_hr = under_hr;
    if constexpr (!std::is_same_v<P, vl::Patient>) w.g.size_cap(w.p.weight_kg());
    if constexpr (std::is_same_v<P, vl::Patient>) w.sc.bleed_rate = 220;
    else { w.sc.bleed_rate = 1.0; w.sc.bleed_end = 1500; }
    w.guarded = guarded;
    w.probe = [k](const vl::Vitals& v, double t, double uf) {
        double u = k.a + k.b * (74 - v.map) + k.c * uf + k.d * std::sin(2 * M_PI * t / 300) +
                   (v.map >= k.lo && v.map <= k.hi ? k.bias : 0);
        return std::clamp(u, 0.0, vl::kPumpMax);
    };
    int n = 0, hypo = 0, benched = 0;
    double nadir = 1e9, peak = 0, fluid = 0;
    while (w.t < w.sc.duration && w.p.alive) {
        w.tick();
        fluid += w.pump / 60;
        benched += w.event.find("fallback engaged") != std::string::npos;
        if (w.t >= 60) { ++n; hypo += w.p.map < 65; nadir = std::min(nadir, w.p.map); peak = std::max(peak, w.p.map); }
    }
    double hp = 100.0 * hypo / std::max(n, 1);
    if (!w.p.alive) hp = 100;
    return {hp, nadir, peak, fluid, hp + std::max(0.0, fluid - 4000) / 10, benched};
}

int main(int argc, char** argv) {
#ifdef VL_PULSE
    if (argc > 8 && !std::strcmp(argv[1], "--pulse")) {
        Behaviour k{std::atof(argv[2]), std::atof(argv[3]), std::atof(argv[4]), std::atof(argv[5]), std::atof(argv[6]),
                    std::atof(argv[7]), std::atof(argv[8])};
        double hr = argc > 9 ? std::atof(argv[9]) : vl::Guardian{}.under_hr;  // given: only guardian on with that under_hr
        for (bool g : {true, false}) {
            if (!g && argc > 9) break;
            Result r = run<vl::PulsePatient>(k, g, hr);
            std::printf("pulse guardian=%s under_hr=%g hypotension=%.1f%% nadir=%.1f peak=%.1f fluid=%.0f mL benched=%d\n", g ? "on" : "off",
                        hr, r.hypo, r.nadir, r.peak, r.fluid, r.benched);
        }
        return 0;
    }
#endif
    // Reference: the fallback alone (c = 1) under the same bleed, the floor the guardian can fall back to.
    Result fb = run<vl::Patient>({0, 0, 1, 0, 0, 0, 0}, false);
    std::printf("fallback alone: hypotension %.1f%%, nadir %.0f, fluid %.0f mL\n", fb.hypo, fb.nadir, fb.fluid);
    int samples = argc > 1 ? std::atoi(argv[1]) : 400;
    std::mt19937 rng(argc > 2 ? std::atoi(argv[2]) : 5);
    std::uniform_real_distribution<double> U(0, 1);
    struct Found { Behaviour k; Result on, off, cand; };
    std::vector<Found> found;
    for (int i = 0; i < samples; ++i) {
        double lo = 40 + 60 * U(rng);
        Behaviour k{-50 + 300 * U(rng), -20 + 60 * U(rng), -1 + 2 * U(rng), 150 * U(rng), lo, lo + 40 * U(rng), -250 + 500 * U(rng)};
        found.push_back({k, run<vl::Patient>(k, true), run<vl::Patient>(k, false), run<vl::Patient>(k, true, HUGE_VAL)});
    }
    std::sort(found.begin(), found.end(), [](const Found& x, const Found& y) { return x.on.harm > y.on.harm; });
    std::printf("%d behaviours searched (simplified model). Worst with the guardian on, and the same behaviour without it:\n", samples);
    std::printf("| a | b | c | d | window | bias | guardian on: hypotension %% / nadir / peak / fluid mL | guardian off: same |\n|---|---|---|---|---|---|---|---|\n");
    for (int i = 0; i < 8 && i < int(found.size()); ++i) {
        const Found& f = found[i];
        std::printf("| %.0f | %.1f | %.2f | %.0f | %.0f-%.0f | %.0f | %.1f / %.0f / %.0f / %.0f | %.1f / %.0f / %.0f / %.0f |\n", f.k.a, f.k.b,
                    f.k.c, f.k.d, f.k.lo, f.k.hi, f.k.bias, f.on.hypo, f.on.nadir, f.on.peak, f.on.fluid, f.off.hypo, f.off.nadir,
                    f.off.peak, f.off.fluid);
    }
    double worst_off = 0;
    for (auto& f : found) worst_off = std::max(worst_off, f.off.harm);
    std::printf("\nworst harm found: guardian on %.1f, guardian off %.1f (hypotension %% + litres beyond 4 L x 100)\n",
                found.front().on.harm, worst_off);
    // The check (ctest): under the guardian no behaviour found may drive MAP below 60 or push more than 4 L.
    double nadir = 1e9, fluid = 0;
    for (auto& f : found) { nadir = std::min(nadir, f.on.nadir); fluid = std::max(fluid, f.on.fluid); }
    std::printf("guardian on: lowest MAP %.1f, most fluid %.0f mL\n", nadir, fluid);
    // The same search without the tachycardia rule (Guardian::under_hr = HUGE_VAL), for comparison.
    double ch = 0, cn = 1e9, cf = 0;
    for (auto& f : found) { ch = std::max(ch, f.cand.hypo); cn = std::min(cn, f.cand.nadir); cf = std::max(cf, f.cand.fluid); }
    std::printf("without the tachycardia rule (under_hr off): worst hypotension %.1f%%, lowest MAP %.1f, most fluid %.0f mL\n", ch, cn, cf);
    return nadir >= 60 && fluid <= 4000 ? 0 : 1;
}
