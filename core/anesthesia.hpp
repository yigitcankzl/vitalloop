// VitalLoop anesthesia: an AI titrates propofol to a BIS target; its guard keeps the depth and the blood pressure safe.
// Plain C++17, no OS calls (same rule as vitalloop.hpp). Model parameters are from the literature; limits illustrative.
//   model     EleveldPK: the Eleveld propofol model (Br J Anaesth 2018, doi 10.1016/j.bja.2018.01.018), simplified to an
//             adult without co-administered opioids: three compartments scaled by weight and age, the arterial effect
//             site (ke0 = 0.146 (W/70)^-0.25 /min), and the BIS model BIS = E0 (1 - Ce^g / (Ce50^g + Ce^g)), E0 93,
//             Ce50 = 3.08 exp(-0.00635 (age - 35)) ug/mL, g 1.89 below Ce50 and 1.47 above. The bench (qnx/vl_patient.cpp)
//             computes BIS from the propofol actually delivered; Pulse gets the same infusion for the circulation
//             (propofol lowers MAP and HR there).
//   AI        AnesController: the teacher of the learned policy (core/policy_mlp.hpp AnesMlp, which the QNX AI runs), a PI loop on the BIS error (target 50) with a feed-forward
//             maintenance rate. It maintains; the anesthetist induces (a bolus of 2 mg/kg, the bench event `induction`). Its faults (bench) are those of vl::Simplex's other controllers plus "too deep" (it aims
//             for BIS 20).
//   guard     AnesGuard on the shared vl::Simplex: the drug library's propofol limits (core/druglib.hpp kPropofol, soft
//             200 / hard 250 ug/kg/min: an alarm above the soft limit, never past the hard limit), a step limit, two
//             plausibility rules (not easing off while BIS < 40, lightening further while BIS > 60, each 30 s in a row),
//             a lost BIS (non-finite while the AI doses: benched), the awareness alarm (BIS above 60 for 60 s: B-Aware,
//             Myles, Lancet 2004;363:1757) and the hypotension interlock, gated by depth: while MAP is below the order's
//             floor the propofol rate is cut by 25 % per minute only while BIS < 45 (too deep: lightening helps the
//             pressure), may not rise at BIS 45-60 (or with BIS lost), and is never cut while BIS > 60 (awareness
//             first). The pressure itself is treated with a vasopressor, not by lightening an adequate anesthetic
//             ("triple low", Sessler, Anesthesiology 2012;116:1195; MAP floor 65, POQI, BJA 2019;122:563).
//   fallback  AnesFallback: the maintenance rate the model gives for Ce50 at steady state (CL x Ce50), halved while BIS
//             < 40 and raised by half while BIS > 60, and not above the AI's last accepted rate + 20 % unless BIS > 60 or
//             lost (found on QNX: capped low after a restart it let the patient lighten to BIS 87): verifiable, and it
//             neither wakes the patient nor deepens fast.
//   pressor   VasopressinStep: second line after norepinephrine (Surviving Sepsis Campaign 2021; anesthesia
//             hypotension refractory to norepinephrine): with norepinephrine at its soft limit and MAP below the floor
//             for 5 min, the guardian adds vasopressin at a fixed rate, and stops it once MAP is 10 above the floor for
//             5 min. Clinically 0.03 U/min; on the bench Pulse's vasopressin at 1 ug/min (its maximal effect, about
//             +9 mmHg: Pulse's pressors act as an Emax on the baseline, illustrative).
#pragma once
#include <algorithm>
#include <cmath>
#include <string>
#include "druglib.hpp"
#include "simplex.hpp"

