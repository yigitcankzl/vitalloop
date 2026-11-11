// Infusion-line faults reported by the pump's own sensors (hazards H23 air embolism, H24 occlusion; docs/risk.md).
// Plain C++17, shared by the Linux harness (sim/world.hpp) and the QNX guardian (qnx/vl_guardian.cpp).
// A real pump has an air-in-line detector and a downstream pressure sensor, and acts on them itself: it stops on air
// (its own interlock) and holds on an occlusion (pressure above its limit: the commanded flow is not delivered; it
// delivers again once the line opens). The pump reports both with its status. This is the guardian's part, once per
// frame, from the pump's report for the cycle that just ran:
//  - air: a high-priority alarm, fluid held at 0 and latched: closed loop (or the clinician's manual rate) resumes only
//    once the line is clear AND a clinician has released it with its own console command (line clear; acknowledging the
//    alarms with ack only silences them and never restarts fluid); the step limit then ramps from 0;
//  - occlusion: a high-priority alarm while it lasts, the rate may fall but not rise (no bolus when the line opens), and
//    the infusion resumes by itself once the pump delivers again;
//  - either: the volume counted for that cycle was not delivered, so it is taken back from the infused total (the
//    volume cap and the pressor's fluid-first rule then count what reached the patient).
// One event per episode: the alarm at the start, the end of the condition, the clinician's release of an air latch.
#pragma once
#include <algorithm>
#include <string>

namespace vl {

struct LineGuard {
    bool air = false, occluded = false;  // the pump's report for the last cycle
    bool air_latched = false;            // air seen since the last "line clear" that found the line clear
    std::string event;                   // set on each transition (" · "-joined when two happen in one frame)

    // Per frame: the pump's air and occlusion flags for the cycle that just ran, and the volume (mL) the guardian counted
    // as infused for that cycle. Returns the volume to take back from the infused total (what was not delivered).
    double update(bool air_now, bool occl_now, double counted) {
        event.clear();
        if (air_now && !air) add("alarm: air in line: pump stopped, clear the line");
        if (!air_now && air) add("air cleared from the line: fluid held until a clinician releases the line (line clear)");
        if (occl_now && !occluded) add("alarm: occlusion: no flow delivered, check the line and the cannula");
        if (!occl_now && occluded) add("occlusion cleared: flow delivered again, infusion resumes");
        air_latched = air_latched || air_now;
        air = air_now;
        occluded = occl_now;
        return air_now || occl_now ? std::max(counted, 0.0) : 0.0;
    }
    // The rate to hand to Guardian::bound(): 0 while air is latched (last_u reset too, so the step limit cannot hold a
    // rate above 0 and the restart ramps from 0); during an occlusion at most the last rate.
    double limit(double u, double& last_u) const {
        if (air_latched) return last_u = 0;
        return occluded ? std::min(u, last_u) : u;
    }
    bool hold() const { return air_latched; }
    // An unconfirmed scenario reset (the same patient on the same line): an air latch stays until a clinician's line clear.
    void carry_patient(const LineGuard& was) { air_latched = was.air_latched; }
    // The clinician's "line clear" (its own console command, not the alarm acknowledgement). Releases the air latch only
    // once the line is clear. Returns what it did ("" when there was no latch), for the log.
    std::string clear() {
        if (!air_latched) return "";
        if (air) return "air still in the line: fluid stays held";
        air_latched = false;
        return "air-in-line latch cleared: fluid resumes from 0";
    }

private:
    void add(const char* e) { event += (event.empty() ? "" : " · ") + std::string(e); }
};

}  // namespace vl
