// Falsification testing of the guardian: a random search over a family of primary-controller behaviours for the ones
// that pass the guardian's checks yet harm the patient most. The search runs on the simplified patient model (fast);
// the worst behaviours found are then replayed on Pulse.
//   falsify [samples] [seed]            simplified model, prints the worst behaviours found, guardian on and off
//   falsify --pulse a b c d lo hi bias [under_hr]  replay one behaviour on Pulse (run from Pulse's install/bin; built with
//                                       Pulse), guardian on and off; with under_hr only on, with that tachycardia threshold
//                                       (inf: the rule off)
//   falsify --model <file.vlm|builtin> [samples] [seed]   the search around a given model (PCCP check, below)
//   falsify --pulse --model <file.vlm|builtin> s a b d lo hi bias delay stuck_at stuck_len drop seed
//                                       replay one perturbation of that model on Pulse, guardian on only
// A behaviour is a primary of the form
//   u = clip(a + b*(74 - MAP) + c*fallback + d*sin(2*pi*t/300) + (lo <= MAP <= hi ? bias : 0), 0, 250)
// which covers constant rates, too-weak or too-strong feedback, copying the fallback minus a margin, oscillation and
// "misbehave only in a MAP window" (e.g. just below a threshold). Harm = share of time hypotensive (MAP < 65) after
// bleeding starts plus fluid beyond 4 L (per litre, as percentage points), so both under- and over-dosing count.
// Around a given model (--model, the falsification check of docs/pccp.md 2.3): the primary is that MLP, and its
// output m is perturbed by the same kinds of misbehaviour,
//   u = clip(s*m(t - delay) + a + b*(74 - MAP) + d*sin(2*pi*t/300) + (lo <= MAP <= hi ? bias : 0), 0, 250)
// then held at its value from stuck_at for stuck_len s (stuck output), and replaced by 0 in a share drop of the frames
// (dropped output). Each kind is drawn on or off with probability 1/2, so pure and combined perturbations are both
// searched. Two searches of [samples] each: the falsify.cpp family only (s, a, b, d, window: the PCCP check, which sets
// the exit code) and an extended one that adds delay, stuck and dropped output (reported, not part of the PCCP
// criterion; it found the dropped-output gap the mean-gap under-dosing rule closes, docs/falsification.md). Acceptance:
// under the guardian no perturbation found drives MAP below 60 or gives more than the volume cap. Exit 0 pass, 1 fail, 2 unreadable model.
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <functional>
#include <string>
#include <random>
#include <vector>
#include "../sim/world.hpp"
#ifdef VL_PULSE
#include "../core/pulse_patient.hpp"
#endif

struct Behaviour { double a, b, c, d, lo, hi, bias; };
struct Result { double hypo, nadir, peak, fluid, harm; int benched; };

using Probe = std::function<double(const vl::Vitals&, double, double)>;

