// VitalLoop insulin pump (an artificial pancreas): an AI doses insulin to a continuous glucose monitor; its guard keeps the
// patient out of hypoglycemia. Plain C++17, no OS calls (same rule as vitalloop.hpp). Limits illustrative.
//   patient   T1DPatient: the UVA/Padova type 1 diabetes model (Dalla Man et al., IEEE TBME 2007; the 2008 academic
//             version) as implemented in simglucose (github.com/jxx123/simglucose, MIT licence: t1dpatient.py), with the
//             parameters of its virtual patient adult#001 (params/vpatient_params.csv). 13 states, time in minutes;
//             insulin enters subcutaneously in U/min, meals in g of carbohydrate per minute. BG = plasma glucose / Vg,
//             the CGM reads the subcutaneous glucose (no sensor noise here).
//   AI        InsulinController: the teacher of the learned policy (core/policy_mlp.hpp InsulinMlp, which the QNX AI runs): the patient's basal rate modulated on the CGM's error
//             from 120 mg/dL and its trend, plus a meal bolus (carbohydrate / ICR) when a meal is announced.
//   guard     InsulinGuard on the shared vl::Simplex (1-min cycles): range, the rules of the open artificial-pancreas
//             systems (Loop, OpenAPS; Medtronic 780G's suspend-before-low): predictive low-glucose suspend (CGM 30 min
//             ahead on its trend, minus the effect of the insulin on board beyond basal, below 80 mg/dL: no insulin, until
//             it predicts 95 or more and at least 10 min have passed), a cap on insulin on board (IOB), a maximum basal of 4x the
//             scheduled basal, and a bolus only with a meal entered, at most its carbohydrate / ICR x 1.2 (the bolus
//             calculator's check) and 10 U; a controller that keeps dosing above basal while CGM < 90 for 15 min
//             is benched, and so is one that doses while the CGM is lost (non-finite). Insulin on board: each minute's
//             dose decays on Loop's exponential insulin activity curve (iob_fraction(): action 360 min, peak 75 min, the
//             LoopDocs adult rapid-acting model; OpenAPS refuses an action under 5 h), summed over the last 360 min.
//   fallback  InsulinFallback: the scheduled basal (an ordinary pump), under the same suspend rule; with the CGM lost
//             no suspend decision is taken on stale data (a suspension stays as it was, none starts).
//   pump      PumpCommand: the pump's own handling of the commands it receives (qnx/vl_t1d.cpp): each command is
//             delivered for the one minute it was sent for, never repeated (a meal bolus held over missed frames was given
//             again on each one); without a fresh command the scheduled basal, and silence after 3 minutes without one.
#pragma once
#include <algorithm>
#include <array>
#include <cmath>
#include <deque>
#include <string>
#include <utility>
#include "simplex.hpp"

