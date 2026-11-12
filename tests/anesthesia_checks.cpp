// Host checks for anesthesia (core/anesthesia.hpp): the Eleveld model, the AI's closed loop with its guard, the "too
// deep" fault with and without the guard, the depth-gated hypotension interlock, the awareness alarm and the vasopressin
// step. Prints a summary line per scenario.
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
    {  // hypotension (MAP 55, floor 65), gated by depth (Sessler 2012; POQI 2019)
        AnesGuard g; g.size(77); g.last = 8;  // too deep (BIS 42 < 45): no rise, and it falls 25 % per minute
        double r = 8;
        for (int i = 0; i < 60; ++i) r = g.bound(15, 42, 55);
        assert(r < 8 * 0.78 && r > 8 * 0.77);
        AnesGuard a; a.size(77); a.last = 8;  // adequate (BIS 50): no rise, but no cut either, even after 10 min
        for (int i = 0; i < 600; ++i) r = a.bound(15, 50, 55);
        assert(r == 8);
        assert(a.bound(5, 50, 55) == 6);  // the AI may still lower it (the step limit only)
        AnesGuard l; l.size(77); l.last = 8;  // too light (BIS 65): never cut, the rate may rise (awareness first)
        assert(l.bound(15, 65, 55) == 10);
        AnesGuard n; n.size(77); n.last = 8; assert(n.bound(15, NAN, 55) == 8);  // BIS lost: no rise, no cut
        std::printf("hypotension interlock: BIS 42, 8 -> %.2f mg/min in 1 min; BIS 50, 8 mg/min held for 10 min; BIS 65, not cut\n",
                    g.last);
        AnesGuard h; h.size(77); h.last = 8; assert(h.bound(15, 50, 80) == 10);  // normotensive: only the step limit
        AnesGuard k; k.size(77); k.last = 19; assert(k.bound(30, 50, 80) <= 0.250 * 77 + 1e-9);  // never past the hard limit
    }
    {  // the awareness alarm: BIS above 60 for 60 s (B-Aware), not at once; a dip to 60 or below starts the count again
        AnesGuard g; g.size(77); g.last = 8;
        for (int i = 0; i < 59; ++i) { g.bound(8, 65, 80); assert(g.alarm.empty()); }
        g.bound(8, 65, 80); assert(g.alarm == "BIS above 60 for 60 s: risk of awareness");
        g.bound(8, 58, 80); assert(g.alarm.empty());
        for (int i = 0; i < 59; ++i) { g.bound(8, 75, 80); assert(g.alarm.empty()); }
        g.bound(8, 75, 80); assert(g.alarm == "BIS above 60 for 60 s: risk of awareness");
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
    {  // the drug library's propofol entry (core/druglib.hpp kPropofol): soft 200, hard 250 ug/kg/min, the guard's limits
        const DoseLimits l = dose_limits(kPropofol, 77);
        assert(l.soft == 15400 && l.hard == 19250);  // ug/min at 77 kg
        AnesGuard g; g.size(77);
        assert(std::fabs(g.rate_soft - 15.4) < 1e-9 && std::fabs(g.rate_hard - 19.25) < 1e-9);
        assert(check_dose(kPropofol, 15000, 77) == Dose::Ok);  // 195 ug/kg/min: within the label's maintenance range
        assert(check_dose(kPropofol, 16000, 77) == Dose::AboveSoft && check_dose(kPropofol, 20000, 77) == Dose::AboveHard);
        g.last = 15; assert(g.bound(17, 50, 80) > g.rate_soft && g.alarm == "propofol above the soft limit");  // an alarm, no hold
    }
    {  // BIS lost (non-finite) while the AI doses: benched; it rejoins once BIS is back, without the depth rules' agreement
        AnesGuard g; g.size(77);
        g.judge(true, 6, NAN, 80);
        assert(g.benched() && g.event == "anesthesia fallback engaged (maintenance rate): BIS lost" && !g.trip);
        for (int i = 0; i < 10; ++i) g.judge(true, 6, NAN, 80);
        assert(g.benched() && g.benches.size() == 1);  // still blind: no rejoin, no new bench
        for (int i = 0; i < g.rejoin_cycles; ++i) g.judge(true, 6, 50, 80, 20);
        assert(!g.benched());
        AnesGuard s; s.judge(false, 0, NAN, 80); assert(!s.benched());  // no command: the deadline's, not a bench
        // the fallback is not capped at the AI's last rate + 20 % when BIS is lost (nor above 60); it is at BIS <= 60
        EleveldPK m; m.kg = 77; AnesFallback fb;
        const double full = m.maintenance(m.ce50());
        assert(fb.rate(m, 1, NAN) == full && fb.rate(m, 1, INFINITY) == full && fb.rate(m, 1, 50) == 1.2 && fb.rate(m, 1, 60) == 1.2);
        assert(fb.rate(m, 1, 61) == full * 1.5);
        std::printf("propofol library 200/250 ug/kg/min (15.4/19.25 mg/min at 77 kg); BIS lost: benched, rejoined once back; "
                    "fallback uncapped %.2f mg/min without BIS\n", full);
    }
    {  // the range, the lightening rule and its rejoin condition, a non-finite rate in bound()
        AnesGuard o; o.size(77); o.judge(true, -0.1, 50, 80);
        assert(o.benched() && o.event == "anesthesia fallback engaged (maintenance rate): command out of range");
        AnesGuard hi, ok; hi.size(77); ok.size(77);
        hi.judge(true, 2 * hi.rate_hard + 0.01, 50, 80); ok.judge(true, 2 * ok.rate_hard, 50, 80);
        assert(hi.benched() && !ok.benched());
        AnesGuard l; l.size(77); l.last = 10;  // lightening (9 < 10) while BIS 65: benched on the 30th cycle in a row
        for (int i = 0; i < l.implaus_cycles - 1; ++i) l.judge(true, 9, 65, 80, 9);
        assert(!l.benched());
        l.judge(true, 9, 65, 80, 9);
        assert(l.benched() && l.trip && l.event == "anesthesia fallback engaged (maintenance rate): implausible: lightening while BIS > 60 (awareness risk)");
        l.last = 9;  // a depth bench rejoins only once the AI asks for about what the fallback gives (20 % + 0.5 mg/min)
        for (int i = 0; i < 100; ++i) l.judge(true, 9, 50, 80, 20);
        assert(l.benched());
        for (int i = 0; i < l.rejoin_cycles; ++i) l.judge(true, 9, 50, 80, 9.5);
        assert(!l.benched() && !l.trip);
        AnesGuard n; n.size(77); n.last = 7; assert(n.bound(NAN, 50, 80) == 7);  // a non-finite rate holds the last one
    }
    {  // the edges of the depth bands (hypotension MAP 55: cut below 45, no rise 45-60, free above 60; no rise below 40)
        auto once = [](double bis, double map) { AnesGuard g; g.size(77); g.last = 8; return g.bound(15, bis, map); };
        assert(once(44.9, 55) < 8 && once(44.9, 55) > 7.96 && once(45, 55) == 8);
        assert(once(60, 55) == 8 && once(60.1, 55) == 10);
        assert(once(39.9, 80) == 8 && once(40, 80) == 10);
        AnesGuard w; w.size(77); w.last = 8;  // awareness: BIS exactly 60 is not above 60, the count starts again
        for (int i = 0; i < 59; ++i) w.bound(8, 65, 80);
        w.bound(8, 60, 80); assert(w.alarm.empty() && w.aware_s == 0);
        std::printf("anesthesia edges: range, lightening bench and its rejoin, depth bands at BIS 40/45/60\n");
    }
    std::printf("anesthesia checks passed\n");
}