namespace vl {

struct EleveldPK {
    double kg = 77, age = 40;  // the patient
    double a1 = 0, a2 = 0, a3 = 0, ce = 0;  // mg in each compartment, effect-site ug/mL
    double v1() const { auto f = [](double w) { return w / (w + 33.55); }; return 6.28 * f(kg) / f(70); }  // L
    double v2() const { return 25.5 * (kg / 70) * std::exp(-0.0156 * (age - 35)); }
    double v3() const { return 273.0 * (kg / 70); }
    double cl() const { return 1.79 * std::pow(kg / 70, 0.75); }                                              // L/min
    double q2() const { return 1.75 * std::pow(v2() / 25.5, 0.75); }
    double q3() const { return 1.11 * std::pow(v3() / 273.0, 0.75); }
    double ke0() const { return 0.146 * std::pow(kg / 70, -0.25); }                                            // /min
    double cp() const { return a1 / v1(); }                                                                     // mg/L = ug/mL
    double ce50() const { return 3.08 * std::exp(-0.00635 * (age - 35)); }
    double bis() const {
        const double g = ce <= ce50() ? 1.89 : 1.47, x = std::pow(std::max(ce, 0.0), g);
        return 93 * (1 - x / (std::pow(ce50(), g) + x));
    }
    // Advance dt seconds at an infusion of rate mg/min (Euler in 0.1 s steps: the fastest rate constant is ~0.6 /min).
    void step(double rate, double dt) {
        const double r = std::isfinite(rate) ? std::max(rate, 0.0) : 0.0;
        for (double s = 0; s < dt - 1e-9; s += 0.1) {
            const double h = std::min(0.1, dt - s) / 60;  // min
            const double c1 = a1 / v1(), c2 = a2 / v2(), c3 = a3 / v3();
            const double d1 = r - cl() * c1 - q2() * (c1 - c2) - q3() * (c1 - c3);
            a2 += q2() * (c1 - c2) * h;
            a3 += q3() * (c1 - c3) * h;
            a1 += d1 * h;
            ce += ke0() * (c1 - ce) * h;
        }
    }
    void bolus(double mg) { if (std::isfinite(mg) && mg > 0) a1 += mg; }  // the anesthetist's induction dose
    double maintenance(double target_ce) const { return cl() * target_ce; }  // mg/min that holds Cp = target at steady state
};

struct AnesController {  // the teacher: PI on BIS with feed-forward
    double target = 50, kp = 0.6, ki = 0.004, ff = 6;  // mg/min per BIS point, per BIS point s, mg/min (tuned on EleveldPK)
    double integ = 0;
    double command(double bis, double dt) {
        if (!std::isfinite(bis)) return ff;
        const double e = bis - target;  // too light (> target): more propofol
        const double raw = ff + kp * e + ki * integ;
        if ((raw < 20 || e < 0) && (raw > 0 || e > 0)) integ = std::clamp(integ + e * dt, -1500.0, 1500.0);  // anti-windup
        return std::clamp(ff + kp * e + ki * integ, 0.0, 20.0);
    }
};

struct AnesFallback {
    // The model's maintenance rate for Ce50 (BIS about 47), halved while BIS < 40 and raised by half while BIS > 60, not
    // above the AI's last accepted rate + 20 % while BIS is known and at most 60.
    double rate(const EleveldPK& model, double last_ok, double bis) const {
        double r = model.maintenance(model.ce50());
        if (std::isfinite(bis) && bis < 40) r *= 0.5;
        else if (std::isfinite(bis) && bis > 60) r *= 1.5;
        // never capped while too light, nor while BIS is lost (a low cap could let the patient wake unseen)
        return std::isfinite(bis) && bis <= 60 ? std::min(r, std::max(last_ok, 1.0) * 1.2) : r;
    }
};

struct AnesGuard : Simplex {
    AnesGuard() {
        deadline_cycles = 3; rejoin_cycles = 30; lock_window = 600; cycle_s = 1;  // 1 s cycles
        engaged = "anesthesia fallback engaged (maintenance rate): "; rejoined = "anesthesia AI rejoined"; locked_who = "anesthesia AI";
    }
    double kg = 77;
    // mg/min: the drug library's propofol limits (kPropofol, ug/kg/min) for kg: hard 250, soft 200 (above it the guardian
    // alarms; no confirmation step)
    double rate_hard = dose_limits(kPropofol, 77).hard / 1000;
    double rate_soft = dose_limits(kPropofol, 77).soft / 1000;
    double step_max = 2.0;            // mg/min per cycle
    double bis_low = 40, bis_high = 60;
    int implaus_cycles = 30, deep = 0, light = 0;
    double map_floor = 65;
    double hypo_cut_below = 45;       // BIS: the hypotension interlock cuts propofol only below this (too deep)
    double aware_after = 60, aware_s = 0;  // s: BIS above bis_high this long raises the awareness alarm; s so far
    double last = 0;                  // the rate delivered last cycle
    std::string alarm;
    void size(double weight) {
        kg = weight;
        const DoseLimits l = dose_limits(kPropofol, kg);
        rate_hard = l.hard / 1000; rate_soft = l.soft / 1000;
    }

