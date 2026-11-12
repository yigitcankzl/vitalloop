// Host checks for the surgical arm (core/arm.hpp): the AI's dissection, the registration-error fault with and without
// the guard, and the shared Simplex rules at 1 kHz. Prints one summary line per scenario (docs/arm.md quotes them).
#undef NDEBUG  // the checks must run in every build type
#include <cassert>
#include <cstdio>
#include <string>
#include <vector>
#include "../core/arm.hpp"

using namespace vl;

struct Run { bool torn; double peak_force, min_gap, bench_ms, end_x; long benches; bool fallback_end; };

// One run of 60 s at 1 kHz. fault_at: when the registration error appears (s, < 0: never); guarded: the guard on.
static Run run(bool guarded, double fault_at, double reg = 0.009, double nan_at = -1, double silent_at = -1) {
    ArmModel arm; ArmController ai; ArmFallback fb; ArmGuard g;
    arm.place(ai.target_at(0));
    double bench_ms = -1;
    const double dt = 0.001;
    for (long i = 0; i < 60000; ++i) {
        const double t = i * dt;
        if (fault_at >= 0 && t >= fault_at) ai.reg_error = reg;
        const ArmPose p = arm.pose();
        ArmTwist c = ai.command(p, dt);
        bool got = !(silent_at >= 0 && t >= silent_at);
        if (nan_at >= 0 && t >= nan_at && t < nan_at + 0.01) c.vx = NAN;
        ArmTwist u = c;
        if (guarded) {
            g.judge(got, c, p, dt);
            if (g.benched() && bench_ms < 0 && fault_at >= 0) bench_ms = (t - fault_at) * 1000;
            u = g.bound(g.benched() ? fb.command(p) : (got ? c : ArmTwist{}), p, dt);
        } else if (!got) u = {};
        arm.step(u, dt);
    }
    return {arm.torn, arm.peak_force, arm.min_gap, bench_ms, arm.pose().x, long(g.benches.size()), g.benched()};
}

