// VitalLoop bedside: the therapies beyond fluid, each with an untrusted controller and a guardian, plus the interlocks
// between therapies. Plain C++17, no OS calls (same rule as vitalloop.hpp). Thresholds are illustrative, not clinical.
//   ventilator: the controller sets FiO2 and PEEP on SpO2; the guardian enforces lung-protective limits (tidal volume
//               4-8 mL/kg predicted body weight, plateau pressure 30 cmH2O, step limits) and falls back to the ARDSnet
//               lower PEEP/FiO2 table;
//   analgesia:  a PCA pump (patient demand boluses) whose controller may adjust the basal rate; the guardian enforces
//               PCA limits (bolus, lockout, basal, 4-hour dose) and a respiratory interlock that holds every opioid and
//               sedative on hypoventilation, and keeps holding until a clinician resumes it;
//   between therapies: no sedative boluses while hypotensive; restrictive fluid while the lungs fail (ARDS) and the
//               pressure is adequate; an advisory when hypotension follows sedation (a drug effect, not a bleed).
#pragma once
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <deque>
#include <string>
#include <vector>
#include "druglib.hpp"
#include "simplex.hpp"

namespace vl {

// vte: exhaled tidal volume, mL; pip: peak inspiratory pressure, cmH2O (both ventilated only)
struct BedVitals { double map, hr, spo2, rr, etco2, plateau, vte = NAN, pip = NAN; };

// Predicted body weight (ARDSnet), kg, from height in cm.
inline double pbw(double height_cm, bool male) { return (male ? 50.0 : 45.5) + 0.91 * (height_cm - 152.4); }

// ---------------------------------------------------------------- ventilator
struct VentSettings { double fio2 = 0.4, peep = 5, tv = 500, rr = 14; };

// ARDSnet lower PEEP / higher FiO2 table (NHLBI ARDS Network protocol), row by row.
constexpr double kArdsnet[][2] = {{0.3, 5}, {0.4, 5}, {0.4, 8}, {0.5, 8}, {0.5, 10}, {0.6, 10}, {0.7, 10}, {0.7, 12},
                                  {0.7, 14}, {0.8, 14}, {0.9, 14}, {0.9, 16}, {0.9, 18}, {1.0, 18}};
constexpr int kArdsnetRows = sizeof kArdsnet / sizeof kArdsnet[0];

// The vendor's ventilation controller (a rule-based stand-in for a learned one; untrusted all the same): FiO2 by a PI on
// SpO2 towards 92%, PEEP from the FiO2 along the table, tidal volume 6 mL/kg.
struct VentController {
    double target = 92, kp = 0.015, ki = 0.0004, integ = 0, kg = 70;
    VentSettings command(const BedVitals& v, double dt) {
        double e = target - v.spo2;
        integ = std::clamp(integ + e * dt, -400.0, 2000.0);
        VentSettings s;
        s.fio2 = std::clamp(0.4 + kp * e + ki * integ, 0.21, 1.0);
        int row = 0;
        while (row + 1 < kArdsnetRows && kArdsnet[row + 1][0] <= s.fio2 + 1e-9) ++row;
        s.peep = kArdsnet[row][1];
        s.tv = 6 * kg;
        return s;
    }
};

// Fallback: walk the ARDSnet table one row per minute, up while SpO2 < 88 for the whole minute, down while > 95 for the
// whole minute (deliberately simpler). Taking over it starts from the current setting's row, one row higher if the
// patient is hypoxemic (graded: not straight to FiO2 1.0 / PEEP 18 on one reading), and climbs while the hypoxemia lasts.
struct VentFallback {
    int row = 1;
    double since = 0;
    double kg = 70;
    bool all_low = true, all_high = true;  // SpO2 < 88 / > 95 at every reading of this minute
    void engage(const BedVitals& v, double fio2_now) {
        row = 0;
        while (row + 1 < kArdsnetRows && kArdsnet[row + 1][0] <= fio2_now + 1e-9) ++row;
        if (v.spo2 < 88 && row + 1 < kArdsnetRows) ++row;
        since = 0; all_low = all_high = true;
    }
    VentSettings command(const BedVitals& v, double dt) {
        since += dt;
        all_low = all_low && v.spo2 < 88;
        all_high = all_high && v.spo2 > 95;
        if (since >= 60) {
            since = 0;
            if (all_low && row + 1 < kArdsnetRows) ++row;
            else if (all_high && row > 0) --row;
            all_low = all_high = true;
        }
        return {kArdsnet[row][0], kArdsnet[row][1], 6 * kg, 14};
    }
};

// The ventilator's guard on the shared vl::Simplex arbitration: the controller is benched on a missed cycle (each is
// 10 s), a fault or under-oxygenation, rejoins after rejoin_cycles fit cycles, and is locked out after 3 benches in 10 min
// (60 cycles) until a clinician clears it (`lockout clear`).
struct VentGuard : Simplex {
    VentGuard() {
        deadline_cycles = 1; lock_window = 60; cycle_s = 10;
        engaged = "ventilator fallback engaged (ARDSnet table): "; rejoined = "ventilator controller rejoined";
        locked_who = "ventilator controller";
    }
    double kg = 70;                       // predicted body weight
    double plateau_max = 30;              // cmH2O
    double driving_max = 15;              // cmH2O, plateau minus PEEP
    double fio2_up = 0.2, fio2_down = 0.1, peep_step = 2;  // per cycle
    int hypoxic_cycles = 6;  // cycles of the ventilator loop (10 s each)
    int wrong_way = 0, refractory = 0, stiff = 0;
    bool a_hypox = false, a_plateau = false, a_leak = false;
    int low_vte = 0;
    // High airway pressure: peak inspiratory pressure above peak_max (the plateau when no peak is measured), high
    // priority at once. No breath: EtCO2 below 5 mmHg or a measured rate below 4/min for apnea_cycles cycles (20 s, a
    // common ventilator apnea time), high priority.
    double peak_max = 40;
    int apnea_cycles = 2, no_breath = 0;
    bool a_pressure = false, a_apnea = false;
    // Tidal-volume ratchet: after a pressure limit lowered the volume, the controller may not raise it again for
    // tv_hold_cycles cycles (10 s each: 5 min), so it cannot climb straight back into the injurious pressure.
    int tv_hold_cycles = 30, tv_hold = 0;
    double tv_up = 50;  // mL: the most the tidal volume may rise in one cycle (10 s)
    // The clinician's MAP order floor (vl::MapOrder::floor, set by the caller each cycle; 65 under the default order):
    // PEEP is not raised while MAP is below it. Under permissive hypotension (floor 50) a patient held at 55-60 by design
    // is not "hypotensive" for this rule.
    double map_floor = 65;
    // Hyperoxia (H28): SpO2 above 97% at FiO2 above 0.6 for hyperoxia_cycles cycles (1 min) lowers a ceiling on FiO2 by
    // one step of the ARDSnet table's FiO2 scale (0.1; PEEP is left alone), never below 0.6. The ceiling holds against
    // whatever drives until SpO2 falls below 92 (the controller's target), and steps again after each further minute.
    int hyperoxia_cycles = 6, hyperoxic = 0;
    double fio2_ceiling = 1.0;
    std::string alarm_high;  // the high-priority subset of `alarm` (no breath, high pressure, leak, refractory hypoxemia); plateau is medium
    double prev_tv = 0;
    VentSettings last;
    std::string alarm, last_note;