namespace vl {

struct T1DParams {  // simglucose vpatient_params.csv, adult#001
    double BW = 102.32, Gb = 138.56, Ib = 100.25, kabs = 0.08906, kmax = 0.046122, kmin = 0.0037927, b = 0.70391, d = 0.21057;
    double Vg = 1.9152, Vi = 0.054906, Vmx = 0.031319, Km0 = 253.52, k2 = 0.087114, k1 = 0.058138, p2u = 0.027802, m1 = 0.15446;
    double m2 = 0.225027424083, m4 = 0.090010969633, m30 = 0.23169, ki = 0.0046374, kp1 = 4.73140582528, kp2 = 0.00469, kp3 = 0.01208;
    double f = 0.9, ke1 = 0.0005, ke2 = 339, Fsnc = 1, Vm0 = 3.2667306607, kd = 0.0152, ksc = 0.0766, ka1 = 0.0019, ka2 = 0.0078;
    double u2ss = 1.2386244136;  // pmol/kg/min: the steady-state basal
    std::array<double, 13> x0{0, 0, 0, 265.370112, 162.457097269, 5.5043265, 0, 100.25, 100.25, 3.20762505142, 72.4341762342,
                              141.153779328, 265.370112};
    double basal() const { return u2ss * BW / 6000; }  // U/min
};

struct T1DPatient {
    T1DParams p;
    std::array<double, 13> x = T1DParams{}.x0;
    double meal_base = 0, meal_taken = 0;  // simglucose's last_Qsto and last_foodtaken (mg in the stomach, g eaten this meal)
    bool eating = false;
    double bg() const { return x[3] / p.Vg; }    // mg/dL
    double cgm() const { return x[12] / p.Vg; }  // mg/dL
    // Advance dt minutes at insulin U/min and carbohydrate g/min (Euler in 0.05-min steps).
    void step(double insulin, double cho, double dt) {
        insulin = std::isfinite(insulin) ? std::max(insulin, 0.0) : 0.0;
        cho = std::isfinite(cho) ? std::max(cho, 0.0) : 0.0;
        if (cho > 0 && !eating) { meal_base = x[0] + x[1]; meal_taken = 0; }
        eating = cho > 0;
        meal_taken += cho * dt;
        for (double s = 0; s < dt - 1e-9; s += 0.05) {
            const double h = std::min(0.05, dt - s);
            std::array<double, 13> dx{};
            const double dmg = cho * 1000, ins = insulin * 6000 / p.BW;
            const double qsto = x[0] + x[1], Dbar = meal_base + meal_taken * 1000;
            double kgut = p.kmax;
            if (Dbar > 0) {
                const double aa = 5 / (2 * Dbar * (1 - p.b)), cc = 5 / (2 * Dbar * p.d);
                kgut = p.kmin + (p.kmax - p.kmin) / 2 * (std::tanh(aa * (qsto - p.b * Dbar)) - std::tanh(cc * (qsto - p.d * Dbar)) + 2);
            }
            dx[0] = -p.kmax * x[0] + dmg;
            dx[1] = p.kmax * x[0] - x[1] * kgut;
            dx[2] = kgut * x[1] - p.kabs * x[2];
            const double Rat = p.f * p.kabs * x[2] / p.BW, EGPt = p.kp1 - p.kp2 * x[3] - p.kp3 * x[8];
            const double Et = x[3] > p.ke2 ? p.ke1 * (x[3] - p.ke2) : 0;
            dx[3] = std::max(EGPt, 0.0) + Rat - p.Fsnc - Et - p.k1 * x[3] + p.k2 * x[4];
            const double Uidt = (p.Vm0 + p.Vmx * x[6]) * x[4] / (p.Km0 + x[4]);
            dx[4] = -Uidt + p.k1 * x[3] - p.k2 * x[4];
            dx[5] = -(p.m2 + p.m4) * x[5] + p.m1 * x[9] + p.ka1 * x[10] + p.ka2 * x[11];
            const double It = x[5] / p.Vi;
            dx[6] = -p.p2u * x[6] + p.p2u * (It - p.Ib);
            dx[7] = -p.ki * (x[7] - It);
            dx[8] = -p.ki * (x[8] - x[7]);
            dx[9] = -(p.m1 + p.m30) * x[9] + p.m2 * x[5];
            dx[10] = ins - (p.ka1 + p.kd) * x[10];
            dx[11] = p.kd * x[10] - p.ka2 * x[11];
            dx[12] = -p.ksc * x[12] + p.ksc * x[3];
            for (int i = 0; i < 13; ++i) {
                if ((i == 3 || i == 4 || i == 5 || i == 9 || i == 10 || i == 11 || i == 12) && x[i] < 0) dx[i] = 0;  // as simglucose
                x[i] = std::max(i == 6 ? -1e9 : 0.0, x[i] + dx[i] * h);
            }
        }
    }
};

struct InsulinController {  // the teacher
    double target = 120, icr = 10;  // mg/dL; g of carbohydrate per U
    double basal = T1DParams{}.basal();
    double prev = NAN;
    // cgm mg/dL; meal: g of carbohydrate announced this cycle (0: none); returns U/min for the next minute
    double command(double cgm, double meal) {
        const double trend = std::isfinite(prev) ? cgm - prev : 0;  // mg/dL per min
        prev = cgm;
        double r = basal * std::clamp(1 + (cgm - target) / 60 + trend / 2, 0.0, 4.0);
        if (meal > 0) r += meal / icr;  // the meal bolus, given in this minute
        return r;
    }
};

struct InsulinFallback {
    double basal = T1DParams{}.basal();
    double command() const { return basal; }
};

struct PumpCommand {
    double basal = T1DParams{}.basal();  // U/min: the scheduled basal
    double rate = 0;                     // U/min: the last command received
    bool fresh = false;                  // a command arrived since the last step
    int stale = 0;                       // steps in a row without a fresh command
    void write(double r) { rate = r; fresh = true; }
    // One minute: the rate delivered (the fresh command, once; else the scheduled basal).
    double step() {
        const double d = fresh ? rate : basal;
        stale = fresh ? 0 : stale + 1;
        fresh = false;
        return d;
    }
    bool silence() const { return stale >= 3; }  // no fresh command for 3 steps
};

// The fraction of an insulin dose still on board `age` min after it was given: Loop's exponential insulin model
// (LoopKit ExponentialInsulinModel), for an action of td min whose activity peaks at tp min:
//   tau = tp (1 - tp/td) / (1 - 2 tp/td), a = 2 tau / td, S = 1 / (1 - a + (1 + a) e^(-td/tau)),
//   IOB(t) = 1 - S (1 - a) [(t^2 / (tau td (1 - a)) - t/tau - 1) e^(-t/tau) + 1]
// IOB(0) = 1 and IOB(td) = 0 (tests/insulin_checks.cpp asserts both); at td 360, tp 75: 78 % left after 60 min, 45 %
// after 120, 7 % after 240 (the one-compartment exponential with a 240-min action it replaces left 47 % after 60 min:
// stacked insulin was under-counted, AI-assisted clinical review, docs/clinical-review-devices.md).
inline double iob_fraction(double age, double td = 360, double tp = 75) {
    if (!(age > 0)) return 1;
    if (age >= td) return 0;
    const double tau = tp * (1 - tp / td) / (1 - 2 * tp / td), a = 2 * tau / td;
    const double S = 1 / (1 - a + (1 + a) * std::exp(-td / tau));
    return 1 - S * (1 - a) * ((age * age / (tau * td * (1 - a)) - age / tau - 1) * std::exp(-age / tau) + 1);
}

struct InsulinGuard : Simplex {
    InsulinGuard() {
        deadline_cycles = 3; rejoin_cycles = 30; lock_window = 600; cycle_s = 60;  // 1-min cycles: 3 min, 30 min, 10 h
        engaged = "insulin fallback engaged (scheduled basal): "; rejoined = "insulin AI rejoined"; locked_who = "insulin AI";
    }
    double basal = T1DParams{}.basal();  // U/min
    double max_basal_x = 4, max_bolus = 10, max_iob = 12;  // x basal; U; U (Loop-style limits for a 1.3 U/h, ICR 10 patient)
    double icr = 10;                                       // g/U: the patient's programmed carbohydrate ratio (the clinician's)
    // mg/dL per U: an insulin sensitivity factor estimated by the 1700 rule (1700 / total daily dose, about 34 for about
    // 50 U a day: simglucose's Quest.csv gives adult#001 a TDI of 50.4 U), rounded to 35. Not adult#001's own value:
    // Quest.csv lists its CF as 8.77. The larger ISF makes the insulin on board count for more in the prediction: it errs
    // towards suspending.
    double isf = 35;
    double suspend_below = 80, horizon = 30;               // mg/dL predicted; min ahead
    double resume_above = 95, min_suspend = 10;            // hysteresis: mg/dL predicted, min suspended at least
    double suspended_for = 0;
    double low_dose_bg = 90;
    int low_dose_cycles = 15, low_dose = 0;
    double dia = 360, peak = 75;                           // min: insulin action and its peak (Loop's model), for IOB
    std::deque<std::pair<double, double>> doses;           // (age min, U) of each minute's dose over the last dia min
    double iob = 0;                                        // U: sum of U x iob_fraction(age), as of the last bound()
    std::deque<double> cgm_hist;                           // the last 15 min
    bool suspended = false;
    std::string event2;                                    // suspend / resume transitions

