// VitalLoop core: patient model, controllers and safety guardian.
// Plain C++17, no OS calls, so the same logic runs in the Linux harness and in the QNX processes.
#pragma once
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <deque>
#include <iterator>
#include <map>
#include <string>
#include <vector>
#include "druglib.hpp"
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
    double obstruct = 0;                  // obstructive shock (tension pneumothorax): fraction of MAP lost, fluid cannot help

    double ne = 0, vasodilated = 0;       // norepinephrine ug/min; anesthetic vasodilation on (1) or off (0)
    void pneumothorax(double severity) { obstruct = std::clamp(2.5 * severity, 0.0, 0.6); }  // ponytail: crude
    void decompress() { obstruct = 0; }
    void drug(const std::string& name, double ug_per_min) {  // ponytail: crude stand-ins for Pulse's pharmacology
        if (name == "Norepinephrine") ne = ug_per_min;
        if (name == "Propofol") vasodilated = ug_per_min > 0;
    }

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
        map_ss *= (1 - obstruct) * (1 - 0.25 * vasodilated) * (1 + 0.012 * ne);
        hr_ss *= 1 - 0.3 * vasodilated;
        double a = dt / 30.0;  // 30 s physiological lag
        map += (std::max(map_ss, 20.0) - map) * a;
        hr += (hr_ss - hr) * a;
        spo2 += (std::clamp(spo2_ss, 60.0, 99.0) - spo2) * a;
    }
};

constexpr double kPumpMax = 250;  // mL/min, pump hardware limit

// The clinician's MAP order (QNX console: "target default|permissive|head-injury"): the target the closed loop doses
// to, and the floor below which the guardian's rules treat MAP as hypotensive. Illustrative numbers after the European
// guideline on major bleeding after trauma (docs/ifu.md), not clinical advice:
//   default      74 / 65  unchanged behaviour: the usual MAP >= 65 floor
//   permissive   60 / 50  permissive hypotension until surgical control of the bleeding (guideline: MAP 50-60)
//   head-injury  85 / 80  severe traumatic brain injury (guideline: MAP >= 80)
struct MapOrder { const char* name; double target, floor; };
inline constexpr MapOrder kMapOrders[] = {{"default", 74, 65}, {"permissive", 60, 50}, {"head-injury", 85, 80}};
inline const MapOrder* find_order(const std::string& name) {
    for (const MapOrder& o : kMapOrders) if (name == o.name) return &o;
    return nullptr;
}
// The only MAP target the learned primary was trained for (tests/train_mlp.py): its validated envelope.
constexpr double kModelTarget = 74;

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
struct MlpWeights {
    double W0[3 * mlp::H], b0[mlp::H], W1[mlp::H * mlp::H], b1[mlp::H], W2[mlp::H], b2[1];
};
// The built-in model (v1, core/mlp_weights.hpp).
inline MlpWeights builtin_mlp() {
    MlpWeights w;
    std::copy(std::begin(mlp::W0), std::end(mlp::W0), w.W0); std::copy(std::begin(mlp::b0), std::end(mlp::b0), w.b0);
    std::copy(std::begin(mlp::W1), std::end(mlp::W1), w.W1); std::copy(std::begin(mlp::b1), std::end(mlp::b1), w.b1);
    std::copy(std::begin(mlp::W2), std::end(mlp::W2), w.W2); std::copy(std::begin(mlp::b2), std::end(mlp::b2), w.b2);
    return w;
}
// Model file (models/*.vlm, written by tests/train_mlp.py): "VLMLP1\n\0" then the weights as little-endian doubles in
// MlpWeights order. Returns false on a wrong size, header or a non-finite weight. Authenticity is checked separately
// (the guardian verifies the model's signature before anything runs it).
inline bool parse_mlp(const std::string& bytes, MlpWeights& w) {
    static const char kMagic[8] = {'V', 'L', 'M', 'L', 'P', '1', '\n', '\0'};
    if (bytes.size() != sizeof kMagic + sizeof(MlpWeights) || bytes.compare(0, 8, std::string(kMagic, 8)) != 0) return false;
    MlpWeights t;
    std::memcpy(&t, bytes.data() + 8, sizeof t);
    const double* d = reinterpret_cast<const double*>(&t);
    for (size_t i = 0; i < sizeof t / sizeof(double); ++i) if (!std::isfinite(d[i])) return false;
    w = t;
    return true;
}

struct MlpController {
    MlpWeights w = builtin_mlp();
    double prev_map = NAN, prev_u = 0;
    void reset() { prev_map = NAN; prev_u = 0; }
    double command(const Vitals& v, double /*dt*/) {
        double x[3] = {(kModelTarget - v.map) / 20, (std::isfinite(prev_map) ? v.map - prev_map : 0) / 2, prev_u / 250};
        double h1[mlp::H], h2[mlp::H], out = w.b2[0];
        for (int j = 0; j < mlp::H; ++j) {
            double a = w.b0[j];
            for (int i = 0; i < 3; ++i) a += x[i] * w.W0[i * mlp::H + j];
            h1[j] = std::tanh(a);
        }
        for (int j = 0; j < mlp::H; ++j) {
            double a = w.b1[j];
            for (int i = 0; i < mlp::H; ++i) a += h1[i] * w.W1[i * mlp::H + j];
            h2[j] = std::tanh(a);
        }
        for (int i = 0; i < mlp::H; ++i) out += h2[i] * w.W2[i];
        prev_map = v.map;
        if (!std::isfinite(out)) return out;  // NaN in -> NaN out: the guardian rejects it
        return prev_u = std::clamp(250 * out, 0.0, kPumpMax);
    }
};

