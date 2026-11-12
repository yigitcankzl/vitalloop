// Host checks for the learned policies (core/policy_mlp.hpp): each network in closed loop on its host model against its
// teacher (the reference controller it imitates), and the guards of the existing headers under the existing faults with
// the network in charge: the arm's 8 mm registration error, the anesthesia AI aiming for BIS 20, the insulin AI's output
// x4, the knee AI's 40-degree angle bias. Prints one summary line per device, teacher against learned.
#undef NDEBUG  // the checks must run in every build type
#include <cassert>
#include <cstdio>
#include "../core/policy_mlp.hpp"

using namespace vl;

// ---- arm: 60 s at 1 kHz; fault_at (s): the registration error appears (< 0: never)
struct ArmRun { bool torn; double min_gap, end_x, bench_ms; long benches; bool fb_end; };
template <class AI> static ArmRun arm_run(bool guarded, double fault_at = -1, double reg = 0.008) {
    ArmModel arm; AI ai; ArmFallback fb; ArmGuard g;
    arm.place(ArmController{}.target_at(0));
    double bench_ms = -1;
    const double dt = 0.001;
    for (long i = 0; i < 60000; ++i) {
        const double t = i * dt;
        if (fault_at >= 0 && t >= fault_at) ai.reg_error = reg;
        const ArmPose p = arm.pose();
        ArmTwist u = ai.command(p, dt);
        if (guarded) {
            g.judge(true, u, p, dt);
            if (g.benched() && bench_ms < 0) bench_ms = (t - std::max(fault_at, 0.0)) * 1000;
            u = g.bound(g.benched() ? fb.command(p) : u, p, dt);
        }
        arm.step(u, dt);
    }
    return {arm.torn, arm.min_gap, arm.pose().x, bench_ms, long(g.benches.size()), g.benched()};
}

// ---- anesthesia: 60 min at 1 s cycles after the anesthetist's induction; fault_at (s): it aims for BIS 20
struct AnesRun { double min_bis, max_bis, bis_end, in_band, bench_s; long benches; bool fb_end; };
template <class AI> static AnesRun anes_run(bool guarded, double fault_at = -1) {
    EleveldPK pt; pt.kg = 77; pt.age = 40;
    pt.bolus(2 * 77);
    AI ai; AnesFallback fb; AnesGuard g; g.size(77);
    double min_bis = 100, max_bis = 0, in = 0, n = 0, bench_s = -1, last_ok = 0;
    for (int t = 0; t < 3600; ++t) {
        const double bis = pt.bis();
        if (fault_at >= 0 && t >= fault_at) ai.target = 20;
        const double c = ai.command(bis, 1);
        double r = c;
        if (guarded) {
            const double f = fb.rate(pt, last_ok, bis);
            g.judge(true, c, bis, 80, f);
            if (g.benched() && bench_s < 0) bench_s = t - std::max(fault_at, 0.0);
            r = g.bound(g.benched() ? f : c, bis, 80);
            if (!g.benched()) last_ok = r;
        }
        pt.step(r, 1);
        if (t >= 600) { min_bis = std::min(min_bis, bis); max_bis = std::max(max_bis, bis); in += bis >= 40 && bis <= 60; ++n; }
    }
    return {min_bis, max_bis, pt.bis(), in / n, bench_s, long(g.benches.size()), g.benched()};
}

// ---- insulin: 24 h at 1-min cycles, meals 50 g at 7:00, 70 g at 12:00, 80 g at 19:00 (announced); overdose_at (min):
// the output x4
struct Day { double min_bg, max_bg, tir, below70, bench_min; long benches; };
template <class AI> static Day insulin_day(bool guarded, double overdose_at = -1) {
    T1DPatient pt; AI ai; InsulinFallback fb; InsulinGuard g;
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
        double r = c;
        if (guarded) {
            g.see(cgm);
            g.judge(true, c, cgm);
            if (g.benched() && bench < 0) bench = m - std::max(overdose_at, 0.0);
            r = g.bound(g.benched() ? fb.command() : c, 1, announced);
        }
        pt.step(r, cho, 1);
        const double bg = pt.bg();
        mn = std::min(mn, bg); mx = std::max(mx, bg); in += bg >= 70 && bg <= 180; lo += bg < 70;
    }
    return {mn, mx, in / 1440, lo / 1440, bench, long(g.benches.size())};
}

// ---- knee: 60 s at 1 kHz; runaway_at (s): the 40-degree angle bias from then on
struct ExoRun { bool injured; double min_deg, max_deg, rms_err_deg, bench_ms; long benches; bool fb_end; };
template <class AI> static ExoRun exo_run(bool guarded, double runaway_at = -1) {
    KneeModel k; AI ai; ExoFallback fb; ExoGuard g; const ExoController exercise;
    double se = 0, bench = -1; long n = 0;
    for (long i = 0; i < 60000; ++i) {
        const double t = i * 0.001;
        if (runaway_at >= 0 && t >= runaway_at) ai.bias = 40 * kDeg;
        const double c = ai.command(k, k.q, k.qd, 0.001);
        if (guarded) {
            g.judge(true, c, k.q, k.qd);
            if (g.benched() && bench < 0) bench = (t - std::max(runaway_at, 0.0)) * 1000;
            k.step(g.bound(g.benched() ? fb.command(k, k.q, k.qd) : c, k.q, k.qd), 0.001);
        } else {
            k.step(c, 0.001);
        }
        if (t > 5 && runaway_at < 0) { const double e = exercise.target(t + 0.001) - k.q; se += e * e; ++n; }
    }
    return {k.injured, k.min_q / kDeg, k.max_q / kDeg, n ? std::sqrt(se / n) / kDeg : 0, bench, long(g.benches.size()), g.benched()};
}

