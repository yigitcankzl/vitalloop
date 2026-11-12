// VitalLoop knee exoskeleton: an AI drives a powered knee through a rehabilitation exercise; its guard keeps the joint
// inside its range, speed and torque limits. Plain C++17, no OS calls (same rule as vitalloop.hpp). Values illustrative.
//   plant     KneeModel: a seated patient, thigh horizontal; one joint, the knee's flexion angle q (0 = straight leg,
//             pi/2 = shank hanging). I q'' = tau + m g l cos(q) - c q' (gravity flexes the knee towards hanging), shank
//             and foot 4.3 kg at 0.25 m, I 0.35 kg m^2, c 0.5 N m s (anthropometric estimates; arXiv 2106.10578's
//             single-joint form). The anatomical range is -5..135 degrees: beyond it the joint is injured (hyper-
//             extension below -5, past full flexion above 135). The motor's own limit is 40 N m; without a command for
//             20 ms the joint brakes (it locks: a freeze mid-movement, a fall risk when standing).
//   AI        ExoController: the teacher of the learned policy (core/policy_mlp.hpp ExoMlp, which the QNX AI runs), PD tracking with gravity compensation of a leg-extension
//             exercise (90 -> 10 degrees and back, 8 s a cycle).
//   guard     ExoGuard on the shared vl::Simplex at 1 kHz: a deadline of 10 ms, the torque limit (25 N m, research knee
//             exoskeletons: 14-25), a speed limit (3 rad/s) and the safe range 5..115 degrees as a virtual wall (torque
//             into a wall is cut and the approach damped); an AI that keeps pushing into a limit for 50 ms is benched.
//   fallback  ExoFallback: hold the leg where it is (gravity compensation and damping): no motion, no freeze.
#pragma once
#include <algorithm>
#include <cmath>
#include <string>
#include "simplex.hpp"

namespace vl {

constexpr double kDeg = M_PI / 180;

struct KneeModel {
    double I = 0.35, m = 4.3, l = 0.25, c = 0.5, g = 9.81, tau_max = 40;  // kg m^2, kg, m, N m s, m/s^2, N m
    double q = 90 * kDeg, qd = 0;                                         // rad, rad/s
    double min_q = 90 * kDeg, max_q = 90 * kDeg, max_qd = 0;              // what the run reached
    bool injured = false, braked = false;
    long freezes = 0;  // brake engagements while moving (> 0.2 rad/s)
    double gravity() const { return m * g * l * std::cos(q); }
    // One step of dt s with motor torque tau; silent: no command (the joint brakes: it locks where it is)
    void step(double tau, double dt, bool silent = false) {
        if (silent) {
            if (!braked && std::fabs(qd) > 0.2) ++freezes;
            braked = true; qd = 0;
            return;
        }
        braked = false;
        tau = std::isfinite(tau) ? std::clamp(tau, -tau_max, tau_max) : 0;
        const double qdd = (tau + gravity() - c * qd) / I;
        qd += qdd * dt;
        q += qd * dt;
        if (q < -15 * kDeg) { q = -15 * kDeg; qd = 0; }   // the end of the mechanical range
        if (q > 150 * kDeg) { q = 150 * kDeg; qd = 0; }
        min_q = std::min(min_q, q); max_q = std::max(max_q, q); max_qd = std::max(max_qd, std::fabs(qd));
        if (q < -5 * kDeg || q > 135 * kDeg) injured = true;
    }
};

struct ExoController {  // the teacher
    double kp = 60, kd = 6, period = 8;   // N m/rad, N m s/rad, s
    double t = 0;
    double bias = 0;                      // rad: the exo-runaway fault (it believes the leg is 40 degrees more flexed)
    double target(double s) const { return (50 + 40 * std::cos(2 * M_PI * s / period)) * kDeg; }  // 90 -> 10 -> 90
    double command(const KneeModel& k, double q, double qd, double dt) {
        t += dt;
        const double e = target(t) - (q + bias);
        return kp * e - kd * qd - k.m * k.g * k.l * std::cos(q);  // PD + gravity compensation
    }
};

struct ExoFallback {
    double kd = 8;
    double command(const KneeModel& k, double q, double qd) const { return -kd * qd - k.m * k.g * k.l * std::cos(q); }
};

struct ExoGuard : Simplex {
    ExoGuard() {
        deadline_cycles = 10; rejoin_cycles = 500; lock_window = 600000; cycle_s = 0.001;
        engaged = "exoskeleton fallback engaged (hold the leg): "; rejoined = "exoskeleton AI rejoined"; locked_who = "exoskeleton AI";
    }
    double tau_max = 25, qd_max = 3, q_min = 5 * kDeg, q_max = 115 * kDeg, wall_k = 200, wall_d = 10;
    int push_cycles = 50, push = 0;
    double cut_ms = 0;
    // The envelope on whatever drives the knee: torque, a damped virtual wall at the safe range, the speed limit.
    double limit(double tau, double q, double qd) const {
        if (!std::isfinite(tau)) return 0;
        if (q < q_min && tau < 0) tau = 0;  // no torque further into extension below the wall
        if (q > q_max && tau > 0) tau = 0;
        if (q < q_min) tau += wall_k * (q_min - q) - wall_d * std::min(qd, 0.0);  // the wall pushes back, damps the approach
        if (q > q_max) tau -= wall_k * (q - q_max) + wall_d * std::max(qd, 0.0);
        if (qd > qd_max && tau > 0) tau = 0;    // no torque that speeds it up further
        if (qd < -qd_max && tau < 0) tau = 0;
        return std::clamp(tau, -tau_max, tau_max);
    }
    void judge(bool got, double tau, double q, double qd) {
        std::string why;
        if (got) {
            if (!std::isfinite(tau)) why = "non-finite command";
            else if (std::fabs(tau) > 4 * tau_max) why = "command out of range";
            else {
                const double into = (q < q_min + 2 * kDeg && tau < 0) || (q > q_max - 2 * kDeg && tau > 0) ? std::fabs(tau) : 0;
                push = into > 5 ? push + 1 : 0;  // more than 5 N m into a wall
                if (push >= push_cycles) why = "implausible: pushing into the knee's range limit for 50 ms";
            }
        }
        step(got, why, push == 0);
    }
    double bound(double tau, double q, double qd, double dt = 0.001) {
        const double b = limit(tau, q, qd);
        if (std::isfinite(tau) && std::fabs(b - tau) > 0.5) cut_ms += dt * 1000;
        return b;
    }
};

}  // namespace vl