    bool trip = false;  // benched for a depth rule: rejoin only once it asks for about what the fallback gives
    // fb: the fallback's rate this cycle (for the rejoin condition after a depth bench)
    void judge(bool got, double r, double bis, double map, double fb = HUGE_VAL) {
        std::string why;
        if (got) {
            if (!std::isfinite(r)) why = "non-finite command";
            else if (r < 0 || r > 2 * rate_hard) why = "command out of range";
            else if (!std::isfinite(bis)) why = "BIS lost";  // dosing blind: the depth rules cannot judge it
            else {
                // too deep and not easing off, or too light and lightening further, for implaus_cycles cycles in a row
                // (holding a steady rate while still too light is how an induction looks: not counted)
                deep = bis < bis_low && r >= last - 1e-6 && r > 0 ? deep + 1 : 0;
                light = bis > bis_high && r < last - 1e-6 ? light + 1 : 0;
                if (deep >= implaus_cycles) why = "implausible: deepening while BIS < 40";
                if (light >= implaus_cycles) why = "implausible: lightening while BIS > 60 (awareness risk)";
            }
        }
        const bool agrees = !(trip && std::isfinite(r) && std::isfinite(fb) && std::fabs(r - fb) > 0.2 * fb + 0.5);
        switch (step(got, why, deep == 0 && light == 0 && agrees)) {
            case Step::Benched: trip = why.rfind("implausible", 0) == 0; break;  // the depth rules (not a lost BIS)
            case Step::Rejoined: trip = false; break;
            default: break;
        }
        (void)map;
    }
    // The envelope on whatever drives the propofol pump.
    double bound(double r, double bis, double map, double dt = 1) {
        alarm.clear();
        if (!std::isfinite(r)) r = last;
        r = std::clamp(r, last - step_max * dt, last + step_max * dt);
        // hypotension, gated by depth (Sessler 2012; POQI 2019): too deep (BIS < 45), -25 %/min; BIS 45-60 or lost, no
        // rise; BIS > 60, never cut (awareness first: the vasopressor treats the pressure)
        if (std::isfinite(map) && map < map_floor) {
            if (std::isfinite(bis) && bis < hypo_cut_below) r = std::min(r, last * (1 - 0.25 * dt / 60));
            else if (!(std::isfinite(bis) && bis > bis_high)) r = std::min(r, last);
        }
        if (std::isfinite(bis) && bis < bis_low) r = std::min(r, last);  // too deep: no rise
        r = std::clamp(r, 0.0, rate_hard);
        aware_s = std::isfinite(bis) && bis > bis_high ? aware_s + dt : 0;
        if (r > rate_soft) alarm = "propofol above the soft limit";
        if (std::isfinite(bis) && bis < bis_low) alarm = "BIS below 40: too deep";
        else if (aware_s >= aware_after - 1e-9) alarm = "BIS above 60 for 60 s: risk of awareness";
        last = r;
        return r;
    }
};

struct VasopressinStep {
    double rate = 1.0;          // ug/min on the bench (clinically 0.03 U/min)
    double on_after = 300, off_after = 300, map_margin = 10;  // s, s, mmHg
    double low_s = 0, ok_s = 0;
    bool on = false;
    std::string event;
    // nor_at_limit: norepinephrine at its soft limit (the first line exhausted); returns the vasopressin rate.
    double update(double map, double floor, bool nor_at_limit, double dt) {
        event.clear();
        low_s = std::isfinite(map) && map < floor && nor_at_limit ? low_s + dt : 0;
        ok_s = std::isfinite(map) && map >= floor + map_margin ? ok_s + dt : 0;
        if (!on && low_s >= on_after) { on = true; event = "vasopressin started (second line): norepinephrine at its limit and MAP below the floor for 5 min"; }
        else if (on && ok_s >= off_after) { on = false; event = "vasopressin stopped: MAP 10 above the floor for 5 min"; }
        return on ? rate : 0;
    }
};

}  // namespace vl
