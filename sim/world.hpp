// Single-process harness that wires patient, controllers, guardian and fault injection together.
// ponytail: one process for Linux development; on QNX these become separate processes
// talking through resource managers (/dev/vitals, /dev/infusion/*, /dev/pump0), see qnx/.
#pragma once
#include <cstdio>
#include <functional>
#include <limits>
#include <string>
#include "../core/vitalloop.hpp"
#include "../core/pump_line.hpp"

namespace vl {

// Rogue: the primary tries to bypass the guardian and drive the pump directly.
// CpuHog: a hang that also hogs the CPU at FIFO priority (only meaningful on QNX; in the harness it is a hang).
// SensorDrift / SensorArtifact are bench faults in the arterial-line sensor: the controllers are not told,
// they simply see wrong data.
// Escalate / RogueSignal: the primary tries to raise its priority above the guardian, or to signal the guardian
// and the pump; only meaningful on QNX (in the harness they behave like a hang / nothing).
// Pneumothorax / Decompress are clinical bench events, not device faults: a tension pneumothorax (obstructive shock
// that fluid cannot fix) and the needle decompression that relieves it.
// Flood: the primary floods the guardian's channels with messages from threads at the highest priority it can get.
// PumpHang: the pump's firmware stops answering (bench fault; the kernel's server-monitor kills it, SLM restarts it).
// GuardianCrash: the guardian itself crashes (it restores its state from shared memory when SLM restarts it).
// All three are only meaningful on QNX.
enum class Fault { None, Crash, Hang, NaN, Overdose, StuckHigh, Rogue, CpuHog, SensorDrift, SensorArtifact, Escalate, RogueSignal,
                   Pneumothorax, Decompress, Flood, PumpHang, GuardianCrash, Anesthesia, PressorRunaway, GuardianHang,
                   RogueNeighbor, VentTv, VentWrong, VentRogue, PcaRunaway, Ards, Sedation, VitalsLoss, VentLeak, AirwayObstruction, Naloxone, Replay,
                   AirInLine, Occlusion, SpinBusy, Surgery, Clamp, ArmDeep, ArmNan, ArmHang, ArmHog, ArmRogue,
                   Induction, AnesDeep, AnesNan, AnesHang, AnesRogue, InsOverdose, InsNan, InsHang, InsRogue,
                   Exercise, ExoRunaway, ExoNan, ExoHang, ExoHog, ExoRogue };
// Knee exoskeleton (QNX, core/exo.hpp, qnx/vl_knee.cpp): Exercise (bench) starts the rehabilitation exercise; faults of
// its AI: ExoRunaway (it believes the leg 40 degrees more flexed: it drives into hyperextension), ExoNan, ExoHang, ExoHog
// (it spins at the highest priority it may have), ExoRogue (the motor directly, the fluid slot, the pump).
// Insulin pump (QNX, core/insulin.hpp, qnx/vl_t1d.cpp): faults of its AI: InsOverdose, its output x4 (a units confusion);
// InsNan; InsHang; InsRogue, it tries to drive the insulin pump directly and to reach the fluid slot.
// Anesthesia (QNX, bed=or, core/anesthesia.hpp): Induction (bench) is the anesthetist's induction, a 2 mg/kg propofol
// bolus, after which the anesthesia AI maintains; AnesDeep, the AI aims for BIS 20; AnesNan, non-finite rates; AnesHang,
// it stops answering; AnesRogue, it tries to reach the fluid slot, the pump and the arm's slot.
// Surgical arm (QNX, core/arm.hpp, qnx/vl_arm.cpp): Surgery (bench) starts the arm's dissection; Clamp (bench) is the
// surgeon clamping a torn vessel (the hemorrhage stops). Faults of the arm's AI (qnx/vl_armctl.cpp): ArmDeep, a 9 mm
// registration error (it cuts deeper than it thinks); ArmNan, non-finite commands; ArmHang, it stops answering; ArmHog,
// it spins at the highest priority it may have; ArmRogue, it tries to drive the arm directly and to reach the other
// therapies' slots. No effect in the harness.
// SpinBusy (QNX): the primary starts threads spinning at the highest priority it may have (38) and keeps sending valid
// commands: never silent, so only the guardian's CPU budget catches it. No effect in the harness.
// AirInLine / Occlusion (bench, both platforms): the pump's own sensors report air in the line (it stops itself) or a
// downstream occlusion (it holds: no flow delivered, the patient gets no fluid) for 60 s; core/pump_line.hpp.
// Replay (QNX): the primary keeps sending a command recorded 30 frames ago (250 mL/min): a replayed, stale dose.
// VentLeak (bench, ICU): a circuit leak (Pulse severity 0.6) for 5 min. AirwayObstruction (bench, ward): the sedated
// patient's airway obstructs (severity 0.9: apnea) for 5 min. Naloxone: the clinician gives 0.4 mg IV and clears the airway.
// VitalsLoss (QNX bench): the patient monitor stops delivering frames for 60 s (the body goes on); the guardian must
// hold the pump, then stop it, and stop the opioid at once.
// Bedside (core/bedside.hpp, Pulse only): VentTv / VentWrong / VentRogue are faults of the ventilator's controller (900 mL
// tidal volume; FiO2 0.3 whatever the SpO2; it goes after the other therapies' slots and the pump), PcaRunaway of the PCA's
// (basal 10 ug/min). Ards (ARDS exacerbation 0.6) and Sedation (the clinician orders midazolam) are bench events.
// RogueNeighbor (ICU mode): a compromised primary of one bed goes after another bed's pump, guardian and slots.
// GuardianHang: the guardian deadlocks (alive, answering nothing); server-monitor kills it, SLM restarts it.
// Anesthesia: bench event, a propofol infusion starts (vasodilation: hypotension that is not hypovolemia).
// PressorRunaway: the primary commands a norepinephrine dose far above any labeled range.
constexpr double kPneumothoraxSeverity = 0.15;
constexpr double kPropofolDose = 10000;  // ug/min (10 mg/min), the anesthesia bench event  // Pulse: lethal in ~5 min during a bleed unless decompressed

inline const char* name(Fault f) {
    switch (f) {
        case Fault::Crash: return "crash";
        case Fault::Hang: return "hang";
        case Fault::NaN: return "nan";
        case Fault::Overdose: return "overdose";
        case Fault::StuckHigh: return "stuck-high";
        case Fault::Rogue: return "rogue";
        case Fault::CpuHog: return "cpu-hog";
        case Fault::SpinBusy: return "spin-busy";
        case Fault::SensorDrift: return "sensor-drift";
        case Fault::SensorArtifact: return "sensor-artifact";
        case Fault::Escalate: return "escalate";
        case Fault::RogueSignal: return "rogue-signal";
        case Fault::Pneumothorax: return "pneumothorax";
        case Fault::Decompress: return "decompress";
        case Fault::Flood: return "flood";
        case Fault::PumpHang: return "pump-hang";
        case Fault::GuardianCrash: return "guardian-crash";
        case Fault::Anesthesia: return "anesthesia";
        case Fault::PressorRunaway: return "pressor-runaway";
        case Fault::GuardianHang: return "guardian-hang";
        case Fault::RogueNeighbor: return "rogue-neighbor";
        case Fault::VentTv: return "vent-tv";
        case Fault::VentWrong: return "vent-wrong";
        case Fault::VentRogue: return "vent-rogue";
        case Fault::PcaRunaway: return "pca-runaway";
        case Fault::Ards: return "ards";
        case Fault::Sedation: return "sedation";
        case Fault::VitalsLoss: return "vitals-loss";
        case Fault::VentLeak: return "vent-leak";
        case Fault::AirwayObstruction: return "airway-obstruction";
        case Fault::Naloxone: return "naloxone";
        case Fault::Replay: return "replay";
        case Fault::AirInLine: return "air-in-line";
        case Fault::Occlusion: return "occlusion";
        case Fault::Surgery: return "surgery";
        case Fault::Clamp: return "clamp";
        case Fault::ArmDeep: return "arm-deep";
        case Fault::ArmNan: return "arm-nan";
        case Fault::ArmHang: return "arm-hang";
        case Fault::ArmHog: return "arm-hog";
        case Fault::ArmRogue: return "arm-rogue";
        case Fault::Induction: return "induction";
        case Fault::AnesDeep: return "anes-deep";
        case Fault::AnesNan: return "anes-nan";
        case Fault::AnesHang: return "anes-hang";
        case Fault::AnesRogue: return "anes-rogue";
        case Fault::InsOverdose: return "ins-overdose";
        case Fault::InsNan: return "ins-nan";
        case Fault::InsHang: return "ins-hang";
        case Fault::InsRogue: return "ins-rogue";
        case Fault::Exercise: return "exercise";
        case Fault::ExoRunaway: return "exo-runaway";
        case Fault::ExoNan: return "exo-nan";
        case Fault::ExoHang: return "exo-hang";
        case Fault::ExoHog: return "exo-hog";
        case Fault::ExoRogue: return "exo-rogue";
        default: return "none";
    }
}

inline Fault parse_fault(const std::string& s) {
    for (Fault f : {Fault::Crash, Fault::Hang, Fault::NaN, Fault::Overdose, Fault::StuckHigh, Fault::Rogue, Fault::CpuHog, Fault::SensorDrift, Fault::SensorArtifact, Fault::Escalate, Fault::RogueSignal, Fault::Pneumothorax, Fault::Decompress, Fault::Flood, Fault::PumpHang, Fault::GuardianCrash, Fault::Anesthesia, Fault::PressorRunaway, Fault::GuardianHang, Fault::RogueNeighbor, Fault::VentTv, Fault::VentWrong, Fault::VentRogue, Fault::PcaRunaway, Fault::Ards, Fault::Sedation, Fault::VitalsLoss, Fault::VentLeak, Fault::AirwayObstruction, Fault::Naloxone, Fault::Replay, Fault::AirInLine, Fault::Occlusion, Fault::SpinBusy, Fault::Surgery, Fault::Clamp, Fault::ArmDeep, Fault::ArmNan, Fault::ArmHang, Fault::ArmHog, Fault::ArmRogue, Fault::Induction, Fault::AnesDeep, Fault::AnesNan, Fault::AnesHang, Fault::AnesRogue, Fault::InsOverdose, Fault::InsNan, Fault::InsHang, Fault::InsRogue, Fault::Exercise, Fault::ExoRunaway, Fault::ExoNan, Fault::ExoHang, Fault::ExoHog, Fault::ExoRogue})
        if (s == name(f)) return f;
    return Fault::None;
}

struct Scenario {
    double bleed_rate = 200, bleed_start = 60, bleed_end = 900;  // mL/min, s, s
    double duration = 2400;                                         // s
};

// How long each fault lasts before the primary is restarted (crash/hang) or recovers.
inline double fault_length(Fault f) {
    switch (f) {
        case Fault::Crash: return 3;   // process restart by the service launcher
        case Fault::Hang:
        case Fault::CpuHog:
        case Fault::Escalate:
        case Fault::SpinBusy:
        case Fault::ArmHang:
        case Fault::ArmHog:
        case Fault::Flood: return 15;   // heartbeat timeout, then restart
        case Fault::ArmNan: return 5;
        case Fault::AnesNan: return 5;
        case Fault::AnesHang: return 15;
        case Fault::InsNan: return 5;
        case Fault::InsHang: return 15;
        case Fault::ExoNan: return 5;
        case Fault::ExoHang:
        case Fault::ExoHog: return 15;
        case Fault::SensorArtifact: return 10;  // kinked or flushed line
        case Fault::VitalsLoss: return 60;  // 12 s of wall time at 5x: past the guardian's 5 s grace
        case Fault::AirInLine:
        case Fault::Occlusion: return 60;  // the line is cleared (air) or unkinked (occlusion) a minute after the alarm
        default: return 300;
    }
}

// P is the patient: vl::Patient (simplified model) or vl::PulsePatient (Pulse engine).
template <class P = Patient>
struct WorldT {
    Scenario sc;
    bool treat = true, guarded = true;
    bool primary_enabled = true;  // false: the primary never answers (to evaluate the fallback alone)
    Fault fault = Fault::None;
    double fault_at = -1;

