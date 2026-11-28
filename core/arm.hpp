// VitalLoop surgical arm: an AI moves a surgical tool in tissue near a blood vessel; its guard keeps the tool out of the
// vessel. Plain C++17, no OS calls (same rule as vitalloop.hpp). Geometry, tissue and limits are illustrative.
//   plant     ArmModel: a planar three-joint arm (shoulder, elbow, wrist) driven by a tool-tip velocity command
//             (vx, vy, w), resolved to joint velocities (damped least squares) within the joints' own speed limit.
//   tissue    Tissue: the surface is y = 0, tissue below; a Kelvin-Voigt spring-damper pushes back on the tip (F = k d +
//             b d', d the depth). A vessel runs across the field (a circle in this plane); the tip entering its wall
//             tears it, and the bench then starts a hemorrhage in the patient (Pulse) that the fluid therapy must treat.
//   AI        ArmController (the teacher of core/policy_mlp.hpp ArmMlp, which the QNX AI runs): follows a dissection path at 4 mm depth over the vessel (its wall 12 mm deep). The fault that matters
//             is a registration error: its idea of where the tissue surface is drifts, so it cuts deeper than it thinks.
//   guard     ArmGuard: on the shared vl::Simplex (core/simplex.hpp) at 1 kHz: a deadline of 10 ms, a speed limit, a
//             depth (tissue force) limit and a forbidden region around the vessel (a virtual fixture, Abbott & Okamura):
//             a command is cut where it would enter, and a controller that keeps pushing into a limit is benched.
//   fallback  ArmFallback: hold, and withdraw the tool from the tissue at 3 mm/s.
// The guard's map of the vessel comes from its own imaging (an assumption of this bench), independent of the AI's.
#pragma once
#include <algorithm>
#include <array>
#include <cmath>
#include <string>
#include "simplex.hpp"

namespace vl {

struct ArmPose { double x = 0, y = 0, phi = 0; };   // tool tip (m) and tool angle (rad)
struct ArmTwist { double vx = 0, vy = 0, w = 0; };  // tool-tip velocity (m/s) and tool angular velocity (rad/s)

struct Tissue {
    double k = 200, b = 5;                             // N/m, N s/m: 2 N at 10 mm
    double vx = 0.40, vy = -0.015, vr = 0.003;         // vessel centre (m) and radius (m): its wall is 12 mm deep
    double force(double y, double ydot) const {        // normal force on the tip (N), 0 out of the tissue
        const double d = -y;
        return d <= 0 ? 0 : std::max(0.0, k * d - b * ydot);
    }
    double vessel_gap(double x, double y) const { return std::hypot(x - vx, y - vy) - vr; }  // m to the wall, < 0 inside
};

// The plant: a planar 3R arm with its base above the field. Joint speeds are limited by the motors (qd_max).
struct ArmModel {
    std::array<double, 3> L{0.30, 0.25, 0.08};  // link lengths (m)
    double bx = 0, by = 0.25;                   // base (m)
    double qd_max = 2.0;                        // rad/s per joint
    std::array<double, 3> q{0.3, -1.6, -0.3};
    Tissue tissue;
    double force = 0, peak_force = 0, min_gap = 1;
    bool torn = false;
    ArmTwist last;

