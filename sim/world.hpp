// Single-process harness that wires patient, controllers, guardian and fault injection together.
// ponytail: one process for Linux development; on QNX these become separate processes
// talking through resource managers (/dev/vitals, /dev/infusion/*, /dev/pump0), see qnx/.
#pragma once
#include <cstdio>
#include <limits>
#include <string>
#include "../core/vitalloop.hpp"

namespace vl {

// Rogue: the primary tries to bypass the guardian and drive the pump directly.
// CpuHog: a hang that also hogs the CPU at FIFO priority (only meaningful on QNX; in the harness it is a hang).
enum class Fault { None, Crash, Hang, NaN, Overdose, StuckHigh, Rogue, CpuHog };

inline const char* name(Fault f) {
    switch (f) {
        case Fault::Crash: return "crash";
        case Fault::Hang: return "hang";
        case Fault::NaN: return "nan";
        case Fault::Overdose: return "overdose";
        case Fault::StuckHigh: return "stuck-high";
        case Fault::Rogue: return "rogue";
        case Fault::CpuHog: return "cpu-hog";
        default: return "none";
    }
}

inline Fault parse_fault(const std::string& s) {
    for (Fault f : {Fault::Crash, Fault::Hang, Fault::NaN, Fault::Overdose, Fault::StuckHigh, Fault::Rogue, Fault::CpuHog})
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
        case Fault::CpuHog: return 15;   // heartbeat timeout, then restart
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
    FallbackController fc;
    Guardian g;
    double t = 0, pump = 0, bleed = 0;
    std::string event, pending;  // event: what happened this cycle; pending: queued by inject()

    void note(const std::string& e) { event += (event.empty() ? "" : " · ") + e; }

    static constexpr double kDt = 0.1, kControl = 1.0;

    void inject(Fault f) { fault = f; fault_at = t; pending = std::string("fault injected: ") + name(f); }

    bool fault_active() const { return fault != Fault::None && t >= fault_at && t < fault_at + fault_length(fault); }

    // Advance one control period.
    void tick() {
        event = pending;
        pending.clear();
        bleed = (t >= sc.bleed_start && t < sc.bleed_end) ? sc.bleed_rate : 0;
        Vitals v = p.vitals();

        if (treat) {
            bool in = fault_active(), got = true;
            double up = 0;
            if (!primary_enabled || (in && (fault == Fault::Crash || fault == Fault::Hang || fault == Fault::CpuHog))) {
                got = false;
            } else {
                up = pc.command(v, kControl);
                if (in && fault == Fault::NaN) up = std::numeric_limits<double>::quiet_NaN();
                if (in && fault == Fault::Overdose) up *= 10;
                if (in && fault == Fault::StuckHigh) up = 200;
            }
            // restarted process comes back with fresh state
            if ((fault == Fault::Crash || fault == Fault::Hang || fault == Fault::CpuHog) && fault_at >= 0 &&
                t < fault_at + fault_length(fault) && t + kControl >= fault_at + fault_length(fault)) {
                pc = PrimaryController{};
                note("primary restarted");
            }

            if (guarded) {
                pump = g.arbitrate(got, up, fc.command(v), v, kControl);
                if (!g.event.empty()) note(g.event);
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

        for (int i = 0; i < int(kControl / kDt); ++i) p.step(kDt, bleed, pump);
        t += kControl;
    }

    std::string json() const {
        char buf[512];
        std::snprintf(buf, sizeof buf,
            "{\"t\":%.0f,\"map\":%.1f,\"hr\":%.0f,\"spo2\":%.1f,\"hb\":%.1f,\"vol\":%.0f,\"lost\":%.0f,\"bleed\":%.0f,\"pump\":%.1f,"
            "\"active\":\"%s\",\"guarded\":%s,\"treat\":%s,\"fault\":\"%s\",\"faultActive\":%s,\"infused\":%.0f,\"event\":\"%s\"}",
            t, p.map, p.hr, p.spo2, p.hb(), p.volume(), p.lost, p.bleeding, pump,
            g.active == Source::Primary ? "primary" : "fallback", guarded ? "true" : "false",
            treat ? "true" : "false", name(fault), fault_active() ? "true" : "false",
            guarded ? g.infused : 0.0, event.c_str());
        return buf;
    }
};

using World = WorldT<>;

}  // namespace vl