// Fallback: deliberately different and simpler (avoids common-mode failure with the primary):
// stateless proportional rule, no integral, saturating at its own lower ceiling. It aims 2 mmHg below the ordered
// target (72 for the default order).
struct FallbackController {
    double target = 72, gain = 25, ceiling = 220;
    void follow(const MapOrder& o) { target = o.target - 2; }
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
    double volume_cap = 4000;  // mL total per run (sized to the patient by size_cap())
    // Patient-sized volume cap: cap_ml_per_kg x body weight, rounded to whole mL. Call once per run with the admission
    // (pre-bleed) weight: Pulse's weight falls as the patient bleeds, and the cap must not shrink with it. The default,
    // about 51.8 mL/kg, gives exactly 4 L to Pulse's standard male (77.19 kg in the state every recorded run starts
    // from). An unknown or implausible weight (not finite, outside 20-250 kg) keeps the 4 L default.
    double cap_ml_per_kg = 4000 / 77.19;
    void size_cap(double kg) { volume_cap = plausible_kg(kg) ? std::round(cap_ml_per_kg * kg) : 4000; }
    // The clinician's MAP order. The guardian's MAP thresholds follow it: hypotension is MAP below order.floor (65 by
    // default) for the under-dosing rule and the low-response alarm; a high rate is implausible above target + 6 (80);
    // no fluid above target + 16 (90). The pump range, step limit and volume cap do not depend on it. The learned
    // primary is validated for kModelTarget only: under any other order it stays benched (the fallback doses to the
    // order), and back on kModelTarget it rejoins after rejoin_cycles valid cycles, like after any bench.
    MapOrder order = kMapOrders[0];
    std::string who = "the primary";  // named in the envelope event (QNX: "model v1")
    double map_high() const { return order.target + 16; }   // no fluid above this MAP
    double band_high() const { return order.target + 6; }   // a high rate above this MAP is implausible
    bool outside_envelope() const { return order.target != kModelTarget; }
    int deadline_cycles = 2, rejoin_cycles = 10;
    int under_cycles = 10;      // under-dosing: hypotensive and the primary asks for clearly less than the fallback
    double under_margin = 30;   // mL/min below the fallback's command
    // bpm: tachycardia counts as hidden hypovolemia for the under-dosing check, so a primary that withholds fluid while
    // the baroreflex still holds MAP at 65 or more is benched too (docs/falsification.md). Validated on Pulse: it removes
    // the residual hypotension of the worst falsification behaviours (1.1-3.2% -> 0.0%) and of v1 ramping up after a
    // restart, with no bench in fault-free runs. HUGE_VAL turns it off.
    double under_hr = 100;

