// Feasibility probes: does Pulse model what the bedside-safety therapies need? Prints one line per simulated minute.
//   pulse_probe opioid    fentanyl infusion stepped up, then stopped with a naloxone bolus: respiration rate, SpO2, EtCO2
//   pulse_probe vent      intubated, volume control; ARDS, then FiO2 raised, then tidal volume raised: SpO2, plateau
//   pulse_probe combo     fentanyl bolus + infusion, then midazolam: hypoventilation, then naloxone
//   pulse_probe glucose   insulin infusion: blood glucose
// Run from Pulse's install/bin (Pulse loads its data relative to the working directory).
#include <cstdio>
#include <cstring>
#include <string>
#include "engine/PulseEngine.h"
#include "cdm/patient/actions/SEAcuteRespiratoryDistressSyndromeExacerbation.h"
#include "cdm/patient/actions/SEIntubation.h"
#include "cdm/patient/actions/SEAirwayObstruction.h"
#include "cdm/system/equipment/mechanical_ventilator/actions/SEMechanicalVentilatorLeak.h"
#include "cdm/patient/actions/SESubstanceBolus.h"
#include "cdm/patient/actions/SESubstanceInfusion.h"
#include "cdm/system/equipment/mechanical_ventilator/SEMechanicalVentilator.h"
#include "cdm/system/equipment/mechanical_ventilator/actions/SEMechanicalVentilatorVolumeControl.h"
#include "cdm/system/physiology/SEBloodChemistrySystem.h"
#include "cdm/system/physiology/SECardiovascularSystem.h"
#include "cdm/system/physiology/SERespiratorySystem.h"
#include "cdm/substance/SESubstance.h"
#include "cdm/substance/SESubstanceManager.h"
#include "cdm/properties/SEScalar0To1.h"
#include "cdm/properties/SEScalarFrequency.h"
#include "cdm/properties/SEScalarMass.h"
#include "cdm/properties/SEScalarMassPerVolume.h"
#include "cdm/properties/SEScalarPressure.h"
#include "cdm/properties/SEScalarTime.h"
#include "cdm/properties/SEScalarVolume.h"
#include "cdm/properties/SEScalarVolumePerTime.h"

static std::unique_ptr<PhysiologyEngine> pe;

static void infuse(const char* name, double ug_per_min) {
    SESubstanceInfusion inf(*pe->GetSubstanceManager().GetSubstance(name));
    inf.GetConcentration().SetValue(1000, MassPerVolumeUnit::ug_Per_mL);
    inf.GetRate().SetValue(ug_per_min / 1000, VolumePerTimeUnit::mL_Per_min);
    pe->ProcessAction(inf);
}
static void bolus(const char* name, double ug) {
    SESubstanceBolus b(*pe->GetSubstanceManager().GetSubstance(name));
    b.SetAdminRoute(eSubstanceAdministration_Route::Intravenous);
    b.GetConcentration().SetValue(1000, MassPerVolumeUnit::ug_Per_mL);
    b.GetDose().SetValue(ug / 1000, VolumeUnit::mL);
    pe->ProcessAction(b);
}
static void vc(double tv, double fio2) {
    SEMechanicalVentilatorVolumeControl v;
    v.SetConnection(eSwitch::On);
    v.SetMode(eMechanicalVentilator_VolumeControlMode::AssistedControl);
    v.SetInspirationWaveform(eDriverWaveform::Square);
    v.GetFlow().SetValue(60, VolumePerTimeUnit::L_Per_min);
    v.GetFractionInspiredOxygen().SetValue(fio2);
    v.GetInspiratoryPeriod().SetValue(1.0, TimeUnit::s);
    v.GetPositiveEndExpiratoryPressure().SetValue(5, PressureUnit::cmH2O);
    v.GetRespirationRate().SetValue(14, FrequencyUnit::Per_min);
    v.GetTidalVolume().SetValue(tv, VolumeUnit::mL);
    pe->ProcessAction(v);
}

