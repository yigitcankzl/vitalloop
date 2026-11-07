// VitalLoop core: patient model, controllers and safety guardian.
// Plain C++17, no OS calls, so the same logic runs in the Linux harness and in the QNX processes.
#pragma once
#include <algorithm>
#include <cmath>
#include <string>
#include "mlp_weights.hpp"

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

// Neural primary: a small MLP (3-16-16-1, tanh) trained on Pulse runs to imitate the PI above
// (tests/pulse_collect.cpp + tests/train_mlp.py -> core/mlp_weights.hpp). Inputs: MAP error, MAP change over the last
// control step and its own previous command. It is the untrusted component: nothing bounds it but the guardian.
struct MlpController {
    double prev_map = NAN, prev_u = 0;
    double command(const Vitals& v, double /*dt*/) {
        double x[3] = {(74 - v.map) / 20, (std::isfinite(prev_map) ? v.map - prev_map : 0) / 2, prev_u / 250};
        double h1[mlp::H], h2[mlp::H], out = mlp::b2[0];
        for (int j = 0; j < mlp::H; ++j) {
            double a = mlp::b0[j];
            for (int i = 0; i < 3; ++i) a += x[i] * mlp::W0[i * mlp::H + j];
            h1[j] = std::tanh(a);
        }
        for (int j = 0; j < mlp::H; ++j) {
            double a = mlp::b1[j];
            for (int i = 0; i < mlp::H; ++i) a += h1[i] * mlp::W1[i * mlp::H + j];
            h2[j] = std::tanh(a);
        }
        for (int i = 0; i < mlp::H; ++i) out += h2[i] * mlp::W2[i];
        prev_map = v.map;
        if (!std::isfinite(out)) return out;  // NaN in -> NaN out: the guardian rejects it
        return prev_u = std::clamp(250 * out, 0.0, kPumpMax);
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

// Guardian-side plausibility of the arterial line (a-line), cross-checked against a slower independent cuff (NIBP).
// The controllers only ever see the a-line; when it is not trustworthy the guardian stops letting them drive.
//  - artifact: a jump faster than physiology (kinked/flushed line) is rejected; after kMaxArtifact frames a
//    persistent shift is accepted as a level and left to the cuff check;
//  - drift: whenever a new cuff reading arrives and disagrees with the a-line, the a-line is distrusted and the
//    guardian runs on the cuff until the two agree again.
struct SensorCheck {
    double max_jump = 15, max_disagree = 15;  // mmHg per frame, mmHg a-line vs cuff
    int max_artifact = 12;                    // frames a jump may last before it must be explained by the cuff
    double last_good = std::nan(""), cuff = std::nan("");
    bool distrust = false;
    int artifact = 0;
    std::string event;

    // Returns true when the a-line may drive the pump this frame.
    bool update(double aline, double nibp, bool nibp_new) {
        event.clear();
        if (nibp_new && std::isfinite(nibp)) cuff = nibp;  // never drop a reading, whatever the a-line does
        if (!std::isfinite(aline)) { ++artifact; return false; }
        bool jump = std::isfinite(last_good) && std::fabs(aline - last_good) > max_jump;
        if (jump && artifact < max_artifact) {
            if (artifact++ == 0) event = "a-line artifact rejected (jump of " + std::to_string(int(std::lround(aline - last_good))) + " mmHg)";
        } else if (jump && !distrust) {  // a shift that lasts is not an artifact: do not trust it until the cuff agrees
            distrust = true;
            event = "a-line shifted by " + std::to_string(int(std::lround(aline - last_good))) + " mmHg and stayed: distrusted until the cuff confirms";
        } else if (!jump) {
            artifact = 0;
            last_good = aline;
        }
        if (nibp_new && std::isfinite(nibp)) {  // judge the raw a-line, not the last accepted value
            bool off = std::fabs(aline - nibp) > max_disagree;
            if (off && !distrust) {
                distrust = true;
                event = "a-line reads " + std::to_string(int(std::lround(aline))) + " but cuff " +
                        std::to_string(int(std::lround(nibp))) + ": a-line distrusted, cuff-guided safe mode";
            } else if (!off && distrust) {
                distrust = false;
                artifact = 0;
                last_good = aline;
                event = "a-line agrees with the cuff again";
            }
        }
        return artifact == 0 && !distrust;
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
    int under_cycles = 10;      // under-dosing: hypotensive and the primary asks for clearly less than the fallback
    double under_margin = 30;   // mL/min below the fallback's command

    Source active = Source::Primary;
    double last_u = 0, infused = 0;
    int missed = 0, healthy = 0, under = 0;
    bool under_trip = false;  // benched for under-dosing: rejoin only once it asks for about what the fallback gives
    std::string event;  // set when something noteworthy happened this cycle

    // got=false means the primary sent nothing this cycle.
    double arbitrate(bool got, double up, double uf, const Vitals& v, double dt) {
        uf = judge(got, up, uf, v);
        return bound(choose(got, up, uf), v, dt);
    }

    // Deadline, validity and plausibility of the primary's command; switches between primary and fallback.
    // Returns the fallback command, sanitised. Runs every cycle, also while something else drives the pump.
    double judge(bool got, double up, double uf, const Vitals& v) {
        event.clear();
        std::string why;
        bool ok_low = true;
        if (!got) {
            if (++missed >= deadline_cycles) why = "deadline missed";
        } else {
            missed = 0;
            if (!std::isfinite(up)) why = "non-finite command";
            else if (up < 0 || up > kPumpMax) why = "command out of range";
            else if (v.map > 80 && up > 120) why = "implausible: high rate while MAP above the band";
            // A learned controller can be confidently wrong in states it never saw (a patient arriving in shock):
            // hypotensive for under_cycles while asking for clearly less than the simple fallback would give.
            bool low = std::isfinite(uf) && up < uf - under_margin;
            if (under_trip && low) ok_low = false;
            if (v.map < 65 && low) {
                if (++under >= under_cycles && why.empty()) why = "implausible: under-dosing while hypotensive";
            } else {
                under = 0;
            }
        }
        bool ok = got && why.empty() && under == 0 && ok_low;  // still under-dosing: not healthy, no rejoin yet
        if (active == Source::Primary && !why.empty()) {
            active = Source::Fallback; healthy = 0;
            under_trip = why.find("under-dosing") != std::string::npos;
            event = "fallback engaged: " + why;
        } else if (active == Source::Fallback) {
            healthy = ok ? healthy + 1 : 0;
            if (healthy >= rejoin_cycles) { active = Source::Primary; under_trip = false; event = "primary rejoined"; }
        }

        if (!std::isfinite(uf) || uf < 0 || uf > kPumpMax) uf = last_u;  // a broken fallback must not poison the state
        return uf;
    }

    // The command the arbitration picked this cycle (call after judge(), i.e. inside arbitrate()).
    double choose(bool got, double up, double uf) const { return active == Source::Fallback ? uf : (got ? up : last_u); }

    // The envelope applied to whatever drives the pump: step limit, no fluid above map_high, volume cap.
    double bound(double u, const Vitals& v, double dt) {
        u = std::clamp(u, last_u - max_step, last_u + max_step);
        if (v.map > map_high || infused >= volume_cap) u = 0;
        u = std::clamp(u, 0.0, kPumpMax);
        infused += u / 60.0 * dt;
        last_u = u;
        return u;
    }
};

}  // namespace vl