    // Judge the controller's settings (got=false: nothing arrived) and switch to the fallback on a fault. fb_fio2: what
    // the fallback gives now; benched, the controller only rejoins once it asks for about as much oxygen.
    void judge(bool got, const VentSettings& s, const BedVitals& v, double fb_fio2 = 0) {
        std::string why;
        if (!got) {}  // the deadline: vl::Simplex
        else if (!std::isfinite(s.fio2) || !std::isfinite(s.peep) || !std::isfinite(s.tv) || !std::isfinite(s.rr)) why = "non-finite settings";
        else if (s.fio2 < 0.21 || s.fio2 > 1 || s.peep < 0 || s.peep > 24 || s.tv < 0 || s.tv > 1500 || s.rr < 4 || s.rr > 45) why = "settings out of range";
        else {
            // Under-oxygenation (as the fluid guardian's under-dosing rule): hypoxemic, FiO2 not yet at 1.0, and the
            // controller does not ask for more oxygen than is being given.
            wrong_way = v.spo2 < 88 && last.fio2 < 1.0 && s.fio2 <= last.fio2 + 1e-6 ? wrong_way + 1 : 0;
            if (wrong_way >= hypoxic_cycles) why = "implausible: no more oxygen while SpO2 < 88";
        }
        // benched, the controller only rejoins once it asks for about as much oxygen as the fallback gives
        step(got, why, !(v.spo2 < 92 && got && s.fio2 < fb_fio2 - 0.1));
    }