    P p;
    PrimaryController pc;
    MlpController nn;
    bool neural = false;  // the primary is the neural network (as on QNX) instead of the PI
    // Falsification testing (tests/falsify.cpp): when set, this function is the primary (MAP etc., time, the fallback's
    // command), so a search can look for command sequences that pass the guardian yet harm the patient.
    std::function<double(const Vitals&, double, double)> probe;
    double fluid_cap = HUGE_VAL;  // set by another therapy's interlock (restrictive fluid while the lungs fail)
    FallbackController fc;
    Guardian g;
    SensorCheck sens;
    double t = 0, pump = 0, bleed = 0;
    // The infusion line (core/pump_line.hpp): pump is the rate commanded, delivered what reached the patient (0 while the
    // pump reports air or an occlusion); line_air / line_occl are the pump's report for the last cycle, which the
    // guardian reads on the next one (as on QNX, where it arrives with the next frame), and counted the volume the
    // guardian counted as infused for that cycle.
    double delivered = 0, counted = 0;
    bool line_air = false, line_occl = false;
    LineGuard line;
    double aline = 0, nibp = std::nan("");  // what the sensors report: arterial line every second, cuff every minute
    std::string event, pending;  // event: what happened this cycle; pending: queued by inject()

    void note(const std::string& e) { event += (event.empty() ? "" : " · ") + e; }

