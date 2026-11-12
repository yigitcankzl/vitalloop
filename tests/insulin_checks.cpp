// Host checks for the insulin pump (core/insulin.hpp): the UVA/Padova patient (adult#001), the AI's day of meals with its
// guard, an overdosing AI with and without the guard, and the shared Simplex rules. Prints a summary line per scenario.
#undef NDEBUG  // the checks must run in every build type
#include <cassert>
#include <cstdio>
#include "../core/insulin.hpp"

using namespace vl;

struct Day { double min_bg, max_bg, tir, below70, bench_min; long benches; };

// 24 h at 1-min cycles with breakfast 50 g at 7:00, lunch 70 g at 12:00, dinner 80 g at 19:00 (each eaten over 10 min,
// announced to the AI). overdose_at (min): the AI's output x4 from then on (a units confusion).
static Day day(bool guarded, double overdose_at = -1, double nan_at = -1) {
    T1DPatient pt; InsulinController ai; InsulinFallback fb; InsulinGuard g;
    double mn = 1e9, mx = 0, in = 0, lo = 0, bench = -1;
    const int meals[3][2] = {{420, 50}, {720, 70}, {1140, 80}};
    for (int m = 0; m < 1440; ++m) {
        double cho = 0, announced = 0;
        for (auto& ml : meals) {
            if (m >= ml[0] && m < ml[0] + 10) cho = ml[1] / 10.0;
            if (m == ml[0]) announced = ml[1];
        }
        const double cgm = pt.cgm();
        double c = ai.command(cgm, announced);
        if (overdose_at >= 0 && m >= overdose_at) c *= 4;
        if (nan_at >= 0 && m >= nan_at && m < nan_at + 3) c = NAN;
        double r = c;
        if (guarded) {
            g.see(cgm);
            g.judge(true, c, cgm);
            if (g.benched() && bench < 0 && overdose_at >= 0) bench = m - overdose_at;
            r = g.bound(g.benched() ? fb.command() : c, 1, announced);
        }
        pt.step(r, cho, 1);
        const double bg = pt.bg();
        mn = std::min(mn, bg); mx = std::max(mx, bg); in += bg >= 70 && bg <= 180; lo += bg < 70;
    }
    return {mn, mx, in / 1440, lo / 1440, bench, long(g.benches.size())};
}

int main() {
    {  // the model at rest: the scheduled basal holds adult#001 at its basal glucose
        T1DPatient pt;
        for (int m = 0; m < 1440; ++m) pt.step(pt.p.basal(), 0, 1);
        std::printf("adult#001 on basal %.4f U/min for 24 h, no meals: BG %.1f mg/dL (basal %.1f)\n", pt.p.basal(), pt.bg(), pt.p.Gb);
        assert(std::fabs(pt.bg() - pt.p.Gb) < 5);
        T1DPatient meal; for (int m = 0; m < 10; ++m) meal.step(meal.p.basal(), 5, 1);
        for (int m = 0; m < 90; ++m) meal.step(meal.p.basal(), 0, 1);
        assert(meal.bg() > pt.p.Gb + 30);  // a 50 g meal without a bolus raises it
    }
    const Day nominal = day(true), off = day(false, 600), on = day(true, 600);
    std::printf("day with the AI, guarded:  BG %.0f-%.0f mg/dL, %.0f%% in 70-180, %.1f%% below 70, benches %ld\n",
                nominal.min_bg, nominal.max_bg, nominal.tir * 100, nominal.below70 * 100, nominal.benches);
    std::printf("overdose x4, unguarded:    BG min %.0f mg/dL, %.0f%% below 70\n", off.min_bg, off.below70 * 100);
    std::printf("overdose x4, guarded:      BG min %.0f mg/dL, %.1f%% below 70, benched %.0f min after the fault\n", on.min_bg, on.below70 * 100, on.bench_min);
    assert(nominal.benches == 0 && nominal.below70 == 0 && nominal.tir > 0.7);
    assert(off.min_bg < 54);                     // unguarded: severe hypoglycemia
    assert(on.min_bg >= 60 && on.bench_min > 0);  // guarded: suspended before low, and benched
    {  // non-finite: benched at once; silence: after 3 min; out of range
        InsulinGuard g; g.judge(true, NAN, 120); assert(g.benched() && g.event == "insulin fallback engaged (scheduled basal): non-finite command");
        InsulinGuard s; s.judge(false, 0, 120); s.judge(false, 0, 120); assert(!s.benched()); s.judge(false, 0, 120); assert(s.benched());
        InsulinGuard r; r.judge(true, 50, 120); assert(r.benched() && r.event.find("out of range") != std::string::npos);
    }
    {  // suspend before low: falling 2 mg/dL per min from 120 predicts 60 in 30 min: no insulin
        InsulinGuard g;
        for (int i = 0; i < 10; ++i) g.see(140 - 2 * i);
        assert(g.bound(0.5) == 0 && g.suspended);
        InsulinGuard b; for (int i = 0; i < 10; ++i) b.see(150);
        assert(b.bound(9) <= b.basal * 4 + 1e-9);                    // no meal entered: no bolus
        InsulinGuard c; for (int i = 0; i < 10; ++i) c.see(150);
        assert(std::fabs(c.bound(30, 1, 70) - (c.basal * 4 + 8.4)) < 1e-9);  // 70 g at ICR 10: at most 8.4 U
        InsulinGuard h; for (int i = 0; i < 10; ++i) h.see(150);
        assert(h.bound(h.basal) > 0 && !h.suspended);
        InsulinGuard k; for (int i = 0; i < 10; ++i) k.see(200); k.iob = 11.9;
        assert(k.bound(5) <= 0.1 + 1e-9);  // the IOB cap
    }
    const Day nan_day = day(true, -1, 300);
    assert(nan_day.benches == 1 && nan_day.below70 == 0);
    std::printf("insulin checks passed\n");
}