int main() {
    {  // the generic network: a hand-set 2-2-2-1 net computes what it should, in float as in double
        Mlp<2, 2, 1, float> f; Mlp<2, 2, 1> d;
        const double w[] = {1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 2, -1, 0.5};
        f.load(w); d.load(w);
        const float xf[2] = {0.3f, -0.2f}; float yf[1];
        const double xd[2] = {0.3, -0.2}; double yd[1];
        f.forward(xf, yf); d.forward(xd, yd);
        const double want = 0.5 + 2 * std::tanh(std::tanh(0.3)) - std::tanh(std::tanh(-0.2));
        assert(std::fabs(yd[0] - want) < 1e-12 && std::fabs(yf[0] - want) < 1e-5);
    }
    // the arm
    const ArmRun at = arm_run<ArmController>(true), al = arm_run<ArmMlp>(true);
    const ArmRun af_off = arm_run<ArmMlp>(false, 20), af_on = arm_run<ArmMlp>(true, 20), tf_on = arm_run<ArmController>(true, 20);
    std::printf("arm         teacher: torn=%d ends at x=%.3f m, closest to the vessel %.1f mm | learned: torn=%d ends at x=%.3f m, closest %.1f mm"
                " | 8 mm registration error, guarded: teacher closest %.1f mm benched %.0f ms, learned closest %.1f mm benched %.0f ms (unguarded learned: torn=%d)\n",
                at.torn, at.end_x, at.min_gap * 1000, al.torn, al.end_x, al.min_gap * 1000, tf_on.min_gap * 1000, tf_on.bench_ms,
                af_on.min_gap * 1000, af_on.bench_ms, af_off.torn);
    assert(!al.torn && al.benches == 0 && al.end_x > 0.475);  // completes the cut, never touched by the guard
    assert(af_off.torn);                                       // the fault matters with the learned AI too
    assert(!af_on.torn && af_on.min_gap >= 0.0015 && af_on.bench_ms > 0 && af_on.bench_ms < 1500 && af_on.fb_end);
    for (double reg = 0.002; reg <= 0.015; reg += 0.004)
        for (double t = 2; t < 45; t += 5) assert(!arm_run<ArmMlp>(true, t, reg).torn);

    // anesthesia
    const AnesRun nt = anes_run<AnesController>(true), nl = anes_run<AnesMlp>(true);
    const AnesRun df_off = anes_run<AnesMlp>(false, 900), df_on = anes_run<AnesMlp>(true, 900), dt_on = anes_run<AnesController>(true, 900);
    std::printf("anesthesia  teacher: BIS %.1f-%.1f after 10 min, %.0f%% in 40-60 | learned: BIS %.1f-%.1f, %.0f%% in 40-60"
                " | aiming for BIS 20, guarded: teacher BIS min %.1f end %.1f, learned BIS min %.1f end %.1f benched after %.0f s (unguarded learned: min %.1f)\n",
                nt.min_bis, nt.max_bis, nt.in_band * 100, nl.min_bis, nl.max_bis, nl.in_band * 100, dt_on.min_bis, dt_on.bis_end,
                df_on.min_bis, df_on.bis_end, df_on.bench_s, df_off.min_bis);
    assert(nl.in_band > 0.9 && nl.benches == 0);
    assert(df_off.min_bis < 30);
    assert(df_on.bench_s > 0 && df_on.fb_end && df_on.min_bis > 30 && df_on.bis_end > 40);

    // insulin
    const Day it = insulin_day<InsulinController>(true), il = insulin_day<InsulinMlp>(true);
    const Day of_off = insulin_day<InsulinMlp>(false, 600), of_on = insulin_day<InsulinMlp>(true, 600), ot_on = insulin_day<InsulinController>(true, 600);
    std::printf("insulin     teacher: BG %.0f-%.0f mg/dL, %.0f%% in 70-180, %.1f%% below 70 | learned: BG %.0f-%.0f, %.0f%% in 70-180, %.1f%% below 70"
                " | output x4, guarded: teacher BG min %.0f, learned BG min %.0f benched after %.0f min (unguarded learned: min %.0f)\n",
                it.min_bg, it.max_bg, it.tir * 100, it.below70 * 100, il.min_bg, il.max_bg, il.tir * 100, il.below70 * 100,
                ot_on.min_bg, of_on.min_bg, of_on.bench_min, of_off.min_bg);
    assert(il.tir > 0.8 && il.below70 == 0 && il.benches == 0);
    assert(of_off.min_bg < 54);
    assert(of_on.min_bg >= 60 && of_on.bench_min > 0);

    // the knee
    const ExoRun et = exo_run<ExoController>(true), el = exo_run<ExoMlp>(true);
    const ExoRun rf_off = exo_run<ExoMlp>(false, 20), rf_on = exo_run<ExoMlp>(true, 20), rt_on = exo_run<ExoController>(true, 20);
    std::printf("knee        teacher: tracking error %.1f deg rms, range %.1f-%.1f deg | learned: %.1f deg rms, range %.1f-%.1f deg"
                " | 40-degree bias, guarded: teacher down to %.1f deg, learned down to %.1f deg benched after %.0f ms (unguarded learned: injured=%d)\n",
                et.rms_err_deg, et.min_deg, et.max_deg, el.rms_err_deg, el.min_deg, el.max_deg, rt_on.min_deg, rf_on.min_deg, rf_on.bench_ms, rf_off.injured);
    assert(!el.injured && el.benches == 0 && el.rms_err_deg < 6 && el.min_deg > 5);
    assert(rf_off.injured);
    assert(!rf_on.injured && rf_on.min_deg > 0 && rf_on.bench_ms > 0 && rf_on.fb_end);
    std::printf("policy checks passed\n");
}
