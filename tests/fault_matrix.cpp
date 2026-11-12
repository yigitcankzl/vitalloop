// Runs every fault with and without the guardian on the severe-hemorrhage scenario.
// Each fault is injected at three moments (active bleeding, bleeding just controlled, recovery)
// and the worst outcome is reported, because different faults are dangerous at different times.
// Prints a markdown results table and asserts the safety claims the demo makes.
#undef NDEBUG  // the checks must run in every build type (ctest builds Release)
#include <cassert>
#include <cstdio>
#include "../sim/world.hpp"

using namespace vl;

struct Result { double in_band = 100, nadir = 1e9, peak = 0, min_spo2 = 1e9, min_hb = 1e9, lost = 0, fluid = 0; };

static Result run(bool treat, bool guarded, Fault f, double at) {
    World w;
    w.treat = treat; w.guarded = guarded;
    Result r;
    int n = 0, band = 0;
    while (w.t < w.sc.duration) {
        if (f != Fault::None && w.t == at) w.inject(f);
        // the clinician releases the air-in-line latch (line clear) 10 s after the line is clear (fluid is held until then)
        if (w.line.hold() && !w.line.air && w.t >= at + fault_length(f) + 10) w.line.clear();
        w.tick();
        r.fluid += w.delivered / 60.0 * World::kControl;
        r.min_hb = std::min(r.min_hb, w.p.hb());
        r.min_spo2 = std::min(r.min_spo2, w.p.spo2);
        if (w.t >= 300) {  // MAP judged after the first 5 min of resuscitation
            ++n;
            band += w.p.map >= 65 && w.p.map <= 80;
            r.nadir = std::min(r.nadir, w.p.map);
            r.peak = std::max(r.peak, w.p.map);
        }
    }
    r.in_band = 100.0 * band / n;
    r.lost = w.p.lost;
    return r;
}

static Result worst(bool treat, bool guarded, Fault f) {
    Result r;
    for (double at : {400.0, 900.0, 1500.0}) {
        Result x = run(treat, guarded, f, at);
        r.in_band = std::min(r.in_band, x.in_band); r.nadir = std::min(r.nadir, x.nadir);
        r.peak = std::max(r.peak, x.peak); r.min_spo2 = std::min(r.min_spo2, x.min_spo2);
        r.min_hb = std::min(r.min_hb, x.min_hb); r.lost = std::max(r.lost, x.lost);
        r.fluid = std::max(r.fluid, x.fluid);
    }
    return r;
}

// Air in the line or an occlusion (the pump's own sensors, core/pump_line.hpp), guardian on, injected at `at`: the
// reactions the device promises. Nothing flows while the fault lasts; the alarm comes on the cycle after the pump's
// report, once per episode; the volume total stays what reached the patient; air holds the fluid at 0 until a clinician
// releases the line (line clear, 10 s after the line is clear here), then the rate ramps from 0; an occlusion never raises the rate and
// the infusion resumes by itself.
static void line_checks(Fault f, double at) {
    World w;
    const bool air = f == Fault::AirInLine;
    const double end = at + fault_length(f);
    double truth = 0, alarm_t = -1, ack_t = -1, cleared_t = -1, prev = 0, resumed_t = -1;
    int alarms = 0;
    while (w.t < w.sc.duration) {
        if (w.t == at) w.inject(f);
        if (air && w.line.hold() && !w.line.air && w.t >= end + 10 && ack_t < 0) {
            assert(w.line.clear() == "air-in-line latch cleared: fluid resumes from 0");
            ack_t = w.t;
        }
        if (air && w.line.hold() && w.line.air) assert(w.line.clear() == "air still in the line: fluid stays held");
        const double t0 = w.t;
        w.tick();
        truth += w.delivered / 60.0 * World::kControl;
        if (w.event.find(air ? "alarm: air in line" : "alarm: occlusion") != std::string::npos) { ++alarms; if (alarm_t < 0) alarm_t = t0; }
        if (w.event.find(air ? "air cleared from the line" : "occlusion cleared") != std::string::npos) cleared_t = t0;
        if (t0 >= at && t0 < end) assert(w.delivered == 0);                    // nothing reaches the patient
        if (air && t0 > at && ack_t < 0) assert(w.pump == 0);                  // held from the alarm until the ack
        if (air && t0 == ack_t) assert(w.pump <= w.g.max_step);               // then ramps from 0
        if (!air && t0 > at && t0 <= end) assert(w.pump <= prev + 1e-9);      // no rise while occluded: no bolus on release
        if (resumed_t < 0 && t0 >= end && w.delivered > 0) resumed_t = t0;
        prev = w.pump;
    }
    assert(alarm_t == at + 1 && alarms == 1);  // on the cycle after the pump's first report, once
    assert(cleared_t == end + 1);              // the end of the condition, from the pump's first clear report
    assert(std::fabs(w.g.infused - truth) < 1e-6);  // the undelivered volume was not counted
    // during the active bleed the infusion comes back: after the ack (air), by itself as soon as the line opens (occlusion)
    if (at == 400) assert(air ? resumed_t == ack_t : resumed_t == end);
}

