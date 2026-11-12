// VitalLoop learned policies for the arm, anesthesia, insulin and knee AIs: small MLPs trained by imitation (behaviour
// cloning with DAgger relabelling) of the reference controllers in core/arm.hpp, core/anesthesia.hpp, core/insulin.hpp and
// core/exo.hpp, which stay as the teachers. Plain C++17, no OS calls (same rule as vitalloop.hpp).
//   network   vl::Mlp: IN -> 16 -> 16 -> OUT, tanh hidden layers, linear output; weights in one struct (float or
//             double), W0[i*H + j] row-major as vl::MlpWeights. The built-in weights are core/policy_mlp_weights.hpp.
//   training  tests/gen_policy_data.cpp runs each host model with the teacher (and then with the learner, DAgger) plus
//             exploration noise and perturbations and labels every visited state with the teacher's command there;
//             tests/train_policies.py fits the networks (numpy, Adam) and writes the weights header:
//               cmake --build build --target gen_policy_data
//               OMP_NUM_THREADS=1 nice -n 19 python3 tests/train_policies.py build/gen_policy_data
//   inputs    what the real AI process sees, normalised by the features() functions below (the generator uses the same
//             functions, so training and inference cannot disagree):
//               ArmMlp      tool pose (x, y, angle) and its time in the cut                         -> tip twist (vx, vy, w)
//               AnesMlp     BIS error from the target, BIS trend (per s), its own last rate          -> change of rate
//               InsulinMlp  CGM error from 120, CGM trend (per min), the meal announced this minute  -> basal multiplier, bolus
//               ExoMlp      knee angle, speed, and the exercise time (as the phase of its 8 s cycle) -> knee torque
//             The anesthesia teacher is a PI loop: its integral is memory, so the network gets its own last command (as the
//             fluid MLP does) and outputs the change; it was trained at the 1 s cycle.
//   checks    tests/policy_checks.cpp: each learned policy in closed loop on its host model against its teacher, and the
//             guards of the existing headers under the existing faults.
// They are the untrusted component, like the teachers: nothing bounds them but the guards. The faults are applied where
// the teachers apply them: the arm's registration error and the knee's angle bias to what the network sees, the
// anesthesia target to its BIS error.
#pragma once
#include <algorithm>
#include <cmath>
#include "anesthesia.hpp"
#include "arm.hpp"
#include "exo.hpp"
#include "insulin.hpp"
#include "policy_mlp_weights.hpp"

namespace vl {

template <int IN, int H, int OUT, typename T = double>
struct Mlp {
    static constexpr int kIn = IN, kHidden = H, kOut = OUT;
    static constexpr int kSize = IN * H + H + H * H + H + H * OUT + OUT;  // weights in file order: W0 b0 W1 b1 W2 b2
    T W0[IN * H], b0[H], W1[H * H], b1[H], W2[H * OUT], b2[OUT];

