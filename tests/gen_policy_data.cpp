// Training data for the learned policies (core/policy_mlp.hpp): (state, teacher action) pairs from the host models.
//   build/gen_policy_data <arm|anes|insulin|exo> <rollouts> <seed> [weights.txt]
// Without a weights file the teacher (the reference controller of core/arm.hpp, anesthesia.hpp, insulin.hpp, exo.hpp)
// drives; with one (the network's weights as whitespace-separated numbers in file order) the learner drives (DAgger).
// Either way every visited state is labelled with the teacher's command at that state, and the driver is perturbed:
// exploration noise on what reaches the actuator, varied starts and patients, and the device's fault in some rollouts
// (driven by the faulty controller, under the guard, but labelled by the clean teacher). The guard of each header is in
// the loop as on the device. Prints CSV rows: the network's normalised inputs, then its normalised targets.
// tests/train_policies.py runs this; by hand:
//   cmake --build build --target gen_policy_data && build/gen_policy_data exo 2 1 | head
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <random>
#include <string>
#include <vector>
#include "../core/policy_mlp.hpp"

using namespace vl;

struct Rng {
    std::mt19937_64 g;
    explicit Rng(unsigned long s) : g(s) {}
    double u(double a = 0, double b = 1) { return std::uniform_real_distribution<double>(a, b)(g); }
    double n(double s = 1) { return std::normal_distribution<double>(0, s)(g); }
};

struct Ou {  // Ornstein-Uhlenbeck exploration noise: standard deviation s, correlation time tau
    double x = 0;
    double step(Rng& r, double s, double tau, double dt) { return x += -x * dt / tau + s * std::sqrt(2 * dt / tau) * r.n(); }
};

static void row(const double* x, int nx, const double* y, int ny) {
    for (int i = 0; i < nx; ++i) std::printf("%.6g,", x[i]);
    for (int i = 0; i < ny; ++i) std::printf(i + 1 < ny ? "%.6g," : "%.6g\n", y[i]);
}

template <class Ctl> static void load(Ctl& c, const std::vector<double>* w) { if (w) c.net.load(w->data()); }

// The arm: 60 s at 1 kHz, a row every 20 ms. Starts off the plan, noise on the twist, the registration error (2-15 mm).
static void arm(Rng& R, int n, const std::vector<double>* w) {
    const double dt = 0.001;
    for (int r = 0; r < n; ++r) {
        ArmModel a; ArmController teach_drv; ArmMlp learn_drv; load(learn_drv, w);
        ArmPose p0 = ArmController{}.target_at(0);
        if (r > 0) { p0.x += R.n(0.004); p0.y += R.n(0.003); p0.phi += R.n(0.08); }
        a.place(p0);
        const bool fault = R.u() < 0.35, guarded = fault || R.u() < 0.5;
        const double reg = R.u(0.002, 0.015), at = R.u(2, 50), sv = R.u(0, 0.004), sw = R.u(0, 0.08);
        Ou nx, ny, nw; ArmGuard g; ArmFallback fb;
        for (long i = 0; i < 60000; ++i) {
            const double t = i * dt;
            if (fault && t >= at) teach_drv.reg_error = learn_drv.reg_error = reg;
            const ArmPose p = a.pose();
            ArmController tch; tch.t = t;  // the teacher, without the fault, at this state and time
            const ArmTwist lab = tch.command(p, dt);
            ArmTwist c = w ? learn_drv.command(p, dt) : teach_drv.command(p, dt);
            // states where the teacher's own command would be out of the guard's range (left far behind the plan, e.g.
            // benched for good after a fault) are not imitated
            if (i % 20 == 0 && std::hypot(lab.vx, lab.vy) <= 5 * g.v_max) { double x[4], y[3]; ArmMlp::features(p, t + dt, x); ArmMlp::targets(lab, y); row(x, 4, y, 3); }
            c.vx += nx.step(R, sv, 0.5, dt); c.vy += ny.step(R, sv, 0.5, dt); c.w += nw.step(R, sw, 0.5, dt);
            if (guarded) { g.judge(true, c, p, dt); c = g.bound(g.benched() ? fb.command(p) : c, p, dt); }
            a.step(c, dt);
        }
    }
}