int main(int argc, char** argv) {
    std::string mode = argc > 1 ? argv[1] : "opioid";
    pe = CreatePulseEngine();
    pe->GetLogger()->LogToConsole(false);
    if (!pe->SerializeFromFile("./states/StandardMale@0s.json")) return 1;
    auto* rs = pe->GetRespiratorySystem();
    auto* cv = pe->GetCardiovascularSystem();
    auto* bc = pe->GetBloodChemistrySystem();
    const SESubstance* glu = pe->GetSubstanceManager().GetSubstance("Glucose");
    int minutes = mode == "vent" ? 35 : mode == "combo" ? 50 : mode == "leak" ? 20 : mode == "apnea" ? 16 : 60;
    for (int m = 0; m <= minutes; ++m) {
        std::string ev;
        if (mode == "opioid") {
            if (m == 10) { infuse("Fentanyl", 2); ev = "fentanyl 2 ug/min"; }
            if (m == 25) { infuse("Fentanyl", 6); ev = "fentanyl 6 ug/min"; }
            if (m == 40) { infuse("Fentanyl", 0); bolus("Naloxone", 400); ev = "fentanyl off, naloxone 0.4 mg IV"; }
        } else if (mode == "combo") {  // opioid plus benzodiazepine, the dangerous combination
            if (m == 5) { bolus("Fentanyl", 250); infuse("Fentanyl", 4); ev = "fentanyl 250 ug IV + 4 ug/min"; }
            if (m == 15) { bolus("Midazolam", 5000); infuse("Midazolam", 80); ev = "midazolam 5 mg IV + 80 ug/min"; }
            if (m == 35) { infuse("Fentanyl", 0); infuse("Midazolam", 0); bolus("Naloxone", 400); ev = "both off, naloxone 0.4 mg IV"; }
        } else if (mode == "leak") {  // ventilated; a circuit leak, then it is fixed
            if (m == 1) { SEIntubation i; i.SetType(eIntubation_Type::Tracheal); pe->ProcessAction(i); vc(500, 0.4); ev = "intubated, VC-AC 500 mL"; }
            if (m == 6) { SEMechanicalVentilatorLeak l; l.GetSeverity().SetValue(0.6); pe->ProcessAction(l); ev = "leak 0.6"; }
            if (m == 14) { SEMechanicalVentilatorLeak l; l.GetSeverity().SetValue(0); pe->ProcessAction(l); ev = "leak fixed"; }
        } else if (mode == "apnea") {  // sedated, then the airway obstructs (snoring/obstructive apnea), then naloxone
            if (m == 3) { bolus("Fentanyl", 100); bolus("Midazolam", 3000); ev = "fentanyl 100 ug + midazolam 3 mg IV"; }
            if (m == 6) { SEAirwayObstruction a; a.GetSeverity().SetValue(argc > 2 ? std::atof(argv[2]) : 0.6); pe->ProcessAction(a); ev = "airway obstruction"; }
            if (m == 10) { SEAirwayObstruction a; a.GetSeverity().SetValue(0); pe->ProcessAction(a); bolus("Naloxone", 400); ev = "airway cleared, naloxone 0.4 mg"; }
        } else if (mode == "vent") {
            if (m == 1) { SEIntubation i; i.SetType(eIntubation_Type::Tracheal); pe->ProcessAction(i); vc(500, 0.21); ev = "intubated, VC-AC 500 mL FiO2 0.21"; }
            if (m == 5) { SEAcuteRespiratoryDistressSyndromeExacerbation a; a.GetSeverity(eLungCompartment::LeftLung).SetValue(0.6);
                          a.GetSeverity(eLungCompartment::RightLung).SetValue(0.6); pe->ProcessAction(a); ev = "ARDS 0.6"; }
            if (m == 15) { vc(500, 0.6); ev = "FiO2 0.6"; }
            if (m == 25) { vc(750, 0.6); ev = "tidal volume 750 mL"; }
        } else if (mode == "glucose") {
            if (m == 10) { infuse("Insulin", argc > 2 ? std::atof(argv[2]) : 5.8); ev = "insulin infusion (ug/min; 5.8 ~ 10 U/h)"; }
            if (m == 50) { infuse("Insulin", 0); ev = "insulin off"; }
        }
        bool vented = (mode == "vent" || mode == "leak") && m >= 1;
        double plateau = vented ? pe->GetMechanicalVentilator()->GetPlateauPressure(PressureUnit::cmH2O) : NAN;
        double vte = vented ? pe->GetMechanicalVentilator()->GetExpiratoryTidalVolume(VolumeUnit::mL) : NAN;
        std::printf("t=%2d min RR %5.1f SpO2 %5.1f EtCO2 %5.1f MAP %5.1f HR %5.1f glucose %6.1f mg/dL plateau %5.1f VTe %5.0f %s\n", m,
                    rs->GetRespirationRate(FrequencyUnit::Per_min), bc->GetOxygenSaturation() * 100,
                    rs->GetEndTidalCarbonDioxidePressure(PressureUnit::mmHg), cv->GetMeanArterialPressure(PressureUnit::mmHg),
                    cv->GetHeartRate(FrequencyUnit::Per_min), glu->GetBloodConcentration(MassPerVolumeUnit::mg_Per_dL), plateau, vte, ev.c_str());
        std::fflush(stdout);
        if (!pe->AdvanceModelTime(60, TimeUnit::s)) { std::puts("Pulse: irreversible state"); break; }
    }
}
