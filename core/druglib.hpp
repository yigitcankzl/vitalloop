// VitalLoop drug library (clinical review M6): the one place that holds, per drug, the dose unit, the stated
// concentration and the soft and hard limits the guardians enforce. Plain C++17, no OS calls.
//
// How the limits act (the shape of a hospital smart-pump drug library):
//   at or below the soft limit   allowed;
//   above the soft limit         a medium-priority alarm; allowed only after a clinician confirms on the device console
//                                ("dose confirm nor|pca|midazolam", one dose each), never past the hard limit (propofol:
//                                the alarm only, no confirmation step);
//   above the hard limit         refused, also with a confirmation.
// For a minimum (a PCA lockout: shorter is riskier) "above" reads "below".
// Weight-based limits (per kg) are converted with the patient's admission weight (the weight entered with "new patient
// <kg>", else the bed's admission weight) and rounded down to a whole unit, so a converted limit is never above its
// per-kg figure. An unknown or implausible weight (outside 20-250 kg) uses the reference weight kRefKg.
//
// The numbers are ILLUSTRATIVE, not clinical advice and not taken from any one hospital's library:
//  - concentrations: standard adult concentrations of the kind national standardisation programmes publish (e.g. ASHP
//    Standardize 4 Safety); stated for the record only, the bench pumps are programmed in dose, not in mL/h;
//  - limits: round values in the ranges adult labels and order sets commonly use; the defaults are the bench's
//    standard settings, which the recorded runs used, and stay unchanged.
// Not modelled: care-area profiles (ICU, ward, theatre), bolus/loading doses of infusions, per-concentration entries.
#pragma once
#include <cmath>
#include <cstdio>
#include <string>

