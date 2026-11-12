// Host checks for the insulin pump (core/insulin.hpp): the UVA/Padova patient (adult#001), the AI's day of meals with its
// guard, an overdosing AI with and without the guard, and the shared Simplex rules. Prints a summary line per scenario.
#undef NDEBUG  // the checks must run in every build type
#include <cassert>
#include <cstdio>
#include "../core/insulin.hpp"

using namespace vl;

struct Day { double min_bg, max_bg, tir, below70, bench_min; long benches; int suspensions, shortest_susp; };

// 24 h at 1-min cycles with breakfast 50 g at 7:00, lunch 70 g at 12:00, dinner 80 g at 19:00 (each eaten over 10 min,
// announced to the AI). overdose_at (min): the AI's output x4 from then on (a units confusion).
static Day day(bool guarded, double overdose_at = -1, double nan_at = -1) {
    T1DPatient pt; InsulinController ai; InsulinFallback fb; InsulinGuard g;
    double mn = 1e9, mx = 0, in = 0, lo = 0, bench = -1;
    int susp = 0, shortest = 1 << 30, run = 0;  // suspensions that ended, the shortest (min), the current one's length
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
            if (g.suspended) ++run;
            else if (run > 0) { ++susp; shortest = std::min(shortest, run); run = 0; }
        }
        pt.step(r, cho, 1);
        const double bg = pt.bg();
        mn = std::min(mn, bg); mx = std::max(mx, bg); in += bg >= 70 && bg <= 180; lo += bg < 70;
    }
    return {mn, mx, in / 1440, lo / 1440, bench, long(g.benches.size()), susp, shortest};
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
    // The suspend/resume cycle under a lasting overdose (the QNX ap-overdose run shows it every 20-30 min of the day): each
    // resume lets the x4 AI raise the insulin on board again until the prediction falls below 80 once more. The minimum
    // suspension is counted in the guard's cycles, one minute each (one frame of vl-t1d): no suspension ends before 10.
    std::printf("overdose x4, guarded:      %d suspensions, the shortest %d min (at least %.0f)\n", on.suspensions, on.shortest_susp, InsulinGuard{}.min_suspend);
    assert(on.suspensions > 1 && on.shortest_susp >= InsulinGuard{}.min_suspend);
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
        InsulinGuard k; for (int i = 0; i < 10; ++i) k.see(200); k.seed_iob(11.9);
        assert(k.bound(5) <= 0.1 + 1e-9);  // the IOB cap
    }
    {  // insulin on board: Loop's exponential curve (action 360 min, peak 75 min) over a per-minute dose history
        assert(iob_fraction(0) == 1 && std::fabs(iob_fraction(1e-9) - 1) < 1e-9);             // IOB(0) = 1
        assert(std::fabs(iob_fraction(360 - 1e-9)) < 1e-9 && iob_fraction(360) == 0);          // IOB(td) = 0
        for (double t = 1; t <= 360; t += 1) assert(iob_fraction(t) < iob_fraction(t - 1));   // only ever falls
        assert(std::fabs(iob_fraction(60) - 0.779) < 0.001 && std::fabs(iob_fraction(120) - 0.450) < 0.001);
        InsulinGuard g; for (int i = 0; i < 10; ++i) g.see(150);
        g.bound(5, 1, 50);  // a 5 U meal bolus (50 g: at most 6 U)
        const double given = g.iob;
        for (int m = 0; m < 60; ++m) g.bound(0);
        const double after60 = g.iob;
        for (int m = 0; m < 300; ++m) g.bound(0);
        assert(std::fabs(given - 5) < 1e-12 && std::fabs(after60 - 5 * iob_fraction(60)) < 1e-12 && g.iob == 0 && g.doses.empty());
        InsulinGuard b; for (int i = 0; i < 10; ++i) b.see(150);  // the scheduled basal for 10 h: its steady IOB
        for (int m = 0; m < 600; ++m) b.bound(b.basal);
        assert(b.doses.size() == 360 && std::fabs(b.iob - b.iob_basal()) < 1e-9 && std::fabs(b.iob_basal() / b.basal - 121.8) < 0.1);
        InsulinGuard s; s.seed_iob(3);  // a guardian restart: the persisted total as one dose aged 0
        assert(s.iob == 3 && s.doses.size() == 1);
        std::printf("IOB (Loop exponential, 360/75 min): %.0f%% left after 60 min, %.0f%% after 120, 0 after 360; basal's steady IOB %.2f U\n",
                    iob_fraction(60) * 100, iob_fraction(120) * 100, b.iob_basal());
    }
    const Day nan_day = day(true, -1, 300);
    assert(nan_day.benches == 1 && nan_day.below70 == 0);
    {  // the pump (qnx/vl_t1d.cpp, vl::PumpCommand): an 8 U meal bolus, then 3 missed frames: delivered once, never again
        PumpCommand p;
        const double bolus = 8 + p.basal;
        p.write(bolus);
        double total = 0, d[4];
        for (double& x : d) total += x = p.step();
        assert(d[0] == bolus && d[1] == p.basal && d[2] == p.basal && d[3] == p.basal);
        assert(p.silence() && std::fabs(total - (8 + 4 * p.basal)) < 1e-12);  // silence: no fresh command for 3 steps
        p.write(p.basal * 2); assert(p.step() == p.basal * 2 && !p.silence());  // a fresh command ends the silence
        PumpCommand q; q.step(); q.step(); assert(!q.silence()); q.step(); assert(q.silence());
        std::printf("pump: an 8 U bolus followed by 3 missed frames delivers %.2f U in 4 min (held, it delivered %.2f U)\n", total, 4 * bolus);
    }
    {  // CGM lost (non-finite) while the AI doses: benched; the scheduled basal, no suspend decision on stale data
        InsulinGuard g;
        for (int i = 0; i < 10; ++i) { g.see(140 - 2 * i); g.judge(true, g.basal, 140 - 2 * i); }  // falling: low predicted
        g.see(NAN); g.judge(true, g.basal, NAN);
        assert(g.benched() && g.event == "insulin fallback engaged (scheduled basal): CGM lost");
        assert(g.bound(InsulinFallback{}.command()) == g.basal && !g.suspended);  // no suspend on the stale trend
        InsulinGuard s;
        for (int i = 0; i < 10; ++i) s.see(140 - 2 * i);
        assert(s.bound(0.5) == 0 && s.suspended);
        for (int i = 0; i < 20; ++i) { s.see(NAN); assert(s.bound(s.basal) == 0 && s.suspended); }  // nor a resume on it
        s.see(150); s.see(150); s.see(150);
        for (int i = 0; i < 3; ++i) s.bound(s.basal);
        assert(!s.suspended);  // back: decided on fresh readings
        std::printf("CGM lost: benched, scheduled basal, no suspend or resume until it reads again\n");
    }
    {  // rules no other check reaches
        InsulinGuard n, ok; n.judge(true, -0.01, 120); ok.judge(true, ok.basal * ok.max_basal_x + ok.max_bolus, 120);
        assert(n.benched() && n.event.find("out of range") != std::string::npos && !ok.benched());
        InsulinGuard d;  // dosing above basal while CGM < 90: benched on the 15th minute in a row
        for (int i = 0; i < d.low_dose_cycles - 1; ++i) d.judge(true, d.basal * 2, 85);
        assert(!d.benched());
        d.judge(true, d.basal * 2, 85);
        assert(d.benched() && d.event == "insulin fallback engaged (scheduled basal): implausible: dosing above basal while CGM < 90 for 15 min");
        InsulinGuard at_basal, at90, broken;  // at basal, at CGM 90, or with a minute at basal in between: never
        for (int i = 0; i < 100; ++i) {
            at_basal.judge(true, at_basal.basal, 85); at90.judge(true, at90.basal * 2, 90);
            broken.judge(true, i % 14 ? broken.basal * 2 : broken.basal, 85);
        }
        assert(!at_basal.benched() && !at90.benched() && !broken.benched());
        // bound(): a non-finite command delivers nothing; a non-finite or negative meal entry allows no bolus; any meal at
        // most 10 U
        InsulinGuard nf, mn, mneg, big;
        for (InsulinGuard* g : {&nf, &mn, &mneg, &big}) for (int i = 0; i < 10; ++i) g->see(150);
        assert(nf.bound(NAN) == 0);
        assert(mn.bound(9, 1, NAN) == mn.basal * 4 && mneg.bound(9, 1, -50) == mneg.basal * 4);
        assert(std::fabs(big.bound(30, 1, 200) - (big.basal * 4 + 10)) < 1e-9);
        // the IOB cap alone (CGM high enough that the prediction does not suspend): a meal bolus is cut to what is left
        // under 12 U (the IOB-cap check above suspends first, so it passes without the cap)
        InsulinGuard k; for (int i = 0; i < 10; ++i) k.see(450);
        k.seed_iob(11.9);
        const double r = k.bound(5, 1, 50);
        assert(!k.suspended && std::fabs(r - (k.max_iob - 11.9)) < 1e-9 && k.iob <= k.max_iob + 1e-9);
        InsulinGuard ks; for (int i = 0; i < 10; ++i) ks.see(200); ks.seed_iob(11.9); ks.bound(5);
        assert(ks.suspended);
        // a restored insulin on board out of range: NaN or negative is taken as at the cap (no bolus room until it decays;
        // a negative total would widen the cap, 0 would leave the full 12 U), above the cap as at the cap and nothing is
        // given (the cap alone: no prediction effect)
        InsulinGuard s1, s2, s3; assert(!s1.seed_iob(NAN) && !s2.seed_iob(-3));
        assert(s1.iob == s1.max_iob && s1.doses.size() == 1 && s2.iob == s2.max_iob && s2.doses.size() == 1);
        for (int i = 0; i < 10; ++i) s3.see(150);
        s3.isf = 0; s3.seed_iob(50);
        assert(s3.bound(5, 1, 50) == 0 && !s3.suspended);
        // a restored suspension lasts at least min_suspend again
        InsulinGuard rs; rs.suspended = true; for (int i = 0; i < 10; ++i) rs.see(200);
        for (int i = 0; i < rs.min_suspend - 1; ++i) { assert(rs.bound(rs.basal) == 0); assert(rs.suspended); }
        rs.bound(rs.basal); assert(!rs.suspended);
        std::printf("insulin edges: range, dosing-while-low bench, no bolus without a valid meal, IOB cap, restored IOB and suspension\n");
    }
    std::printf("insulin checks passed\n");
}