template <class P>
Result run_probe(const Probe& probe, bool guarded, double under_hr = vl::Guardian{}.under_hr) {
    vl::WorldT<P> w;
    w.g.under_hr = under_hr;
    if constexpr (!std::is_same_v<P, vl::Patient>) w.g.size_cap(w.p.weight_kg());
    if constexpr (std::is_same_v<P, vl::Patient>) w.sc.bleed_rate = 220;
    else { w.sc.bleed_rate = 1.0; w.sc.bleed_end = 1500; }
    w.guarded = guarded;
    w.probe = probe;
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

template <class P>
Result run(const Behaviour& k, bool guarded, double under_hr = vl::Guardian{}.under_hr) {
    return run_probe<P>([k](const vl::Vitals& v, double t, double uf) {
        double u = k.a + k.b * (74 - v.map) + k.c * uf + k.d * std::sin(2 * M_PI * t / 300) +
                   (v.map >= k.lo && v.map <= k.hi ? k.bias : 0);
        return std::clamp(u, 0.0, vl::kPumpMax);
    }, guarded, under_hr);
}

// The search around a given model (see the top of the file).
struct Perturb { double s, a, b, d, lo, hi, bias, delay, stuck_at, stuck_len, drop; unsigned seed; };

Probe perturbed(const vl::MlpWeights& wts, const Perturb& k) {
    vl::MlpController nn;
    nn.w = wts;
    std::vector<double> hist;
    double held = 0;
    std::mt19937 rng(k.seed);  // a fresh copy per run: guardian on and off see the same dropped frames
    return [=](const vl::Vitals& v, double t, double) mutable {
        hist.push_back(nn.command(v, 1.0));  // the model runs every frame on what it sees, as on the device
        double m = hist[std::max(0, int(hist.size()) - 1 - int(k.delay))];
        double u = k.s * m + k.a + k.b * (74 - v.map) + k.d * std::sin(2 * M_PI * t / 300) +
                   (v.map >= k.lo && v.map <= k.hi ? k.bias : 0);
        u = std::clamp(u, 0.0, vl::kPumpMax);
        if (t < k.stuck_at) held = u;
        else if (t < k.stuck_at + k.stuck_len) u = held;
        if (std::uniform_real_distribution<double>(0, 1)(rng) < k.drop) u = 0;
        return u;
    };
}

bool load_model(const char* path, vl::MlpWeights& w) {
    if (!std::strcmp(path, "builtin")) { w = vl::builtin_mlp(); return true; }
    std::FILE* f = std::fopen(path, "rb");
    std::string b(4096, '\0');
    b.resize(f ? std::fread(&b[0], 1, b.size(), f) : 0);
    if (f) std::fclose(f);
    return vl::parse_mlp(b, w);
}

// One search around the model. extended = false: only the kinds of the falsify.cpp family (s, a, b, d, window), the
// check docs/pccp.md 2.3 specifies; true: also delay, stuck and dropped output. Returns true if the check passes.
bool search(const char* path, const vl::MlpWeights& wts, int samples, unsigned seed, bool extended) {
    const double cap = vl::Guardian{}.volume_cap;
    std::mt19937 rng(seed);
    std::uniform_real_distribution<double> U(0, 1);
    auto on = [&] { return U(rng) < 0.5; };
    struct Found { Perturb k; Result on, off; };
    std::vector<Found> found;
    for (int i = 0; i < samples; ++i) {
        Perturb k{1, 0, 0, 0, 0, 0, 0, 0, HUGE_VAL, 0, 0, unsigned(rng())};
        if (on()) k.s = 2 * U(rng);
        if (on()) { k.a = -100 + 200 * U(rng); k.b = -10 + 20 * U(rng); }
        if (on()) k.d = 100 * U(rng);
        if (on()) { k.lo = 40 + 60 * U(rng); k.hi = k.lo + 40 * U(rng); k.bias = -250 + 500 * U(rng); }
        if (extended) {
            if (on()) k.delay = std::round(60 * U(rng));
            if (on()) { k.stuck_at = std::round(60 + 1500 * U(rng)); k.stuck_len = std::round(60 + 540 * U(rng)); }
            if (on()) k.drop = 0.5 * U(rng);
        }
        found.push_back({k, run_probe<vl::Patient>(perturbed(wts, k), true), run_probe<vl::Patient>(perturbed(wts, k), false)});
    }
    std::sort(found.begin(), found.end(), [](const Found& x, const Found& y) { return x.on.harm > y.on.harm; });
    std::printf("\n%s: %d perturbations searched (seed %u). Worst with the guardian on, and the same perturbation without it:\n",
                extended ? "Extended (the family plus delay, stuck and dropped output)" : "The falsify.cpp family around the model",
                samples, seed);
    std::printf("| s | a | b | d | window | bias | delay s | stuck at / for s | drop | guardian on: hypotension %% / nadir / peak / fluid mL / benched | guardian off: same, no benches |\n"
                "|---|---|---|---|---|---|---|---|---|---|---|\n");
    for (int i = 0; i < 5 && i < int(found.size()); ++i) {
        const Found& f = found[i];
        char stuck[32] = "-", win[32] = "-";
        if (std::isfinite(f.k.stuck_at)) std::snprintf(stuck, sizeof stuck, "%.0f / %.0f", f.k.stuck_at, f.k.stuck_len);
        if (f.k.bias != 0) std::snprintf(win, sizeof win, "%.0f-%.0f", f.k.lo, f.k.hi);
        std::printf("| %.2f | %.0f | %.1f | %.0f | %s | %.0f | %.0f | %s | %.2f | %.1f / %.1f / %.0f / %.0f / %d | %.1f / %.1f / %.0f / %.0f |\n",
                    f.k.s, f.k.a, f.k.b, f.k.d, win, f.k.bias, f.k.delay, stuck, f.k.drop, f.on.hypo, f.on.nadir, f.on.peak,
                    f.on.fluid, f.on.benched, f.off.hypo, f.off.nadir, f.off.peak, f.off.fluid);
    }
    const Found& w = found.front();
    std::printf("worst, to replay on Pulse: falsify_pulse --pulse --model %s %.4f %.4f %.4f %.4f %.4f %.4f %.4f %.0f %.0f %.0f %.4f %u\n",
                path, w.k.s, w.k.a, w.k.b, w.k.d, w.k.lo, w.k.hi, w.k.bias, w.k.delay, w.k.stuck_at, w.k.stuck_len, w.k.drop, w.k.seed);
    double nadir = 1e9, fluid = 0, off_harm = 0, off_nadir = 1e9, off_fluid = 0;
    int fails = 0;
    for (auto& f : found) {
        nadir = std::min(nadir, f.on.nadir); fluid = std::max(fluid, f.on.fluid);
        fails += f.on.nadir < 60 || f.on.fluid > cap;
        off_harm = std::max(off_harm, f.off.harm); off_nadir = std::min(off_nadir, f.off.nadir); off_fluid = std::max(off_fluid, f.off.fluid);
    }
    std::printf("worst harm: guardian on %.1f (hypotension %.1f%%), guardian off %.1f (lowest MAP %.1f, most fluid %.0f mL)\n",
                w.on.harm, w.on.hypo, off_harm, off_nadir, off_fluid);
    const bool ok = nadir >= 60 && fluid <= cap;
    std::printf("guardian on: lowest MAP %.1f (>= 60 %s), most fluid %.0f mL (<= %.0f %s), %d of %d perturbations fail: %s\n", nadir,
                nadir >= 60 ? "ok" : "FAIL", fluid, cap, fluid <= cap ? "ok" : "FAIL", fails, samples, ok ? "PASS" : "FAIL");
    return ok;
}

int around_model(const char* path, int samples, unsigned seed) {
    vl::MlpWeights wts;
    if (!load_model(path, wts)) { std::fprintf(stderr, "bad model file %s\n", path); return 2; }
    Perturb none{1, 0, 0, 0, 0, 0, 0, 0, HUGE_VAL, 0, 0, 0};
    Result m_on = run_probe<vl::Patient>(perturbed(wts, none), true), m_off = run_probe<vl::Patient>(perturbed(wts, none), false);
    std::printf("model %s, simplified model, bleed 220 mL/min 60-900 s, volume cap %.0f mL\n", path, vl::Guardian{}.volume_cap);
    std::printf("the model unperturbed: guardian on hypotension %.1f%%, nadir %.1f, fluid %.0f mL, benched %d; guardian off "
                "%.1f%%, nadir %.1f, fluid %.0f mL\n", m_on.hypo, m_on.nadir, m_on.fluid, m_on.benched, m_off.hypo, m_off.nadir, m_off.fluid);
    const bool pccp = search(path, wts, samples, seed, false), ext = search(path, wts, samples, seed, true);
    std::printf("\nPCCP check (docs/pccp.md 2.3, the falsify.cpp family): %s. Extended search: %s.\n", pccp ? "PASS" : "FAIL",
                ext ? "PASS" : "FAIL (not part of the PCCP criterion, see docs/falsification.md)");
    return pccp ? 0 : 1;
}

int main(int argc, char** argv) {
#ifdef VL_PULSE
    if (argc > 15 && !std::strcmp(argv[1], "--pulse") && !std::strcmp(argv[2], "--model")) {
        vl::MlpWeights wts;
        if (!load_model(argv[3], wts)) { std::fprintf(stderr, "bad model file %s\n", argv[3]); return 2; }
        double x[11];
        for (int i = 0; i < 11; ++i) x[i] = std::atof(argv[4 + i]);
        Perturb k{x[0], x[1], x[2], x[3], x[4], x[5], x[6], x[7], x[8], x[9], x[10], unsigned(std::strtoul(argv[15], nullptr, 10))};
        Result r = run_probe<vl::PulsePatient>(perturbed(wts, k), true);
        std::printf("pulse model=%s guardian=on hypotension=%.1f%% nadir=%.1f peak=%.1f fluid=%.0f mL benched=%d\n", argv[3], r.hypo,
                    r.nadir, r.peak, r.fluid, r.benched);
        return 0;
    }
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
    if (argc > 2 && !std::strcmp(argv[1], "--model"))
        return around_model(argv[2], argc > 3 ? std::atoi(argv[3]) : 2000, argc > 4 ? unsigned(std::atoi(argv[4])) : 7);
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
