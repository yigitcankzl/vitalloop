// VitalLoop alarms: every alarm condition with its IEC 60601-1-8 priority (3 high, 2 medium, 1 low), decided from one
// plain struct of what the guardian knows this frame. Plain C++17, no OS calls (same rule as vitalloop.hpp), so the
// decision the QNX guardian (qnx/vl_guardian.cpp) publishes in its status line is tested on the host
// (tests/alarm_checks.cpp). The guardian fills AlarmInputs, calls decide_alarms(), escalate_alarms() and high_alarms(),
// and formats the list with alarm_list_field(); the network-facing dashboard only displays it.
#pragma once
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <string>
#include <utility>
#include <vector>
#include "vitalloop.hpp"
#include "bedside.hpp"
#include "pump_line.hpp"

namespace vl {

// The ventilator's concurrent alarms as codes for the status line ("apnea|pressure|leak|hypoxemia|plateau", or "none").
inline std::string vent_alarm_codes(const VentGuard& vg) {
    std::string c;
    if (vg.a_apnea) c += "apnea";
    if (vg.a_pressure) c += std::string(c.empty() ? "" : "|") + "pressure";
    if (vg.a_leak) c += std::string(c.empty() ? "" : "|") + "leak";
    if (vg.a_hypox) c += std::string(c.empty() ? "" : "|") + "hypoxemia";
    if (vg.a_plateau) c += std::string(c.empty() ? "" : "|") + "plateau";
    return c.empty() ? "none" : c;
}

// The other devices on the same guardian: the operating room (bed=or: the surgical arm, its 1 kHz guard's view, and the
// anesthetic) and the insulin pump.
struct OrAlarmView {
    bool arm_torn = false, arm_fallback = false, arm_locked = false;
    bool anes_fallback = false, anes_locked = false, vaso_on = false;
    std::string anes_alarm;  // vl::AnesGuard::alarm ("" when none)
    double ins_cgm = NAN;    // the insulin pump's CGM (NaN: no insulin pump)
    bool ins_suspended = false, ins_fallback = false, ins_locked = false;
    bool ins_silent = false;  // the insulin pump (vl-t1d) has not answered for 3 frames (min) in a row
    bool knee_injured = false, knee_fallback = false, knee_locked = false;  // the knee exoskeleton
};

// Everything the alarm decision reads, as plain values. The take() overloads copy the fields from the guardian's state
// objects (one overload per type, so a fill cannot mix them up); the frame's own values are set directly.
struct AlarmInputs {
    // the frame
    double t = 0;             // frame time, s
    std::string bed;          // the bench's bed field: "icu", "ward" or empty
    bool deceased = false;    // alive=0 in the frame (a missing field is not a death)
    double map = NAN, spo2 = NAN, hb = NAN;  // Vitals the guardian judged (map after the a-line check)
    double rr = NAN, etco2 = NAN;            // BedVitals: breathing (ward bed)
    // the guardian process
    bool pump_ok = true;      // the pump answered the last command
    bool guarded = true, treat = true;
    std::string model_ready;  // a candidate model that passed shadow evaluation, waiting for the clinician (empty: none)
    // vl::Guardian
    std::string guardian_alarm;  // Guardian::alarm ("saturated...", "volume cap...", ...)
    double infused = 0, volume_cap = 4000;  // Guardian::infused, Guardian::volume_cap (mL)
    MapOrder order = kMapOrders[0];
    bool locked = false, manual = false, fallback_active = false;
    // vl::LineGuard
    bool air = false, air_latched = false, occluded = false;
    // vl::VentGuard
    bool vent_alarm = false, vent_alarm_high = false, vent_fallback = false, vent_locked = false;
    std::string vent_codes = "none";
    // vl::PcaGuard
    bool pca_hold = false;
    // vl::SelfTest
    bool selftest_passed = false, selftest_failed = false;
    // vl::SensorCheck
    bool aline_distrust = false, aline_artifact = false;
    // vl::TransfusionWatch
    bool massive_transfusion = false, low_hb = false;
    // vl::Handover
    bool handover_unconfirmed = false;
    // vl::PressorGuard: norepinephrine held at the soft limit, and the limits for this patient (ug/min)
    bool nor_above_soft = false;
    double nor_soft = dose_limits(kNorepinephrine).soft, nor_hard = dose_limits(kNorepinephrine).hard;
    double nor_held = dose_limits(kNorepinephrine).soft;  // what it is held at: the soft limit, or a confirmed dose below the hard limit
    // drug library holds: a PCA setting beyond its soft limit waiting for "dose confirm pca" (nullptr: none), the midazolam order
    const DrugLimit* pca_pending = nullptr;
    double pca_pending_v = NAN;
    bool mida_held = false;
    Dose mida_dose = Dose::Ok;
    double mida_mgh = 0;
    double mida_run_mgh = NAN;  // what the pump keeps running meanwhile: the previous accepted rate (0 or NaN: none)