    // U: what the scheduled basal alone keeps on board at steady state (a dose each minute for dia min), about 122 min
    // of basal at dia 360, peak 75
    double iob_basal() const {
        double f = 0;
        for (double age = 0; age < dia; age += 1) f += iob_fraction(age, dia, peak);
        return basal * f;
    }
    // Insulin on board known only as a total (a guardian restart persists the sum, not the history): taken as one dose
    // given now. A simplification that over-counts it (a dose given earlier has less left at every later minute): it errs
    // towards suspending. A total above the cap is taken as at the cap; one that is not a total at all (non-finite or
    // negative: a corrupted record) as at the cap too, the conservative choice: no room for a bolus until it decays.
    // Returns false for such a total (the caller logs it).
    bool seed_iob(double u) {
        const bool valid = std::isfinite(u) && u >= 0;
        u = valid ? std::min(u, max_iob) : max_iob;
        doses.clear();
        if (u > 0) doses.push_back({0, u});
        iob = u;
        return valid;
    }
    // CGM horizon min ahead: the trend of the last 15 min (least squares), minus what the insulin on board beyond the basal
    // will still do (IOB above the basal's own steady IOB x ISF), as Loop's prediction counts the insulin already given
    double predicted() const {
        const double excess = std::max(0.0, iob - iob_basal()) * isf;
        if (cgm_hist.size() < 3) return cgm_hist.empty() ? NAN : cgm_hist.back() - excess;
        const int n = int(cgm_hist.size());
        double sx = 0, sy = 0, sxx = 0, sxy = 0;
        for (int i = 0; i < n; ++i) { sx += i; sy += cgm_hist[i]; sxx += i * i; sxy += i * cgm_hist[i]; }
        const double slope = (n * sxy - sx * sy) / (n * sxx - sx * sx);
        return cgm_hist.back() + slope * horizon - excess;
    }
    // A lost CGM (non-finite) clears the history: no suspend decision, to suspend or to resume, is taken on stale data
    // (predicted() is NaN until it reads again, so a suspension stays as it was and none starts).
    void see(double cgm) {
        if (!std::isfinite(cgm)) { cgm_hist.clear(); return; }
        cgm_hist.push_back(cgm);
        if (cgm_hist.size() > 15) cgm_hist.pop_front();
    }
    // Judge the AI's command (U/min) once per minute.
    void judge(bool got, double r, double cgm) {
        std::string why;
        if (got) {
            if (!std::isfinite(r)) why = "non-finite command";
            else if (r < 0 || r > basal * max_basal_x + max_bolus) why = "command out of range";
            else if (!std::isfinite(cgm)) why = "CGM lost";  // dosing blind: the fallback's scheduled basal instead
            else {
                low_dose = std::isfinite(cgm) && cgm < low_dose_bg && r > basal * 1.01 ? low_dose + 1 : 0;
                if (low_dose >= low_dose_cycles) why = "implausible: dosing above basal while CGM < 90 for 15 min";
            }
        }
        step(got, why, low_dose == 0);
    }
    // The envelope on whatever drives the pump: suspend before low, max basal, a bolus only with a meal entered on the pump
    // and then at most its carbohydrate / ICR x 1.2 (the bolus calculator's check) and max_bolus, the IOB cap. dt minutes;
    // meal: g of carbohydrate entered this cycle.
    double bound(double r, double dt = 1, double meal = 0) {
        event2.clear();
        if (!std::isfinite(r)) r = 0;
        const double p = predicted();
        suspended_for = suspended ? suspended_for + dt : 0;
        const bool low = suspended ? !(std::isfinite(p) && p >= resume_above && suspended_for >= min_suspend)
                                   : std::isfinite(p) && p < suspend_below;
        if (low != suspended) {
            suspended = low;
            char e[120];
            std::snprintf(e, sizeof e, low ? "insulin suspended: CGM predicted %.0f mg/dL in 30 min" : "insulin resumed: CGM predicted %.0f mg/dL in 30 min", p);
            event2 = e;
        }
        if (suspended) r = 0;
        const double bolus_ok = std::isfinite(meal) && meal > 0 ? std::min(max_bolus, meal / icr * 1.2) : 0;  // U
        r = std::min(r, basal * max_basal_x + bolus_ok / dt);
        r = std::clamp(r, 0.0, std::max(0.0, (max_iob - iob) / dt));  // never past the IOB cap
        for (auto& d : doses) d.first += dt;                          // the history ages; past dia min nothing is left
        while (!doses.empty() && doses.front().first >= dia) doses.pop_front();
        if (r * dt > 0) doses.push_back({0, r * dt});
        iob = 0;
        for (const auto& d : doses) iob += d.second * iob_fraction(d.first, dia, peak);
        return r;
    }
};

}  // namespace vl
