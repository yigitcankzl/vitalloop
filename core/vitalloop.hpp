// VitalLoop core: patient model, controllers and safety guardian.
// Plain C++17, no OS calls, so the same logic runs in the Linux harness and in the QNX processes.
#pragma once
#include <algorithm>
#include <cmath>
#include <string>

namespace vl {

struct Vitals { double map, hr, spo2, hb; };

// ponytail: simplified two-pool volume model, NOT clinically validated.
// Used by the Linux harness and by vl-patient without Pulse; the QNX demo uses Pulse (core/pulse_patient.hpp).
struct Patient {
    double v0 = 5000;           // normal blood volume, mL
    double vb = 5000;           // native blood still circulating, mL
    double vc = 0;              // infused crystalloid still intravascular, mL
    double vi = 0;              // crystalloid that leaked into tissue (edema), mL
    double map0 = 90, hr0 = 72, hb0 = 14;  // mmHg, bpm, g/dL
    double map = 90, hr = 72, spo2 = 98;
    double bleeding = 0, lost = 0;        // current effective bleed mL/min, total blood lost mL
    bool alive = true;                    // the simplified model never dies; Pulse can

    double volume() const { return vb + vc; }
    double ratio() const { return volume() / v0; }
    double hb() const { return volume() > 0 ? hb0 * vb / volume() : 0; }  // crystalloid dilutes
    Vitals vitals() const { return {map, hr, spo2, hb()}; }

    // dt in s; wound (nominal bleed at baseline MAP) and infusion in mL/min
    void step(double dt, double wound, double infusion) {
        bleeding = wound * std::clamp(map / map0, 0.0, 1.5);  // flow through the wound follows pressure
        double v = volume(), out = bleeding / 60.0 * dt;
        lost += out;
        if (v > 0) { vb -= out * vb / v; vc -= out * vc / v; }
        vc += infusion / 60.0 * dt;
        double leak = vc * dt / (20 * 60);  // crystalloid leaves plasma, ~20 min time constant
        vc -= leak;
        vi += leak - vi * dt / (2 * 3600);  // tissue fluid cleared slowly (~2 h)
        vb = std::max(vb, 0.0); vc = std::max(vc, 0.0);

        double r = ratio(), deficit = 1 - r;
        // baroreflex holds MAP until ~10% loss, then ~2% MAP per 1% volume lost
        double map_ss = r > 1 ? map0 * (1 + 0.5 * (r - 1))
                              : map0 * (1 - 2.0 * std::max(0.0, deficit - 0.10));
        double hr_ss = hr0 + 150 * std::clamp(deficit, 0.0, 0.4);
        // tissue edema beyond ~2 L (wet lungs) and deep shock both desaturate
        double spo2_ss = 98 - 0.004 * std::max(0.0, vi - 2000) - 20 * std::max(0.0, deficit - 0.35);
        double a = dt / 30.0;  // 30 s physiological lag
        map += (std::max(map_ss, 20.0) - map) * a;
        hr += (hr_ss - hr) * a;
        spo2 += (std::clamp(spo2_ss, 60.0, 99.0) - spo2) * a;
    }
};

constexpr double kPumpMax = 250;  // mL/min, pump hardware limit

// Primary: PI on MAP with conditional integration (anti-windup).
struct PrimaryController {
    double target = 74, kp = 25, ki = 0.05, integ = 0;  // tuned on Pulse (tests/pulse_tune.cpp): no hypotension fault-free
    double command(const Vitals& v, double dt) {
        double e = target - v.map;
        double u = kp * e + ki * integ;
        if (u > 0 && u < kPumpMax) integ += e * dt;
        return std::clamp(u, 0.0, kPumpMax);
    }
};

// Fallback: deliberately different and simpler (avoids common-mode failure with the primary):
// stateless proportional rule, no integral, saturating at its own lower ceiling.
struct FallbackController {
    double target = 72, gain = 25, ceiling = 220;
    double command(const Vitals& v) const {
        if (!std::isfinite(v.map)) return 0;
        return std::clamp(gain * (target - v.map), 0.0, ceiling);
    }
};

enum class Source { Primary, Fallback };

// Simplex-style guardian: checks every primary command, switches to fallback on a fault,
// lets the primary rejoin after N consecutive valid cycles, and bounds whatever is active.
struct Guardian {
    double max_step = 60;      // mL/min change per control cycle
    double volume_cap = 4000;  // mL total per run
    double map_high = 90;      // no fluid above this MAP
    int deadline_cycles = 2, rejoin_cycles = 10;

    Source active = Source::Primary;
    double last_u = 0, infused = 0;
    int missed = 0, healthy = 0;
    std::string event;  // set when something noteworthy happened this cycle

    // got=false means the primary sent nothing this cycle.
    double arbitrate(bool got, double up, double uf, const Vitals& v, double dt) {
        event.clear();
        std::string why;
        if (!got) {
            if (++missed >= deadline_cycles) why = "deadline missed";
        } else {
            missed = 0;
            if (!std::isfinite(up)) why = "non-finite command";
            else if (up < 0 || up > kPumpMax) why = "command out of range";
            else if (v.map > 80 && up > 120) why = "implausible: high rate while MAP above the band";
        }
        bool ok = got && why.empty();
        if (active == Source::Primary && !why.empty()) {
            active = Source::Fallback; healthy = 0;
            event = "fallback engaged: " + why;
        } else if (active == Source::Fallback) {
            healthy = ok ? healthy + 1 : 0;
            if (healthy >= rejoin_cycles) { active = Source::Primary; event = "primary rejoined"; }
        }

        if (!std::isfinite(uf) || uf < 0 || uf > kPumpMax) uf = last_u;  // a broken fallback must not poison the state
        double u = active == Source::Fallback ? uf : (got ? up : last_u);
        u = std::clamp(u, last_u - max_step, last_u + max_step);
        if (v.map > map_high || infused >= volume_cap) u = 0;
        u = std::clamp(u, 0.0, kPumpMax);
        infused += u / 60.0 * dt;
        last_u = u;
        return u;
    }
};

}  // namespace vl
