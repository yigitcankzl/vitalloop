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
        l.ack_lockout();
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
        assert(!vg.fallback);
        vg.judge(true, {0.3, 5, 420, 14}, hypox);
        assert(vg.fallback);                          // hypoxemic and no more oxygen asked for, 6 cycles: fallback
        VentGuard v2; v2.judge(true, {NAN, 5, 420, 14}, ok_lung);
        assert(v2.fallback);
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
        assert(vg.fallback);                          // the benched controller still asks too little: no rejoin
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
    std::puts("core checks passed");
}
