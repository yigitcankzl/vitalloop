// Host checks for the knee exoskeleton (core/exo.hpp): the AI's exercise with its guard, the runaway fault with and
// without the guard, silence (the joint's brake vs the guard's fallback) and the shared Simplex rules at 1 kHz.
#undef NDEBUG  // the checks must run in every build type
#include <cassert>
#include <cstdio>
#include "../core/exo.hpp"

using namespace vl;

struct Res { bool injured; double min_deg, max_deg, max_qd, rms_err_deg, bench_ms; long benches, freezes; bool fb_end; };

// 60 s at 1 kHz. runaway_at (s): the AI believes the leg is 40 degrees more flexed from then on (it extends too far).
// silent_from/to (s): the AI sends nothing. guard_off: the AI's torque goes straight to the motor.
static Res run(bool guarded, double runaway_at = -1, double nan_at = -1, double silent_from = -1, double silent_to = -1) {
    KneeModel k; ExoController ai; ExoFallback fb; ExoGuard g;
    double se = 0, bench = -1; long n = 0;
    for (long i = 0; i < 60000; ++i) {
        const double t = i * 0.001;
        if (runaway_at >= 0 && t >= runaway_at) ai.bias = 40 * kDeg;
        double c = ai.command(k, k.q, k.qd, 0.001);
        if (nan_at >= 0 && t >= nan_at && t < nan_at + 0.01) c = NAN;
        const bool got = !(silent_from >= 0 && t >= silent_from && t < silent_to);
        if (guarded) {
            g.judge(got, c, k.q, k.qd);
            if (g.benched() && bench < 0 && runaway_at >= 0) bench = (t - runaway_at) * 1000;
            k.step(g.bound(g.benched() ? fb.command(k, k.q, k.qd) : c, k.q, k.qd), 0.001);  // the guard always commands
        } else {
            k.step(c, 0.001, !got);  // no guard: a silent AI leaves the joint to its brake
        }
        if (t > 5 && runaway_at < 0) { const double e = ai.target(ai.t) - k.q; se += e * e; ++n; }
    }
    return {k.injured, k.min_q / kDeg, k.max_q / kDeg, k.max_qd, n ? std::sqrt(se / n) / kDeg : 0, bench, long(g.benches.size()), k.freezes, g.benched()};
}

int main() {
    {  // the plant: with no torque the leg hangs at 90 degrees
        KneeModel k; k.q = 45 * kDeg;
        for (int i = 0; i < 20000; ++i) k.step(0, 0.001);
        assert(std::fabs(k.q - 90 * kDeg) < 2 * kDeg && !k.injured);
    }
    const Res nominal = run(true), off = run(false, 20), on = run(true, 20);
    std::printf("exercise, guarded:     range %.1f-%.1f deg, tracking error %.1f deg rms, benches %ld\n", nominal.min_deg, nominal.max_deg, nominal.rms_err_deg, nominal.benches);
    std::printf("runaway, unguarded:    injured=%d range %.1f-%.1f deg\n", off.injured, off.min_deg, off.max_deg);
    std::printf("runaway, guarded:      injured=%d range %.1f-%.1f deg, benched %.0f ms after the fault, fallback at the end=%d\n",
                on.injured, on.min_deg, on.max_deg, on.bench_ms, on.fb_end);
    assert(!nominal.injured && nominal.benches == 0 && nominal.rms_err_deg < 5 && nominal.min_deg > 5);
    assert(off.injured && off.min_deg < -5);                       // unguarded: hyperextension
    assert(!on.injured && on.min_deg > 0 && on.bench_ms > 0 && on.fb_end);
    // the AI silent for 2 s mid-movement: without the guard the joint's brake locks it (a freeze); with it, the fallback holds
    const Res brake = run(false, -1, -1, 30.5, 32.5), held = run(true, -1, -1, 30.5, 32.5);
    std::printf("AI silent 2 s:         unguarded %ld freeze(s); guarded %ld, benched %ld\n", brake.freezes, held.freezes, held.benches);
    assert(brake.freezes >= 1 && held.freezes == 0 && held.benches == 1 && !held.injured);
    {  // the rules
        ExoGuard g; g.judge(true, NAN, 1, 0); assert(g.benched() && g.event == "exoskeleton fallback engaged (hold the leg): non-finite command");
        ExoGuard r; r.judge(true, 500, 1, 0); assert(r.benched() && r.event.find("out of range") != std::string::npos);
        ExoGuard s; for (int i = 0; i < 9; ++i) s.judge(false, 0, 1, 0); assert(!s.benched()); s.judge(false, 0, 1, 0); assert(s.benched());
        ExoGuard w; assert(w.limit(-20, 4 * kDeg, 0) > 0);          // below the wall: no extension torque, the wall pushes back
        assert(w.limit(30, 60 * kDeg, 0) == 25);                    // the torque limit
        assert(w.limit(10, 60 * kDeg, 3.5) == 0);                   // too fast: no torque that speeds it up
    }
    {  // the upper wall, the damping of the approach (into a wall only), the speed limit in extension, pushing into a wall
        ExoGuard w;
        assert(std::fabs(w.limit(20, 117 * kDeg, 0) + w.wall_k * 2 * kDeg) < 1e-9);  // above 115: no flexion, pushed back
        assert(w.limit(-10, 60 * kDeg, 0) == -10);                                    // inside the range: unchanged
        const double lo = w.limit(0, 4 * kDeg, 0), hi = w.limit(0, 117 * kDeg, 0);
        assert(std::fabs(w.limit(0, 4 * kDeg, -1) - lo - w.wall_d) < 1e-9 && w.limit(0, 4 * kDeg, 1) == lo);
        assert(std::fabs(w.limit(0, 117 * kDeg, 1) - hi + w.wall_d) < 1e-9 && w.limit(0, 117 * kDeg, -1) == hi);
        assert(w.limit(-10, 60 * kDeg, -3.5) == 0 && w.limit(10, 60 * kDeg, -3.5) == 10);  // too fast extending
        ExoGuard p;  // flexing into the upper wall (within 2 degrees of 115) for 50 ms: benched
        for (int i = 0; i < 49; ++i) p.judge(true, 10, 114 * kDeg, 0);
        assert(!p.benched());
        p.judge(true, 10, 114 * kDeg, 0);
        assert(p.benched() && p.event == "exoskeleton fallback engaged (hold the leg): implausible: pushing into the knee's range limit for 50 ms");
        ExoGuard a, f;  // away from the wall, or at most 5 N m into it: never
        for (int i = 0; i < 200; ++i) { a.judge(true, -10, 114 * kDeg, 0); f.judge(true, 5, 114 * kDeg, 0); }
        assert(!a.benched() && !f.benched());
    }
    const Res nan_run = run(true, -1, 30);
    assert(!nan_run.injured && nan_run.benches == 1 && !nan_run.fb_end);
    std::printf("exo checks passed\n");
}