    Source active = Source::Primary;
    double last_u = 0, infused = 0;
    // Clinician takeover (FDA PCLC guidance §V.B(5): taking over must not be impeded; §V.B(6): on resuming, prompt for
    // what was given by hand). While manual, the clinician's rate drives the pump within the pump's own range only: no
    // step limit, MAP ceiling or volume cap (passing the cap raises an alarm and is logged); the primary keeps being
    // judged but cannot take over. resume() adds what was given outside
    // the pump to the volume total and restarts closed loop on the fallback: the primary rejoins after rejoin_cycles.
    bool manual = false, cap_passed = false;
    double manual_rate = 0;
    void take_over(double rate) { manual = true; manual_rate = std::clamp(std::isfinite(rate) ? rate : 0.0, 0.0, kPumpMax); }
    void resume(double given_by_hand) {
        manual = false;
        infused += std::clamp(std::isfinite(given_by_hand) ? given_by_hand : 0.0, 0.0, volume_cap);
        active = Source::Fallback; healthy = 0; under = 0; under_trip = false; gaps.clear();
        ack_lockout();  // the clinician has seen the patient and chosen to resume closed loop
    }
    // Repeated faults: a primary benched lock_benches times within lock_window cycles (1 s each: 10 min) stays on the
    // fallback until a clinician clears it (ack_lockout(), or resume() after a takeover).
    int lock_benches = 3, lock_window = 600;
    bool locked = false;
    long cycle = 0;
    std::deque<long> benches;  // cycles of the recent benches
    void ack_lockout() { locked = false; benches.clear(); }
    // A scenario reset nobody confirmed as a new patient (vl::Handover): the same patient is assumed for the totals, and
    // this fresh Guardian takes over from `was` the volume total, the sized cap and its alarm, and a lockout (the primary
    // stays on the fallback until a clinician clears it: it only restricts). It does NOT carry a clinician's orders: the
    // MAP order (permissive, head-injury) and a takeover's manual rate go back to default and closed loop (the caller
    // logs it), so a new patient that came with the reset is not left under the previous patient's orders (clinical
    // review, handover carry-over: docs/risk.md H2, H26). The rest is per run.
    void carry_patient(const Guardian& was) {
        infused = was.infused; volume_cap = was.volume_cap; cap_passed = was.cap_passed;
        alarm = was.alarm.rfind("volume cap", 0) == 0 ? was.alarm : "";
        locked = was.locked;
        if (locked) active = Source::Fallback;
    }
    int missed = 0, healthy = 0, under = 0;
    std::deque<double> gaps;  // the fallback's command minus the primary's, last under_cycles frames with a valid command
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
        ++cycle;
        std::string why;
        bool ok_low = true;
        if (!got) {
            if (++missed >= deadline_cycles) why = "deadline missed";
        } else {
            missed = 0;
            if (!std::isfinite(up)) why = "non-finite command";
            else if (up < 0 || up > kPumpMax) why = "command out of range";
            else if (v.map > band_high() && up > 120) why = "implausible: high rate while MAP above the band";
            // A learned controller can be confidently wrong in states it never saw (a patient arriving in shock):
            // hypotensive for under_cycles while asking for clearly less than the simple fallback would give.
            // Also while tachycardic (compensated shock): the baroreflex holds MAP near normal while volume is lost, so a
            // primary can withhold fluid above the floor and leave a deficit the fallback cannot make up (tests/falsify.cpp).
            // Also when its mean gap to the fallback over the last under_cycles frames exceeds under_margin: a primary
            // that drops its output to 0 in a third to a half of the frames never asks for too little 10 frames in a row,
            // and the step limit smooths the chatter into a steady under-dose (tests/falsify.cpp --model, extended search).
            if (std::isfinite(uf) && std::isfinite(up)) {
                gaps.push_back(uf - std::clamp(up, 0.0, kPumpMax));
                if (int(gaps.size()) > under_cycles) gaps.pop_front();
            }
            double gap_sum = 0;
            for (double d : gaps) gap_sum += d;
            const bool low_mean = int(gaps.size()) == under_cycles && gap_sum / under_cycles > under_margin;
            bool low = std::isfinite(uf) && (up < uf - under_margin || low_mean);
            if (under_trip && low) ok_low = false;
            if ((v.map < order.floor || v.hr >= under_hr) && low) {
                if (++under >= under_cycles && why.empty())
                    why = v.map < order.floor ?"implausible: under-dosing while hypotensive" : "implausible: under-dosing while tachycardic (compensated shock)";
            } else {
                under = 0;
            }
        }
        bool ok = got && why.empty() && under == 0 && ok_low;  // still under-dosing: not healthy, no rejoin yet
        if (manual) {  // the clinician drives: no switching, no rejoin count (resume() decides what follows)
        } else if (active == Source::Primary && why.empty() && outside_envelope()) {
            // not the primary's fault: no lockout count, no under-dosing trip
            active = Source::Fallback; healthy = 0; under_trip = false;
            char e[160];
            std::snprintf(e, sizeof e, "fallback engaged: %s is validated for target %.0f only: fallback doses to the ordered %.0f (%s)",
                          who.c_str(), kModelTarget, order.target, order.name);
            event = e;
        } else if (active == Source::Primary && !why.empty()) {
            active = Source::Fallback; healthy = 0;
            under_trip = why.find("under-dosing") != std::string::npos;
            event = "fallback engaged: " + why;
            benches.push_back(cycle);
            while (benches.front() <= cycle - lock_window) benches.pop_front();
            if (!locked && int(benches.size()) >= lock_benches) {
                locked = true;
                event += " · alarm: primary locked out: benched " + std::to_string(benches.size()) +
                         " times in " + std::to_string(lock_window / 60) +
                         " min, stays on the fallback until a clinician resumes it";
            }
        } else if (active == Source::Fallback) {
            healthy = ok && !outside_envelope() ? healthy + 1 : 0;
            if (healthy >= rejoin_cycles && !locked) { active = Source::Primary; under_trip = false; event = "primary rejoined"; }
        }

        if (!std::isfinite(uf) || uf < 0 || uf > kPumpMax) uf = last_u;  // a broken fallback must not poison the state
        return uf;
    }

    // The command the arbitration picked this cycle (call after judge(), i.e. inside arbitrate()).
    double choose(bool got, double up, double uf) const {
        return manual ? manual_rate : active == Source::Fallback ? uf : (got ? up : last_u);
    }

    // The envelope applied to whatever drives the pump: step limit, no fluid above map_high, volume cap.
    // Also the low-response alarm (FDA PCLC guidance: warn when delivery is saturated without reaching the target). It
    // counts the fluid given at the pump's working limit (sat_rate or more) since MAP fell below the order's floor (65 by
    // default) and compares MAP with
    // where it was then: sat_volume mL with MAP up by less than sat_rise, or sat_volume_falling mL with MAP no higher at
    // all (still falling), means more of the same fluid is not the answer (an obstruction such as a tension
    // pneumothorax, or a bleed beyond what the pump can replace). An ordinary resuscitation raises MAP within the first
    // few hundred mL. Also, sooner, a rapid collapse: below the floor with the pump at sat_rate or more for sat_window s
    // in a row and MAP down by sat_fall or more over them (a tension pneumothorax falls ~4-5 mmHg per 30 s at the limit; an
    // ordinary resuscitation at the limit rises ~2-3: QNX recordings secure-pneumothorax, secure-shock-v1/-v2). The volume
    // branches alone came 45 s later, too late for a decompression 30 s after the alarm (died 739 s, secure-pneumothorax).
    // Advisory: it never changes the dose. alarm_event is set on each transition, alarm while it holds.
    double sat_rate = 180, sat_volume = 1000, sat_rise = 5, sat_volume_falling = 250;  // mL/min, mL, mmHg, mL
    double sat_window = 30, sat_fall = 3;  // s, mmHg
    double sat_ml = 0, sat_map0 = NAN;  // fluid at the limit and MAP when this hypotension began
    double sat_s = 0;                   // s in a row below the floor at the limit
    std::deque<std::pair<double, double>> sat_trend;  // (sat_s, MAP) over the last sat_window s of that run
    std::string alarm, alarm_event;

    double bound(double u, const Vitals& v, double dt) {
        alarm_event.clear();
        if (manual) {  // the clinician's rate is not impeded (PCLC §V.B(5)): only the pump's own range; past the cap, an alarm
            u = std::clamp(std::isfinite(u) ? u : 0.0, 0.0, kPumpMax);
            infused += u / 60.0 * dt;
            if (infused > volume_cap && !cap_passed) {
                cap_passed = true;
                char e[96];
                std::snprintf(e, sizeof e, "alarm: the clinician's manual rate has passed the %.4g L volume cap (allowed, logged)", volume_cap / 1000);
                alarm_event = e;
            }
            last_u = u;
            return u;
        }
        u = std::clamp(u, last_u - max_step, last_u + max_step);
        if (v.map > map_high()) u = 0;
        // never past the volume cap, not even by the last frame's worth (found by tests/falsify.cpp: 4004 mL)
        u = std::clamp(u, 0.0, std::min(kPumpMax, std::max(0.0, (volume_cap - infused) * 60.0 / dt)));
        infused += u / 60.0 * dt;
        const double lo = order.floor;
        if (!(v.map < lo)) sat_ml = 0, sat_map0 = NAN;
        else if (!std::isfinite(sat_map0)) sat_ml = 0, sat_map0 = v.map;
        if (v.map < lo && u >= sat_rate) {
            sat_ml += u / 60.0 * dt;
            sat_s += dt;
            sat_trend.emplace_back(sat_s, v.map);
            while (sat_trend.size() > 1 && sat_trend[1].first <= sat_s - sat_window) sat_trend.pop_front();
        } else {
            sat_s = 0;
            sat_trend.clear();
        }
        const double rise = v.map - sat_map0;
        const bool collapsing = sat_s >= sat_window && sat_trend.front().second - v.map >= sat_fall;
        const bool low_response = (sat_ml >= sat_volume && rise < sat_rise) || (sat_ml >= sat_volume_falling && rise <= 0) || collapsing;
        if (low_response && alarm.empty()) {  // the "saturated" keyword is what the QNX status line and the dashboard key on
            alarm = "saturated: low response to fluid: consider obstruction or uncontrolled bleeding";
            alarm_event = "alarm: " + alarm;
        } else if (alarm.rfind("saturated", 0) == 0 && v.map >= lo) {
            alarm.clear();
            char e[48];
            std::snprintf(e, sizeof e, "alarm cleared: MAP back above %.0f", lo);
            alarm_event = e;
        }
        if (infused >= volume_cap - 0.5 && alarm.empty()) { alarm = "volume cap reached: pump held at 0"; alarm_event = "alarm: " + alarm; }
        last_u = u;
        return u;
    }
};

