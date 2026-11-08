// Pulse Physiology Engine behind the same interface as vl::Patient.
// The wound argument is a Pulse hemorrhage severity (0..1); Pulse makes the bleed pressure-dependent.
// Pulse loads its data relative to the working directory, so run from Pulse's install/bin.
#pragma once
#include <cstdlib>
#include <memory>
#include <stdexcept>
#include <string>

#include "engine/PulseEngine.h"
#include "cdm/engine/SEPatientActionCollection.h"
#include "cdm/patient/actions/SEHemorrhage.h"
#include "cdm/patient/actions/SESubstanceCompoundInfusion.h"
#include "cdm/patient/actions/SETensionPneumothorax.h"
#include "cdm/patient/actions/SENeedleDecompression.h"
#include "cdm/patient/actions/SESubstanceInfusion.h"
#include "cdm/properties/SEScalarMassPerVolume.h"
#include "cdm/substance/SESubstance.h"
#include "cdm/properties/SEScalar0To1.h"
#include "cdm/properties/SEScalarFrequency.h"
#include "cdm/properties/SEScalarMass.h"
#include "cdm/properties/SEScalarPressure.h"
#include "cdm/properties/SEScalarTime.h"
#include "cdm/properties/SEScalarVolume.h"
#include "cdm/properties/SEScalarVolumePerTime.h"
#include "cdm/substance/SESubstanceCompound.h"
#include "cdm/substance/SESubstanceManager.h"
#include "cdm/system/physiology/SEBloodChemistrySystem.h"
#include "cdm/system/physiology/SECardiovascularSystem.h"
#include "../core/vitalloop.hpp"

namespace vl {

struct PulsePatient {
    std::unique_ptr<PhysiologyEngine> pe;
    SEHemorrhage hem;
    std::unique_ptr<SESubstanceCompoundInfusion> iv;
    double map = 0, hr = 0, spo2 = 0, hbc = 0, vol = 0, v0 = 0, bleeding = 0, lost = 0;
    bool alive = true;
    double wound_set = 0, rate_set = 0, pending = 0;

    // VL_STATE picks another saved Pulse patient (states/*.json) for the default constructor.
    static std::string default_state() { return std::getenv("VL_STATE") ? std::getenv("VL_STATE") : "./states/StandardMale@0s.json"; }
    explicit PulsePatient(const std::string& state = default_state()) {
        pe = CreatePulseEngine();
        pe->GetLogger()->LogToConsole(false);
        if (!pe->SerializeFromFile(state)) throw std::runtime_error("cannot load Pulse state " + state);
        hem.SetCompartment(eHemorrhage_Compartment::RightLeg);
        // Damage-control resuscitation gives blood, not crystalloid, to a bleeding patient. VL_FLUID picks another
        // Pulse compound (Saline, Ringers, PackedRBC, PlasmaLyte) for comparison.
        const char* fluid = std::getenv("VL_FLUID") ? std::getenv("VL_FLUID") : "Blood";
        const SESubstanceCompound* c = pe->GetSubstanceManager().GetCompound(fluid);
        if (!c) throw std::runtime_error(std::string("unknown Pulse compound ") + fluid);
        iv = std::make_unique<SESubstanceCompoundInfusion>(*c);
        iv->GetBagVolume().SetValue(100000, VolumeUnit::mL);  // ponytail: effectively endless bag
        read();
        v0 = vol;
    }
    PulsePatient(PulsePatient&&) = default;
    PulsePatient& operator=(PulsePatient&&) = default;

    double volume() const { return vol; }
    double ratio() const { return vol / v0; }
    double hb() const { return hbc; }
    Vitals vitals() const { return {map, hr, spo2, hbc}; }

    void read() {
        auto* cv = pe->GetCardiovascularSystem();
        auto* bc = pe->GetBloodChemistrySystem();
        map = cv->GetMeanArterialPressure(PressureUnit::mmHg);
        hr = cv->GetHeartRate(FrequencyUnit::Per_min);
        vol = cv->GetBloodVolume(VolumeUnit::mL);
        bleeding = cv->GetTotalHemorrhageRate(VolumePerTimeUnit::mL_Per_min);
        lost = cv->GetTotalHemorrhagedVolume(VolumeUnit::mL);
        spo2 = bc->GetOxygenSaturation() * 100;
        hbc = bc->GetHemoglobinContent(MassUnit::g) / (vol / 100.0);  // g/dL
    }

    // Obstructive shock that fluid cannot fix (a "foreseeable clinical disturbance" for a fluid controller):
    // a closed left tension pneumothorax, relieved only by needle decompression.
    void pneumothorax(double severity) {
        SETensionPneumothorax tp;
        tp.SetType(eGate::Closed);
        tp.SetSide(eSide::Left);
        tp.GetSeverity().SetValue(severity);
        pe->ProcessAction(tp);
    }
    // Drug infusion in ug/min (Pulse substance name, e.g. "Norepinephrine", "Propofol"); 0 stops it.
    void drug(const std::string& name, double ug_per_min) {
        const SESubstance* sub = pe->GetSubstanceManager().GetSubstance(name);
        if (!sub) throw std::runtime_error("unknown Pulse substance " + name);
        SESubstanceInfusion inf(*sub);
        inf.GetConcentration().SetValue(1000, MassPerVolumeUnit::ug_Per_mL);  // 1 mg/mL
        inf.GetRate().SetValue(ug_per_min / 1000, VolumePerTimeUnit::mL_Per_min);
        pe->ProcessAction(inf);
    }
    bool save(const std::string& path) { return pe->SerializeToFile(path); }
    void decompress() {
        SENeedleDecompression nd;
        nd.SetState(eSwitch::On);
        nd.SetSide(eSide::Left);
        pe->ProcessAction(nd);
    }

    // Same call pattern as vl::Patient; Pulse is advanced once per accumulated second.
    void step(double dt, double wound, double infusion) {
        if (!alive) return;
        if (wound != wound_set) { hem.GetSeverity().SetValue(wound); pe->ProcessAction(hem); wound_set = wound; }
        if (infusion != rate_set) { iv->GetRate().SetValue(infusion, VolumePerTimeUnit::mL_Per_min); pe->ProcessAction(*iv); rate_set = infusion; }
        pending += dt;
        if (pending >= 1.0 - 1e-9) {
            alive = pe->AdvanceModelTime(pending, TimeUnit::s);  // false: irreversible state
            pending = 0;
            read();
        }
    }
};

}  // namespace vl
