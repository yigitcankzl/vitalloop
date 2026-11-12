// Host checks for anesthesia (core/anesthesia.hpp): the Eleveld model, the AI's closed loop with its guard, the "too
// deep" fault with and without the guard, the hypotension interlock and the vasopressin step. Prints a summary line per
// scenario.
#undef NDEBUG  // the checks must run in every build type
#include <cassert>
#include <cstdio>
#include "../core/anesthesia.hpp"

using namespace vl;

struct Res { double min_bis, max_bis, bis_end, in_band, bench_s; long benches; bool fb_end; };

// 60 min at 1 s cycles: the AI induces and maintains; fault_at (s): it aims for BIS 20 from then on.
static Res run(bool guarded, double fault_at = -1, double nan_at = -1) {
    EleveldPK pt; pt.kg = 77; pt.age = 40;
    pt.bolus(2 * 77);  // the anesthetist's induction
    AnesController ai; AnesFallback fb; AnesGuard g; g.size(77);
    double min_bis = 100, max_bis = 0, in = 0, n = 0, bench_s = -1, last_ok = 0;
    for (int t = 0; t < 3600; ++t) {
        const double bis = pt.bis();
        if (fault_at >= 0 && t >= fault_at) ai.target = 20;
        double c = ai.command(bis, 1);
        if (nan_at >= 0 && t >= nan_at && t < nan_at + 5) c = NAN;
        double r = c;
        if (guarded) {
            const double f = fb.rate(pt, last_ok, bis);
            g.judge(true, c, bis, 80, f);
            if (g.benched() && bench_s < 0 && fault_at >= 0 && t >= fault_at) bench_s = t - fault_at;
            r = g.bound(g.benched() ? f : c, bis, 80);
            if (!g.benched()) last_ok = r;
        }
        pt.step(r, 1);
        if (t >= 600) { min_bis = std::min(min_bis, bis); max_bis = std::max(max_bis, bis); in += bis >= 40 && bis <= 60; ++n; }
    }
    return {min_bis, max_bis, pt.bis(), in / n, bench_s, long(g.benches.size()), g.benched()};
}

int main() {
    {  // the model: 7 mg/min (91 ug/kg/min at 77 kg) for an hour reaches a surgical depth
        EleveldPK pt; pt.kg = 77; pt.age = 40;
        for (int t = 0; t < 3600; ++t) pt.step(7, 1);
        std::printf("Eleveld, 7 mg/min for 60 min: Cp %.2f ug/mL, Ce %.2f, BIS %.1f\n", pt.cp(), pt.ce, pt.bis());
        assert(pt.bis() > 25 && pt.bis() < 60 && std::fabs(pt.ce - pt.cp()) < 0.3);
        EleveldPK awake; assert(std::fabs(awake.bis() - 93) < 1e-9);  // no drug: BIS = E0
    }
    const Res nominal = run(true), off = run(false, 900), on = run(true, 900);
    std::printf("nominal, guarded:    BIS %.1f-%.1f after 10 min, %.0f%% in 40-60, benches %ld\n", nominal.min_bis, nominal.max_bis, nominal.in_band * 100, nominal.benches);
    std::printf("too deep, unguarded: BIS min %.1f, end %.1f\n", off.min_bis, off.bis_end);
    std::printf("too deep, guarded:   BIS min %.1f, end %.1f, benched %.0f s after the fault, fallback at the end=%d\n", on.min_bis, on.bis_end, on.bench_s, on.fb_end);
    assert(nominal.benches == 0 && nominal.in_band > 0.95);
    assert(off.min_bis < 30);                                   // unguarded, the fault drives BIS far below 40
    assert(on.bench_s > 0 && on.fb_end && on.min_bis > 30 && on.bis_end > 40);  // guarded: benched, back in the band
    {  // non-finite: benched at once; silence: after 3 cycles
        AnesGuard g; g.judge(true, NAN, 50, 80); assert(g.benched() && g.event == "anesthesia fallback engaged (maintenance rate): non-finite command");
        AnesGuard s; s.judge(false, 0, 50, 80); s.judge(false, 0, 50, 80); assert(!s.benched()); s.judge(false, 0, 50, 80); assert(s.benched());
    }
    {  // hypotension: the rate may not rise and falls 25 % per minute
        AnesGuard g; g.size(77); g.last = 8;
        double r = 8;
        for (int i = 0; i < 60; ++i) r = g.bound(15, 50, 55);
        assert(r < 8 * 0.78 && r > 8 * 0.77);
        AnesGuard h; h.size(77); h.last = 8; assert(h.bound(15, 50, 80) == 10);  // normotensive: only the step limit
        AnesGuard k; k.size(77); k.last = 19; assert(k.bound(30, 50, 80) <= 0.250 * 77 + 1e-9);  // never past the hard limit
    }
    {  // vasopressin: after 5 min with norepinephrine at its limit and MAP below the floor; off after 5 min 10 above it
        VasopressinStep v;
        for (int i = 0; i < 299; ++i) assert(v.update(58, 65, true, 1) == 0);
        assert(v.update(58, 65, true, 1) == 1.0 && v.on);
        for (int i = 0; i < 299; ++i) v.update(76, 65, false, 1);
        assert(v.on); v.update(76, 65, false, 1); assert(!v.on);
        VasopressinStep w; for (int i = 0; i < 600; ++i) w.update(58, 65, false, 1); assert(!w.on);  // norepinephrine first
    }
    const Res nan_run = run(true, -1, 1200);
    assert(nan_run.benches == 1 && !nan_run.fb_end && nan_run.in_band > 0.9);  // benched, rejoined, depth kept
    std::printf("anesthesia checks passed\n");
}