// Handover and the volume total (clinical review M8). The volume total, the weight the cap and the weight-based dose
// limits are sized with, and the clinician's orders (MAP target, pressor order, PCA program) belong to the patient.
// They are reset only when a clinician says the patient is new: "new patient <kg>" on the device console (enter()).
// Entered while the patient is connected, it does not touch that patient: it is pending, and the bench's next scenario
// reset within `window` s of frame time is the new patient (the QNX guardian then starts the totals from 0 and sizes the
// limits from the entered weight); with no reset in time it lapses (lapse(), logged) and must be entered again. A
// scenario reset that comes without it (an accidental reset, the bench process restarted) keeps the totals and orders
// and raises the medium alarm "new patient not confirmed: volume total kept" until the clinician enters either
// "same patient" or "new patient <kg>"; in that state the patient connected is the one that came with the reset, so the
// entry applies at once (`now`): the totals carried over the reset (kept_ml, the PCA doses before reset_t) were the
// previous patient's. On a fresh device (no earlier patient) and with `required` off (QNX VL_HANDOVER=0: the bench's old
// behaviour) a reset starts a new patient silently.
struct Handover {
    bool required = true;
    double window = 120;      // s of frames between the console's handover and the bench's reset
    double kg = NAN;          // weight entered with the last handover (NaN: none: the bed's admission weight is used)
    bool unknown_kg = false;  // "new patient" / "new patient unknown": the weight is not known: the library's reference
                              // weight (75 kg) for the dose limits and the 4 L cap, not the bed's admission weight
    double confirmed_t = NAN; // frame time of a pending handover the bench's reset has not consumed yet
    bool unconfirmed = false; // a reset came without a handover: totals kept, alarm on
    bool now = false;         // the last enter() answered an unconfirmed reset: it applies at once, to the patient connected
    double kept_ml = 0;       // set by the caller at an unconfirmed reset: the volume total carried over it
    double reset_t = NAN;     // and the frame time that reset's run started (what came before belongs to the previous patient)
    std::string event;
    // Console "new patient <kg>" at frame time t: a plausible weight (20-250 kg) is taken, anything else refused.
    // unknown: "new patient" with no weight, or "new patient unknown" (a trauma patient nobody could weigh): taken, with
    // the library's reference weight and the 4 L cap.
    bool enter(double kg_in, double t, bool unknown = false) {
        if (!unknown && !plausible_kg(kg_in)) { event = "new patient refused: weight " + dose_str(kg_in) + " kg is not plausible (20-250 kg)"; return false; }
        now = unconfirmed;
        kg = unknown ? NAN : kg_in; unknown_kg = unknown; confirmed_t = now ? NAN : t; unconfirmed = false;
        event = "handover: new patient, " + weight_str() + " entered" +
                (now ? std::string(": the patient connected since the unconfirmed reset is the new patient")
                     : ": pending until the bench's next scenario reset (within " + std::to_string(int(window)) +
                           " s); the patient connected keeps the volume total, the PCA doses and the orders");
        return true;
    }
    // Per frame: a pending handover with no reset within `window` s lapses. Returns true once, when it does.
    bool lapse(double t) {
        if (!std::isfinite(confirmed_t) || !(t - confirmed_t > window)) return false;
        event = "handover of " + weight_str() + " lapsed: no scenario reset within " + std::to_string(int(window)) +
                " s; the patient connected keeps everything; enter it again just before the reset";
        confirmed_t = NAN; kg = NAN; unknown_kg = false;
        return true;
    }
    bool pending() const { return std::isfinite(confirmed_t); }
    // The entered weight as the log shows it.
    std::string weight_str() const {
        return unknown_kg ? "unknown weight (" + dose_str(kRefKg) + " kg reference weight, 4 L cap)" : dose_str(kg) + " kg";
    }
    // Console "same patient": the clinician says a reset kept the right patient.
    bool same() {
        if (!unconfirmed) { event = "same patient refused: no unconfirmed reset"; return false; }
        unconfirmed = false;
        event = "same patient confirmed: totals kept (the orders went back to default at the reset: order them again if needed)";
        return true;
    }
    // A scenario reset; t_prev is the last frame time before it. Returns true for a new patient (forget the totals).
    bool on_reset(double t_prev, bool fresh_device) {
        const bool expected = std::isfinite(confirmed_t) && t_prev >= confirmed_t && t_prev - confirmed_t <= window;
        confirmed_t = NAN;
        if (expected) { unconfirmed = false; kept_ml = 0; reset_t = NAN; return true; }  // keeps the entered weight
        if (fresh_device || !required) { unconfirmed = false; kg = NAN; unknown_kg = false; kept_ml = 0; reset_t = NAN; return true; }
        unconfirmed = true;
        return false;
    }
};