    void take(const Guardian& g) {
        guardian_alarm = g.alarm; order = g.order; locked = g.locked; manual = g.manual; fallback_active = g.active == Source::Fallback;
        infused = g.infused; volume_cap = g.volume_cap;
    }
    void take(const LineGuard& l) { air = l.air; air_latched = l.air_latched; occluded = l.occluded; }
    void take(const VentGuard& v) {
        vent_alarm = !v.alarm.empty(); vent_alarm_high = !v.alarm_high.empty(); vent_fallback = v.benched(); vent_locked = v.locked; vent_codes = vent_alarm_codes(v);
    }
    void take(const PcaGuard& p) { pca_hold = p.hold; }
    void take(const SelfTest& s) { selftest_passed = s.passed; selftest_failed = s.failed; }
    void take(const SensorCheck& s) { aline_distrust = s.distrust; aline_artifact = s.artifact; }
    void take(const TransfusionWatch& w) { massive_transfusion = w.mt && !w.mt_acked; low_hb = w.low_hb; }  // acked: gone for the episode
    void take(const Handover& h) { handover_unconfirmed = h.unconfirmed; }
    void take(const PressorGuard& p) {
        nor_above_soft = p.above_soft; nor_soft = p.cap; nor_hard = p.hard;
        nor_held = p.confirmed && p.confirmed_max < p.hard ? std::max(p.confirmed_max, p.cap) : p.cap;
    }
    OrAlarmView orv;
    void take(const OrAlarmView& o) { orv = o; }
    bool outside_envelope() const { return order.target != kModelTarget; }  // as Guardian::outside_envelope()
};

// The ventilated beds: the ICU and the operating room (general anesthesia).
inline bool vent_bed(const AlarmInputs& a) { return a.bed == "icu" || a.bed == "or"; }

// One alarm on the list. escalate: a medium-priority alarm that is raised to high priority after 5 min unacknowledged
// (escalate_alarms). Only the conditions that worsen the patient while nobody looks escalate: hypotension, the volume
// cap, a distrusted a-line, hypoventilation, norepinephrine held at its soft limit. Advisories and pending confirmations
// (massive transfusion, low Hb, AI benched or locked out, a PCA program or midazolam order waiting, the ventilator's
// medium alarms and its benched controller) stay at their priority; "new patient not confirmed" has its own rule.
struct AlarmItem {
    int prio;
    std::string text;
    bool escalate = false;
    bool operator==(const AlarmItem& o) const { return prio == o.prio && text == o.text && escalate == o.escalate; }
};
using AlarmItems = std::vector<AlarmItem>;  // in the order of the list

// "New patient not confirmed" is raised to high priority when less than this is left of the (carried) volume cap, mL.
constexpr double kHandoverHighMl = 1000;
inline bool handover_high(const AlarmInputs& a) { return a.handover_unconfirmed && a.volume_cap - a.infused < kHandoverHighMl; }

// No breath on the ward bed (rate below 4/min or EtCO2 below 5 mmHg), whether or not the PCA is already held.
inline bool ward_apnea(const AlarmInputs& a) {
    return a.bed == "ward" && (a.rr < 4 || (std::isfinite(a.etco2) && a.etco2 < 5));
}

// Every active alarm this frame with its priority, before escalation. The order is the order of the list.
inline AlarmItems decide_alarms(const AlarmInputs& a) {
    AlarmItems items;
    auto put = [&](int prio, std::string text, bool escalate = false) { items.push_back({prio, std::move(text), escalate}); };
    char buf[96];
    if (a.deceased) put(3, "patient deceased");
    if (!a.pump_ok) put(3, "pump not answering");
    if (a.guarded && a.air) put(3, "air in line: pump stopped, clear the line");
    else if (a.guarded && a.air_latched) put(3, "air cleared: fluid held until a clinician releases the line (line clear)");
    if (a.guarded && a.occluded) put(3, "occlusion: no flow delivered, check the line and the cannula");
    if (a.guardian_alarm.rfind("saturated", 0) == 0) put(3, "low response to fluid: consider obstruction or uncontrolled bleeding");
    if (a.treat && !a.guarded) put(3, "guardian switched off");
    if (std::isfinite(a.map) && a.map < 50) { std::snprintf(buf, sizeof buf, "severe hypotension: MAP %.1f", a.map); put(3, buf); }
    else if (std::isfinite(a.map) && a.map < a.order.floor && a.t >= 60) { std::snprintf(buf, sizeof buf, "hypotension: MAP %.1f", a.map); put(2, buf, true); }
    if (a.vent_alarm_high) put(3, "ventilator: " + a.vent_codes);
    else if (a.vent_alarm) put(2, "ventilator: " + a.vent_codes);
    if (a.locked) put(2, "AI locked out: benched 3 times in 10 min; clear on the console: lockout clear");
    if (a.vent_locked && vent_bed(a)) put(2, "ventilator controller locked out: benched 3 times in 10 min; clear on the console: lockout clear");
    if (a.pca_hold) put(3, "opioid and sedative held by the interlock: a clinician must resume");
    if (vent_bed(a) && std::isfinite(a.spo2) && a.spo2 < 88) { std::snprintf(buf, sizeof buf, "hypoxemia: SpO2 %.0f%%", a.spo2); put(3, buf); }
    if (ward_apnea(a)) put(3, "no breath (apnea)");
    else if (a.bed == "ward" && (a.rr < 9 || (std::isfinite(a.etco2) && a.etco2 > 45))) {
        std::snprintf(buf, sizeof buf, "hypoventilation: RR %.0f EtCO2 %.0f", a.rr, a.etco2); put(2, buf, true); }
    if (a.selftest_failed && !a.selftest_passed) put(3, "pre-use self-test failed: closed loop not started");
    else if (!a.selftest_passed) put(1, "pre-use self-test running: closed loop not started yet");
    if (a.guarded && !a.manual && a.fallback_active && a.outside_envelope()) {  // ordered, not a fault
        std::snprintf(buf, sizeof buf, "MAP target %.0f (%s): outside the AI's validated target, fallback in charge", a.order.target, a.order.name);
        put(1, buf);
    } else if (a.guarded && !a.manual && a.fallback_active) put(2, "AI benched: fallback controller in charge");
    if (a.aline_distrust) put(2, "a-line distrusted: dosing from the cuff", true);
    else if (a.aline_artifact) put(1, "a-line artifact: last good value held");
    if (a.guardian_alarm.rfind("volume cap", 0) == 0) put(2, "volume cap reached: pump held at 0", true);
    if (a.massive_transfusion)  // low priority: an advisory, gone for the episode once acknowledged (ack)
        put(1, "massive transfusion: consider activating the protocol (ionised calcium; fibrinogen / viscoelastic tests; warming; tranexamic acid; lab Hb)");
    if (a.low_hb) { std::snprintf(buf, sizeof buf, "low Hb: %.1f g/dL: check a lab Hb (the loop doses on pressure only)", a.hb); put(2, buf); }
    if (a.vent_fallback && vent_bed(a)) put(2, "ventilator controller benched: ARDSnet table in charge");
    if (a.manual) put(1, "closed loop suspended: the clinician drives the pump");
    if (!a.model_ready.empty()) put(1, "model " + a.model_ready + " passed shadow evaluation: waiting for clinician confirmation");
    if (handover_high(a)) {  // the carried cap is near: the next litre may be the cap of the previous patient
        std::snprintf(buf, sizeof buf, "%.0f mL left of the volume cap", std::max(0.0, a.volume_cap - a.infused));
        put(3, std::string("new patient not confirmed: volume total kept, ") + buf + " (console: new patient KG or same patient)");
    } else if (a.handover_unconfirmed) put(2, "new patient not confirmed: volume total kept (console: new patient KG or same patient)");
    if (a.guarded && a.treat && a.nor_above_soft)
        put(2, "norepinephrine above the soft limit: held at " + dose_str(a.nor_held) + " ug/min (dose confirm nor allows the dose asked, up to " +
                   dose_str(a.nor_hard) + ")", true);
    if (a.pca_pending) put(2, std::string("PCA program beyond the soft limit: ") + a.pca_pending->param + " " + dose_str(a.pca_pending_v) + " " + a.pca_pending->unit +
                              " waits for dose confirm pca");
    if (a.mida_held) {  // the order waits (or is refused); sedation is not stopped: the previous accepted rate keeps running
        const std::string prev = std::isfinite(a.mida_run_mgh) && a.mida_run_mgh > 0 ? "; the previous " + dose_str(a.mida_run_mgh) + " mg/h keeps running"
                                                                                     : "; not started (no previous rate)";
        put(2, a.mida_dose == Dose::AboveHard ? "midazolam above the hard limit: " + dose_str(a.mida_mgh) + " mg/h refused" + prev
                                              : "midazolam above the soft limit: " + dose_str(a.mida_mgh) + " mg/h waits for dose confirm midazolam" + prev);
    }
    // the operating room
    if (a.orv.arm_torn) put(3, "surgical arm tore the vessel: hemorrhage (clamp it)");
    if (a.orv.arm_locked) put(2, "arm AI locked out: benched 3 times in 10 min; clear on the console: lockout clear");
    else if (a.orv.arm_fallback) put(2, "arm AI benched: the tool is held and withdrawn");
    if (a.orv.anes_alarm.rfind("BIS above 60", 0) == 0) put(3, "BIS above 60 for 60 s: risk of awareness");
    else if (!a.orv.anes_alarm.empty()) put(2, a.orv.anes_alarm);
    if (a.orv.anes_locked) put(2, "anesthesia AI locked out: benched 3 times in 10 min; clear on the console: lockout clear");
    else if (a.orv.anes_fallback) put(2, "anesthesia AI benched: maintenance rate in charge");
    if (a.orv.vaso_on) put(1, "vasopressin running (second line after norepinephrine)");
    // the insulin pump
    if (std::isfinite(a.orv.ins_cgm) && a.orv.ins_cgm < 54) { std::snprintf(buf, sizeof buf, "severe hypoglycemia: CGM %.0f mg/dL", a.orv.ins_cgm); put(3, buf); }
    else if (std::isfinite(a.orv.ins_cgm) && a.orv.ins_cgm < 70) { std::snprintf(buf, sizeof buf, "hypoglycemia: CGM %.0f mg/dL", a.orv.ins_cgm); put(2, buf); }
    else if (std::isfinite(a.orv.ins_cgm) && a.orv.ins_cgm > 250) { std::snprintf(buf, sizeof buf, "hyperglycemia: CGM %.0f mg/dL", a.orv.ins_cgm); put(2, buf); }
    if (a.orv.ins_locked) put(2, "insulin AI locked out: benched 3 times in 10 h; clear on the console: lockout clear");
    else if (a.orv.ins_fallback) put(2, "insulin AI benched: scheduled basal in charge");
    if (a.orv.ins_suspended) put(1, "insulin suspended: low glucose predicted");
    if (a.orv.ins_silent) put(2, "insulin pump not answering: glucose not monitored; check the pump");
    // the knee exoskeleton
    if (a.orv.knee_injured) put(3, "knee beyond its anatomical range: joint injury");
    if (a.orv.knee_locked) put(2, "exoskeleton AI locked out: benched 3 times in 10 min; clear on the console: lockout clear");
    else if (a.orv.knee_fallback) put(2, "exoskeleton AI benched: the leg is held");
    return items;
}

// " (unacknowledged 5 min)": appended to an escalated alarm and to its event.
inline std::string escalation_suffix(const AlarmLatch& latch) {
    return " (unacknowledged " + std::to_string(int(latch.escalate_after / 60)) + " min)";
}

// Escalation: a medium-priority alarm marked escalate, unacknowledged for latch.escalate_after s (5 min), is shown at
// high priority until acknowledged. Raises those items to 3 (suffix appended) in place; returns them by name
// (" | "-separated) for latching. latch.escalated_event names the alarms escalated this frame.
inline std::string escalate_alarms(AlarmItems& items, AlarmLatch& latch, double t) {
    std::vector<std::string> names;
    std::vector<size_t> at;
    for (size_t i = 0; i < items.size(); ++i)
        if (items[i].prio == 2 && items[i].escalate) { names.push_back(items[i].text.substr(0, items[i].text.find(':'))); at.push_back(i); }
    const std::vector<bool> up = latch.escalate(names, t);
    const std::string after = escalation_suffix(latch);
    std::string escalated_hi;
    for (size_t k = 0; k < up.size(); ++k) if (up[k]) {
        items[at[k]].prio = 3;
        items[at[k]].text += after;
        escalated_hi += (escalated_hi.empty() ? "" : " | ") + names[k] + after;
    }
    return escalated_hi;
}

// The status line's alarms= field: "prio:text" comma-separated, spaces and commas in a text as '_' (empty: no alarm).
inline std::string alarm_list_field(AlarmItems items) {
    std::string list;
    for (auto& [prio, text, escalate] : items) {
        (void)escalate;
        for (char& c : text) if (c == ' ' || c == ',') c = '_';
        list += (list.empty() ? "" : ",") + std::to_string(prio) + ":" + text;
    }
    return list;
}

// The high-priority alarms this frame for acknowledgement and latching (vl::AlarmLatch::update), " | "-separated, without
// the escalated ones (the caller appends escalate_alarms()' result: an escalated alarm latches too). Every priority-3
// item of decide_alarms() is here, in the order of the list: each latches when it ends unacknowledged, and one that
// begins after an acknowledgement breaks the audio pause (tests/alarm_checks.cpp checks that no priority-3 item is missing).
inline std::string high_alarms(const AlarmInputs& a) {
    std::string hi;
    auto add = [&](bool on, const char* name) { if (on) hi += std::string(hi.empty() ? "" : " | ") + name; };
    add(a.deceased, "patient deceased");
    add(!a.pump_ok, "pump not answering");
    add(a.guarded && (a.air || a.air_latched), "air in line");
    add(a.guarded && a.occluded, "occlusion");
    add(a.guardian_alarm.rfind("saturated", 0) == 0, "low response to fluid");
    add(a.treat && !a.guarded, "guardian switched off");
    add(std::isfinite(a.map) && a.map < 50, "severe hypotension");
    add(a.vent_alarm_high, "ventilator alarm");
    add(a.pca_hold, "opioid held by the interlock");
    add(vent_bed(a) && std::isfinite(a.spo2) && a.spo2 < 88, "hypoxemia");
    add(ward_apnea(a), "no breath (apnea)");
    add(a.selftest_failed && !a.selftest_passed, "self-test failed");
    add(handover_high(a), "new patient not confirmed");
    add(a.orv.arm_torn, "vessel torn");
    add(a.orv.anes_alarm.rfind("BIS above 60", 0) == 0, "risk of awareness");
    add(std::isfinite(a.orv.ins_cgm) && a.orv.ins_cgm < 54, "severe hypoglycemia");
    add(a.orv.knee_injured, "knee injury");
    return hi;
}

}  // namespace vl