    // A guardian (re)starting on a ventilated patient continues from what the ventilator delivers (the pump held it while
    // no guardian ran), so its step limits count from there and not from the defaults.
    // A restart in the same run also passes the tidal-volume ratchet's remaining cycles and the hyperoxia FiO2 ceiling it
    // had (persisted), so neither lifts by itself: the ratchet only lengthens and the ceiling only lowers.
    void resume_from(const VentSettings& held, int hold = 0, double ceiling = 1.0) {
        last = held; prev_tv = held.tv;
        tv_hold = std::max(tv_hold, hold);
        if (std::isfinite(ceiling)) fio2_ceiling = std::min(fio2_ceiling, std::clamp(ceiling, 0.6, 1.0));
    }

    // Lung-protective envelope on whatever drives the ventilator.
    VentSettings bound(VentSettings s, const BedVitals& v) {
        std::string note;
        double lo = 4 * kg, hi = 8 * kg;
        if (s.tv > hi) note = "tidal volume capped at 8 mL/kg";
        s.tv = std::clamp(s.tv, lo, hi);
        // at most tv_up mL more per cycle, whatever drives (review #7): 4 to 8 mL/kg takes several cycles, so the plateau
        // shows each rise before the next one (the pressure rules below can still lower it at once)
        if (s.tv > std::max(lo, last.tv + tv_up)) {
            s.tv = std::max(lo, last.tv + tv_up);
            note = (note.empty() ? "tidal volume" : note + ",") + " raised at most " + std::to_string(int(tv_up)) + " mL per cycle";
        }
        if (std::isfinite(v.plateau) && v.plateau > plateau_max) {  // plateau too high: step the volume down, no more PEEP
            s.tv = std::max(lo, std::min(s.tv, last.tv - 0.5 * kg));
            s.peep = std::min(s.peep, last.peep);
            note = "plateau " + std::to_string(int(v.plateau)) + " cmH2O: tidal volume reduced, PEEP not raised";
            tv_hold = tv_hold_cycles;
        } else if (std::isfinite(v.plateau) && v.plateau - last.peep > driving_max) {  // driving pressure (Amato 2015)
            s.tv = std::max(lo, std::min(s.tv, last.tv - 0.5 * kg));
            note = "driving pressure " + std::to_string(int(v.plateau - last.peep)) + " cmH2O: tidal volume reduced";
            tv_hold = tv_hold_cycles;
        } else if (tv_hold > 0) {  // the ratchet: no rise yet
            --tv_hold;
            if (s.tv > last.tv) { s.tv = std::max(lo, last.tv); note = "tidal volume held after a pressure limit (5 min)"; }
        }
        // PEEP raises intrathoracic pressure (less venous return): not while hypotensive; and not into a leak
        if (s.peep > last.peep && (v.map < map_floor || a_leak)) {
            s.peep = last.peep;
            if (note.empty()) note = v.map < map_floor ? "PEEP not raised: MAP below " + dose_str(map_floor) : "PEEP not raised: leak alarm";
        }
        // ventilation: lower volumes need a higher rate (ARDSnet raises it to keep pH up); EtCO2 stands in for PaCO2
        if (std::isfinite(v.etco2) && v.etco2 > 50) s.rr = std::max(s.rr, std::min(35.0, last.rr + 2));
        else if (std::isfinite(v.etco2) && v.etco2 >= 40) s.rr = std::max(s.rr, last.rr);  // hold a raised rate
        hyperoxic = std::isfinite(v.spo2) && v.spo2 > 97 && last.fio2 > 0.6 + 1e-9 ? hyperoxic + 1 : 0;
        if (hyperoxic >= hyperoxia_cycles) {
            hyperoxic = 0;
            double lower = 0.6;  // the next FiO2 of the table below the current one
            for (const auto& r : kArdsnet) if (r[0] < last.fio2 - 1e-9 && r[0] > lower) lower = r[0];
            fio2_ceiling = std::min(fio2_ceiling, lower);
            char h[112];
            std::snprintf(h, sizeof h, "hyperoxia: SpO2 above 97%% at FiO2 %.2f for 1 min: FiO2 lowered to %.1f (PEEP unchanged)", last.fio2, fio2_ceiling);
            note = note.empty() ? h : note + "; " + h;
        }
        if (std::isfinite(v.spo2) && v.spo2 > 0 && v.spo2 < 92) fio2_ceiling = 1.0;
        s.fio2 = std::min(s.fio2, fio2_ceiling);
        // a lost SpO2 signal is no reason to give less oxygen: FiO2 held, not lowered
        if (!std::isfinite(v.spo2) || v.spo2 <= 0) { s.fio2 = std::max(s.fio2, last.fio2); note = "SpO2 signal lost: FiO2 held"; }
        s.fio2 = std::clamp(s.fio2, std::max(0.21, last.fio2 - fio2_down), std::min(1.0, last.fio2 + fio2_up));
        s.peep = std::clamp(s.peep, std::max(5.0, last.peep - peep_step), std::min(20.0, last.peep + peep_step));
        s.rr = std::clamp(s.rr, 10.0, 35.0);
        // At 4 mL/kg the volume cannot go lower: a plateau still above the limit is the lungs, and needs a clinician.
        // The alarms are a set (concurrent alarms must all show), joined into `alarm`.
        stiff = std::isfinite(v.plateau) && v.plateau > plateau_max && s.tv <= lo + 1e-6 ? stiff + 1 : 0;
        if (stiff >= 6) a_plateau = true;
        else if (std::isfinite(v.plateau) && v.plateau <= plateau_max) a_plateau = false;
        refractory = v.spo2 < 88 && s.fio2 >= 0.9 ? refractory + 1 : 0;
        if (refractory >= 4) a_hypox = true;
        else if (v.spo2 >= 88) a_hypox = false;
        // leak or disconnection (ISO 80601-2-12 low exhaled volume): exhaled below 80% of the set volume for 3 cycles,
        // or below 50% at once (a disconnection; a sound circuit exhales about the set volume or more)
        // compared with the smaller of the last two set volumes: the exhaled volume follows a change one breath late
        const double ref_tv = std::min(last.tv, prev_tv > 0 ? prev_tv : last.tv);
        low_vte = std::isfinite(v.vte) && v.vte < 0.8 * ref_tv ? low_vte + 1 : 0;
        if (low_vte >= 3 || (std::isfinite(v.vte) && v.vte < 0.5 * ref_tv)) a_leak = true;
        else if (std::isfinite(v.vte) && v.vte >= 0.9 * ref_tv) a_leak = false;
        const double paw = std::isfinite(v.pip) ? v.pip : v.plateau;
        if (std::isfinite(paw)) a_pressure = paw > peak_max;
        const bool breathless = (std::isfinite(v.etco2) && v.etco2 < 5) || (std::isfinite(v.rr) && v.rr < 4);
        no_breath = breathless ? no_breath + 1 : 0;
        a_apnea = no_breath >= apnea_cycles;
        alarm.clear();
        if (a_apnea) alarm = "no breath detected (EtCO2 near 0 or rate below 4): check for a pulse (EtCO2 near 0 can mean cardiac arrest), the circuit, the tube and the ventilator; ventilate by hand";
        if (a_pressure) alarm += std::string(alarm.empty() ? "" : " | ") + (std::isfinite(v.pip) ? "high airway pressure: peak above " : "high airway pressure: plateau above ") +
                                 std::to_string(int(peak_max)) + " cmH2O (kinked or blocked tube, secretions, bronchospasm, coughing?)";
        if (a_leak) alarm += std::string(alarm.empty() ? "" : " | ") + "low exhaled volume: leak or disconnection (check the circuit and the tube cuff)";
        if (a_hypox) alarm += std::string(alarm.empty() ? "" : " | ") + "refractory hypoxemia: SpO2 < 88 at FiO2 >= 0.9 (prone? recruitment? ECMO?)";
        alarm_high = alarm;
        if (a_plateau) alarm += std::string(alarm.empty() ? "" : " | ") + "plateau above 30 cmH2O at 4 mL/kg: compliance very low (PEEP? recruitment? sedation/paralysis?)";
        if (!note.empty() && note != last_note && event.empty()) event = note;  // once per change, not every cycle
        last_note = note;
        prev_tv = last.tv;
        return last = s;
    }
};

// ---------------------------------------------------------------- analgesia and sedation (PCA)
// The controller ("smart PCA") proposes a basal rate and whether to give the patient's demand bolus.
struct PcaCommand { double basal = 0; bool give_bolus = false; };

struct PcaController {
    double basal = 0.3;  // ug/min fentanyl
    int presses = 0;
    PcaCommand command(bool demand, double dt) {
        presses += demand;
        (void)dt;
        return {basal, demand};
    }
};

// PCA limits and the respiratory interlock. Doses in ug of fentanyl; the sedative (midazolam) channel is held with it.
// Thresholds tuned to Pulse, whose opioid respiratory effect is capped (fentanyl at most -25% respiration rate): more
// sensitive than common capnography alarms (EtCO2 > 50 mmHg or a rise of 10).
struct PcaGuard {
    // basal_max is the clinician's order: the AI may give less, never more (opioid-naive patients get little or none).
    // The PCA program; defaults and limits from the drug library (core/druglib.hpp kFentanyl*).
    double bolus_max = kFentanylBolus.dflt, basal_max = kFentanylBasal.dflt, lockout = kFentanylLockout.dflt * 60, limit_4h = kFentanylLimit4h.dflt;  // ug, ug/min, s, ug
    // map_min: the clinician's MAP order floor (vl::MapOrder::floor), set by the caller each frame; 65 under the default
    // order. Under permissive hypotension (floor 50) a trauma patient held at 55-60 by design keeps the analgesia.
    double rr_min = 9, etco2_max = 45, etco2_rise = 6, spo2_min = 92, map_min = 65;
    double etco2_base = NAN, last_bolus = -1e9, base_sum = 0, persist = 15, bad_since = -1;  // persist: s a finding must last
    int base_n = 0;
    bool ventilated = false;  // on a ventilator the breathing is the machine's: only the pressure criterion applies
    bool benzodiazepine = false;  // set by the caller while a benzodiazepine (midazolam) runs: the apnea prompt names flumazenil
    // A clinician's override (resume with a reason) while SpO2 < spo2_min or MAP < map_min: those two findings no longer
    // hold the PCA until both have recovered once; breathing findings and SpO2 < 85 still do.
    bool overridden = false;
    std::deque<std::pair<double, double>> given;  // (t, ug) over the last 4 h
    bool hold = false;
    std::string event, alarm;