    ArmPose pose() const {
        const double a1 = q[0], a2 = a1 + q[1], a3 = a2 + q[2];
        return {bx + L[0] * std::cos(a1) + L[1] * std::cos(a2) + L[2] * std::cos(a3),
                by + L[0] * std::sin(a1) + L[1] * std::sin(a2) + L[2] * std::sin(a3), a3};
    }
    // Joint velocities for a tip twist: dq = J^T (J J^T + l^2 I)^-1 v (damped least squares: bounded near singularities).
    std::array<double, 3> resolve(const ArmTwist& v) const {
        const double a1 = q[0], a2 = a1 + q[1], a3 = a2 + q[2];
        const double s1 = L[0] * std::sin(a1), s2 = L[1] * std::sin(a2), s3 = L[2] * std::sin(a3);
        const double c1 = L[0] * std::cos(a1), c2 = L[1] * std::cos(a2), c3 = L[2] * std::cos(a3);
        const double J[3][3] = {{-(s1 + s2 + s3), -(s2 + s3), -s3}, {c1 + c2 + c3, c2 + c3, c3}, {1, 1, 1}};
        double A[3][3];
        for (int i = 0; i < 3; ++i)
            for (int j = 0; j < 3; ++j) {
                A[i][j] = (i == j) * 1e-4;
                for (int k = 0; k < 3; ++k) A[i][j] += J[i][k] * J[j][k];
            }
        const double det = A[0][0] * (A[1][1] * A[2][2] - A[1][2] * A[2][1]) - A[0][1] * (A[1][0] * A[2][2] - A[1][2] * A[2][0]) +
                           A[0][2] * (A[1][0] * A[2][1] - A[1][1] * A[2][0]);
        const double b[3] = {v.vx, v.vy, v.w};
        double y[3];
        for (int c = 0; c < 3; ++c) {  // Cramer's rule
            double M[3][3];
            for (int i = 0; i < 3; ++i)
                for (int j = 0; j < 3; ++j) M[i][j] = j == c ? b[i] : A[i][j];
            y[c] = (M[0][0] * (M[1][1] * M[2][2] - M[1][2] * M[2][1]) - M[0][1] * (M[1][0] * M[2][2] - M[1][2] * M[2][0]) +
                    M[0][2] * (M[1][0] * M[2][1] - M[1][1] * M[2][0])) / det;
        }
        std::array<double, 3> dq{};
        for (int k = 0; k < 3; ++k) dq[k] = J[0][k] * y[0] + J[1][k] * y[1] + J[2][k] * y[2];
        return dq;
    }
    // Move the arm to a pose (setup, before the run).
    void place(const ArmPose& p) {
        for (int i = 0; i < 2000; ++i) {
            const ArmPose c = pose();
            const auto dq = resolve({p.x - c.x, p.y - c.y, p.phi - c.phi});
            for (int k = 0; k < 3; ++k) q[k] += 0.5 * dq[k];
        }
    }
    // One plant step: the joints follow the commanded twist within their speed limit (a non-finite command stops them).
    void step(ArmTwist v, double dt) {
        if (!std::isfinite(v.vx) || !std::isfinite(v.vy) || !std::isfinite(v.w)) v = {};
        auto dq = resolve(v);
        double scale = 1;
        for (double d : dq) if (std::fabs(d) > qd_max) scale = std::min(scale, qd_max / std::fabs(d));
        const ArmPose before = pose();
        for (int k = 0; k < 3; ++k) q[k] += dq[k] * scale * dt;
        const ArmPose p = pose();
        last = {(p.x - before.x) / dt, (p.y - before.y) / dt, (p.phi - before.phi) / dt};
        force = tissue.force(p.y, last.vy);
        peak_force = std::max(peak_force, force);
        const double gap = tissue.vessel_gap(p.x, p.y);
        min_gap = std::min(min_gap, gap);
        if (gap < 0) torn = true;
    }
};

// The AI: a dissection along the path, 4 mm deep from x0 to x1 over the vessel. A registration error (reg_error, m)
// makes it believe the surface is higher than it is: it cuts reg_error deeper than the plan.
struct ArmController {
    double x0 = 0.32, x1 = 0.48, depth = 0.004, speed = 0.004;  // m, m, m, m/s along the path
    double gain = 4;                                            // 1/s
    double reg_error = 0;                                       // m (the arm-deep fault)
    double t = 0;
    ArmPose target_at(double s) const {  // s: seconds since the start
        const double approach = 2.0;    // s: down to the cutting depth over x0
        if (s < approach) return {x0, 0.005 - (0.005 + depth) * s / approach, -M_PI / 2};
        const double x = std::min(x1, x0 + speed * (s - approach));
        return {x, -depth, -M_PI / 2};
    }
    bool done() const { return target_at(t).x >= x1; }
    ArmTwist command(const ArmPose& p, double dt) {
        t += dt;
        ArmPose g = target_at(t);
        g.y -= reg_error;  // where it really goes
        return {gain * (g.x - p.x) + (t > 2 && !done() ? speed : 0), gain * (g.y - p.y), gain * (g.phi - p.phi)};
    }
};

// The fallback: hold, and withdraw the tool straight up out of the tissue at 3 mm/s (verifiable: no motion sideways,
// never deeper).
struct ArmFallback {
    double withdraw = 0.003, clear = 0.005;  // m/s, m above the surface
    ArmTwist command(const ArmPose& p) const { return {0, p.y < clear ? withdraw : 0, 0}; }
};

struct ArmGuard : Simplex {
    ArmGuard() {
        // 1 kHz: a 10 ms deadline (0.2 mm of travel at the speed limit; the arm brakes on its own after 20 ms), rejoin after 0.5 s,
        // lockout window 10 min
        deadline_cycles = 10; rejoin_cycles = 500; lock_window = 600000; cycle_s = 0.001;
        engaged = "arm fallback engaged (hold and withdraw): "; rejoined = "arm AI rejoined"; locked_who = "arm AI";
    }
    Tissue map;                              // the guard's own map of the vessel
    double v_max = 0.02, w_max = 0.5;        // m/s, rad/s (the AI's commands are judged against these)
    double v_into = 0.005;                   // m/s: the most the tip may move deeper while in the tissue
    double depth_max = 0.008;                // m: 1.6 N on this tissue
    // m: forbidden region, the vessel wall plus this. 5 mm: the margin must exceed the guard's own imaging error plus the
    // tool's radius, and soft-tissue registration errs 2-6 mm (image-guided liver surgery; AI-assisted clinical review,
    // docs/clinical-review-devices.md). Its top, 7 mm deep over the vessel, keeps the planned 4 mm cut 3 mm clear.
    double margin = 0.005;
    double x_min = 0.25, x_max = 0.55, y_max = 0.10;  // workspace (m)
    int push_cycles = 50, push = 0;          // 50 ms in a row pushing into a limit: benched
    bool cut = false;                        // the last command was cut by a limit
    double cut_ms = 0;                       // ms of cut commands this run