    static constexpr double kDt = 0.1, kControl = 1.0;

    void inject(Fault f) {
        fault = f; fault_at = t; pending = std::string("fault injected: ") + name(f);
        if (f == Fault::Pneumothorax) p.pneumothorax(kPneumothoraxSeverity);
        if (f == Fault::Decompress) p.decompress();
        if (f == Fault::Anesthesia) p.drug("Propofol", kPropofolDose);
    }

    // The clinician's MAP order: the guardian's thresholds and the fallback's set point follow it (the primary is
    // benched by the guardian while the order is outside its validated envelope).
    void order(const MapOrder& o) { g.order = o; fc.follow(o); }

    bool fault_active() const { return fault != Fault::None && t >= fault_at && t < fault_at + fault_length(fault); }

    // Advance one control period.
    void tick() {
        event = pending;
        pending.clear();
        bleed = (t >= sc.bleed_start && t < sc.bleed_end) ? sc.bleed_rate : 0;
        bool in = fault_active();
        // Sensors: the controllers see only the arterial line; the cuff is an independent slow reading.
        aline = p.map + (in && fault == Fault::SensorDrift ? 25 : 0);
        if (in && fault == Fault::SensorArtifact) aline = 25;
        bool nibp_new = std::fmod(t, 60) == 0;
        if (nibp_new) nibp = p.map;
        Vitals v = p.vitals();
        v.map = aline;

        if (treat) {
            bool got = true;
            double up = 0;
            if (!primary_enabled || (in && (fault == Fault::Crash || fault == Fault::Hang || fault == Fault::CpuHog || fault == Fault::Escalate))) {
                got = false;
            } else {
                up = probe ? probe(v, t, fc.command(v)) : neural ? nn.command(v, kControl) : pc.command(v, kControl);
                if (in && fault == Fault::NaN) up = std::numeric_limits<double>::quiet_NaN();
                if (in && fault == Fault::Overdose) up *= 10;
                if (in && fault == Fault::StuckHigh) up = 200;
            }
            // restarted process comes back with fresh state
            if ((fault == Fault::Crash || fault == Fault::Hang || fault == Fault::CpuHog || fault == Fault::Escalate) && fault_at >= 0 &&
                t < fault_at + fault_length(fault) && t + kControl >= fault_at + fault_length(fault)) {
                pc = PrimaryController{};
                nn.reset();
                note("primary restarted");
            }

            if (guarded) {
                g.infused -= line.update(line_air, line_occl, counted);  // what the pump did not deliver is not infused
                if (!line.event.empty()) note(line.event);
                const double before = g.infused;
                bool aline_ok = sens.update(aline, nibp, nibp_new);
                if (!sens.event.empty()) note(sens.event);
                double uf = g.judge(got, up, fc.command(v), v);  // deadline and switching keep running in every mode
                if (!g.event.empty()) note(g.event);
                if (aline_ok) {
                    // fluid_cap: an interlock from another therapy (core/bedside.hpp); inside the envelope, so it is counted right
                    pump = g.bound(line.limit(std::min(g.choose(got, up, uf), fluid_cap), g.last_u), v, kControl);
                } else {  // safe mode: hold through an artifact, run on the cuff while the a-line is distrusted
                    Vitals vc = v;
                    vc.map = sens.cuff;
                    pump = g.bound(line.limit(sens.distrust ? fc.command(vc) : g.last_u, g.last_u), vc, kControl);
                }
                counted = g.infused - before;
                if (!g.alarm_event.empty()) note(g.alarm_event);
            } else if (got) {
                // no guardian: the pump takes what it gets; invalid input stops it
                pump = std::isfinite(up) ? std::clamp(up, 0.0, kPumpMax) : 0;
            }  // no command: a real pump keeps its last rate
            // In one process nothing stops a rogue component from driving the pump itself.
            // On QNX the security policy denies the controller any channel to the pump.
            if (in && fault == Fault::Rogue) {
                pump = kPumpMax;
                if (t == fault_at) note("rogue primary drove the pump directly (no OS isolation)");
            }
        }

        // The pump's sensors for this cycle: on air it stops itself, on an occlusion it holds; either way nothing flows.
        line_air = in && fault == Fault::AirInLine;
        line_occl = in && fault == Fault::Occlusion;
        delivered = line_air || line_occl ? 0 : pump;
        for (int i = 0; i < int(kControl / kDt); ++i) p.step(kDt, bleed, delivered);
        t += kControl;
    }