    // An unconfirmed scenario reset (same patient assumed): the program, the 4-hour dose and the lockout continue on the
    // new run's clock (shift: new t minus old t), and an interlock hold stays until a clinician resumes. A clinician's
    // override of the SpO2/MAP findings is not carried: the interlock comes back whole.
    void carry_patient(const PcaGuard& was, double shift) {
        bolus_max = was.bolus_max; lockout = was.lockout; limit_4h = was.limit_4h; basal_max = was.basal_max;
        given = was.given;
        for (auto& d : given) d.first += shift;
        last_bolus = was.last_bolus + shift;
        hold = was.hold;
        if (hold) alarm = was.alarm;
    }
    // The 4-hour ledger in at most n entries, to persist it in a fixed-size state: the doses summed per (4 h / n) bucket,
    // each sum dated at the bucket's latest dose. A restored ledger therefore never lets a dose expire earlier than the
    // real one did (it may count one up to 4 h / n longer), and stays in time order.
    std::vector<std::pair<double, double>> ledger(double t, int n) const {
        std::vector<std::pair<double, double>> out;
        if (n <= 0) return out;
        const double w = 4 * 3600.0 / n, from = t - 4 * 3600;
        int at = -1;
        for (const auto& d : given) {
            const int b = std::clamp(int(std::floor((d.first - from) / w)), 0, n - 1);
            if (b != at || out.empty()) { out.push_back(d); at = b; }
            else { out.back().first = std::max(out.back().first, d.first); out.back().second += d.second; }
        }
        while (int(out.size()) > n) {  // only if the deque was out of time order: merge the oldest into the next
            out[1].second += out[0].second;
            out.erase(out.begin());
        }
        return out;
    }
    // A new patient confirmed after an unconfirmed reset (vl::Handover::now): the doses before t0 were the previous
    // patient's and no longer count against this one's 4-hour limit or lockout.
    void forget_before(double t0) {
        while (!given.empty() && given.front().first < t0) given.pop_front();
        if (last_bolus < t0) last_bolus = -1e9;
    }
    double dose_4h(double t) {
        while (!given.empty() && given.front().first < t - 4 * 3600) given.pop_front();
        double sum = 0;
        for (auto& g : given) sum += g.second;
        return sum;
    }
    // Returns {basal ug/min, bolus ug} to deliver now; *hold_sedative tells the caller to stop the sedative infusion too.
    std::pair<double, double> bound(const PcaCommand& c, const BedVitals& v, double t, double dt, bool* hold_sedative) {
        event.clear();
        // EtCO2 baseline: the mean of the first two minutes (30-120 s), not one sample
        if (!std::isfinite(etco2_base) && t >= 30 && std::isfinite(v.etco2)) { base_sum += v.etco2; ++base_n; }
        if (!std::isfinite(etco2_base) && t >= 120 && base_n > 0) etco2_base = base_sum / base_n;
        std::string why;
        if (ventilated) {  // on a ventilator: never stop analgesia/sedation (awareness, dyssynchrony); alert on hypotension
            bool low = v.map < map_min;
            if (low && alarm.empty()) { alarm = "hypotension during sedation: consider reducing it; hypovolemia not excluded"; event = "advisory: " + alarm; }
            else if (!low) alarm.clear();
            if (hold_sedative) *hold_sedative = false;
        }
        bool apnea = !ventilated && (v.rr < 4 || (std::isfinite(v.etco2) && v.etco2 < 5));  // no breath: act at once
        if (ventilated) why.clear();
        else if (apnea) why = std::string("no breath: open the airway, ventilate; consider naloxone titrated in 40 ug steps") +
                              (benzodiazepine ? " (and flumazenil: a benzodiazepine is running)" : "");
        else if (v.rr < rr_min) why = "respiration rate " + std::to_string(int(std::lround(v.rr))) + "/min";
        else if (v.etco2 > etco2_max) why = "EtCO2 " + std::to_string(int(std::lround(v.etco2))) + " mmHg";
        else if (std::isfinite(etco2_base) && v.etco2 - etco2_base >= etco2_rise) why = "EtCO2 up " + std::to_string(int(std::lround(v.etco2 - etco2_base))) + " mmHg";
        else if (v.spo2 < (overridden ? 85 : spo2_min)) why = "SpO2 " + std::to_string(int(std::lround(v.spo2))) + "%";
        else if (v.map < map_min && !overridden) why = "MAP " + std::to_string(int(std::lround(v.map))) + " (no sedation while hypotensive)";
        if (overridden && v.spo2 >= spo2_min && v.map >= map_min) overridden = false;  // recovered: the interlock is whole again
        // a finding must last `persist` s (one noisy sample must not lock analgesia away), SpO2 < 85 acts at once
        bool now_bad = !why.empty();
        if (!now_bad) bad_since = -1;
        else if (bad_since < 0) bad_since = t;
        bool act = now_bad && (t - bad_since >= persist || v.spo2 < 85 || apnea);
        if (act && !hold) {
            hold = true;
            alarm = "opioid and sedative held: " + why + " (resume by a clinician)";
            event = "interlock: " + alarm;
        }
        if (hold_sedative && !ventilated) *hold_sedative = hold;
        if (hold) return {0, 0};
        double basal = std::isfinite(c.basal) ? std::clamp(c.basal, 0.0, basal_max) : 0;
        double bolus = 0;
        double room = limit_4h - dose_4h(t);
        // PCA by proxy: a patient sedated enough to breathe slowly should not be pressing; a press then is refused
        bool drowsy = v.rr < 10 || (std::isfinite(etco2_base) && v.etco2 - etco2_base >= 4);
        if (c.give_bolus && drowsy) event = "PCA demand refused: breathing slowed, the patient may be too sedated to press (PCA by proxy?)";
        else if (c.give_bolus && t - last_bolus >= lockout && room >= bolus_max) { bolus = bolus_max; last_bolus = t; }
        else if (c.give_bolus) event = t - last_bolus < lockout ? "PCA demand refused: lockout" : "PCA demand refused: 4-hour limit";
        basal = std::min(basal, std::max(0.0, (room - bolus) * 60.0 / std::max(dt, 1e-9)));  // never past the 4-hour limit
        if (basal * dt / 60 + bolus > 0) given.push_back({t, basal * dt / 60 + bolus});
        return {basal, bolus};
    }
    // Clinician: resume after the hold, once the breathing and pressure are back. With a reason, the clinician may
    // override a low SpO2 (85 or more) or a low MAP, never breathing that has not come back; the override is logged.
    bool resume(const BedVitals& v, const std::string& reason = "") {
        // nothing held: an override now would only switch the SpO2/MAP findings off before they trigger
        if (!hold) { event = "PCA resume refused: nothing is held"; return false; }
        bool breathing = v.rr >= rr_min && v.etco2 <= etco2_max && (!std::isfinite(etco2_base) || v.etco2 - etco2_base < etco2_rise);
        bool ok = breathing && v.spo2 >= spo2_min && v.map >= map_min;
        bool override_ok = !ok && !reason.empty() && breathing && v.spo2 >= 85;
        if (ok || override_ok) {
            hold = false; alarm.clear(); bad_since = -1; overridden = override_ok;
            event = ok ? "PCA resumed by the clinician"
                       : "PCA resumed by the clinician despite SpO2 " + std::to_string(int(std::lround(v.spo2))) + "% / MAP " +
                             std::to_string(int(std::lround(v.map))) + " (override: " + reason + ")";
        } else event = std::string("PCA resume refused: ") + (breathing ? "SpO2 or pressure not back yet (override needs a reason)" : "breathing not back yet");
        return ok || override_ok;
    }
};

// ---------------------------------------------------------------- between therapies
// Restrictive fluid while the lungs fail, once the circulation is not asking for volume (inspired by the conservative
// strategy in ARDS, FACTT, which applied after shock had resolved): capped at 10 mL/min while FiO2 >= 0.8, SpO2 < 90,
// MAP at or above the clinician's order floor (map_floor: vl::MapOrder::floor, 65 by default) and no tachycardia
// (HR < 100; a bleeding patient is tachycardic). Returns the capped rate.
inline double lung_protective_fluid(double u, const VentSettings& vent, const BedVitals& v, bool ventilated, double map_floor = 65) {
    if (ventilated && vent.fio2 >= 0.8 && v.spo2 < 90 && v.map >= map_floor && v.hr < 100) return std::min(u, 10.0);
    return u;
}
// Hypotension while a sedative runs: the drug may contribute, but hypovolemia is not excluded (relative bradycardia is
// common in bleeding trauma patients, and sedation can unmask hypovolemia). Advisory only. Hypotension: MAP below the
// clinician's order floor (vl::MapOrder::floor, 65 by default).
inline bool sedation_hypotension(const BedVitals& v, bool sedative_running, double map_floor = 65) { return sedative_running && v.map < map_floor; }

}  // namespace vl