// Anesthesia: 60 min at 1 s cycles. Patients 50-110 kg, 20-80 years, induction 1.5-2.5 mg/kg (none in 10 %), targets
// 44-56, BIS noise, surgical stimulation (BIS raised up to 12 for 1-10 min), noise on the delivered rate, kicks to the
// driver's memory, and the "too deep" fault (target 20) under the guard.
static void anes(Rng& R, int n, const std::vector<double>* w) {
    for (int r = 0; r < n; ++r) {
        EleveldPK pt; pt.kg = r == 0 ? 77 : R.u(50, 110); pt.age = r == 0 ? 40 : R.u(20, 80);
        if (r == 0 || R.u() < 0.9) pt.bolus((r == 0 ? 2 : R.u(1.5, 2.5)) * pt.kg);
        const double target = r == 0 ? 50 : R.u(44, 56);
        AnesController teach_drv; AnesMlp learn_drv; load(learn_drv, w);
        teach_drv.target = learn_drv.target = target;
        const bool fault = R.u() < 0.2;
        const double at = R.u(600, 2400), noise = R.u() < 0.5 ? R.u(0, 1.5) : 0, srate = R.u(0, 1.5);
        AnesGuard g; g.size(pt.kg); AnesFallback fb;
        Ou rate_noise;
        double last_ok = 0, prev_cmd = AnesMlp::kStart, prev_bis = NAN, stim = 0, stim_until = 0;
        for (int t = 0; t < 3600; ++t) {
            if (fault && t >= at) teach_drv.target = learn_drv.target = 20;
            if (t >= stim_until) stim = 0;
            if (stim == 0 && R.u() < 1.0 / 600) { stim = R.u(0, 12); stim_until = t + R.u(60, 600); }
            const double bis = pt.bis() + stim + R.n(noise);
            // the teacher at this state: its integrator set so that its last command was the driver's last command (a
            // PI's memory is its integral); at a clamp it had stopped integrating (its anti-windup), from 0
            AnesController tch; tch.target = target;
            const double e_prev = (std::isfinite(prev_bis) ? prev_bis : bis) - target;
            double integ = (prev_cmd - tch.ff - tch.kp * e_prev) / tch.ki;
            if (prev_cmd >= AnesMlp::kMax - 1e-9) integ = std::max(integ, 0.0);
            if (prev_cmd <= 1e-9) integ = std::min(integ, 0.0);
            tch.integ = std::clamp(integ, -1500.0, 1500.0);
            const double lab = tch.command(bis, 1);
            {
                double x[3], y[1] = {AnesMlp::target_of(lab - prev_cmd)};
                AnesMlp::features(bis - target, std::isfinite(prev_bis) ? bis - prev_bis : 0, prev_cmd, x);
                row(x, 3, y, 1);
            }
            const double c = w ? learn_drv.command(bis, 1) : teach_drv.command(bis, 1);
            if (R.u() < 1.0 / 600) {  // a kick to the driver's memory: states off its own trajectory
                if (w) learn_drv.prev_u = std::clamp(learn_drv.prev_u + R.n(4), 0.0, AnesMlp::kMax);
                else teach_drv.integ = std::clamp(teach_drv.integ + R.n(500), -1500.0, 1500.0);
            }
            prev_cmd = w ? learn_drv.prev_u : c;
            prev_bis = bis;
            const double f = fb.rate(pt, last_ok, bis);
            g.judge(true, c, bis, 80, f);
            double u = g.bound(g.benched() ? f : c, bis, 80);
            if (!g.benched()) last_ok = u;
            u = std::max(0.0, u + rate_noise.step(R, srate, 60, 1));
            pt.step(u, 1);
        }
    }
}

// Insulin: a day at 1-min cycles. Starts at 60-180 % of the basal glucose, 3-4 meals of 20-100 g at varied times (15 %
// not announced, the others announced with a 30 % error), CGM noise, noise on the delivered insulin, the x4 output fault
// under the guard.
static void insulin(Rng& R, int n, const std::vector<double>* w) {
    for (int r = 0; r < n; ++r) {
        T1DPatient pt;
        if (r > 0) { const double s = R.u(0.6, 1.8); pt.x[3] *= s; pt.x[4] *= s; pt.x[12] *= s; }
        struct Meal { int at; double g, announced; };
        std::vector<Meal> meals;
        const int base[4] = {420, 720, 960, 1140};
        for (int k = 0; k < 4; ++k) {
            if (k == 2 && R.u() < 0.6) continue;  // the snack, sometimes
            const double g = r == 0 ? (k == 0 ? 50 : k == 1 ? 70 : 80) : R.u(20, 100);
            meals.push_back({r == 0 ? base[k] : base[k] + int(R.u(-60, 60)), g, r > 0 && R.u() < 0.15 ? 0 : g * (r == 0 ? 1 : R.u(0.7, 1.3))});
        }
        InsulinController teach_drv; InsulinMlp learn_drv; load(learn_drv, w);
        const bool fault = R.u() < 0.2;
        const double at = R.u(300, 1200), noise = R.u() < 0.5 ? R.u(0, 3) : 0, sins = R.u(0, 0.3);
        InsulinGuard g; InsulinFallback fb; Ou ins_noise;
        double prev = NAN;
        for (int m = 0; m < 1440; ++m) {
            double cho = 0, announced = 0;
            for (const Meal& ml : meals) {
                if (m >= ml.at && m < ml.at + 10) cho = ml.g / 10;
                if (m == ml.at) announced = ml.announced;
            }
            const double cgm = pt.cgm() + R.n(noise);
            InsulinController tch; tch.prev = prev;  // the teacher at this state: basal part (no meal) and bolus
            const double basal_part = tch.command(cgm, 0);
            tch.prev = prev;
            const double bolus = tch.command(cgm, announced) - basal_part;
            {
                double x[3], y[2];
                InsulinMlp::features(cgm, std::isfinite(prev) ? cgm - prev : 0, announced, x);
                InsulinMlp::targets(basal_part / tch.basal, bolus, y);
                row(x, 3, y, 2);
            }
            prev = cgm;
            double c = w ? learn_drv.command(cgm, announced) : teach_drv.command(cgm, announced);
            if (fault && m >= at) c *= 4;
            g.see(cgm);
            g.judge(true, c, cgm);
            double u = g.bound(g.benched() ? fb.command() : c, 1, announced);
            u *= std::exp(ins_noise.step(R, sins, 60, 1));
            pt.step(u, cho, 1);
        }
    }
}