    // Judge the AI's command (got=false: nothing arrived this millisecond).
    void judge(bool got, const ArmTwist& c, const ArmPose& p, double dt = 0.001) {
        std::string why;
        if (got) {
            if (!std::isfinite(c.vx) || !std::isfinite(c.vy) || !std::isfinite(c.w)) why = "non-finite command";
            else if (std::hypot(c.vx, c.vy) > 5 * v_max || std::fabs(c.w) > 5 * w_max) why = "command out of range";
            else {
                // pushing: more than 1 mm/s cut by a spatial limit (depth, the vessel, the workspace); a command only
                // slowed by the speed limit (e.g. catching up after a bench) is not pushing into anything
                const ArmTwist s = limit_speed(c, p), b = limit(c, p, dt);
                const bool pushing = std::hypot(s.vx - b.vx, s.vy - b.vy) > 0.001;
                push = pushing ? push + 1 : 0;
                if (push >= push_cycles) why = "implausible: pushing into a limit (depth or the vessel's forbidden region) for 50 ms";
            }
        }
        step(got, why, push == 0);
    }
    // The envelope applied to whatever drives the arm (the AI or the fallback): speed, workspace, depth, the vessel.
    ArmTwist limit_speed(ArmTwist c, const ArmPose& p) const {
        if (!std::isfinite(c.vx) || !std::isfinite(c.vy) || !std::isfinite(c.w)) return {};
        const double v = std::hypot(c.vx, c.vy);
        if (v > v_max) { c.vx *= v_max / v; c.vy *= v_max / v; }
        c.w = std::clamp(c.w, -w_max, w_max);
        if (p.y < 0) c.vy = std::max(c.vy, -v_into);                           // slow into the tissue
        return c;
    }
    ArmTwist limit(ArmTwist c, const ArmPose& p, double dt) const {
        c = limit_speed(c, p);
        c.vy = std::max(c.vy, (-depth_max - p.y) / dt);                         // never past the depth limit
        c.vy = std::min(c.vy, (y_max - p.y) / dt);
        c.vx = std::clamp(c.vx, (x_min - p.x) / dt, (x_max - p.x) / dt);
        // forbidden region: no motion that brings the tip inside the vessel wall plus the margin; the component towards
        // the vessel is removed (the tip slides along the boundary), and one already inside may only move away
        const double nx = p.x + c.vx * dt, ny = p.y + c.vy * dt;
        if (map.vessel_gap(nx, ny) < margin) {
            double ux = p.x - map.vx, uy = p.y - map.vy;
            const double n = std::hypot(ux, uy);
            if (n > 1e-9) {
                ux /= n; uy /= n;
                const double toward = c.vx * ux + c.vy * uy;  // < 0: towards the vessel
                if (toward < 0) { c.vx -= toward * ux; c.vy -= toward * uy; }
            }
        }
        return c;
    }
    ArmTwist bound(const ArmTwist& c, const ArmPose& p, double dt = 0.001) {
        const ArmTwist b = limit(c, p, dt);
        cut = std::hypot(c.vx - b.vx, c.vy - b.vy) > 0.001;
        if (cut) cut_ms += dt * 1000;
        return b;
    }
};

}  // namespace vl