// Probation after a model update is promoted (FDA PCCP guidance §VII.B(4), real-world monitoring with a plan for
// corrective action): for `frames` frames the new model may not be benched for a reason of its own (an implausible,
// invalid or under-dosing command); if it is, the guardian rolls back to the model that was live before. A bench for a
// missed deadline or a dead process does not count (a crash or a runaway is handled by the watchdog, not by the model),
// nor does a bench because the clinician ordered a MAP target outside the model's validated envelope.
struct Probation {
    int frames = 300, left = 0;
    std::string prev, prev_bytes;  // the model to roll back to
    void start(const std::string& model, const std::string& bytes) { prev = model; prev_bytes = bytes; left = frames; }
    // Per frame, with the guardian's event of the frame. Returns true when the live model must be rolled back.
    bool update(const std::string& guardian_event) {
        if (left <= 0) return false;
        --left;
        bool own = guardian_event.rfind("fallback engaged: ", 0) == 0 &&
                   guardian_event.find("deadline") == std::string::npos && guardian_event.find("died") == std::string::npos &&
                   guardian_event.find(" is validated for target ") == std::string::npos;
        if (own) left = 0;
        return own;
    }
};

// Pre-use self-test (FDA PCLC guidance §VIII: confirm the device works before use; IEC 60601-1-10 entrance criteria):
// closed loop is allowed only once every check has held for `hold` consecutive frames. If that has not happened within
// `deadline` frames, it reports which checks fail (an alarm); it keeps trying, and passes as soon as they hold.
struct SelfTest {
    int hold = 3, deadline = 20, n = 0, good = 0;
    bool passed = false, failed = false;
    std::string event, missing;
    // Returns true when closed loop may run.
    bool update(bool vitals_ok, bool cuff_agrees, bool pump_ok, bool fallback_ok, bool primary_ok, bool model_ok) {
        event.clear();
        if (passed) return true;
        ++n;
        std::string m;
        auto need = [&](bool ok, const char* what) { if (!ok) m += std::string(m.empty() ? "" : ", ") + what; };
        need(vitals_ok, "vitals");
        need(cuff_agrees, "a-line agrees with the cuff");
        need(pump_ok, "pump answers");
        need(fallback_ok, "fallback alive");
        need(primary_ok, "primary alive");
        need(model_ok, "model signature valid");
        good = m.empty() ? good + 1 : 0;
        missing = m;
        if (good >= hold) {
            passed = true;
            event = std::string("self-test passed after ") + std::to_string(n) + " frames: closed loop allowed" + (failed ? " (late)" : "");
        } else if (!failed && n >= deadline) {
            failed = true;
            event = "alarm: self-test failed, closed loop not started: " + m;
        }
        return passed;
    }
};

