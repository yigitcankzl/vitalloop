// Small checks of guardian logic the scenario tests do not reach: clinician takeover and resume, model probation, the MAP order.
#undef NDEBUG  // the checks must run in every build type
#include <cassert>
#include <cstdio>
#include "../core/vitalloop.hpp"
#include "../core/bedside.hpp"
#include "../sim/world.hpp"
using namespace vl;

int main() {
    Vitals low{60, 110, 97, 10}, ok{74, 90, 97, 10};
    // takeover: the clinician's rate drives, bounded by the step limit; the primary cannot take over meanwhile
    Guardian g;
    g.take_over(400);  // clamped to the pump's maximum
    assert(g.manual_rate == kPumpMax);
    double u = g.arbitrate(true, 0, 0, low, 1);
    assert(u == kPumpMax);  // not impeded: no step limit, only the pump's range
    for (int i = 0; i < 20; ++i) g.arbitrate(true, NAN, 0, low, 1);  // a broken primary while manual: no switch
    assert(g.active == Source::Primary && g.manual);
    g.take_over(100);
    for (int i = 0; i < 10; ++i) u = g.arbitrate(true, 0, 0, ok, 1);
    assert(u == 100);
    // resume: what was given by hand counts against the cap; closed loop restarts on the fallback, primary rejoins later
    double before = g.infused;
    g.resume(500);
    assert(!g.manual && g.infused == before + 500 && g.active == Source::Fallback);
    int n = 0;
    while (g.active == Source::Fallback && n < 50) { g.arbitrate(true, 20, 20, ok, 1); ++n; }
    assert(g.active == Source::Primary && n == g.rejoin_cycles);
    g.resume(NAN);  // garbage input adds nothing
    assert(std::isfinite(g.infused));
    {  // the clinician may pass the volume cap and the MAP ceiling; an alarm says so once
        Guardian c; c.infused = 3990; c.take_over(200);
        Vitals high{95, 80, 97, 10};
        double r = c.arbitrate(true, 0, 0, high, 6);
        assert(r == 200 && c.infused > c.volume_cap && c.alarm_event.find("passed the 4 L") != std::string::npos);
        c.arbitrate(true, 0, 0, high, 1);
        assert(c.alarm_event.empty());
    }
    {  // patient-sized volume cap: mL/kg of the admission weight; the default patient (and an unknown weight) keeps 4 L
        Guardian c;
        assert(c.volume_cap == 4000);
        c.size_cap(77.19); assert(c.volume_cap == 4000);  // Pulse's standard male, every recorded run
        c.size_cap(83.95); assert(c.volume_cap == 4350);  // Hassan
        c.size_cap(52.23); assert(c.volume_cap == 2707);  // Underweight
        for (double bad : {double(NAN), double(INFINITY), -70.0, 0.0, 10.0, 300.0}) { c.size_cap(bad); assert(c.volume_cap == 4000); }
        c.cap_ml_per_kg = 30; c.size_cap(70); assert(c.volume_cap == 2100);  // configurable
        Guardian s; s.size_cap(52.23); s.infused = 2650;  // the pump stops at the sized cap, not at 4 L
        for (int i = 0; i < 120; ++i) s.arbitrate(true, 250, 220, low, 1);
        assert(std::fabs(s.infused - 2707) < 1e-6 && s.last_u == 0 && s.alarm.rfind("volume cap reached", 0) == 0);
        Guardian m; m.size_cap(83.95); m.infused = 4340; m.take_over(200);  // the clinician's alarm names the sized cap
        m.arbitrate(true, 0, 0, ok, 6);
        assert(m.alarm_event.find("passed the 4.35 L volume cap") != std::string::npos);
    }
    {  // low-response alarm: an ordinary resuscitation (MAP rising at the pump limit) raises none; a MAP that rises less
       // than 5 mmHg over 1 L at the limit does; so does one still falling after 250 mL
        Guardian r; Vitals v{58, 120, 97, 10};
        for (int i = 0; i < 600; ++i) { v.map = std::min(64.9, 58 + 0.05 * i); r.bound(250, v, 1); assert(r.alarm.empty()); }
        Guardian f; Vitals w{60, 120, 97, 10};
        int at = -1;
        for (int i = 0; i < 400 && at < 0; ++i) { w.map = 60 + 0.01 * i; f.bound(250, w, 1); if (!f.alarm.empty()) at = i; }
        assert(at > 0 && f.sat_ml >= 1000 && f.alarm.rfind("saturated: low response to fluid", 0) == 0);  // +4 mmHg over 1 L
        f.bound(250, Vitals{66, 110, 97, 10}, 1);
        assert(f.alarm.empty() && f.sat_ml == 0);
        // a rapid collapse at the limit (tension pneumothorax: 64.7 -> 60.3 over 30 s in secure-pneumothorax) alarms after
        // sat_window s, long before 250 mL; a fall of less than sat_fall over the window does not
        Guardian c; c.last_u = 220; Vitals x{64.9, 120, 97, 10};
        at = -1;
        for (int i = 0; i < 60 && at < 0; ++i) { x.map = 64.9 - 0.15 * i; c.bound(220, x, 1); if (!c.alarm.empty()) at = i; }
        assert(at >= 29 && at <= 31 && c.sat_ml < 250 && c.alarm.rfind("saturated: low response", 0) == 0);
        Guardian slow; slow.last_u = 220; Vitals y{64.9, 120, 97, 10};
        for (int i = 0; i < 60; ++i) { y.map = 64.9 - 0.05 * i; slow.bound(220, y, 1); assert(slow.alarm.empty()); }
    }
    {  // tachycardia as hidden hypovolemia (on by default): MAP 68 but HR 110 and the primary asks for far less than the
       // fallback: benched after 10 cycles; the same at HR 90 is not
        Guardian t; Vitals tachy{68, 110, 97, 10}, calm{68, 90, 97, 10};
        assert(t.under_hr == 100);
        for (int i = 0; i < 9; ++i) t.arbitrate(true, 0, 100, tachy, 1);
        assert(t.active == Source::Primary);
        t.arbitrate(true, 0, 100, tachy, 1);
        assert(t.active == Source::Fallback && t.event == "fallback engaged: implausible: under-dosing while tachycardic (compensated shock)");
        Guardian c2;
        for (int i = 0; i < 50; ++i) c2.arbitrate(true, 0, 100, calm, 1);
        assert(c2.active == Source::Primary);
    }
    {  // under-dosing by the mean gap (tests/falsify.cpp --model, extended search): hypotensive, a primary that asks
       // for the fallback's 150 every other frame and 0 in between never has two low frames in a row, but its mean gap
       // (75 mL/min) is past the 30 mL/min margin: from frame 10 (window full) every frame counts, benched at frame 19
        Guardian d; Vitals v{60, 90, 97, 10};
        int at = -1;
        for (int i = 0; i < 40 && at < 0; ++i) { d.arbitrate(true, i % 2 ? 0 : 150, 150, v, 1); if (d.active == Source::Fallback) at = i; }
        assert(at == 2 * d.under_cycles - 2 && d.event == "fallback engaged: implausible: under-dosing while hypotensive");
        // chatter with a mean gap within the margin (150/100: mean 25) is not benched (each 50 mL/min frame counts alone,
        // as before), nor is 0/150 chatter while the patient is neither hypotensive nor tachycardic
        Guardian e, f; Vitals ok{70, 90, 97, 10};
        for (int i = 0; i < 100; ++i) { e.arbitrate(true, i % 2 ? 100 : 150, 150, v, 1); f.arbitrate(true, i % 2 ? 0 : 150, 150, ok, 1); }
        assert(e.active == Source::Primary && e.under <= 1 && f.active == Source::Primary && f.under == 0);
        // a non-finite command is benched as such and leaves no NaN in the window
        Guardian n; n.arbitrate(true, NAN, 150, v, 1);
        assert(n.gaps.empty() && n.event == "fallback engaged: non-finite command");
    }
    {  // repeated faults: the third bench within 10 min locks the primary out until a clinician clears it
        Guardian l; Vitals v{72, 90, 97, 10};
        auto bench_and_heal = [&](Guardian& g, int heal) {
            g.arbitrate(true, NAN, 20, v, 1);
            for (int i = 0; i < heal; ++i) g.arbitrate(true, 20, 20, v, 1);
        };
        bench_and_heal(l, 20); assert(l.active == Source::Primary && !l.locked);
        bench_and_heal(l, 20); assert(l.active == Source::Primary && !l.locked);
        l.arbitrate(true, NAN, 20, v, 1);
        assert(l.locked && l.event.find("primary locked out: benched 3 times in 10 min") != std::string::npos);
        for (int i = 0; i < 1000; ++i) l.arbitrate(true, 20, 20, v, 1);
        assert(l.active == Source::Fallback);  // healthy for 1000 s: still benched
        l.ack_lockout();  // the rejoin count starts at the clear, as the console says ("after 10 valid cycles")
        for (int i = 0; i < l.rejoin_cycles - 1; ++i) l.arbitrate(true, 20, 20, v, 1);
        assert(l.active == Source::Fallback);
        l.arbitrate(true, 20, 20, v, 1);
        assert(l.active == Source::Primary && l.event == "primary rejoined");
        Guardian s;  // three benches spread over more than 10 min: no lockout
        for (int k = 0; k < 3; ++k) bench_and_heal(s, 400);
        assert(!s.locked && s.active == Source::Primary);
        Guardian r; for (int k = 0; k < 3; ++k) bench_and_heal(r, 20);  // a clinician's resume after a takeover clears it too
        assert(r.locked); r.take_over(50); r.resume(0); assert(!r.locked);
    }
    {  // pressor titration: at most 2 ug/min per minute (1 s cycles), whatever the controller asks; a runaway is capped
        PressorGuard pg; Vitals vaso{55, 80, 97, 10};
        double ne = 0;
        for (int i = 0; i < 60; ++i) ne = pg.bound(30, vaso, 2000);
        assert(std::fabs(ne - 2) < 1e-9);
        for (int i = 0; i < 60 * 14; ++i) ne = pg.bound(500, vaso, 2000);  // runaway: capped, and still ramping
        assert(std::fabs(ne - 30) < 1e-6 && pg.why_last == "pressor capped at 30 ug/min");
    }
    {  // the clinician's pressor order: `early` (vasoplegia) lifts the fluid-first and tachycardia gates, nothing else
        Vitals tachy_vaso{55, 115, 97, 10}, high{90, 80, 97, 10};
        PressorGuard d, e; e.early = true;
        assert(!d.early);  // default: unchanged behaviour
        double nd = 0, nearly = 0;
        for (int i = 0; i < 60; ++i) { nd = d.bound(30, tachy_vaso, 0); nearly = e.bound(30, tachy_vaso, 0); }
        assert(nd == 0 && d.why_last == "pressor held: fluid first (< 1 L given)" && std::fabs(nearly - 2) < 1e-9);  // still 2 per minute
        d.bound(30, tachy_vaso, 2000); assert(d.why_last == "pressor held: tachycardic (hypovolemia likely)");
        for (int i = 0; i < 60 * 15; ++i) nearly = e.bound(500, tachy_vaso, 0);
        assert(std::fabs(nearly - 30) < 1e-6 && e.why_last == "pressor capped at 30 ug/min");  // the cap stays
        e.bound(30, high, 0); assert(e.why_last == "pressor held: MAP above 85");              // the MAP ceiling stays
        // the asymmetric limit: up 2 ug/min per minute; down 25% of the dose per minute (at least 2) above the ceiling or
        // at a gate; down 2 ug/min per minute otherwise
        const Vitals vaso{55, 80, 97, 10};
        PressorGuard a; a.last = 24;
        double na = a.bound(0, vaso, 2000); assert(std::fabs(na - (24 - 2.0 / 60)) < 1e-9);  // a command of 0, no gate: 2 per minute
        a.last = 24; na = a.bound(24, high, 2000); assert(std::fabs(na - 24 * (1 - 0.25 / 60)) < 1e-9);   // MAP above 85
        a.last = 24; na = a.bound(24, Vitals{70, 110, 97, 10}, 2000); assert(std::fabs(na - 24 * (1 - 0.25 / 60)) < 1e-9);  // HR gate
        a.last = 4; na = a.bound(4, high, 2000); assert(std::fabs(na - (4 - 2.0 / 60)) < 1e-9);  // at least 2 ug/min per minute
        a.last = 24; for (int i = 0; i < 60; ++i) na = a.bound(24, high, 2000);
        assert(std::fabs(na - 24 * std::pow(1 - 0.25 / 60, 60)) < 1e-9 && na < 18.8);  // 24 -> 18.7 in a minute (was 22)
        a.last = 10; na = a.bound(500, vaso, 2000); assert(std::fabs(na - (10 + 2.0 / 60)) < 1e-9);  // up: 2 ug/min per minute
        // the guardian's own step (the primary not the source): up below the order's floor, down above target + 5
        PressorGuard s; s.last = 6;
        assert(s.step(Vitals{60, 80, 97, 10}, 65, 74) == 6 + s.max_step && s.step(Vitals{70, 80, 97, 10}, 65, 74) == 6 &&
               s.step(Vitals{80, 80, 97, 10}, 65, 74) == 6 - s.max_step && s.step(Vitals{55, 80, 97, 10}, 50, 60) == 6);
        double ns = 0; s.last = 0;
        for (int i = 0; i < 120; ++i) ns = s.bound(s.step(vaso, 65, 74), vaso, 2000);
        assert(std::fabs(ns - 4) < 1e-9);  // 2 ug/min per minute
        for (int i = 0; i < 60; ++i) ns = s.bound(s.step(vaso, 65, 74), vaso, 500);
        assert(ns < 4 * std::pow(1 - 0.25 / 60, 59) && s.why_last == "pressor held: fluid first (< 1 L given)");  // the gates hold
        s.early = true; s.last = 0;
        for (int i = 0; i < 60; ++i) ns = s.bound(s.step(vaso, 65, 74), vaso, 500);
        assert(std::fabs(ns - 2) < 1e-9);  // unless `pressor early`
        // under the step, held at the soft limit: "dose confirm nor" lets it go on up to the hard limit
        PressorGuard c; c.last = 30;
        c.bound(c.step(vaso, 65, 74), vaso, 2000);
        assert(c.above_soft && c.last == 30);
        c.confirm(true);
        assert(c.confirmed && c.confirmed_max == c.hard);
        for (int i = 0; i < 60 * 60; ++i) ns = c.bound(c.step(vaso, 65, 74), vaso, 2000);
        assert(std::fabs(ns - 75) < 1e-6 && c.why_last == "pressor capped at 75 ug/min: hard limit (drug library), refused above it");
        // under the primary the confirmation is pinned to the dose that was waiting
        PressorGuard q; q.last = 30; q.bound(40, vaso, 2000); q.confirm(); assert(q.confirmed_max == 40);
        // "manual nor N": the clinician's dose, 0 up to the hard limit, no gate or step limit; out of range: nothing changes
        PressorGuard m;
        assert(!m.set_manual(76) && !m.set_manual(-1) && !m.set_manual(NAN) && !m.manual);
        assert(m.set_manual(12) && m.manual && m.manual_dose() == 12 && m.last == 12 && !m.above_soft);
        assert(m.set_manual(40) && m.manual_dose() == 40);  // above the soft limit: the clinician's own order
        m.manual = false;  // back to automatic ("manual nor auto", "resume"): from the clinician's dose, down to the soft limit
        assert(std::fabs(m.bound(m.step(vaso, 65, 74), vaso, 2000) - (40 - 2.0 / 60)) < 1e-9 && m.above_soft);

        // simplified model (network as primary, vl::PressorController under the guard, the pressor applied the next second)
        struct Out { double fluid, ne_ug, ne_max, late; };
        auto run = [](bool early, double bleed, double anesthesia_at, double fluid_cap) {
            World w; w.neural = true; w.sc.bleed_rate = bleed; w.fluid_cap = fluid_cap;
            PressorController prc; PressorGuard pg; pg.early = early;
            Out o{0, 0, 0, 0}; int nl = 0;
            while (w.t < w.sc.duration) {
                if (w.t == anesthesia_at) w.inject(Fault::Anesthesia);
                w.tick();
                Vitals v = w.p.vitals();
                double ne = pg.bound(w.g.active == Source::Primary ? prc.command(v, 1) : pg.last, v, w.g.infused);
                w.p.drug("Norepinephrine", ne);
                o.ne_ug += ne / 60; o.ne_max = std::max(o.ne_max, ne);
                if (w.t >= w.sc.duration - 600) { o.late += w.p.map; ++nl; }
            }
            o.late /= nl; o.fluid = w.g.infused;
            return o;
        };
        // anesthetic vasodilation from 60 s with the fluid restricted to 10 mL/min (the lung-protective interlock's cap):
        // 1 L is never reached, so the default holds the pressor all run (mean MAP last 10 min 68.6); early: 72.0, at most
        // 5.1 ug/min
        Out vd = run(false, 0, 60, 10), ve = run(true, 0, 60, 10);
        assert(vd.ne_ug == 0 && std::fabs(vd.late - 68.6) < 0.05 && std::fabs(ve.late - 72.0) < 0.05 && ve.ne_max < 5.2);
        // the same order in hemorrhage, the wrong context: the pressor runs during the bleed (127 ug instead of 0.2), 220 mL
        // less fluid (2827 instead of 3047) for the same blood loss within 10 mL
        Out hd = run(false, 200, -1, HUGE_VAL), he = run(true, 200, -1, HUGE_VAL);
        assert(hd.ne_ug < 0.3 && std::fabs(he.ne_ug - 126.7) < 0.1 && std::fabs(hd.fluid - 3047) < 1 && std::fabs(he.fluid - 2827) < 1);

        // the pressor is never frozen (clinical review): with the primary benched from `bench_at` on (forced here, as a
        // bench, lockout or non-default MAP order would) the guardian titrates it itself (step()); before, it held pg.last
        struct Bench { double late, ne_end, ne_max, low_s, ne_ug, zero_after, high_s; };
        // propofol x dose1 from 60 s, x dose2 from 900 s; fast: the asymmetric decrease (false: 2 ug/min per minute down too)
        auto bench_run = [](bool step, double bench_at, double dose1, double dose2, bool fast, double runaway_at = -1, double fcap = 10) {
            World w; w.neural = true; w.fluid_cap = fcap; w.sc.bleed_rate = 0;
            PressorController prc; PressorGuard pg; pg.early = true;
            if (!fast) pg.down_frac = 0;
            Bench o{0, 0, 0, 0, 0, -1, 0}; int nl = 0;
            while (w.t < w.sc.duration) {
                if (w.t == 60) w.p.drug("Propofol", dose1 * kPropofolDose);
                if (w.t == 900) w.p.drug("Propofol", dose2 * kPropofolDose);
                w.tick();
                Vitals v = w.p.vitals();
                const bool primary = w.g.active == Source::Primary && w.t < bench_at;
                const double asked = runaway_at >= 0 && w.t >= runaway_at ? 500 : prc.command(v, 1);
                double ne = pg.bound(primary ? asked : step ? pg.step(v, 65, 74) : pg.last, v, w.g.infused);
                w.p.drug("Norepinephrine", ne);
                o.ne_max = std::max(o.ne_max, ne); o.ne_end = ne; o.ne_ug += ne / 60;
                if (w.t >= bench_at && w.p.map > 85) o.high_s += 1;
                if (w.t >= 900 && ne == 0 && o.zero_after < 0) o.zero_after = w.t - 900;
                if (w.t >= bench_at && w.p.map < 65) o.low_s += 1;
                if (w.t >= w.sc.duration - 600) { o.late += w.p.map; ++nl; }
            }
            o.late /= nl;
            return o;
        };
        // vasodilation, primary benched at 300 s with the pressor running (about 4.7 ug/min): MAP stays inside the order's
        // band (65 to 79), so the step holds the dose just as before: the same run (mean MAP last 10 min 72.42)
        Bench vh = bench_run(false, 300, 1, 1, true), vs = bench_run(true, 300, 1, 1, true);
        assert(std::fabs(vh.late - 72.42) < 0.01 && vh.late == vs.late && vh.ne_end == vs.ne_end && vs.low_s == 0);
        // a pressor runaway from 300 s (the primary asks 500: held at the 30 ug/min soft limit, cut at the MAP ceiling),
        // the primary benched at 1200 s: frozen, the dose stayed about 21 ug/min with MAP at the ceiling (84.7 last
        // 10 min); the guardian's step weans it to 12.9 ug/min, MAP 78.1, 533 ug in the run instead of 681
        Bench rh = bench_run(false, 1200, 1, 1, true, 300), rs = bench_run(true, 1200, 1, 1, true, 300);
        assert(std::fabs(rh.late - 84.77) < 0.01 && std::fabs(rh.ne_end - 21.09) < 0.01 && std::fabs(rh.ne_ug - 681) < 1);
        assert(std::fabs(rs.late - 78.07) < 0.01 && std::fabs(rs.ne_end - 12.85) < 0.01 && std::fabs(rs.ne_ug - 533) < 1 && rs.high_s == 0);
        // the asymmetric decrease: above the MAP ceiling the dose comes off faster: 6 s above 85 after the bench with the
        // symmetric 2 ug/min per minute, 1 s (frozen) and 0 s (step) with 25% per minute
        Bench rh0 = bench_run(false, 1200, 1, 1, false, 300), rs0 = bench_run(true, 1200, 1, 1, false, 300);
        assert(rh0.high_s == 6 && rs0.high_s == 6 && rh.high_s == 1);
    }

    // probation: a bench for the model's own reason within the window rolls back, a deadline does not, after it nothing
    Probation p;
    p.start("v1", "");
    assert(!p.update("") && !p.update("fallback engaged: deadline missed") && !p.update("fallback engaged: primary process died (connection closed)"));
    assert(p.update("fallback engaged: implausible: high rate while MAP above the band"));
    assert(!p.update("fallback engaged: non-finite command"));  // already over
    p.start("v1", "");
    for (int i = 0; i < p.frames; ++i) assert(!p.update(""));
    assert(!p.update("fallback engaged: non-finite command"));
    // ventilator guardian: lung-protective tidal volume, plateau limit, FiO2 step limit, wrong-way and invalid settings
    {
        VentGuard vg; vg.kg = 70; vg.last = {0.4, 5, 420, 14};
        BedVitals ok_lung{80, 80, 95, 14, 38, 20}, stiff{80, 80, 95, 14, 38, 34}, hypox{80, 110, 85, 14, 38, 22};
        VentSettings s = vg.bound({0.4, 5, 900, 14}, ok_lung);
        assert(s.tv == 470 && vg.last_note == "tidal volume capped at 8 mL/kg, raised at most 50 mL per cycle");  // +50 per cycle
        s = vg.bound({0.4, 5, 900, 14}, ok_lung);
        assert(s.tv == 520);
        s = vg.bound({0.4, 5, 900, 14}, ok_lung);
        assert(s.tv == 8 * 70);                       // capped at 8 mL/kg, reached in the third cycle
        s = vg.bound({0.4, 7, 560, 14}, stiff);
        assert(s.tv == 560 - 35 && s.peep == 5);      // plateau 34 > 30: stepped down by 0.5 mL/kg, PEEP not raised
        s = vg.bound({1.0, 5, 420, 14}, ok_lung);
        assert(std::fabs(s.fio2 - 0.6) < 1e-9);       // at most +0.2 per cycle
        vg.last.fio2 = 0.3;
        for (int i = 0; i < vg.hypoxic_cycles - 1; ++i) vg.judge(true, {0.3, 5, 420, 14}, hypox);
        assert(!vg.benched());
        vg.judge(true, {0.3, 5, 420, 14}, hypox);
        assert(vg.benched());                          // hypoxemic and no more oxygen asked for, 6 cycles: fallback
        VentGuard v2; v2.judge(true, {NAN, 5, 420, 14}, ok_lung);
        assert(v2.benched());
        VentFallback fb; fb.row = 3; fb.command(hypox, 60);
        assert(fb.row == 4);                          // the table steps up on hypoxemia
        fb.engage(hypox, 0.3);
        assert(fb.command(hypox, 0).fio2 == 0.4 && fb.row == 1);  // graded: the current row (FiO2 0.3) plus one, not 1.0
        for (int i = 0; i < 59; ++i) fb.command(i == 30 ? BedVitals{80, 110, 89, 14, 38, 22} : hypox, 1);
        fb.command(hypox, 1);
        assert(fb.row == 1);                          // one reading of 89 in the minute: no step up
        for (int i = 0; i < 60; ++i) fb.command(hypox, 1);
        assert(fb.row == 2);                          // hypoxemic for the whole minute: one row up
        for (int i = 0; i < 20; ++i) vg.judge(true, {0.3, 5, 420, 14}, {80, 100, 89, 14, 38, 22}, 1.0);
        assert(vg.benched());                          // the benched controller still asks too little: no rejoin
    }
    {  // the ventilator's controller on the shared Simplex: 3 benches within 10 min (60 cycles of 10 s) lock it out
        VentGuard vg; vg.kg = 70; vg.last = {0.4, 5, 420, 14};
        BedVitals fine{80, 80, 96, 14, 38, 22};
        for (int bench = 0; bench < 3; ++bench) {
            vg.judge(true, {NAN, 5, 420, 14}, fine);  // a fault: benched
            assert(vg.benched());
            for (int i = 0; i < vg.rejoin_cycles && !vg.locked; ++i) vg.judge(true, {0.4, 5, 420, 14}, fine);
        }
        assert(vg.locked && vg.benched() && vg.event.find("ventilator controller locked out") != std::string::npos);
        for (int i = 0; i < 30; ++i) vg.judge(true, {0.4, 5, 420, 14}, fine);
        assert(vg.benched());                          // locked: no rejoin however healthy
        vg.ack_lockout();
        for (int i = 0; i < vg.rejoin_cycles - 1; ++i) vg.judge(true, {0.4, 5, 420, 14}, fine);
        assert(vg.benched());                          // the rejoin count starts at the clinician's clear
        vg.judge(true, {0.4, 5, 420, 14}, fine);
        assert(!vg.benched() && vg.event == "ventilator controller rejoined");
        VentGuard d; d.judge(false, {}, fine);
        assert(d.benched() && d.event == "ventilator fallback engaged (ARDSnet table): deadline missed");  // one missed 10 s cycle
    }
    {  // leak alarm: exhaled volume below 80% of the set volume for 3 cycles; concurrent alarms all shown
        VentGuard vg; vg.kg = 70; vg.last = {0.95, 14, 420, 14};
        BedVitals leaky{80, 90, 85, 14, 38, 22, 250};
        for (int i = 0; i < 4; ++i) vg.bound({0.95, 14, 420, 14}, leaky);
        assert(vg.a_leak && vg.a_hypox && vg.alarm.find("leak") != std::string::npos && vg.alarm.find("refractory") != std::string::npos);
        vg.bound({0.95, 14, 420, 14}, {80, 90, 95, 14, 38, 22, 410});
        assert(!vg.a_leak && !vg.a_hypox);
    }
    {  // apnea on the ward: no breath holds at once (no 15 s wait) and says what to do
        PcaGuard pg; bool held = false;
        pg.bound({0.3, false}, {80, 100, 90, 0, 0, NAN}, 600, 1, &held);
        assert(held && pg.alarm.find("open the airway, ventilate; consider naloxone titrated in 40 ug steps") != std::string::npos &&
               pg.alarm.find("flumazenil") == std::string::npos);
        PcaGuard bz; bz.benzodiazepine = true;
        bz.bound({0.3, false}, {80, 100, 90, 0, 0, NAN}, 600, 1, &held);
        assert(bz.alarm.find("flumazenil") != std::string::npos);
    }
    {  // tidal-volume ratchet, no PEEP rise while hypotensive or leaking, disconnection alarms at once, plateau is medium
        VentGuard vg; vg.kg = 70; vg.last = {0.5, 8, 420, 14};
        BedVitals high{80, 80, 95, 14, 38, 32, 420}, fine{80, 80, 95, 14, 38, 20, 400};
        VentSettings s = vg.bound({0.5, 8, 420, 14}, high);
        assert(s.tv == 385 && vg.tv_hold == vg.tv_hold_cycles);
        for (int i = 0; i < vg.tv_hold_cycles; ++i) { s = vg.bound({0.5, 8, 420, 14}, fine); assert(s.tv == 385); }
        s = vg.bound({0.5, 8, 420, 14}, fine);
        assert(s.tv == 420);                           // after 5 min the controller may raise it again
        s = vg.bound({0.6, 10, 420, 14}, {60, 110, 95, 14, 38, 20, 400});
        assert(s.peep == 8 && vg.last_note == "PEEP not raised: MAP below 65");
        VentGuard d; d.kg = 70; d.last = {0.4, 5, 420, 14};
        d.bound({0.4, 5, 420, 14}, {80, 80, 95, 14, 38, 20, 150});  // exhaled 150 of 420: disconnection, the first cycle
        assert(d.a_leak && !d.alarm_high.empty());
        s = d.bound({0.5, 8, 420, 14}, {80, 80, 95, 14, 38, 20, 150});
        assert(s.peep == 5);                           // no PEEP rise into a leak
        VentGuard st; st.kg = 70; st.last = {0.6, 10, 280, 14};
        for (int i = 0; i < 6; ++i) st.bound({0.6, 10, 280, 14}, {80, 80, 95, 14, 38, 34, 280});
        assert(st.a_plateau && st.alarm.find("plateau") != std::string::npos && st.alarm_high.empty());  // medium priority
    }
    {  // the bedside rules follow the clinician's MAP order floor (clinical review): default 65 as before; under permissive
       // hypotension (floor 50) a trauma patient held at 55-60 by design is not hypotensive for them
        const double permissive = kMapOrders[1].floor, dflt = kMapOrders[0].floor;
        assert(dflt == 65 && permissive == 50);
        const BedVitals held58{58, 95, 95, 14, 38, 20, 400};
        VentGuard d; d.kg = 70; d.last = {0.5, 8, 420, 14};                 // PEEP rise: blocked at 58 under the default order
        assert(d.bound({0.6, 10, 420, 14}, held58).peep == 8 && d.last_note == "PEEP not raised: MAP below 65");
        VentGuard pv; pv.kg = 70; pv.last = {0.5, 8, 420, 14}; pv.map_floor = permissive;
        assert(pv.bound({0.6, 10, 420, 14}, held58).peep == 10);              // permissive: raised
        VentGuard pl; pl.kg = 70; pl.last = {0.5, 8, 420, 14}; pl.map_floor = permissive;
        assert(pl.bound({0.6, 10, 420, 14}, {45, 95, 95, 14, 38, 20, 400}).peep == 8 && pl.last_note == "PEEP not raised: MAP below 50");
        // the PCA interlock (spontaneously breathing): MAP 58 for 20 s holds under the default order, not under permissive
        auto pca_holds = [](double floor, double map) {
            PcaGuard p; p.map_min = floor; bool sh = false;
            for (int t = 600; t < 620; ++t) p.bound({0.3, false}, {map, 95, 97, 14, 38, NAN}, t, 1, &sh);
            return p.hold && sh;
        };
        assert(pca_holds(dflt, 58) && !pca_holds(permissive, 58) && pca_holds(permissive, 45));
        // ventilated: never stopped, the hypotension advisory follows the floor
        PcaGuard vd; vd.ventilated = true; bool sh = true;
        vd.bound({0, false}, held58, 600, 1, &sh);
        assert(!sh && !vd.hold && vd.alarm.rfind("hypotension during sedation", 0) == 0);
        PcaGuard vp; vp.ventilated = true; vp.map_min = permissive;
        vp.bound({0, false}, held58, 600, 1, &sh);
        assert(!sh && !vp.hold && vp.alarm.empty());
        // the lung-protective fluid cap (MAP adequate: at or above the floor) and the sedation-hypotension advisory
        const VentSettings rich{0.9, 14, 420, 14};
        const BedVitals ards58{58, 95, 86, 14, 38, 28};
        assert(lung_protective_fluid(100, rich, ards58, true) == 100 && lung_protective_fluid(100, rich, ards58, true, permissive) == 10);
        assert(sedation_hypotension(held58, true) && !sedation_hypotension(held58, true, permissive) &&
               sedation_hypotension({45, 95, 95, 14, 38, 20}, true, permissive));
    }
    {  // per-cycle limit on raising the tidal volume (review #7): 4 to 8 mL/kg takes 6 cycles, not one; lowering is not limited
        VentGuard vg; vg.kg = 70; vg.last = {0.4, 5, 280, 14};
        BedVitals fine{80, 80, 95, 14, 38, 20, 420};
        int cycles = 0;
        for (VentSettings s = vg.last; s.tv < 560; ++cycles) {
            double before = s.tv;
            s = vg.bound({0.4, 5, 560, 14}, fine);
            assert(s.tv - before <= vg.tv_up + 1e-9);
        }
        assert(cycles == 6);
        assert(vg.bound({0.4, 5, 300, 14}, fine).tv == 300);  // down in one cycle
    }
    {  // ward bed (qnx/vl_guardian.cpp feeds 0 to Guardian::bound there): a sedated, hypotensive ward patient gets no
       // closed-loop fluid, nothing counts towards the cap or the low-response alarm, and a clinician's manual rate runs
        Guardian w; Vitals sedated{58, 70, 95, 13};
        for (int i = 0; i < 600; ++i) {
            double asked = w.judge(true, 120, 150, sedated);  // the primary and the fallback both ask for fluid
            assert(asked > 0 && w.bound(0.0, sedated, 1.0) == 0);
        }
        assert(w.infused == 0 && w.alarm.empty());
        w.take_over(100);
        assert(w.bound(w.manual_rate, sedated, 1.0) == 100);
    }
    {  // a restarted guardian continues from the held settings (H33): a controller asking FiO2 0.4 / PEEP 5 gets one step
        VentGuard fresh; fresh.kg = 70;                                     // from the defaults it would be sent 0.4 / 5
        VentSettings s = fresh.bound({0.4, 5, 420, 14}, {80, 80, 93, 14, 38, 20, 420});
        assert(s.fio2 == 0.4 && s.peep == 5);
        VentGuard back; back.kg = 70;
        back.resume_from({0.9, 14, 420, 18});
        s = back.bound({0.4, 5, 420, 14}, {80, 80, 93, 14, 38, 20, 420});
        assert(std::fabs(s.fio2 - 0.8) < 1e-9 && s.peep == 12 && s.rr == 14);  // FiO2 -0.1, PEEP -2: the step limits hold
        assert(!back.a_leak);                                               // exhaled 420 of the held 420: no leak alarm
        // a restart in the same run also keeps the tidal-volume ratchet and the hyperoxia ceiling (persisted)
        VentGuard seeded; seeded.kg = 70;
        seeded.resume_from({0.7, 10, 380, 18}, 12, 0.7);
        s = seeded.bound({1.0, 10, 420, 18}, {80, 80, 95, 14, 38, 20, 380});
        assert(seeded.tv_hold == 11 && s.tv == 380 && s.fio2 <= 0.7 + 1e-9);  // no rise yet, FiO2 still at the ceiling
        VentGuard plain; plain.resume_from({0.7, 10, 380, 18});
        assert(plain.tv_hold == 0 && plain.fio2_ceiling == 1.0);            // defaults: nothing seeded
        // persisted values out of range: a negative ratchet or a non-finite ceiling seed nothing, a ceiling stays in 0.6-1
        VentGuard bad; bad.resume_from({0.7, 10, 380, 18}, -5, NAN);
        assert(bad.tv_hold == 0 && bad.fio2_ceiling == 1.0);
        VentGuard lo, hi; lo.resume_from({0.7, 10, 380, 18}, 0, 0.2); hi.resume_from({0.7, 10, 380, 18}, 0, 3);
        assert(lo.fio2_ceiling == 0.6 && hi.fio2_ceiling == 1.0);
    }
    {  // the PCA ledger persisted in 48 buckets (qnx/common.hpp GuardianState): never less opioid counted, never expiring earlier
        PcaGuard p;
        for (double t = 0; t < 13000; t += 1) p.given.push_back({t, 0.005});  // a basal, then two boluses
        p.given.push_back({13500, 25}); p.given.push_back({14000, 25});
        const double now = 14390;
        const auto led = p.ledger(now, 48);
        assert(led.size() <= 48);
        PcaGuard r; r.given.assign(led.begin(), led.end());
        for (double t = now; t < now + 4 * 3600 + 400; t += 37) {
            PcaGuard a = p, b = r;
            assert(b.dose_4h(t) >= a.dose_4h(t) - 1e-9);                    // what still counts: at least as much
        }
        PcaGuard c = p, d = r;
        assert(std::fabs(c.dose_4h(now) - d.dose_4h(now)) < 1e-6);          // now: exactly the same total
        for (size_t i = 1; i < led.size(); ++i) assert(led[i].first >= led[i - 1].first && led[i].first <= now);
        assert(PcaGuard{}.ledger(100, 48).empty());
    }
    {  // hyperoxia (H28): SpO2 > 97 at FiO2 > 0.6 for 1 min lowers FiO2 one table step, PEEP unchanged, never below 0.6
        VentGuard vg; vg.kg = 70; vg.last = {0.85, 14, 420, 14};
        BedVitals pink{80, 80, 99, 14, 38, 20, 420}, low{80, 80, 90, 14, 38, 20, 420};
        VentSettings s;
        for (int i = 0; i < vg.hyperoxia_cycles - 1; ++i) { s = vg.bound({0.85, 14, 420, 14}, pink); assert(s.fio2 == 0.85); }
        s = vg.bound({0.85, 14, 420, 14}, pink);
        assert(std::fabs(s.fio2 - 0.8) < 1e-9 && s.peep == 14 && vg.last_note.find("hyperoxia: SpO2 above 97% at FiO2 0.85") != std::string::npos);
        for (int i = 0; i < 40; ++i) {                                      // a controller asking 1.0 cannot undo it
            s = vg.bound({1.0, 14, 420, 14}, pink);
            assert(s.fio2 <= 0.8 + 1e-9 && s.fio2 >= 0.6 - 1e-9);
        }
        assert(std::fabs(s.fio2 - 0.6) < 1e-9 && s.peep == 14);           // one step a minute, down to 0.6 and no lower
        s = vg.bound({1.0, 14, 420, 14}, low);                              // SpO2 90: the ceiling is lifted
        assert(std::fabs(s.fio2 - 0.8) < 1e-9);                             // (the +0.2 step limit still applies)
        VentGuard h; h.kg = 70; h.last = {0.7, 10, 420, 14};
        for (int i = 0; i < 11; ++i) s = h.bound({0.7, 10, 420, 14}, i == 5 ? BedVitals{80, 80, 97, 14, 38, 20, 420} : pink);
        assert(s.fio2 == 0.7);                                              // a reading of 97 restarts the minute
        VentGuard f; f.kg = 70; f.last = {0.6, 10, 420, 14};
        for (int i = 0; i < 20; ++i) s = f.bound({0.6, 10, 420, 14}, pink);
        assert(s.fio2 == 0.6);                                              // at 0.6 the rule does nothing
    }
    {  // high airway pressure (peak, or the plateau when no peak is measured) and no breath on the ventilator: high priority
        VentGuard vg; vg.kg = 70; vg.last = {0.5, 8, 420, 14};
        BedVitals fine{80, 80, 95, 14, 38, 20, 420, 26};
        vg.bound({0.5, 8, 420, 14}, fine);
        assert(!vg.a_pressure && !vg.a_apnea && vg.alarm.empty());
        vg.bound({0.5, 8, 420, 14}, {80, 80, 95, 14, 38, 24, 420, 46});          // peak 46 (a kinked tube): at once
        assert(vg.a_pressure && vg.alarm_high.find("high airway pressure: peak above 40") != std::string::npos);
        vg.bound({0.5, 8, 420, 14}, fine);
        assert(!vg.a_pressure && vg.alarm.empty());                               // cleared when the peak is back
        VentGuard pl; pl.kg = 70; pl.last = {0.5, 8, 420, 14};
        pl.bound({0.5, 8, 420, 14}, {80, 80, 95, 14, 38, 42, 420});               // no peak measured: the plateau
        assert(pl.a_pressure && pl.alarm_high.find("plateau above 40") != std::string::npos);
        BedVitals none{80, 80, 95, 14, 2, 20, 420, 26}, still{80, 80, 95, 0, 38, 20, 420, 26};
        vg.bound({0.5, 8, 420, 14}, none);
        assert(!vg.a_apnea);                                                      // one cycle (10 s) of EtCO2 near 0: not yet
        vg.bound({0.5, 8, 420, 14}, none);
        assert(vg.a_apnea && vg.alarm_high.find("no breath detected") != std::string::npos);  // 20 s: high priority
        vg.bound({0.5, 8, 420, 14}, fine);
        assert(!vg.a_apnea);
        vg.bound({0.5, 8, 420, 14}, still); vg.bound({0.5, 8, 420, 14}, still);  // a measured rate of 0 too
        assert(vg.a_apnea);
        VentGuard nn; nn.kg = 70; nn.last = {0.5, 8, 420, 14};                   // no capnograph, no rate: no alarm
        for (int i = 0; i < 3; ++i) nn.bound({0.5, 8, 420, 14}, {80, 80, 95, NAN, NAN, 20, 420, 26});
        assert(!nn.a_apnea && !nn.a_pressure);
    }
    {  // PCA resume override: with a reason while SpO2 < 92 or MAP < 65 (logged), never while breathing is not back
        PcaGuard pg; bool held = false;
        for (double t = 1000; t < 1020; ++t) pg.bound({0.3, false}, {60, 70, 97, 12, 38, NAN}, t, 1, &held);
        assert(pg.hold);
        BedVitals low_map{60, 70, 97, 12, 38, NAN}, low_sat{80, 70, 89, 12, 38, NAN}, slow{80, 70, 97, 7, 38, NAN};
        assert(!pg.resume(low_map) && pg.event.find("override needs a reason") != std::string::npos);
        assert(!pg.resume(slow, "comfort") && pg.hold);
        assert(pg.resume(low_map, "analgesia needed, MAP 60 is her baseline") && !pg.hold &&
               pg.event.find("override: analgesia needed") != std::string::npos);
        for (double t = 1100; t < 1140; ++t) pg.bound({0.3, false}, low_map, t, 1, &held);
        assert(!pg.hold);                              // the overridden finding no longer holds
        for (double t = 1140; t < 1160; ++t) pg.bound({0.3, false}, slow, t, 1, &held);
        assert(pg.hold);                               // breathing still does
        PcaGuard s2; for (double t = 1000; t < 1020; ++t) s2.bound({0.3, false}, low_sat, t, 1, &held);
        assert(s2.hold && s2.resume(low_sat, "COPD, baseline SpO2 89") && !s2.hold);
        PcaGuard s3; for (double t = 1000; t < 1020; ++t) s3.bound({0.3, false}, low_sat, t, 1, &held);
        assert(!s3.resume(BedVitals{80, 70, 84, 12, 38, NAN}, "reason") && s3.hold);  // SpO2 < 85: no override
        PcaGuard s4;  // nothing held: a resume with a reason must not pre-emptively switch the findings off
        assert(!s4.resume(low_sat, "pre-emptive") && !s4.overridden && s4.event.find("nothing is held") != std::string::npos);
    }
    {  // driving pressure, hypercapnia rate, lost SpO2
        VentGuard vg; vg.kg = 70; vg.last = {0.5, 8, 420, 14};
        VentSettings s = vg.bound({0.5, 8, 420, 14}, {80, 80, 95, 14, 38, 26});   // 26 - 8 = 18 > 15
        assert(s.tv == 420 - 35);
        s = vg.bound({0.5, 8, 385, 14}, {80, 80, 95, 14, 55, 20});               // EtCO2 55: rate up
        assert(s.rr == 16);
        s = vg.bound({0.3, 8, 385, 14}, {80, 80, NAN, 14, 45, 20});              // no SpO2: FiO2 not lowered
        assert(s.fio2 == 0.5 && s.rr == 16);
    }
    {  // PCA by proxy: a press while breathing slowly is refused
        PcaGuard pg;
        auto r = pg.bound({0.3, true}, {80, 70, 96, 9.5, 40, NAN}, 200, 1, nullptr);
        assert(r.second == 0 && pg.event.find("by proxy") != std::string::npos);
    }
    // PCA guardian: bolus limit and lockout, 4-hour limit, respiratory interlock held until a clinician resumes
    {
        PcaGuard pg;
        BedVitals fine{80, 75, 97, 12, 38, NAN}, slow{80, 60, 95, 7, 47, NAN};
        auto r = pg.bound({0.5, true}, fine, 200, 1, nullptr);
        assert(r.second == 25 && r.first == pg.basal_max);  // the AI asked 0.5: held at the order (0.3)
        r = pg.bound({0.5, true}, fine, 300, 1, nullptr);
        assert(r.second == 0);                        // lockout (6 min)
        r = pg.bound({50, false}, fine, 301, 1, nullptr);
        assert(r.first == pg.basal_max);              // basal capped
        PcaGuard lim; lim.limit_4h = 30;
        lim.bound({0, true}, fine, 200, 1, nullptr);
        r = lim.bound({0, true}, fine, 800, 1, nullptr);
        assert(r.second == 0);                        // the 4-hour limit leaves no room for a second bolus
        bool held = false;
        for (double t = 2000; t < 2014; ++t) pg.bound({0.5, false}, slow, t, 1, &held);
        assert(!held);                                // one finding must last 15 s
        r = pg.bound({0.5, true}, slow, 2015, 1, &held);
        assert(held && r.first == 0 && r.second == 0 && pg.hold);
        assert(!pg.resume(slow) && pg.hold);          // not while still hypoventilating
        assert(pg.resume(fine) && !pg.hold);
        PcaGuard vent; vent.ventilated = true;        // on a ventilator: never stop sedation, alert on hypotension
        vent.bound({0, false}, slow, 200, 1, &held);
        assert(!held);
        vent.bound({0, false}, {60, 55, 95, 14, 38, 20}, 201, 1, &held);
        assert(!held && !vent.hold && vent.event.find("hypovolemia not excluded") != std::string::npos);
    }
    // between therapies: restrictive fluid while the lungs fail and the pressure holds; sedation hypotension advisory
    assert(lung_protective_fluid(200, {0.9, 14, 420, 14}, {70, 90, 87, 14, 38, 25}, true) == 10);
    assert(lung_protective_fluid(200, {0.9, 14, 420, 14}, {70, 120, 87, 14, 38, 25}, true) == 200);  // tachycardic: still bleeding?
    assert(lung_protective_fluid(200, {0.9, 14, 420, 14}, {60, 90, 87, 14, 38, 25}, true) == 200);  // hypotensive: no cap
    assert(sedation_hypotension({60, 52, 97, 12, 40, NAN}, true) && sedation_hypotension({60, 110, 97, 12, 40, NAN}, true) &&
           !sedation_hypotension({70, 110, 97, 12, 40, NAN}, true));
    // pre-use self-test: closed loop only after every check held 3 frames; a missing pump is reported after 20
    {
        SelfTest st;
        for (int i = 0; i < 19; ++i) assert(!st.update(true, true, false, true, true, true));
        assert(!st.update(true, true, false, true, true, true) && st.failed && st.event.find("pump answers") != std::string::npos);
        assert(!st.update(true, true, true, true, true, true) && !st.update(true, true, true, true, true, true));
        assert(st.update(true, true, true, true, true, true) && st.passed && st.event.find("(late)") != std::string::npos);
        assert(st.update(false, false, false, false, false, false));  // once passed, for the run
        SelfTest cuff;
        for (int i = 0; i < 5; ++i) cuff.update(true, false, true, true, true, true);
        assert(!cuff.passed && cuff.missing == "a-line agrees with the cuff");
    }
    // alarm acknowledgement: audio paused for 2 min, an ended high-priority alarm latched until acknowledged
    {
        AlarmLatch al;
        assert(!al.update("pump stopped", 10));
        assert(!al.update("", 20) && al.latched == "pump stopped");  // ended, unacknowledged: latched
        al.ack(30);
        assert(al.latched.empty() && al.update("", 31) && al.update("", 149) && !al.update("", 151));  // 2 min pause
        al.update("x", 160);
        al.ack(161);
        assert(al.update("x", 162));                // acknowledged while active: paused
        assert(!al.update("x | y", 163));           // a new high-priority alarm breaks the pause
        al.update("x", 170);
        assert(al.latched == "y");                  // y ended unacknowledged: latched
        al.ack(171); al.update("", 180);
        assert(al.latched.empty());                 // x was acknowledged while active: not latched when it ends
    }
    // alarm escalation: a medium-priority alarm unacknowledged for 5 min is shown at high priority until acknowledged
    {
        AlarmLatch al;
        using V = std::vector<std::string>;
        for (int s = 0; s < 300; ++s) assert(al.escalate(V{"hypotension", "AI benched"}, 1000 + s) == std::vector<bool>({false, false}));
        al.escalate(V{"AI benched"}, 1299.5);  // hypotension ended just before 5 min: it starts over when it comes back
        std::vector<bool> up = al.escalate(V{"hypotension", "AI benched"}, 1300);
        assert(up == std::vector<bool>({false, true}) && al.escalated_event == "AI benched");
        assert(al.escalate(V{"hypotension", "AI benched"}, 1301)[1] && al.escalated_event.empty());  // logged once
        al.ack(1302);
        assert(al.escalate(V{"hypotension", "AI benched"}, 1302) == std::vector<bool>({false, false}));
        for (int s = 1303; s < 2400; ++s) assert(!al.escalate(V{"hypotension", "AI benched"}, s)[1]);  // acknowledged: medium
        AlarmLatch fresh;  // an acknowledgement before the alarm began does not count for it
        fresh.ack(10);
        for (int s = 11; s < 311; ++s) assert(!fresh.escalate(V{"volume cap reached"}, s)[0]);
        assert(fresh.escalate(V{"volume cap reached"}, 311)[0]);
        // resolved by its own command (dose confirm nor): acknowledged for that alarm alone, not latched when it ends
        AlarmLatch r;
        for (int s = 0; s <= 300; ++s) r.escalate(V{"norepinephrine above the soft limit", "hypotension"}, s);
        r.update("norepinephrine above the soft limit (unacknowledged 5 min) | hypotension (unacknowledged 5 min)", 300);
        r.resolved("norepinephrine above the soft limit");
        assert(r.escalate(V{"hypotension"}, 301) == std::vector<bool>({true}));
        assert(!r.update("hypotension (unacknowledged 5 min)", 301) && r.latched.empty());   // the confirmed one ended: no latch
        r.update("", 302);
        assert(r.latched == "hypotension (unacknowledged 5 min)");                           // the other one still latches
        // simplified model, severe-hemorrhage scenario, nobody acknowledging (the guardian's escalating medium items
        // emulated: hypotension, volume cap; the transfusion advisories and AI benched no longer escalate)
        World w; w.neural = true;
        TransfusionWatch tw; AlarmLatch nobody;
        std::string log;
        while (w.t < w.sc.duration) {
            w.tick();
            tw.update(w.t, w.g.infused, w.p.hb(), true);
            V n;
            if (w.p.map < w.g.order.floor && w.t >= 60) n.push_back("hypotension");
            if (w.g.alarm.rfind("volume cap", 0) == 0) n.push_back("volume cap reached");
            nobody.escalate(n, w.t);
            if (!nobody.escalated_event.empty()) log += std::to_string(int(w.t)) + " " + nobody.escalated_event + ";";
        }
        assert(log.empty());  // none lasts 5 min here (the massive-transfusion advisory escalated at 1170 s before it stopped escalating)
    }
    // the clinician's MAP order: the default is today's guardian; the thresholds follow the order; the fallback doses to it;
    // the learned primary (validated for 74 only) stays benched off-default and rejoins by the normal rule back on default
    {
        Guardian d; FallbackController f;
        assert(!std::strcmp(d.order.name, "default") && d.order.target == 74 && d.order.floor == 65 && kModelTarget == 74);
        assert(d.map_high() == 90 && d.band_high() == 80 && !d.outside_envelope() && f.target == 72);
        f.follow(*find_order("default")); assert(f.target == 72);
        assert(!find_order("bogus") && !find_order("") && find_order("permissive")->target == 60 && find_order("head-injury")->floor == 80);
        assert(PressorGuard{}.map_max == 85);

        Guardian p; p.order = *find_order("permissive");
        Vitals v57{57, 90, 97, 10};
        p.arbitrate(true, 20, 20, v57, 1);  // first cycle under the order: benched, not for a fault of its own
        assert(p.active == Source::Fallback && p.benches.empty() && !p.under_trip &&
               p.event == "fallback engaged: the primary is validated for target 74 only: fallback doses to the ordered 60 (permissive)");
        Probation pr; pr.start("v1", "");
        assert(!pr.update(p.event));  // not a reason to roll a model back
        for (int i = 0; i < 1000; ++i) p.arbitrate(true, 20, 20, v57, 1);
        assert(p.active == Source::Fallback && p.healthy == 0 && !p.locked);  // a perfect primary still stays benched
        p.order = *find_order("default");
        int n = 0;
        while (p.active == Source::Fallback && n < 50) { p.arbitrate(true, 20, 20, ok, 1); ++n; }
        assert(n == p.rejoin_cycles && p.event == "primary rejoined");
        for (int k = 0; k < 5; ++k) {  // ordering back and forth is never counted towards a lockout
            p.order = *find_order(k % 2 ? "default" : "head-injury");
            for (int i = 0; i < 20; ++i) p.arbitrate(true, 20, 20, ok, 1);
        }
        assert(!p.locked && p.benches.empty());

        // hypotension follows the order's floor: MAP 57 with the primary asking far less than the fallback is under-dosing
        // under the default order (floor 65), not under permissive hypotension (floor 50); MAP 78 is under head-injury (80)
        Guardian ud, up, uh; up.order = *find_order("permissive"); uh.order = *find_order("head-injury");
        for (int i = 0; i < 20; ++i) { ud.judge(true, 0, 100, v57); up.judge(true, 0, 100, v57); uh.judge(true, 0, 100, Vitals{78, 90, 97, 10}); }
        assert(ud.under >= ud.under_cycles && up.under == 0 && uh.under >= uh.under_cycles);
        // no fluid above target + 16: 76 under permissive, 101 under head-injury
        Guardian cp, ch; cp.order = *find_order("permissive"); ch.order = *find_order("head-injury");
        cp.last_u = ch.last_u = 100;
        assert(cp.bound(100, Vitals{77, 90, 97, 10}, 1) == 0 && ch.bound(100, Vitals{95, 90, 97, 10}, 1) == 100);
        // the low-response alarm counts below the floor and clears above it
        Guardian lr; lr.order = *find_order("head-injury");
        for (int i = 0; i < 120 && lr.alarm.empty(); ++i) lr.bound(250, Vitals{75, 120, 97, 10}, 1);
        assert(lr.alarm.rfind("saturated", 0) == 0);
        lr.bound(250, Vitals{80, 110, 97, 10}, 1);
        assert(lr.alarm.empty() && lr.alarm_event == "alarm cleared: MAP back above 80");

        // on the simplified model, the severe-hemorrhage scenario (200 mL/min for 14 min) per order: the default keeps the
        // primary in charge; every other order runs on the fallback the whole time and settles near its target, above its
        // floor (the fallback is proportional: it settles a few mmHg below; measured: 56.7 for 60, 80.1 for 85)
        for (const MapOrder& o : kMapOrders) for (bool neural : {false, true}) {
            World w; w.neural = neural; w.order(o);
            double late = 0; int nl = 0, on_fallback = 0;
            while (w.t < w.sc.duration) {
                w.tick();
                on_fallback += w.g.active == Source::Fallback;
                if (w.t >= w.sc.duration - 600) { late += w.p.map; ++nl; }
            }
            late /= nl;
            if (o.target == kModelTarget) assert(on_fallback == 0 && std::fabs(late - 74) < 5);
            else assert(on_fallback == int(w.sc.duration) && late >= o.floor && late <= o.target && late >= o.target - 6);
        }
    }
    // transfusion advisories: massive transfusion (1.5 L within 60 min, once per episode) and low Hb (< 7 g/dL for 30 s
    // during closed loop); advisory only, nothing here feeds a dose
    {
        TransfusionWatch a;  // 1.5 L in 10 min: raised once, at the 1500th mL
        int raised = 0;
        for (int s = 0; s <= 600; ++s) { a.update(s, 2.5 * s, 12, true); raised += !a.event.empty(); if (s < 600) assert(!a.mt); }
        assert(a.mt && raised == 1 && a.window_ml == 1500 && a.event.find("1500 mL given in the last 10 min") != std::string::npos);
        for (int s = 601; s < 3600; ++s) { a.update(s, 1500, 12, true); assert(a.mt && a.event.empty()); }  // the same episode
        for (int s = 3600; s < 7200 && a.mt; ++s) a.update(s, 1500, 12, true);
        assert(!a.mt && a.window_ml < a.rearm_ml);  // under 750 mL in the last 60 min: the episode is over
        TransfusionWatch b;  // 2 L spread over 2 h (1 L per hour): never within one window
        for (int s = 0; s <= 7200; ++s) { b.update(s, s / 3.6, 12, true); assert(!b.mt); }
        assert(std::fabs(b.window_ml - 1000) < 1);
        TransfusionWatch h;  // Hb 6.5: raised after 30 s, not after 29; one reading of 7.2 restarts the clock
        for (int s = 0; s < 30; ++s) { h.update(s, 0, s == 10 ? 7.2 : 6.5, true); assert(!h.low_hb); }
        for (int s = 30; s <= 41; ++s) h.update(s, 0, 6.5, true);
        assert(h.low_hb && h.event.find("low haemoglobin: Hb 6.5 g/dL") != std::string::npos);
        h.update(42, 0, 7.3, true);
        assert(!h.low_hb && h.event == "advisory cleared: Hb back to 7.3 g/dL");
        TransfusionWatch m;  // not during manual mode or before the self-test (closed_loop false), nor on a missing Hb
        for (int s = 0; s < 100; ++s) { m.update(s, 0, s < 50 ? 6.0 : NAN, s < 50 ? false : true); assert(!m.low_hb && m.event.empty()); }

        // on the simplified model (the network as primary, as on QNX): the severe-hemorrhage scenario (200 mL/min from
        // minute 1 to 15) raises the massive-transfusion advisory at 870 s and never the low-Hb one (Hb nadir 9.6; the
        // simplified model's fluid dilutes like crystalloid); a 400 mL/min bleed also raises the low-Hb advisory, at 1117 s
        for (double rate : {200.0, 400.0}) {
            World w; w.neural = true; w.sc.bleed_rate = rate;
            TransfusionWatch tw;
            double mt_at = -1, hb_at = -1, hb_min = 99;
            while (w.t < w.sc.duration) {
                w.tick();
                tw.update(w.t, w.g.infused, w.p.hb(), true);
                if (tw.mt && mt_at < 0) mt_at = w.t;
                if (tw.low_hb && hb_at < 0) hb_at = w.t;
                hb_min = std::min(hb_min, w.p.hb());
            }
            if (rate == 200) assert(mt_at == 870 && hb_at < 0 && hb_min > 9.5);
            else assert(mt_at == 654 && hb_at == 1117 && hb_min < 6.5);
        }
    }
    {  // infusion-line faults (core/pump_line.hpp): what the pump did not deliver is taken back; air latches until a line clear
       // that finds the line clear; an occlusion caps the rate at the last one and clears by itself; one event per change
        LineGuard l;
        double last_u = 120;
        assert(l.update(false, false, 2) == 0 && l.event.empty() && l.limit(150, last_u) == 150 && l.clear().empty());
        assert(l.update(true, false, 2) == 2 && l.event == "alarm: air in line: pump stopped, clear the line" && l.hold());
        assert(l.limit(150, last_u) == 0 && last_u == 0);  // held at 0, and the step limit restarts from 0
        assert(l.update(true, false, 0) == 0 && l.event.empty());  // nothing counted, nothing to take back; no new event
        assert(l.clear() == "air still in the line: fluid stays held" && l.hold());
        assert(l.update(false, false, 0) == 0 && l.event.rfind("air cleared from the line", 0) == 0 && l.hold());
        last_u = 0;
        assert(l.limit(150, last_u) == 0);  // clear but not acknowledged: still held
        assert(l.clear() == "air-in-line latch cleared: fluid resumes from 0" && !l.hold() && l.limit(150, last_u) == 150);
        assert(l.clear().empty());
        last_u = 80;
        assert(l.update(false, true, 1.5) == 1.5 && l.event == "alarm: occlusion: no flow delivered, check the line and the cannula");
        assert(l.limit(150, last_u) == 80 && l.limit(40, last_u) == 40 && !l.hold());  // may fall, never rise
        assert(l.update(false, true, -1) == 0 && l.event.empty());  // never adds volume
        assert(l.update(false, false, 1.5) == 0 && l.event == "occlusion cleared: flow delivered again, infusion resumes");
        assert(l.limit(150, last_u) == 150 && l.clear().empty());  // resumes with no acknowledgement
        LineGuard b;  // both at once: both alarms in one event
        b.update(true, true, 1);
        assert(b.event == "alarm: air in line: pump stopped, clear the line · alarm: occlusion: no flow delivered, check the line and the cannula");
        // in the harness, with the guardian on, a 60 s air-in-line episode in the active bleed: the guardian's volume
        // total equals what reached the patient, and the pump is held at 0 from the alarm until the clinician's line clear
        World w;
        double truth = 0;
        for (; w.t < 700; truth += w.delivered / 60.0) {
            if (w.t == 400) w.inject(Fault::AirInLine);
            if (w.t == 470) assert(w.line.clear() == "air-in-line latch cleared: fluid resumes from 0");
            w.tick();
            if (w.t > 401 && w.t <= 470) assert(w.pump == 0);
        }
        assert(parse_fault("air-in-line") == Fault::AirInLine && parse_fault("occlusion") == Fault::Occlusion);
        assert(std::fabs(w.g.infused - truth) < 1e-6 && w.pump > 0);
    }
    {  // drug library (core/druglib.hpp): one table; every default within its soft limit, soft within hard
        for (const DrugLimit* d : kDrugLibrary) {
            assert(d->minimum ? d->soft >= d->hard : d->soft <= d->hard);
            assert(std::isnan(d->dflt) || check_dose(*d, d->dflt) == Dose::Ok);
        }
        // norepinephrine 0.4 / 1.0 ug/kg/min, converted with the admission weight and rounded down to whole ug/min: the
        // bench's 77.19 kg patient (77.2 as the QNX frames carry it) and an unknown weight keep the flat 30 ug/min ceiling
        // every recorded run had
        auto nl = [](double kg) { DoseLimits l = dose_limits(kNorepinephrine, kg); return std::make_pair(l.soft, l.hard); };
        assert(nl(77.19) == std::make_pair(30.0, 77.0) && nl(77.2) == std::make_pair(30.0, 77.0));
        assert(nl(NAN) == std::make_pair(30.0, 75.0) && nl(300) == nl(NAN) && nl(10) == nl(NAN));  // implausible: reference 75 kg
        assert(nl(50) == std::make_pair(20.0, 50.0) && nl(120) == std::make_pair(48.0, 120.0));
        assert(check_dose(kNorepinephrine, 30, 77.2) == Dose::Ok && check_dose(kNorepinephrine, 31, 77.2) == Dose::AboveSoft &&
               check_dose(kNorepinephrine, 78, 77.2) == Dose::AboveHard);
        // the PCA program: a lockout is a minimum (shorter is riskier)
        assert(check_dose(kFentanylBolus, 25) == Dose::Ok && check_dose(kFentanylBolus, 45) == Dose::AboveSoft &&
               check_dose(kFentanylBolus, 60) == Dose::AboveHard);
        assert(check_dose(kFentanylLockout, 6) == Dose::Ok && check_dose(kFentanylLockout, 4) == Dose::AboveSoft &&
               check_dose(kFentanylLockout, 2) == Dose::AboveHard && check_dose(kFentanylLockout, 10) == Dose::Ok);
        assert(check_dose(kFentanylLimit4h, 450) == Dose::AboveSoft && check_dose(kFentanylBasal, 1.0) == Dose::AboveHard);
        // midazolam (mg/h): the bench's orders, 40 ug/min (ICU) and 80 ug/min (ward), are within the soft limit
        assert(check_dose(kMidazolam, 40 * 0.06) == Dose::Ok && check_dose(kMidazolam, 80 * 0.06) == Dose::Ok);
        assert(check_dose(kMidazolam, 9) == Dose::AboveSoft && check_dose(kMidazolam, 20) == Dose::AboveHard);
        for (double bad : {double(NAN), double(INFINITY), -1.0}) assert(check_dose(kMidazolam, bad) == Dose::AboveHard);
        // a new midazolam order as a smart pump takes it: beyond a limit it waits (soft) or is refused (hard) and the pump
        // keeps running the previous accepted rate; a library hold never stops the sedation
        {
            InfusionStep m = program_infusion(kMidazolam, 2.4, false, 0, 0);
            assert(m.dose == Dose::Ok && !m.held && m.run == 2.4);               // the bench's ICU order runs
            m = program_infusion(kMidazolam, 9, false, 0, m.run);
            assert(m.dose == Dose::AboveSoft && m.held && m.run == 2.4);         // waits: 2.4 mg/h keeps running
            m = program_infusion(kMidazolam, 9, true, 9, m.run);
            assert(!m.held && m.run == 9);                                       // dose confirm midazolam: 9 runs
            m = program_infusion(kMidazolam, 12, true, 9, m.run);
            assert(m.held && m.run == 9);                                        // higher than confirmed: waits again, 9 runs
            m = program_infusion(kMidazolam, 20, true, 9, m.run);
            assert(m.dose == Dose::AboveHard && m.held && m.run == 9);           // refused, never past the hard limit; 9 runs
            m = program_infusion(kMidazolam, 9, false, 0, 0);
            assert(m.held && m.run == 0);                                        // nothing ran before: not started
            m = program_infusion(kMidazolam, 1.5, false, 0, 9);
            assert(!m.held && m.run == 1.5);                                     // a lower order within limits: at once
            for (double off : {0.0, -1.0, double(NAN)}) { m = program_infusion(kMidazolam, off, false, 0, 9); assert(!m.held && m.run == 0); }
        }
        // the guardians' defaults are the library's, equal to the numbers before it
        PcaGuard pca;
        assert(pca.bolus_max == 25 && pca.basal_max == 0.3 && pca.lockout == 360 && pca.limit_4h == 300);
        PressorGuard d;
        assert(d.cap == 30 && d.hard == 75 && !d.confirmed);
    }
    {  // norepinephrine above the soft limit: held there with above_soft (the medium alarm) until a clinician confirms;
       // confirmed, up to the hard limit and never past it; the confirmation lapses when the command is back within the soft limit
        PressorGuard pg; pg.size(77.2); Vitals vaso{55, 80, 97, 10};
        double ne = 0;
        for (int i = 0; i < 60 * 16; ++i) ne = pg.bound(500, vaso, 2000);
        assert(ne == 30 && pg.above_soft && pg.why_last == "pressor capped at 30 ug/min");
        pg.confirm();  // console: dose confirm nor, while 500 is asked: the ceiling is min(500, hard)
        assert(pg.confirmed && pg.confirmed_max == 77);
        for (int i = 0; i < 60 * 25; ++i) ne = pg.bound(500, vaso, 2000);
        assert(std::fabs(ne - 77) < 1e-9 && !pg.above_soft && pg.why_last.find("hard limit") != std::string::npos);
        for (int i = 0; i < 60; ++i) ne = pg.bound(40, vaso, 2000);  // still above the soft limit: still confirmed
        assert(pg.confirmed && ne > 40 && ne < 77);
        pg.bound(20, vaso, 2000);
        assert(!pg.confirmed);                                        // back within: lapsed
        ne = pg.bound(500, vaso, 2000);
        assert(pg.above_soft && ne < pg.last + 1e-9 && ne > 30);      // held at the soft limit again, coming down at 2 ug/min per minute
        {  // the confirmation is for the dose that was waiting: pinned there, a higher one needs a new confirmation
            PressorGuard p; p.size(77.2);
            for (int i = 0; i < 60 * 16; ++i) p.bound(40, vaso, 2000);
            assert(p.above_soft && p.last == 30);
            p.confirm();
            assert(p.confirmed_max == 40);
            double x = 0;
            for (int i = 0; i < 60 * 10; ++i) x = p.bound(40, vaso, 2000);
            assert(std::fabs(x - 40) < 1e-9 && !p.above_soft);            // the confirmed dose runs
            for (int i = 0; i < 60 * 10; ++i) x = p.bound(70, vaso, 2000);
            assert(std::fabs(x - 40) < 1e-9 && p.above_soft && p.why_last.find("confirmed 40") != std::string::npos);  // pinned
            p.confirm();                                                    // a new confirmation for the dose asked now
            for (int i = 0; i < 60 * 20; ++i) x = p.bound(70, vaso, 2000);
            assert(std::fabs(x - 70) < 1e-9 && !p.above_soft);
            // the primary is benched: the confirmation ends and the held dose comes down to the soft limit at 2 ug/min per minute
            assert(p.drop_confirmation() && !p.confirmed && !p.drop_confirmation());
            for (int i = 0; i < 60; ++i) x = p.bound(p.last, vaso, 2000);
            assert(std::fabs(x - 68) < 1e-6 && p.above_soft);
            for (int i = 0; i < 60 * 25; ++i) x = p.bound(p.last, vaso, 2000);
            assert(x == 30);
        }
        PressorGuard light; light.size(50);                           // a 50 kg patient: soft 20 ug/min
        for (int i = 0; i < 60 * 12; ++i) ne = light.bound(500, vaso, 2000);
        assert(ne == 20 && light.above_soft && light.why_last == "pressor capped at 20 ug/min");
        // a programmed PCA bolus is what the PCA gives
        PcaGuard prog; prog.bolus_max = 40;
        auto r = prog.bound({0, true}, {80, 75, 97, 12, 38, NAN}, 200, 1, nullptr);
        assert(r.second == 40);
    }
    {  // handover (vl::Handover): a scenario reset forgets the totals only after "new patient KG" (or on a fresh device)
        Handover h;
        for (double bad : {double(NAN), 10.0, 300.0, -70.0}) assert(!h.enter(bad, 100) && std::isnan(h.kg));
        assert(h.on_reset(100, true) && !h.unconfirmed);       // a fresh device: nothing to keep
        assert(!h.on_reset(500, false) && h.unconfirmed);       // a reset nobody confirmed: totals kept, alarm
        assert(!h.on_reset(20, false) && h.unconfirmed);        // and again
        assert(h.same() && !h.unconfirmed && !h.same());       // "same patient": alarm off; nothing to confirm twice
        assert(h.enter(70, 1000) && h.kg == 70 && !h.now && h.pending() &&
               h.event == "handover: new patient, 70 kg entered: pending until the bench's next scenario reset (within 120 s); "
                          "the patient connected keeps the volume total, the PCA doses and the orders");
        assert(!h.lapse(1000 + h.window));                     // still in time
        assert(h.on_reset(1004, false) && h.kg == 70 && !h.unconfirmed);  // the reset it announced: new patient, entered weight
        assert(!h.on_reset(30, false) && h.kg == 70);           // one handover, one reset
        assert(h.unconfirmed && h.enter(82.5, 100) && !h.unconfirmed && h.now && !h.pending());  // answers the unconfirmed reset: at once
        assert(!h.on_reset(150, false));                        // and announces no further reset
        h.same();
        assert(h.enter(82.5, 100) && !h.now && h.pending());
        assert(!h.on_reset(100 + h.window + 1, false));         // a reset long after the handover is not the one it announced
        h.same();
        assert(h.enter(60, 200) && h.lapse(200 + h.window + 1) && !h.pending() && std::isnan(h.kg) &&
               h.event.rfind("handover of 60 kg lapsed", 0) == 0 && !h.lapse(400));  // lapses once, logged
        assert(!h.on_reset(330, false) && h.unconfirmed);       // a lapsed handover does not make the reset a new patient
        h.kept_ml = 900; h.reset_t = 5;
        Handover h2 = h; h2.required = false;
        assert(h2.on_reset(40, false) && h2.kept_ml == 0 && std::isnan(h2.reset_t));  // a new patient: nothing carried
        {  // the PCA doses before an answered reset were the previous patient's
            PcaGuard p; p.given = {{-100, 25}, {3, 25}, {8, 0.3}}; p.last_bolus = -100;
            p.forget_before(5);
            assert(p.given.size() == 1 && p.given.front().first == 8 && p.last_bolus == -1e9);
        }
        Handover off; off.required = false;                     // VL_HANDOVER=0: the bench before the rule
        assert(off.on_reset(500, false) && !off.unconfirmed && std::isnan(off.kg));
        // the entered weight sizes the cap as the bench weight does: 77.19 kg gives the same cap as the frames' kg=77.19
        // (two decimals: with one, the frames carried 77.2, which gives 4001 mL)
        Guardian a, b; a.size_cap(77.19); b.size_cap(Handover{}.enter(77.19, 0) ? 77.19 : NAN);
        assert(a.volume_cap == b.volume_cap && a.volume_cap == 4000);
        Guardian c; c.size_cap(77.2);
        assert(c.volume_cap == 4001);
        // "new patient" with no weight / "new patient unknown": taken, the reference weight (75 kg) and the 4 L cap
        Handover u;
        assert(u.enter(NAN, 50, true) && u.unknown_kg && std::isnan(u.kg) && u.pending() &&
               u.event.rfind("handover: new patient, unknown weight (75 kg reference weight, 4 L cap) entered: pending", 0) == 0);
        assert(u.on_reset(60, false) && u.unknown_kg);           // the reset it announced: the caller sizes from NaN
        Guardian gu; gu.size_cap(u.unknown_kg ? NAN : 77.19); PressorGuard pu; pu.size(u.unknown_kg ? NAN : 77.19);
        assert(gu.volume_cap == 4000 && pu.cap == 30 && pu.hard == 75);
        assert(!u.on_reset(70, false) && u.enter(NAN, 80, true) && u.now);  // answers an unconfirmed reset at once
        assert(u.enter(60, 100) && !u.unknown_kg && u.kg == 60);  // a weight entered later replaces it
        assert(u.enter(NAN, 200, true) && u.lapse(200 + u.window + 1) && !u.unknown_kg &&
               u.event.rfind("handover of unknown weight", 0) == 0);
    }
    {  // an unconfirmed reset (same patient assumed for the totals): the volume total, the cap and a lockout are carried;
       // the clinician's orders are not (handover carry-over: a new trauma patient must not run under the previous
       // patient's permissive MAP order, manual rate or pressor order)
        Guardian was; was.size_cap(60); was.infused = 1234; was.order = kMapOrders[1];
        was.take_over(80);
        was.locked = true;
        Guardian g; g.carry_patient(was);
        assert(g.infused == 1234 && g.volume_cap == was.volume_cap && g.order.target == 74);  // MAP order back to default
        assert(!g.manual && g.manual_rate == 0 && g.locked && g.active == Source::Fallback);   // no takeover, lockout kept
        g.ack_lockout();
        for (int i = 0; i < 30; ++i) g.arbitrate(true, 20, 20, {74, 90, 97, 10}, 1);
        assert(g.active == Source::Primary);  // the clinician cleared the lockout: primary rejoins
        Guardian lk; Guardian lw; lw.locked = true; lk.carry_patient(lw);
        for (int i = 0; i < 30; ++i) lk.arbitrate(true, 20, 20, {74, 90, 97, 10}, 1);
        assert(lk.active == Source::Fallback && lk.locked);  // a carried lockout keeps the primary out
        Guardian plain; plain.carry_patient(Guardian{});
        assert(!plain.manual && !plain.locked && plain.active == Source::Primary);
        LineGuard air; air.update(true, false, 2); air.update(false, false, 0);
        LineGuard l; l.carry_patient(air);
        double last = 50;
        assert(l.air_latched && l.limit(50, last) == 0);  // fluid held until an ack, also after the reset
        assert(l.clear() == "air-in-line latch cleared: fluid resumes from 0" && !l.air_latched);
        PcaGuard held; held.hold = true; held.alarm = "opioid and sedative held: x (resume by a clinician)"; held.overridden = true;
        held.given.push_back({1000, 50}); held.last_bolus = 1000; held.bolus_max = 40;
        PcaGuard p; p.carry_patient(held, -990);  // the new run starts 990 s earlier on the clock
        assert(p.hold && !p.overridden && p.alarm == held.alarm && p.bolus_max == 40 && p.given.front().first == 10 && p.last_bolus == 10);
        assert(p.bound({0.3, true}, {80, 75, 97, 12, 38, NAN}, 20, 1, nullptr) == std::make_pair(0.0, 0.0));  // still held
        PressorGuard pw; pw.early = true; pw.size(50); pw.confirmed = true; assert(pw.set_manual(10));
        PressorGuard pc; pc.carry_patient(pw);
        assert(!pc.early && pc.cap == 20 && pc.hard == 50 && !pc.confirmed && !pc.manual);  // sized limits only
    }
    {  // vl::Simplex::restore: a guard re-created after a guardian restart in the same run (the anesthesia, insulin, arm and
       // knee guards, seeded from the persisted state)
        Simplex b; b.restore(false, true);
        assert(b.benched() && !b.locked && b.benches.empty());  // starts on the fallback, not a new bench
        for (int i = 0; i < b.rejoin_cycles - 1; ++i) assert(b.step(true, "") == Simplex::Step::None);
        assert(b.step(true, "") == Simplex::Step::Rejoined && !b.benched());  // rejoins normally
        Simplex l; l.restore(true, true);
        for (int i = 0; i < 1000; ++i) l.step(true, "");
        assert(l.benched() && l.locked);  // a lockout stays until a clinician clears it
        l.ack_lockout();
        for (int i = 0; i < l.rejoin_cycles; ++i) l.step(true, "");
        assert(!l.benched());
        Simplex n; n.restore(false, false); assert(!n.benched() && !n.locked);  // nothing to restore
    }
    {  // vl::Simplex edges: the lockout window, a fault outside the envelope, a takeover
        auto third_bench_at = [](long at) {  // benches at cycles 1, 12 and `at`: locked out only within lock_window (600)
            Simplex s;
            for (int k = 0; k < 2; ++k) { s.step(true, "x"); while (s.benched()) s.step(true, ""); }
            while (s.cycle < at - 1) s.step(true, "");
            s.step(true, "x");
            assert(s.cycle == at && s.benched());
            return s.locked;
        };
        assert(third_bench_at(600) && !third_bench_at(601));
        Simplex f;  // a fault while outside the envelope is a bench (counted towards a lockout), not an envelope switch
        assert(f.step(true, "non-finite command", true, "outside") == Simplex::Step::Benched && f.benches.size() == 1);
        Simplex e; assert(e.step(true, "", true, "outside") == Simplex::Step::Envelope && e.event == "outside" && e.benches.empty());
        Simplex m; m.manual = true;  // the clinician drives: no switch, no bench, no lockout
        for (int i = 0; i < 100; ++i) assert(m.step(i % 2, "x", true, "outside") == Simplex::Step::None);
        assert(!m.benched() && m.benches.empty() && !m.locked);
        Simplex mb; mb.step(true, "x"); mb.manual = true;  // a takeover while benched: no rejoin count either
        for (int i = 0; i < 100; ++i) mb.step(true, "");
        assert(mb.benched() && mb.healthy == 0);
    }
    {  // vl::valid_seq: a NaN sequence number defeats a "seq != last_seq" deadline (it never equals itself): refused
        assert(valid_seq(0) && valid_seq(12345) && !valid_seq(NAN) && !valid_seq(INFINITY) && !valid_seq(-INFINITY));
        double last = -1;
        Simplex a; a.deadline_cycles = 10;
        int benched_at = -1;
        for (int i = 0; i < 20 && benched_at < 0; ++i) {  // an AI writing NaN: every write refused, so nothing arrives
            const double seq = NAN;
            const bool got = valid_seq(seq) && seq != last;
            if (got) last = seq;
            a.step(got, "");
            if (a.benched()) benched_at = i + 1;
        }
        assert(benched_at == 10);  // the deadline fires (accepted, NaN != last would have been "got" on every cycle)
    }
    {  // Simplex rejoin at 1 kHz: a tick without a new command (inside the deadline) pauses the count, never resets it
        Simplex s;
        s.deadline_cycles = 10; s.rejoin_cycles = 500;
        s.step(true, "command out of range");
        assert(s.benched());
        int rejoined_at = -1;
        for (int i = 1; i <= 2000 && rejoined_at < 0; ++i)  // every 200th tick skipped (0.5%)
            if (s.step(i % 200 != 0, "") == Simplex::Step::Rejoined) rejoined_at = i;
        assert(rejoined_at == 502);  // 500 valid cycles plus the 2 skipped ticks among them
        Simplex sparse;  // a primary sending every other tick (each skip alone, but close to the last) never rejoins
        sparse.deadline_cycles = 10; sparse.rejoin_cycles = 500;
        sparse.step(true, "command out of range");
        for (int i = 1; i <= 5000; ++i) assert(sparse.step(i % 2 == 0, "") != Simplex::Step::Rejoined);
        assert(sparse.benched() && sparse.healthy <= 1);
        Simplex d;  // a silence past the deadline still resets it
        d.deadline_cycles = 10; d.rejoin_cycles = 500;
        d.step(true, "command out of range");
        for (int i = 0; i < 400; ++i) d.step(true, "");
        for (int i = 0; i < 10; ++i) d.step(false, "");
        assert(d.healthy == 0 && d.benched());
        Simplex f;  // a rejected command resets it too
        f.step(true, "command out of range");
        for (int i = 0; i < 5; ++i) f.step(true, "");
        f.step(false, "");
        assert(f.healthy == 5);
        f.step(true, "command out of range");
        assert(f.healthy == 0);
        std::printf("Simplex rejoin: 0.5%% skipped 1 kHz ticks rejoin after 502 cycles; every other tick never; a silence past the deadline or a fault still resets\n");
    }
    {  // vl::CpuBudget: more than half a CPU over a trailing 2 s window (one sample per 1 s frame)
        CpuBudget b;
        double share = -1;
        for (int s = 0; s <= 1; ++s) assert(b.sample(s, 0.6 * s) < 0);  // less than a whole window: no verdict
        share = b.sample(2, 1.2);
        assert(std::fabs(share - 0.6) < 1e-9 && b.over(share));
        CpuBudget ok;
        for (int s = 0; s <= 10; ++s) share = ok.sample(s, 0.4 * s);
        assert(std::fabs(share - 0.4) < 1e-9 && !ok.over(share));
        CpuBudget burst;  // idle for 8 s, then a spin: the trailing window sees it within 2 s
        for (int s = 0; s <= 8; ++s) share = burst.sample(s, 0.05 * s);
        assert(!burst.over(share));
        share = burst.sample(9, 0.4 + 1.0);
        share = burst.sample(10, 0.4 + 2.0);
        assert(share > 0.9 && burst.over(share));
        std::printf("Simplex restore, NaN seq refused (deadline after 10 cycles), CPU budget 60%% over 2 s: over, 40%%: not\n");
    }
    {  // vl::StallWatch: the guardian's watchdog aborts a blocked judge loop, never a starved one
        auto first_abort = [](StallWatch& w, double beat, const std::vector<double>& wakes) {
            for (double n : wakes) if (w.check(n, beat)) return n;
            return -1.0;
        };
        std::vector<double> on_time;
        for (int i = 1; i <= 20; ++i) on_time.push_back(0.25 * i);
        StallWatch dead;  // deadlock at 0: the watchdog wakes on time, abort on the first wake past 1.5 s
        dead.start(0, 0);
        assert(std::fabs(first_abort(dead, 0, on_time) - 1.75) < 1e-9);
        // starved in slices (ap-day on a loaded host): every wake 0.25 s late, never one sleep overrun by 1 s (the old
        // pause check), the loop's next beat 2.5 s after its last: not stuck
        StallWatch starved;
        starved.start(0, 0);
        std::vector<double> late;
        for (int i = 1; i <= 5; ++i) late.push_back(0.5 * i);
        assert(first_abort(starved, 0, late) < 0);
        assert(!starved.check(2.75, 2.5));  // it beat again: a fresh count
        // starved, then deadlocked: the late time is credited once, the on-time watching after it still aborts
        StallWatch then_dead;
        then_dead.start(0, 0);
        std::vector<double> mix{2.0, 2.25, 2.5, 2.75, 3.0, 3.25, 3.5, 3.75, 4.0};
        assert(std::fabs(first_abort(then_dead, 0, mix) - 3.5) < 1e-9);  // 3.5 - 1.75 late = 1.75 > 1.5 (3.25: 1.5, not yet)
        // only the late part after the last beat counts: a beat at 1.0 inside a late wake (0.25 -> 2.0)
        StallWatch mid;
        mid.start(0, 0);
        assert(!mid.check(0.25, 0) && !mid.check(2.0, 1.0));
        assert(std::fabs(mid.late - 1.0) < 1e-9);  // 1.0 -> 2.0, not the whole 0.5 -> 2.0
        // the ceiling: a loop with no beat for over 10 s of wall time is stuck however late every wake was (each wake 2.25 s
        // late: without the ceiling 0.25 s per wake would count, 1.25 s at 12.5 s, and it would not abort before 17.5 s)
        StallWatch held;
        held.start(0, 0);
        std::vector<double> slow;
        for (int i = 1; i <= 10; ++i) slow.push_back(2.5 * i);
        assert(std::fabs(first_abort(held, 0, slow) - 12.5) < 1e-9);
        std::printf("StallWatch: deadlock aborted at 1.75 s, starved loop (2.5 s between beats, every wake late) kept, no beat for over 10 s aborted\n");
    }
    std::puts("core checks passed");
}