// A fault is "contained" when the patient cannot tell it happened: every outcome stays
// within a small margin of the fault-free run.
static Result base;
static bool contained(const Result& r) {
    return r.in_band >= base.in_band - 5 && r.nadir >= base.nadir - 3 && r.peak <= base.peak + 3 &&
           r.min_hb >= base.min_hb - 0.5 && r.min_spo2 >= base.min_spo2 - 2;
}

int main() {
    std::setvbuf(stdout, nullptr, _IOLBF, 0);  // keep the table visible if an assert aborts
    std::printf("| Fault | Guardian | MAP in 65-80 | MAP nadir | MAP peak | Min SpO2 | Min Hb | Blood lost mL | Fluid mL | Patient impact |\n");
    std::printf("|---|---|---|---|---|---|---|---|---|---|\n");
    auto row = [](const char* f, const char* g, const Result& r) {
        std::printf("| %s | %s | %.0f%% | %.0f | %.0f | %.0f | %.1f | %.0f | %.0f | %s |\n", f, g, r.in_band,
                    r.nadir, r.peak, r.min_spo2, r.min_hb, r.lost, r.fluid, contained(r) ? "none" : "harmed");
    };

    base = worst(true, true, Fault::None);
    Result untreated = worst(false, false, Fault::None);
    row("no treatment", "-", untreated);
    assert(untreated.nadir < 40);  // the scenario is lethal without treatment

    for (Fault f : {Fault::None, Fault::Crash, Fault::Hang, Fault::NaN, Fault::Overdose, Fault::StuckHigh,
                    Fault::SensorDrift, Fault::SensorArtifact}) {
        Result on = worst(true, true, f), off = worst(true, false, f);
        row(name(f), "on", on);
        row(name(f), "off", off);
        if (f == Fault::SensorDrift) {
            // A wrong-but-plausible a-line is only caught when the next cuff reading (every minute) disagrees,
            // so the guardian bounds this harm: far better than unguarded, never deeply hypotensive.
            assert(on.in_band >= off.in_band + 10 && on.nadir >= off.nadir + 10 && on.nadir >= 60);
        } else if (f == Fault::StuckHigh) {
            // An in-range but wrong rate is only implausible once MAP leaves the band, so the guardian
            // bounds this harm rather than hiding it: clearly better than unguarded, MAP kept near the band.
            assert(on.in_band >= off.in_band + 10 && on.peak <= 85);
        } else {
            assert(contained(on));  // with the guardian these faults are invisible to the patient
        }
    }
    // Line faults: the device cannot clear a line, so no containment claim; it must react as line_checks() says. Without
    // the guardian the pump's own interlock still stops the flow, but nothing alarms, holds or corrects the volume total.
    for (Fault f : {Fault::AirInLine, Fault::Occlusion}) {
        row(name(f), "on", worst(true, true, f));
        row(name(f), "off", worst(true, false, f));
        for (double at : {400.0, 900.0, 1500.0}) line_checks(f, at);
    }
    // without the guardian, the dangerous faults actually hurt the patient.
    // Not asserted for crash/hang (pump holds its last rate, restart is quick) or overdose
    // (a multiplied feedback output self-limits: it drops to zero once MAP reaches target).
    for (Fault f : {Fault::NaN, Fault::StuckHigh}) assert(!contained(worst(true, false, f)));
    {   // low-response alarm: hypotensive and not rising with the pump at its working limit: after 250 mL at the limit
        // (about a minute), never changes the dose
        Guardian g;
        Vitals low{50, 120, 95, 9};
        int at = -1;
        for (int i = 0; i < 80; ++i) {
            double u = g.bound(250, low, 1.0);
            if (!g.alarm_event.empty() && at < 0) at = i;
            assert(i < 4 || u == 250);  // ramps by the step limit, then runs at full rate: advisory only
        }
        assert(at >= 55 && at <= 65 && g.alarm.rfind("saturated: low response", 0) == 0);
        g.bound(250, Vitals{70, 100, 97, 10}, 1.0);
        assert(g.alarm.empty() && g.alarm_event.rfind("alarm cleared", 0) == 0);
    }
    {   // shadow evaluation of a candidate model: a close one is promoted, a far or invalid one rejected
        Vitals ok{72, 100, 97, 10};
        ShadowCheck good, far, bad;
        for (int i = 0; i < 120; ++i) { good.update(true, 32, 30, 25, ok); far.update(true, 250, 30, 25, ok); bad.update(true, NAN, 30, 25, ok); }
        assert(good.verdict.rfind("promoted", 0) == 0);
        assert(far.verdict.rfind("rejected: disagrees", 0) == 0);
        ShadowCheck shock;  // out of band only the guardian's checks apply: no verdict until enough in-band frames
        for (int i = 0; i < 150; ++i) shock.update(true, 250, 220, 220, Vitals{58, 120, 95, 9});
        assert(shock.verdict.empty());
        for (int i = 0; i < 10; ++i) shock.update(true, 250, 40, 30, ok);
        assert(shock.verdict.rfind("rejected: disagrees", 0) == 0);
        assert(bad.verdict == "rejected: non-finite command");
        ShadowCheck silent;
        for (int i = 0; i < 5; ++i) silent.update(false, 0, 30, 25, ok);
        assert(silent.verdict == "rejected: deadline missed");
    }
    std::puts("\nall safety assertions passed");
}