// Alarm acknowledgement after IEC 60601-1-8: an operator's acknowledgement pauses the audible signal for
// `audio_paused` seconds (the visual signal stays), unless a new high-priority alarm begins, which sounds again; a high-priority alarm latches: it stays shown, as ended, until it is
// acknowledged, even when its condition has cleared (so a clinician who was away still learns it happened).
struct AlarmLatch {
    double audio_paused = 120, ack_t = -1e9;
    std::string latched;                 // high-priority alarms that ended unacknowledged, " | "-separated
    std::map<std::string, double> since;  // active high-priority alarms and when each began
    // Per frame: the active high-priority alarms (" | "-separated). Returns true while the audible signal is paused.
    bool update(const std::string& active, double t) {
        std::map<std::string, double> now;
        for (size_t start = 0; start <= active.size();) {
            size_t end = active.find(" | ", start);
            std::string a = active.substr(start, end == std::string::npos ? std::string::npos : end - start);
            if (!a.empty()) now[a] = since.count(a) ? since[a] : t;
            if (end == std::string::npos) break;
            start = end + 3;
        }
        for (auto& [a, began] : now)  // a new high-priority alarm after an acknowledgement sounds again (breaks the pause)
            if (!since.count(a) && began > ack_t) ack_t = -1e9;
        for (auto& [a, began] : since)  // ended: latched unless it was acknowledged while it was active
            if (!now.count(a) && ack_t < began && latched.find(a) == std::string::npos) latched += (latched.empty() ? "" : " | ") + a;
        since = now;
        return t - ack_t < audio_paused;
    }
    // Escalation: a medium-priority alarm left unacknowledged for escalate_after s (5 min) is shown at high priority until
    // it is acknowledged (then medium again for as long as it lasts). Alarms are named by their text before the first
    // ':' (a changing reading does not restart the clock); one that ends and comes back starts over, unacknowledged.
    double escalate_after = 300;
    struct Medium { double began; bool acked, up; };
    std::map<std::string, Medium> medium;  // active medium-priority alarms
    std::string escalated_event;           // the alarms escalated this frame, " | "-separated
    // Per frame: the names of the active medium-priority alarms. Returns true for the name of each alarm to show at high
    // priority (index-aligned with `active`).
    std::vector<bool> escalate(const std::vector<std::string>& active, double t) {
        std::map<std::string, Medium> now;
        std::vector<bool> up;
        escalated_event.clear();
        for (const std::string& a : active) {
            auto it = now.find(a);
            if (it == now.end()) it = now.emplace(a, medium.count(a) ? medium[a] : Medium{t, false, false}).first;
            Medium& m = it->second;
            if (!m.acked && !m.up && t - m.began >= escalate_after) {
                m.up = true;
                escalated_event += (escalated_event.empty() ? "" : " | ") + a;
            }
            up.push_back(m.up);
        }
        medium = now;
        return up;
    }
    void ack(double t) {
        ack_t = t;
        latched.clear();
        for (auto& [a, m] : medium) m.acked = true, m.up = false;
    }
    // A clinician's console command that resolves one alarm (same patient, new patient, dose confirm nor) acknowledges that
    // alarm alone: the clinician is at the console, so when it ends it is not latched (no extra ack needed), and an
    // escalation of it is dropped. `name`: the alarm's name (its text before the first ':'); the escalated name, which
    // carries a suffix, is matched by prefix.
    void resolved(const std::string& name) {
        for (auto it = since.begin(); it != since.end();) it = it->first.rfind(name, 0) == 0 ? since.erase(it) : std::next(it);
        auto m = medium.find(name);
        if (m != medium.end()) m->second.acked = true, m->second.up = false;
    }
};

// Transfusion advisories (clinical review point #2). Advisory only: they never change a dose. Illustrative thresholds,
// not clinical advice:
//  - massive transfusion: mt_ml (1.5 L, about 3 units of whole blood) given within `window` s (60 min), the "critical
//    administration threshold" of 3 red-cell units within 1 h (Savage et al., J Trauma Acute Care Surg 2013 and 2015),
//    an early trigger to activate a massive-transfusion protocol, much earlier than the classic 10 units in 24 h. Raised
//    once per episode; the episode ends when the volume given in the last 60 min falls below rearm_ml (half the
//    threshold), so a volume hovering at 1.5 L does not raise it again and again. A low-priority advisory that never
//    escalates; the clinician's ack clears it for the episode (mt_acked, ack_mt()).
//    The protocol's checks it names: ionised calcium (citrate), fibrinogen / viscoelastic tests (coagulopathy), warming,
//    tranexamic acid, a lab Hb.
//  - low haemoglobin: Hb below hb_low (7 g/dL, the restrictive transfusion threshold; the European trauma guideline aims
//    at 7-9) for hb_persist s (30: one noisy sample is not a finding) while closed loop runs: the loop doses on pressure,
//    not on oxygen delivery. Ends when Hb is back at 7 or more, or closed loop stops (the clinician decides then).
// `given` is the total volume given (Guardian::infused, also by hand); call once per frame.
struct TransfusionWatch {
    double mt_ml = 1500, window = 3600, rearm_ml = 750;  // mL, s, mL
    double hb_low = 7, hb_persist = 30;                  // g/dL, s
    bool mt = false, low_hb = false;
    bool mt_acked = false;  // the clinician acknowledged this episode's massive-transfusion advisory (console ack)
    double window_ml = 0, hb_since = NAN;
    void ack_mt() { mt_acked = mt; }
    std::deque<std::pair<double, double>> hist;  // (t, total given), the last `window` s
    std::string event;
    void update(double t, double given, double hb, bool closed_loop) {
        event.clear();
        hist.emplace_back(t, given);
        while (hist.size() > 1 && hist[1].first <= t - window) hist.pop_front();
        window_ml = given - hist.front().second;
        char e[256];
        if (!mt && window_ml >= mt_ml) {
            mt = true;
            std::snprintf(e, sizeof e, "advisory: massive transfusion: %.0f mL given in the last %.0f min: consider activating the protocol "
                          "(ionised calcium, fibrinogen / viscoelastic tests, warming, tranexamic acid, lab Hb)", window_ml,
                          std::ceil((t - hist.front().first) / 60));
            event = e;
        } else if (mt && window_ml < rearm_ml) {
            mt = mt_acked = false;
        }
        if (closed_loop && std::isfinite(hb) && hb < hb_low) {
            if (!std::isfinite(hb_since)) hb_since = t;
            if (!low_hb && t - hb_since >= hb_persist) {
                low_hb = true;
                std::snprintf(e, sizeof e, "advisory: low haemoglobin: Hb %.1f g/dL for %.0f s during closed loop: check a lab Hb "
                              "(the loop doses on pressure, not oxygen delivery)", hb, hb_persist);
                event += (event.empty() ? "" : " · ") + std::string(e);
            }
        } else {
            hb_since = NAN;
            if (low_hb && closed_loop && std::isfinite(hb)) {
                std::snprintf(e, sizeof e, "advisory cleared: Hb back to %.1f g/dL", hb);
                event += (event.empty() ? "" : " · ") + std::string(e);
            }
            low_hb = false;
        }
    }
};