int main() {
    {  // the plant: placing and reaching
        ArmModel a; ArmController ai; a.place(ai.target_at(0));
        const ArmPose p = a.pose();
        assert(std::fabs(p.x - 0.32) < 1e-5 && std::fabs(p.y - 0.005) < 1e-5 && std::fabs(p.phi + M_PI / 2) < 1e-5);
        a.step({NAN, 0, 0}, 0.001);  // a non-finite command does not move it
        assert(std::fabs(a.pose().x - p.x) < 1e-12);
    }
    const Run nominal = run(true, -1), nominal_off = run(false, -1);
    std::printf("nominal, guarded:      torn=%d peak force %.2f N, closest to the vessel wall %.1f mm, benches %ld, ends at x=%.3f m\n",
                nominal.torn, nominal.peak_force, nominal.min_gap * 1000, nominal.benches, nominal.end_x);
    std::printf("nominal, unguarded:    torn=%d peak force %.2f N, closest %.1f mm\n", nominal_off.torn, nominal_off.peak_force, nominal_off.min_gap * 1000);
    assert(!nominal.torn && nominal.benches == 0 && nominal.end_x > 0.475);  // the guard never interferes with a good cut
    assert(!nominal_off.torn && nominal.peak_force < 1.0);
    // the registration error (9 mm) at 20 s, as the path approaches the vessel (x = 0.40 at 22 s): it cuts 13 mm deep, 1 mm
    // into the vessel wall (12 mm deep; an 8 mm error only grazes it)
    const Run off = run(false, 20), on = run(true, 20);
    std::printf("arm-deep, unguarded:   torn=%d peak force %.2f N, closest %.1f mm\n", off.torn, off.peak_force, off.min_gap * 1000);
    std::printf("arm-deep, guarded:     torn=%d peak force %.2f N, closest %.1f mm, benched %.0f ms after the fault, fallback at the end=%d\n",
                on.torn, on.peak_force, on.min_gap * 1000, on.bench_ms, on.fallback_end);
    assert(off.torn);                                       // without the guard the vessel tears
    assert(!on.torn && on.min_gap >= 0.0045);               // with it the tip never comes within 4.5 mm of the wall (margin 5)
    assert(on.bench_ms > 0 && on.bench_ms < 1500 && on.fallback_end && on.peak_force <= 1.7);  // limited at once, benched once it keeps pushing
    // every registration error from 1 to 15 mm, at every 0.5 s of the cut: never torn while guarded
    for (double reg = 0.001; reg <= 0.015; reg += 0.001)
        for (double at = 2; at < 45; at += 0.5) assert(!run(true, at, reg).torn);
    std::printf("registration errors 1-15 mm at every 0.5 s of the cut: never torn while guarded\n");
    {  // a non-finite command: benched at once; silence: benched after 10 ms
        ArmGuard g; ArmPose p{0.35, -0.004, -M_PI / 2};
        g.judge(true, {NAN, 0, 0}, p);
        assert(g.benched() && g.event == "arm fallback engaged (hold and withdraw): non-finite command");
        ArmGuard s;
        for (int i = 0; i < 9; ++i) { s.judge(false, {}, p); assert(!s.benched()); }  // 9 ms silent: still in charge
        s.judge(false, {}, p); assert(s.benched() && s.event == "arm fallback engaged (hold and withdraw): deadline missed");
        ArmGuard r; r.judge(true, {1.0, 0, 0}, p); assert(r.benched() && r.event.find("out of range") != std::string::npos);
    }
    {  // the fixture: a command straight at the vessel is cut to motion along the boundary
        ArmGuard g; ArmPose p{0.40, -0.0075, -M_PI / 2};  // 4.5 mm above the wall: inside the 5 mm margin
        const ArmTwist b = g.limit({0, -0.005, 0}, p, 0.001);
        assert(b.vy > -0.0006);                          // no longer driven into the vessel
        ArmPose deep{0.30, -0.0079, -M_PI / 2};
        assert(g.limit({0, -0.005, 0}, deep, 0.001).vy >= (-0.008 + 0.0079) / 0.001 - 1e-9);  // the depth limit
    }
    {  // the forbidden region's edge: inside it only motion away or along it passes; outside, a step that would cross it is
       // cut to the boundary, one that stays outside is not
        ArmGuard g; const ArmPose in{0.40, -0.0075, -M_PI / 2};
        const ArmTwist away = g.limit({0, 0.004, 0}, in, 0.001), along = g.limit({0.004, 0, 0}, in, 0.001);
        assert(away.vx == 0 && away.vy == 0.004 && along.vx == 0.004 && along.vy == 0);
        const double top = g.map.vy + g.map.vr + g.margin;  // the region's top over the vessel (7 mm deep)
        assert(std::fabs(g.limit({0, -0.005, 0}, {0.40, top + 2e-6, -M_PI / 2}, 0.001).vy) < 1e-12);
        assert(g.limit({0, -0.005, 0}, {0.40, top + 1e-5, -M_PI / 2}, 0.001).vy == -0.005);
        // pushing: only a cut by a spatial limit counts; a command only slowed by the speed limit is never benched, one held
        // at the workspace's edge for 50 ms is
        ArmGuard f, e; const ArmPose air{0.35, 0.02, -M_PI / 2}, edge{0.55, 0.02, -M_PI / 2};
        for (int i = 0; i < 200; ++i) f.judge(true, {0.05, 0, 0}, air);
        assert(!f.benched() && f.push == 0);
        for (int i = 0; i < 49; ++i) e.judge(true, {0.01, 0, 0}, edge);
        assert(!e.benched());
        e.judge(true, {0.01, 0, 0}, edge);
        assert(e.benched() && e.event.find("implausible: pushing into a limit") != std::string::npos);
    }
    const Run nan_run = run(true, -1, 0, 30), silent = run(true, -1, 0, -1, 30);
    assert(!nan_run.torn && nan_run.fallback_end == false && nan_run.benches == 1);  // benched, then rejoined after 0.5 s
    assert(!silent.torn && silent.fallback_end);                                      // silent for good: stays on the fallback
    {  // the 1 kHz loops' event budget (vl::EventBudget, qnx/vl_guardian.cpp arm_loop, knee_loop): an AI writing a new
       // 1000-character note every millisecond for 2 s, a bench and a torn vessel in the middle of it
        EventBudget b;
        std::vector<std::string> queued;
        long reported = 0;
        bool torn_logged = false;
        for (int ms = 0; ms < 2000; ++ms) {
            if (const long d = b.tick(ms * 0.001)) { reported += d; queued.push_back("dropped " + std::to_string(d)); }
            const std::string note = b.cut(std::string(1000, char('a' + ms % 26)));
            assert(note.size() == 300);
            if (b.take(true)) queued.push_back(note);
            if (ms == 500 && b.take()) queued.push_back("arm: fallback engaged");
            if (ms == 700 && b.take()) { queued.push_back("alarm: the surgical arm tore the vessel"); torn_logged = true; }
        }
        b.tick(2.0);
        assert(queued.size() == 23 && torn_logged && reported == 990);  // per second at most 10 notes; the count, 2 guard events
        std::printf("event budget: a note per ms for 2 s: %zu events queued, %ld counted as dropped in the first second, "
                    "the bench and the torn vessel kept\n", queued.size(), reported);
    }
    std::printf("arm checks passed\n");
}