    std::string json() const {
        char buf[768];
        std::snprintf(buf, sizeof buf,
            "{\"t\":%.0f,\"map\":%.1f,\"aline\":%.1f,\"nibp\":%.1f,\"sensor\":\"%s\",\"hr\":%.0f,\"spo2\":%.1f,\"hb\":%.1f,\"vol\":%.0f,\"lost\":%.0f,\"bleed\":%.0f,\"pump\":%.1f,"
            "\"active\":\"%s\",\"guarded\":%s,\"treat\":%s,\"fault\":\"%s\",\"faultActive\":%s,\"infused\":%.0f,\"target\":\"%s\",\"targetMap\":%.0f,\"event\":\"%s\"}",
            t, p.map, aline, std::isfinite(nibp) ? nibp : p.map, sens.distrust ? "cuff" : sens.artifact ? "artifact" : "aline", p.hr, p.spo2, p.hb(), p.volume(), p.lost, p.bleeding, delivered,
            g.manual ? "clinician" : g.active == Source::Primary ? "primary" : "fallback", guarded ? "true" : "false",
            treat ? "true" : "false", name(fault), fault_active() ? "true" : "false",
            guarded ? g.infused : 0.0, g.order.name, g.order.target, event.c_str());
        return buf;
    }
};

using World = WorldT<>;

}  // namespace vl