// The knee: 60 s at 1 kHz, a row every 10 ms. Starts at 15-110 degrees, noise on the torque, pushes by the patient
// (0.2 s, about 15 N m), the 10-40 degree angle bias under the guard.
static void exo(Rng& R, int n, const std::vector<double>* w) {
    const double dt = 0.001;
    for (int r = 0; r < n; ++r) {
        KneeModel k;
        if (r > 0) { k.q = R.u(15, 110) * kDeg; k.qd = R.n(0.5); }
        ExoController teach_drv; ExoMlp learn_drv; load(learn_drv, w);
        const bool fault = R.u() < 0.3, guarded = fault || R.u() < 0.5;
        const double bias = R.u(10, 40) * kDeg, at = R.u(5, 50), s = R.u(0, 5);
        ExoGuard g; ExoFallback fb; Ou noise;
        double push = 0, push_until = 0;
        for (long i = 0; i < 60000; ++i) {
            const double t = i * dt;
            if (fault && t >= at) teach_drv.bias = learn_drv.bias = bias;
            if (t >= push_until) push = 0;
            if (push == 0 && R.u() < 1.0 / 5000) { push = R.n(15); push_until = t + 0.2; }
            ExoController tch; tch.t = t;  // the teacher, without the fault, at this state and time
            const double lab = tch.command(k, k.q, k.qd, dt);
            double c = w ? learn_drv.command(k, k.q, k.qd, dt) : teach_drv.command(k, k.q, k.qd, dt);
            if (i % 10 == 0) { double x[4], y[1] = {ExoMlp::target_of(lab)}; ExoMlp::features(k.q, k.qd, t + dt, 8, x); row(x, 4, y, 1); }
            c += noise.step(R, s, 0.3, dt);
            if (guarded) { g.judge(true, c, k.q, k.qd); c = g.bound(g.benched() ? fb.command(k, k.q, k.qd) : c, k.q, k.qd); }
            k.step(c + push, dt);
        }
    }
}

int main(int argc, char** argv) {
    if (argc < 4) { std::fprintf(stderr, "usage: %s <arm|anes|insulin|exo> <rollouts> <seed> [weights.txt]\n", argv[0]); return 2; }
    const std::string dev = argv[1];
    Rng R(std::strtoul(argv[3], nullptr, 10));
    std::vector<double> wv;
    if (argc > 4) { std::ifstream f(argv[4]); for (double v; f >> v;) wv.push_back(v); }
    const std::vector<double>* w = argc > 4 ? &wv : nullptr;
    const size_t need = dev == "arm" ? ArmMlp::Net::kSize : dev == "anes" ? AnesMlp::Net::kSize
                      : dev == "insulin" ? InsulinMlp::Net::kSize : ExoMlp::Net::kSize;
    if (w && wv.size() != need) { std::fprintf(stderr, "%s: %zu weights, need %zu\n", argv[4], wv.size(), need); return 2; }
    const int n = std::atoi(argv[2]);
    if (dev == "arm") arm(R, n, w);
    else if (dev == "anes") anes(R, n, w);
    else if (dev == "insulin") insulin(R, n, w);
    else if (dev == "exo") exo(R, n, w);
    else { std::fprintf(stderr, "unknown device %s\n", dev.c_str()); return 2; }
}