namespace vl {

// Plausible adult weight, kg (one place: the volume cap and the weight-based limits both use it).
inline bool plausible_kg(double kg) { return std::isfinite(kg) && kg >= 20 && kg <= 250; }
// Used for weight-based limits when the weight is unknown: 0.4 ug/kg/min x 75 kg = 30 ug/min, the flat norepinephrine
// ceiling the guardian had before the library.
constexpr double kRefKg = 75;

struct DrugLimit {
    const char* drug;           // as named on the console and in the log
    const char* param;          // what is limited
    const char* unit;           // per kg when per_kg
    const char* concentration;  // stated
    double dflt;                // the bench's standard setting (NaN: decided by a controller or the clinician's order)
    double soft, hard;          // for a minimum: soft >= hard
    bool per_kg, minimum;
};

//                                       drug              param        unit         concentration              default soft  hard  per_kg minimum
// Norepinephrine: the closed loop titrates up to the soft limit by itself (0.4 ug/kg/min: 30 ug/min for the bench's
// 77.2 kg patient and for an unknown weight, the ceiling of every recorded run); above it only with a confirmation;
// 1.0 ug/kg/min is the hard limit (doses around it are usually called refractory shock).
inline constexpr DrugLimit kNorepinephrine{"norepinephrine", "rate", "ug/kg/min", "4 mg in 250 mL (16 ug/mL)", NAN, 0.4, 1.0, true, false};
// Fentanyl PCA (patient-controlled analgesia, opioid-naive adult): demand dose and lockout in the ranges common adult PCA
// order sets give (demand 10-50 ug, lockout 5-10 min); the defaults are the bench's PCA program (core/bedside.hpp PcaGuard).
inline constexpr DrugLimit kFentanylBolus{"fentanyl-pca", "bolus", "ug", "1000 ug in 100 mL (10 ug/mL)", 25, 40, 50, false, false};
inline constexpr DrugLimit kFentanylLockout{"fentanyl-pca", "lockout", "min", "1000 ug in 100 mL (10 ug/mL)", 6, 5, 3, false, true};
inline constexpr DrugLimit kFentanylLimit4h{"fentanyl-pca", "limit", "ug per 4 h", "1000 ug in 100 mL (10 ug/mL)", 300, 400, 500, false, false};
// basal: 0.3 ug/min = 18 ug/h (the order); soft 30 ug/h, hard 48 ug/h. Many order sets give opioid-naive patients none.
inline constexpr DrugLimit kFentanylBasal{"fentanyl-pca", "basal", "ug/min", "1000 ug in 100 mL (10 ug/mL)", 0.3, 0.5, 0.8, false, false};
// Midazolam continuous infusion (ICU sedation), not weight-based as many libraries list it: the label's usual
// maintenance range is 0.02-0.1 mg/kg/h (about 1-7 mg/h); soft 7, hard 15 mg/h. The bench orders 2.4 (ICU) and 4.8 mg/h
// (ward).
inline constexpr DrugLimit kMidazolam{"midazolam", "infusion", "mg/h", "50 mg in 50 mL (1 mg/mL)", NAN, 7, 15, false, false};
// Propofol maintenance infusion (the operating room's anesthesia AI, core/anesthesia.hpp AnesGuard): soft 200 (the
// label's maintenance maximum: Diprivan prescribing information, 100-200 ug/kg/min; 150 alarmed in routine use), hard 250
// ug/kg/min. The rate is the AI's (or the fallback's): above the soft limit the guardian alarms, it never passes the hard
// limit; there is no confirmation step (the anesthetist is at the bedside).
inline constexpr DrugLimit kPropofol{"propofol", "infusion", "ug/kg/min", "10 mg/mL", NAN, 200, 250, true, false};

inline constexpr const DrugLimit* kDrugLibrary[] = {&kNorepinephrine, &kFentanylBolus, &kFentanylLockout, &kFentanylLimit4h,
                                                    &kFentanylBasal, &kMidazolam, &kPropofol};

// The limits in absolute units for this patient: per kg x weight (unknown: kRefKg), rounded down to a whole unit.
struct DoseLimits { double soft, hard; };
inline DoseLimits dose_limits(const DrugLimit& d, double kg = NAN) {
    if (!d.per_kg) return {d.soft, d.hard};
    const double w = plausible_kg(kg) ? kg : kRefKg;
    return {std::floor(d.soft * w + 1e-9), std::floor(d.hard * w + 1e-9)};  // 1e-9: a product a hair below a whole unit
}

enum class Dose { Ok, AboveSoft, AboveHard };  // for a minimum: below the soft / the hard limit
// A dose (or setting) against the library; a non-finite or negative value is refused.
inline Dose check_dose(const DrugLimit& d, double v, double kg = NAN) {
    if (!std::isfinite(v) || v < 0) return Dose::AboveHard;
    const DoseLimits l = dose_limits(d, kg);
    if (d.minimum) return v < l.hard ? Dose::AboveHard : v < l.soft ? Dose::AboveSoft : Dose::Ok;
    return v > l.hard ? Dose::AboveHard : v > l.soft ? Dose::AboveSoft : Dose::Ok;
}

// A new order for a continuous infusion against the library, the way a smart pump takes it (clinical review: a sedative
// beyond its soft limit must not stop the sedation): an order within the soft limit runs at once; above it the order
// waits for a clinician's confirmation (for that order: a higher one waits again) and above the hard limit it is refused,
// and meanwhile the pump keeps running the rate it ran before (the last accepted order, `running`), never stops it.
// A library hold therefore never stops a sedative; only the respiratory interlock (PcaGuard) may, and never on a
// ventilated patient. Rates in the library's unit; order <= 0 or non-finite: stopped.
struct InfusionStep { Dose dose; bool held; double run; };
inline InfusionStep program_infusion(const DrugLimit& d, double order, bool confirmed, double confirmed_v, double running, double kg = NAN) {
    if (!std::isfinite(order) || order <= 0) return {Dose::Ok, false, 0};
    const Dose dose = check_dose(d, order, kg);
    const bool held = dose == Dose::AboveHard || (dose == Dose::AboveSoft && !(confirmed && order <= confirmed_v + 1e-9));
    return {dose, held, held ? (std::isfinite(running) && running > 0 ? running : 0) : order};
}

// "12.5" / "30": a limit or dose as the log shows it.
inline std::string dose_str(double v) {
    char b[32];
    std::snprintf(b, sizeof b, "%g", v);
    return b;
}

}  // namespace vl