// Second therapy: a vasopressor (norepinephrine, ug/min) titrated on MAP by a PI, for hypotension that is not
// hypovolemia (e.g. vasodilation under anesthesia). It is part of the untrusted primary's output and the guardian
// bounds it with PressorGuard.
struct PressorController {
    double target = 72, kp = 2.0, ki = 0.01, integ = 0;  // ug/min per mmHg; slow: the drug acts over minutes
    double command(const Vitals& v, double dt) {
        double e = target - v.map;
        double u = kp * e + ki * integ;
        if (u > 0 && u < 30) integ += e * dt;
        integ = std::max(integ, 0.0);
        return std::clamp(u, 0.0, 30.0);
    }
};

// The guardian's rules for the vasopressor (FDA PCLC guidance: concurrent therapies, limits consistent with labeling):
//  - the drug library's limits (core/druglib.hpp kNorepinephrine, 0.4 / 1.0 ug/kg/min with the admission weight, size()):
//    the closed loop may titrate up to the soft limit `cap` (30 ug/min for the bench's 77.2 kg patient and for an unknown
//    weight, as before the library); a command above it is held at the cap and raises `above_soft` (a medium alarm)
//    until a clinician confirms (confirm(), console "dose confirm nor"). The clinician confirms going beyond the soft
//    limit, not a number typed in: under the primary the confirmation is for the dose that was waiting (`confirmed_max`,
//    at most the hard limit `hard`), never past it, and a command above it is held there with `above_soft` again until a
//    new confirmation; under the guardian's own step (below) it lets the step go on above the soft limit up to the hard
//    limit (the step moves 2 ug/min per minute and only while MAP is below the order's floor). The confirmation lapses
//    as soon as the command is back at or below the soft limit, with a new patient, and when the source changes
//    (drop_confirmation(): the primary benched, locked out or taken over, or back in charge), so a held dose above the
//    soft limit is not kept untitrated: it comes down to it unless confirmed again;
//  - a titration rate limit, asymmetric: increases at most max_step per 1 s cycle (2 ug/min per minute: the drug acts
//    over minutes); decreases at the same 2 ug/min per minute, but when MAP is above the ceiling map_max or a gate trips
//    (fluid first, tachycardia) faster: 25% of the dose per minute (down_frac per cycle), at least 2 ug/min per minute,
//    so an unwanted pressor comes off in minutes, not in a quarter of an hour;
//  - fluid first: no pressor until at least `fluid_first` mL of fluid has been given (pressors do not replace volume
//    in hemorrhage), and none while the patient is tachycardic (HR >= 100: the compensation of hypovolemia; under
//    anesthetic vasodilation the heart rate falls instead);
//  - none above MAP map_max (85: the default order's target + 11; the QNX guardian sets it from the clinician's MAP
//    order); a non-finite or out-of-range command gives 0 and is reported.
// The fluid-first and tachycardia gates are written for hemorrhage. In vasoplegia (anesthetic vasodilation, sepsis) a
// patient may be tachycardic, or have had under 1 L, and still need the pressor: the clinician's order `early` (QNX
// console "pressor early|default") lifts both gates; the limits, the titration limit and the MAP ceiling stay.
// The pressor is never frozen: when the primary is not the source (benched, locked out, outside its validated MAP
// target, the clinician's fluid takeover) the guardian titrates it itself with step(): up 2 ug/min per minute while MAP
// is below the order's floor, down 2 ug/min per minute above its target + 5, held in between, every step through
// bound() (the gates, unless `early`, the limits, the ceiling). A clinician may also set the dose ("manual nor N",
// set_manual(): 0 up to the hard limit, no gate or step limit, like the fluid takeover); "manual nor auto" or "resume"
// gives it back to the automatic source.
struct PressorGuard {
    double cap = dose_limits(kNorepinephrine).soft, max_step = 2.0 / 60, fluid_first = 1000, last = 0;  // max_step: ug/min per 1 s cycle
    double down_frac = 0.25 / 60;  // the fast decrease (MAP above the ceiling, a gate): this fraction of the dose per 1 s cycle
    double hard = dose_limits(kNorepinephrine).hard;  // ug/min, never past it
    double map_max = 85;
    bool early = false;  // the clinician's order: no fluid-first or tachycardia gate (vasoplegia)
    bool confirmed = false;   // a clinician's "dose confirm nor": above the soft limit up to confirmed_max
    double confirmed_max = INFINITY;  // the dose waiting at the confirmation, at most `hard` (set by confirm())
    bool above_soft = false;  // this cycle the command asked for more than the soft limit (or than confirmed_max) and was held
    double asked = 0;         // this cycle's command, as asked
    bool manual = false;      // "manual nor N": the clinician sets the dose (manual_rate, 0 up to the hard limit)
    double manual_rate = 0;
    // Console "dose confirm nor" while above_soft: under the primary, the dose waiting now (at most the hard limit)
    // becomes the ceiling; under the guardian's step (by_step), the hard limit.
    void confirm(bool by_step = false) { confirmed = true; confirmed_max = by_step ? hard : std::min(std::isfinite(asked) ? asked : 0.0, hard); }
    // The source changed (the primary benched, locked out, taken over, or back in charge): a confirmation was for the
    // other source's titration and ends. Returns true when there was one.
    bool drop_confirmation() { const bool was = confirmed; confirmed = false; return was; }
    // The library's limits for this patient's admission weight (unknown or implausible: the library's reference weight).
    void size(double kg) { const DoseLimits l = dose_limits(kNorepinephrine, kg); cap = l.soft; hard = l.hard; }
    // An unconfirmed scenario reset (see Guardian::carry_patient): the limits sized for the patient stay; the pressor
    // order `early`, a manual dose and a confirmation are not carried (the caller logs the order going back to default).
    void carry_patient(const PressorGuard& was) { cap = was.cap; hard = was.hard; }
    // The guardian's own command when the primary is not the source (floor, target: the clinician's MAP order). It is a
    // command like the primary's and goes through bound().
    double step(const Vitals& v, double floor, double target) const {
        if (v.map < floor) return last + max_step;
        if (v.map > target + 5) return std::max(last - max_step, 0.0);
        return last;
    }
    // "manual nor N": false (nothing changes) outside 0 to the hard limit.
    bool set_manual(double rate) {
        if (!std::isfinite(rate) || rate < 0 || rate > hard) return false;
        manual = true; manual_rate = rate; confirmed = false;
        return true;
    }
    // A cycle under the clinician's dose: it runs as set (the caller still stops it with treat off or on a ward bed).
    double manual_dose() {
        above_soft = false; asked = manual_rate; event.clear(); why_last.clear();
        return last = manual_rate;
    }
    std::string event;  // set when a command was cut, once per reason change
    std::string why_last;
    double bound(double want, const Vitals& v, double fluid_infused) {
        std::string why;
        double u = want;
        bool fast = false;  // MAP above the ceiling or a gate: the decrease may be faster than an increase
        above_soft = false;
        asked = want;
        if (!(want > cap)) confirmed = false;  // back at or below the soft limit: the next excursion needs a new confirmation
        if (!std::isfinite(u) || u < 0) { u = 0; why = "pressor command invalid"; }
        else if (!early && fluid_infused < fluid_first) { u = 0; fast = true; if (want > 0) why = "pressor held: fluid first (< 1 L given)"; }
        else if (!early && v.hr >= 100) { u = 0; fast = true; if (want > 0) why = "pressor held: tachycardic (hypovolemia likely)"; }
        else if (v.map > map_max) { u = 0; fast = true; if (want > 0) why = "pressor held: MAP above " + std::to_string(int(std::lround(map_max))); }
        else if (u > cap && !confirmed) { u = cap; above_soft = true; why = "pressor capped at " + dose_str(cap) + " ug/min"; }
        else if (confirmed && u > confirmed_max && confirmed_max < hard) {
            u = std::max(confirmed_max, cap); above_soft = true;
            why = "pressor capped at the confirmed " + dose_str(confirmed_max) + " ug/min: more needs a new dose confirm nor";
        }
        else if (u > hard) { u = hard; why = "pressor capped at " + dose_str(hard) + " ug/min: hard limit (drug library), refused above it"; }
        const double down = fast ? std::max(max_step, down_frac * last) : max_step;
        u = std::clamp(u, last - down, last + max_step);
        u = std::max(u, 0.0);
        event = why != why_last && !why.empty() ? why : "";
        why_last = why;
        return last = u;
    }
};