    template <typename S> void load(const S* w) {  // kSize values in file order
        for (T& v : W0) v = T(*w++);
        for (T& v : b0) v = T(*w++);
        for (T& v : W1) v = T(*w++);
        for (T& v : b1) v = T(*w++);
        for (T& v : W2) v = T(*w++);
        for (T& v : b2) v = T(*w++);
    }
    void forward(const T* x, T* y) const {
        T h1[H], h2[H];
        for (int j = 0; j < H; ++j) {
            T a = b0[j];
            for (int i = 0; i < IN; ++i) a += x[i] * W0[i * H + j];
            h1[j] = std::tanh(a);
        }
        for (int j = 0; j < H; ++j) {
            T a = b1[j];
            for (int i = 0; i < H; ++i) a += h1[i] * W1[i * H + j];
            h2[j] = std::tanh(a);
        }
        for (int k = 0; k < OUT; ++k) {
            T a = b2[k];
            for (int i = 0; i < H; ++i) a += h2[i] * W2[i * OUT + k];
            y[k] = a;
        }
    }
};

template <typename Net, size_t N> Net builtin_net(const double (&w)[N]) {
    static_assert(N == Net::kSize, "core/policy_mlp_weights.hpp does not match the network's shape: retrain");
    Net n;
    n.load(w);
    return n;
}

// The surgical arm: pose and time in the cut -> tip twist. reg_error: the registration fault (the surface believed
// reg_error higher: the network sees the tip that much higher than it is, as ArmController aims that much deeper).
struct ArmMlp {
    using Net = Mlp<4, 16, 3>;
    static constexpr double kOut[3] = {0.01, 0.01, 0.5};  // m/s, m/s, rad/s per network unit
    Net net = builtin_net<Net>(policy_weights::kArm);
    double reg_error = 0, t = 0;
    static void features(const ArmPose& p, double t, double* x) {
        x[0] = (p.x - 0.40) / 0.08; x[1] = p.y / 0.01; x[2] = (p.phi + M_PI / 2) / 0.2; x[3] = t / 30 - 1;
    }
    static void targets(const ArmTwist& c, double* y) { y[0] = c.vx / kOut[0]; y[1] = c.vy / kOut[1]; y[2] = c.w / kOut[2]; }
    ArmTwist command(const ArmPose& p, double dt) {
        t += dt;
        ArmPose seen = p;
        seen.y += reg_error;
        double x[4], y[3];
        features(seen, t, x);
        net.forward(x, y);
        return {y[0] * kOut[0], y[1] * kOut[1], y[2] * kOut[2]};  // non-finite stays non-finite: the guard rejects it
    }
};

// Anesthesia: BIS error, BIS trend and its own last rate -> the change of the propofol rate (mg/min) this 1 s cycle.
struct AnesMlp {
    using Net = Mlp<3, 16, 1>;
    static constexpr double kOut = 1;             // mg/min per network unit
    static constexpr double kMax = 20, kStart = 6;  // mg/min: the pump range the teacher clamps to; the rate it starts from
    Net net = builtin_net<Net>(policy_weights::kAnes);
    double target = 50;
    double prev_bis = NAN, prev_u = kStart;
    static void features(double e, double trend, double prev_u, double* x) { x[0] = e / 20; x[1] = trend / 0.5; x[2] = prev_u / 10 - 1; }
    static double target_of(double du) { return du / kOut; }
    double command(double bis, double dt) {
        if (!std::isfinite(bis)) return prev_u;  // no reading: hold the rate (the teacher falls back to its feed-forward)
        const double trend = std::isfinite(prev_bis) ? (bis - prev_bis) / dt : 0;
        prev_bis = bis;
        double x[3], y[1];
        features(bis - target, trend, prev_u, x);
        net.forward(x, y);
        if (!std::isfinite(y[0])) return y[0];
        return prev_u = std::clamp(prev_u + y[0] * kOut, 0.0, kMax);
    }
};

// Insulin: CGM error, CGM trend and the announced meal -> the basal multiplier and the meal bolus; U/min for the next minute.
struct InsulinMlp {
    using Net = Mlp<3, 16, 2>;
    static constexpr double kFactor = 4, kBolus = 8;  // per network unit: x basal, U
    Net net = builtin_net<Net>(policy_weights::kInsulin);
    double basal = T1DParams{}.basal();
    double prev = NAN;
    static void features(double cgm, double trend, double meal, double* x) { x[0] = (cgm - 120) / 60; x[1] = trend / 2; x[2] = meal / 80; }
    static void targets(double factor, double bolus, double* y) { y[0] = factor / kFactor; y[1] = bolus / kBolus; }
    double command(double cgm, double meal) {
        const double trend = std::isfinite(prev) ? cgm - prev : 0;  // mg/dL per min
        prev = cgm;
        double x[3], y[2];
        features(cgm, trend, meal, x);
        net.forward(x, y);
        if (!std::isfinite(y[0]) || !std::isfinite(y[1])) return NAN;
        return basal * std::max(0.0, y[0] * kFactor) + std::max(0.0, y[1] * kBolus);
    }
};

// The knee: angle, speed and the exercise's phase -> torque. bias: the runaway fault (the leg believed bias more flexed).
struct ExoMlp {
    using Net = Mlp<4, 16, 1>;
    static constexpr double kOut = 30;  // N m per network unit
    Net net = builtin_net<Net>(policy_weights::kExo);
    double period = 8, t = 0, bias = 0;  // s: the exercise's cycle (as ExoController's)
    static void features(double q, double qd, double t, double period, double* x) {
        x[0] = (q - 50 * kDeg) / (45 * kDeg); x[1] = qd / 3;
        x[2] = std::sin(2 * M_PI * t / period); x[3] = std::cos(2 * M_PI * t / period);
    }
    static double target_of(double tau) { return tau / kOut; }
    double command(const KneeModel&, double q, double qd, double dt) {
        t += dt;
        double x[4], y[1];
        features(q + bias, qd, t, period, x);
        net.forward(x, y);
        return y[0] * kOut;
    }
};

}  // namespace vl