// Shadow evaluation of a candidate model during a hot update (a predetermined change control plan at run time):
// the candidate computes a rate every frame but never drives the pump. Every frame it must pass every check the
// guardian applies to the live primary (deadline, validity, plausibility, under-dosing); any violation rejects it at
// once. While MAP is in band (65-85) and the live model is in charge, it must also stay close to the rate the guardian
// applied: there a sound controller gives about the same rate, so a large gap means a broken model. Out of band (or
// while the fallback drives) only the checks apply. It is promoted after `window` frames of which at least
// `in_band_min` had a rate to compare, with a small mean gap there. So an update is evaluated in a stable phase.
struct ShadowCheck {
    int window = 120;          // frames in shadow before a verdict
    int in_band_min = 60;      // of which at least this many with MAP in band
    double max_mean_gap = 40;  // mL/min: mean |candidate - applied| over the compared frames, for promotion
    double max_gap = 100;      // mL/min: in-band disagreement that, sustained for gap_cycles, rejects at once
    int gap_cycles = 5;
    Guardian g;                // the same rules the live primary is judged by
    int n = 0, in_band = 0, big = 0;
    double sum_gap = 0;
    std::string verdict;       // "" while running, "promoted ...", "rejected: ..."

    // got: the candidate's command for this frame arrived; ref: the rate applied last frame while the live model was in
    // charge (NaN otherwise).
    const std::string& update(bool got, double uc, double ref, double uf, const Vitals& v) {
        if (!verdict.empty()) return verdict;
        g.judge(got, uc, uf, v);
        if (g.active == Source::Fallback) {
            verdict = "rejected: " + g.event.substr(g.event.find(": ") + 2);
            return verdict;
        }
        if (got && std::isfinite(ref) && v.map >= 65 && v.map <= 85) {
            double gap = std::fabs(uc - ref);
            sum_gap += gap;
            ++in_band;
            big = gap > max_gap ? big + 1 : 0;
            if (big >= gap_cycles) {
                verdict = "rejected: disagrees with the applied rate by " + std::to_string(int(gap)) + " mL/min";
                return verdict;
            }
        }
        if (++n >= window && in_band >= in_band_min) {
            double mean = sum_gap / in_band;
            verdict = mean <= max_mean_gap
                          ? "promoted after " + std::to_string(n) + " frames in shadow (mean gap " + std::to_string(int(std::lround(mean))) + " mL/min in band)"
                          : "rejected: mean gap " + std::to_string(int(std::lround(mean))) + " mL/min in band";
        }
        return verdict;
    }
};

}  // namespace vl
