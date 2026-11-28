// Host checks of the alarm decision (core/alarms.hpp) the QNX guardian publishes in its status line.
//  1. Equivalence: the guardian's alarm code as it was before the decision moved into core (qnx/vl_guardian.cpp at
//     5d7d715, lines 1001-1082 and vent_alarm_codes() at 592-601, copied verbatim below, but for the places marked
//     "changed deliberately": the clinical review's alarm fixes, made in both versions) and the guardian's code now
//     (qnx/vl_guardian.cpp: fill vl::AlarmInputs, decide, escalate, latch; copied verbatim below) run side by side on the
//     same guardian state, frame by frame, over long random runs with acknowledgements, and must print the same status
//     fields (audio_paused=, latched=, alarms=) and write the same black-box notes on every frame.
//  2. Each alarm: its exact text and priority (both versions), the hypotension floor following the clinician's MAP
//     order, the high-priority list for latching, and escalation of an unacknowledged medium alarm.
#undef NDEBUG  // the checks must run in every build type
#include <cassert>
#include <cstdio>
#include <cstring>
#include <fstream>
#include <sstream>
#include <random>
#include <set>
#include "../core/alarms.hpp"
using namespace vl;

// qnx/common.hpp (QNX headers: not includable on the host), verbatim:
// Value of key in a frame line ("" if absent). event= is last and returns the rest of the line;
// other keys are only searched before it, so text inside an event can never be mistaken for a field.
inline std::string field(const std::string& line, const std::string& key) {
    std::string k = key + "=";
    size_t end = key == "event" ? line.size() : line.find(" event=");
    if (end == std::string::npos) end = line.size();
    size_t p = 0;
    if (line.compare(0, k.size(), k) != 0) {
        p = line.find(" " + k);
        if (p == std::string::npos || p >= end) return "";
        ++p;
    }
    p += k.size();
    if (key == "event") { size_t e = line.find('\n', p); return line.substr(p, e == std::string::npos ? e : e - p); }
    return line.substr(p, line.find_first_of(" \n", p) - p);
}
// Numeric field, NaN when missing or unparsable (never a silent 0).
inline double num(const std::string& line, const std::string& key) {
    std::string f = field(line, key);
    char* end;
    double v = std::strtod(f.c_str(), &end);
    return f.empty() || *end ? std::nan("") : v;
}

// The guardian's globals the alarm code reads: same names and types as in qnx/vl_guardian.cpp.
struct State {
    Guardian g;
    PressorGuard pg;
    TransfusionWatch tw;
    SensorCheck sens;
    VentGuard vg;
    PcaGuard pcag;
    Handover ho;
    OrAlarmView orv;  // the operating room: never set by the random runs (its alarms are checked in each_alarm)
    SelfTest selftest;
    LineGuard lineg;
    bool guarded = true, treat = true, pump_ok = true;
    std::string model_ready;
    const DrugLimit* pca_pending = nullptr;
    double pca_pending_v = NAN;
    Dose mida_dose = Dose::Ok;
    double mida_mgh = 0;
    bool mida_held = false;
    double mida_run_mgh = NAN;
    // the frame (judge_frames(): line, v, bv, t)
    std::string line = "t=100 bed=icu alive=1";
    Vitals v{74, 90, 97, 12};
    BedVitals bv{74, 90, 97, 14, 38, NAN};
    double t = 100;
};

// One guardian's alarm state across frames (what the alarm code writes) and its status-line fields.
struct Run : State {
    AlarmLatch alarms;
    bool audio_paused = false, apnea_on = false;
    std::string log;  // the black-box notes
    void note(double t, const std::string& e) { log += std::to_string(t) + " " + e + "\n"; }
    // as the guardian prints them after the alarm code (qnx/vl_guardian.cpp, the status line)
    std::string status(const std::string& alarm_list) const {
        std::string latched = alarms.latched;
        for (char& c : latched) if (c == ' ') c = '_';
        char s[2400];
        std::snprintf(s, sizeof s, "audio_paused=%d latched=%s alarms=%s", int(audio_paused), latched.empty() ? "none" : latched.c_str(),
                      alarm_list.empty() ? "none" : alarm_list.c_str());
        return s;
    }
};

struct Legacy : Run {
    // qnx/vl_guardian.cpp at 5d7d715, lines 592-601, verbatim but for "static" (a member here: it reads this->vg)
    // The ventilator's concurrent alarms as codes for the status line ("apnea|pressure|leak|hypoxemia|plateau", or "none").
    std::string vent_alarm_codes() {
        std::string c;
        if (vg.a_apnea) c += "apnea";
        if (vg.a_pressure) c += std::string(c.empty() ? "" : "|") + "pressure";
        if (vg.a_leak) c += std::string(c.empty() ? "" : "|") + "leak";
        if (vg.a_hypox) c += std::string(c.empty() ? "" : "|") + "hypoxemia";
        if (vg.a_plateau) c += std::string(c.empty() ? "" : "|") + "plateau";
        return c.empty() ? "none" : c;
    }
    std::string frame() {
        // qnx/vl_guardian.cpp at 5d7d715, lines 1001-1082, verbatim
            std::string alarm_list, escalated_hi;
            std::vector<std::pair<int, std::string>> items;  // (priority, text), in this order on the list
            std::vector<bool> esc;  // (changed deliberately: the clinical review's escalation scope, see `put` below)
            {
                // (changed deliberately after 38b50de, clinical review #10 / M7 / M1: a third argument marks the medium
                // alarms that escalate; only hypotension, volume cap, a-line distrusted, hypoventilation and
                // norepinephrine at the soft limit pass true below)
                auto put = [&](int prio, std::string text, bool e = false) { items.emplace_back(prio, std::move(text)); esc.push_back(e); };
                const std::string bed = field(line, "bed");
                char buf[96];
                if (num(line, "alive") == 0) put(3, "patient deceased");
                if (!pump_ok) put(3, "pump not answering");
                if (guarded && lineg.air) put(3, "air in line: pump stopped, clear the line");
                // (text changed deliberately: the air latch is released by "line clear", not by ack)
                else if (guarded && lineg.air_latched) put(3, "air cleared: fluid held until a clinician releases the line (line clear)");
                if (guarded && lineg.occluded) put(3, "occlusion: no flow delivered, check the line and the cannula");
                if (g.alarm.rfind("saturated", 0) == 0) put(3, "low response to fluid: consider obstruction or uncontrolled bleeding");
                if (treat && !guarded) put(3, "guardian switched off");
                if (std::isfinite(v.map) && v.map < 50) { std::snprintf(buf, sizeof buf, "severe hypotension: MAP %.1f", v.map); put(3, buf); }
                else if (std::isfinite(v.map) && v.map < g.order.floor && t >= 60) { std::snprintf(buf, sizeof buf, "hypotension: MAP %.1f", v.map); put(2, buf, true); }
                if (!vg.alarm_high.empty()) put(3, "ventilator: " + vent_alarm_codes());
                else if (!vg.alarm.empty()) put(2, "ventilator: " + vent_alarm_codes());
                if (g.locked) put(2, "AI locked out: benched 3 times in 10 min; clear on the console: lockout clear");
                if (pcag.hold) put(3, "opioid and sedative held by the interlock: a clinician must resume");
                if (bed == "icu" && std::isfinite(v.spo2) && v.spo2 < 88) { std::snprintf(buf, sizeof buf, "hypoxemia: SpO2 %.0f%%", v.spo2); put(3, buf); }
                if (bed == "ward" && (bv.rr < 4 || (std::isfinite(bv.etco2) && bv.etco2 < 5))) put(3, "no breath (apnea)");
                else if (bed == "ward" && (bv.rr < 9 || (std::isfinite(bv.etco2) && bv.etco2 > 45))) {
                    std::snprintf(buf, sizeof buf, "hypoventilation: RR %.0f EtCO2 %.0f", bv.rr, bv.etco2); put(2, buf, true); }
                if (selftest.failed && !selftest.passed) put(3, "pre-use self-test failed: closed loop not started");
                else if (!selftest.passed) put(1, "pre-use self-test running: closed loop not started yet");
                if (guarded && !g.manual && g.active == Source::Fallback && g.outside_envelope()) {  // ordered, not a fault
                    std::snprintf(buf, sizeof buf, "MAP target %.0f (%s): outside the AI's validated target, fallback in charge", g.order.target, g.order.name);
                    put(1, buf);
                } else if (guarded && !g.manual && g.active == Source::Fallback) put(2, "AI benched: fallback controller in charge");
                if (sens.distrust) put(2, "a-line distrusted: dosing from the cuff", true);
                else if (sens.artifact) put(1, "a-line artifact: last good value held");
                if (g.alarm.rfind("volume cap", 0) == 0) put(2, "volume cap reached: pump held at 0", true);
                // (changed deliberately: low priority, gone for the episode once acknowledged, the protocol's checks named)
                if (tw.mt && !tw.mt_acked) put(1, "massive transfusion: consider activating the protocol (ionised calcium; fibrinogen / viscoelastic tests; warming; tranexamic acid; lab Hb)");
                if (tw.low_hb) { std::snprintf(buf, sizeof buf, "low Hb: %.1f g/dL: check a lab Hb (the loop doses on pressure only)", v.hb); put(2, buf); }
                if (vg.benched() && bed == "icu") put(2, "ventilator controller benched: ARDSnet table in charge");
                if (g.manual) put(1, "closed loop suspended: the clinician drives the pump");
                if (!model_ready.empty()) put(1, "model " + model_ready + " passed shadow evaluation: waiting for clinician confirmation");
                // (changed deliberately, clinical review: high priority when less than 1 L of the carried volume cap is left)
                if (ho.unconfirmed && g.volume_cap - g.infused < 1000) {
                    std::snprintf(buf, sizeof buf, "%.0f mL left of the volume cap", std::max(0.0, g.volume_cap - g.infused));
                    put(3, std::string("new patient not confirmed: volume total kept, ") + buf + " (console: new patient KG or same patient)");
                } else if (ho.unconfirmed) put(2, "new patient not confirmed: volume total kept (console: new patient KG or same patient)");
                // (the three drug-library texts below were updated deliberately after 5d7d715, when "dose confirm" became
                // "dose confirm nor|pca|midazolam"; the rest of this copy is verbatim)
                if (guarded && treat && pg.above_soft) put(2, "norepinephrine above the soft limit: held at " + dose_str(pg.cap) + " ug/min (dose confirm nor allows the dose asked, up to " + dose_str(pg.hard) + ")", true);
                if (pca_pending) put(2, std::string("PCA program beyond the soft limit: ") + pca_pending->param + " " + dose_str(pca_pending_v) + " " + pca_pending->unit +
                                        " waits for dose confirm pca");
                // (changed deliberately with the bedside branch: a library hold keeps the previous accepted rate running)
                const std::string prev = std::isfinite(mida_run_mgh) && mida_run_mgh > 0 ? "; the previous " + dose_str(mida_run_mgh) + " mg/h keeps running"
                                                                                       : "; not started (no previous rate)";
                if (mida_held) put(2, mida_dose == Dose::AboveHard ? "midazolam above the hard limit: " + dose_str(mida_mgh) + " mg/h refused" + prev
                                                                   : "midazolam above the soft limit: " + dose_str(mida_mgh) + " mg/h waits for dose confirm midazolam" + prev);
            }
            {  // escalation: a medium-priority alarm unacknowledged for 5 min is shown at high priority until acknowledged
                std::vector<std::string> names;
                std::vector<size_t> at;
                for (size_t i = 0; i < items.size(); ++i)
                    if (items[i].first == 2 && esc[i]) { names.push_back(items[i].second.substr(0, items[i].second.find(':'))); at.push_back(i); }  // (esc[i]: changed deliberately)
                const std::vector<bool> up = alarms.escalate(names, t);
                const std::string after = " (unacknowledged " + std::to_string(int(alarms.escalate_after / 60)) + " min)";
                for (size_t k = 0; k < up.size(); ++k) if (up[k]) {
                    items[at[k]].first = 3;
                    items[at[k]].second += after;
                    escalated_hi += (escalated_hi.empty() ? "" : " | ") + names[k] + after;
                }
                if (!alarms.escalated_event.empty()) note(t, "alarm escalated to high priority" + after + ": " + alarms.escalated_event);
                for (auto& [prio, text] : items) {
                    for (char& c : text) if (c == ' ' || c == ',') c = '_';
                    alarm_list += (alarm_list.empty() ? "" : ",") + std::to_string(prio) + ":" + text;
                }
            }

            {  // the high-priority alarms this frame, for acknowledgement and latching
                std::string hi;
                auto add = [&](bool on, const char* a) { if (on) hi += std::string(hi.empty() ? "" : " | ") + a; };
                // (changed deliberately after 38b50de, clinical review R1 / H21: every high-priority item latches and
                // breaks the audio pause; patient deceased, guardian switched off, severe hypotension, ICU hypoxemia
                // and the high "new patient not confirmed" added, air in line also while air is present; list order)
                const bool apnea = field(line, "bed") == "ward" && (bv.rr < 4 || (std::isfinite(bv.etco2) && bv.etco2 < 5));
                add(num(line, "alive") == 0, "patient deceased");
                add(!pump_ok, "pump not answering");
                add(guarded && (lineg.air || lineg.air_latched), "air in line");
                add(guarded && lineg.occluded, "occlusion");
                add(g.alarm.rfind("saturated", 0) == 0, "low response to fluid");
                add(treat && !guarded, "guardian switched off");
                add(std::isfinite(v.map) && v.map < 50, "severe hypotension");
                add(!vg.alarm_high.empty(), "ventilator alarm");
                add(pcag.hold, "opioid held by the interlock");
                add(field(line, "bed") == "icu" && std::isfinite(v.spo2) && v.spo2 < 88, "hypoxemia");
                // no breath on the ward bed, whether or not the PCA is already held: its own high-priority alarm
                add(apnea, "no breath (apnea)");
                add(selftest.failed && !selftest.passed, "self-test failed");
                add(ho.unconfirmed && g.volume_cap - g.infused < 1000, "new patient not confirmed");
                if (apnea && !apnea_on) note(t, std::string("alarm: no breath: open the airway, ventilate; consider naloxone titrated in 40 ug steps") +
                                             (num(line, "midazolam") > 0 ? " (and flumazenil: a benzodiazepine is running)" : ""));
                apnea_on = apnea;
                if (!escalated_hi.empty()) hi += (hi.empty() ? "" : " | ") + escalated_hi;  // an escalated alarm latches too
                audio_paused = alarms.update(hi, t);
            }
        return status(alarm_list);
    }
};

struct Now : Run {
    std::string frame() {
        // qnx/vl_guardian.cpp now (the same place in judge_frames()), verbatim: main() checks that the lines between the
        // markers still appear in it, so this copy cannot drift from the guardian
        // >>> guardian
            std::string alarm_list;
            {
                AlarmInputs ai;
                ai.t = t;
                ai.bed = field(line, "bed");
                ai.deceased = num(line, "alive") == 0;
                ai.map = v.map; ai.spo2 = v.spo2; ai.hb = v.hb;
                ai.rr = bv.rr; ai.etco2 = bv.etco2;
                ai.pump_ok = pump_ok; ai.guarded = guarded; ai.treat = treat;
                ai.model_ready = model_ready;
                ai.take(g); ai.take(lineg); ai.take(vg); ai.take(pcag); ai.take(selftest); ai.take(sens); ai.take(tw); ai.take(ho); ai.take(pg); ai.take(orv);
                ai.pca_pending = pca_pending; ai.pca_pending_v = pca_pending_v;
                ai.mida_held = mida_held; ai.mida_dose = mida_dose; ai.mida_mgh = mida_mgh; ai.mida_run_mgh = mida_run_mgh;
                AlarmItems items = decide_alarms(ai);
                // escalation: a medium-priority alarm unacknowledged for 5 min is shown at high priority until acknowledged
                const std::string escalated_hi = escalate_alarms(items, alarms, t);
                if (!alarms.escalated_event.empty()) note(t, "alarm escalated to high priority" + escalation_suffix(alarms) + ": " + alarms.escalated_event);
                alarm_list = alarm_list_field(items);
                // the high-priority alarms this frame, for acknowledgement and latching
                std::string hi = high_alarms(ai);
                const bool apnea = ward_apnea(ai);
                if (apnea && !apnea_on) note(t, std::string("alarm: no breath: open the airway, ventilate; consider naloxone titrated in 40 ug steps") +
                                             (num(line, "midazolam") > 0 ? " (and flumazenil: a benzodiazepine is running)" : ""));
                apnea_on = apnea;
                if (!escalated_hi.empty()) hi += (hi.empty() ? "" : " | ") + escalated_hi;  // an escalated alarm latches too
                audio_paused = alarms.update(hi, t);
            }
        // <<< guardian
        return status(alarm_list);
    }
};

static int frames_compared = 0;

static bool same_latch(const AlarmLatch& a, const AlarmLatch& b) {
    if (a.latched != b.latched || a.ack_t != b.ack_t || a.since != b.since || a.escalated_event != b.escalated_event) return false;
    if (a.medium.size() != b.medium.size()) return false;
    for (auto i = a.medium.begin(), j = b.medium.begin(); i != a.medium.end(); ++i, ++j)
        if (i->first != j->first || i->second.began != j->second.began || i->second.acked != j->second.acked || i->second.up != j->second.up) return false;
    return true;
}

// Both versions on one frame of the same state: the same status fields, notes and latch state. Returns the status.
static std::string both(Legacy& l, Now& n) {
    static_cast<State&>(n) = static_cast<const State&>(l);
    const std::string a = l.frame(), b = n.frame();
    if (a != b || l.log != n.log || !same_latch(l.alarms, n.alarms)) {
        std::fprintf(stderr, "MISMATCH at t=%g line=%s\n legacy: %s\n now:    %s\n legacy log: %s\n now log:    %s\n", l.t, l.line.c_str(), a.c_str(),
                     b.c_str(), l.log.c_str(), n.log.c_str());
        std::exit(1);
    }
    ++frames_compared;
    return a;
}

// The alarms= field for one state, from a fresh guardian (no alarm history), both versions agreeing.
static std::string alarms_of(const State& s) {
    Legacy l; Now n;
    static_cast<State&>(l) = s;
    const std::string st = both(l, n);
    return st.substr(st.find("alarms=") + 7);
}
// The same through the new API directly: the high-priority list too
static AlarmInputs inputs_of(const State& s) {
    AlarmInputs ai;
    ai.t = s.t; ai.bed = field(s.line, "bed"); ai.deceased = num(s.line, "alive") == 0;
    ai.map = s.v.map; ai.spo2 = s.v.spo2; ai.hb = s.v.hb; ai.rr = s.bv.rr; ai.etco2 = s.bv.etco2;
    ai.pump_ok = s.pump_ok; ai.guarded = s.guarded; ai.treat = s.treat; ai.model_ready = s.model_ready;
    ai.take(s.g); ai.take(s.lineg); ai.take(s.vg); ai.take(s.pcag); ai.take(s.selftest); ai.take(s.sens); ai.take(s.tw); ai.take(s.ho); ai.take(s.pg);
    ai.pca_pending = s.pca_pending; ai.pca_pending_v = s.pca_pending_v; ai.mida_held = s.mida_held; ai.mida_dose = s.mida_dose; ai.mida_mgh = s.mida_mgh; ai.mida_run_mgh = s.mida_run_mgh;
    return ai;
}

static int checks = 0;
#define CHECK(c) do { assert(c); ++checks; } while (0)
static void expect(const State& s, const char* list, const char* hi = "") {
    const std::string got = alarms_of(s);
    if (got != list) { std::fprintf(stderr, "expected alarms=%s\n got      alarms=%s\n", list, got.c_str()); std::exit(1); }
    const std::string h = high_alarms(inputs_of(s));
    if (h != hi) { std::fprintf(stderr, "alarms=%s: expected high list \"%s\", got \"%s\"\n", list, hi, h.c_str()); std::exit(1); }
    checks += 2;
}

static State base() {  // a guarded closed loop past its self-test, nothing wrong
    State s;
    s.selftest.passed = true;
    return s;
}

static void each_alarm() {
    State s = base();
    expect(s, "none");
    { State x = s; x.line = "t=100 bed=icu alive=0"; expect(x, "3:patient_deceased", "patient deceased"); }
    { State x = s; x.line = "t=100 bed=icu"; expect(x, "none"); }  // a missing alive field is not a death
    { State x = s; x.pump_ok = false; expect(x, "3:pump_not_answering", "pump not answering"); }
    // infusion line
    { State x = s; x.lineg.air = x.lineg.air_latched = true; expect(x, "3:air_in_line:_pump_stopped__clear_the_line", "air in line"); }
    { State x = s; x.lineg.air_latched = true; expect(x, "3:air_cleared:_fluid_held_until_a_clinician_releases_the_line_(line_clear)", "air in line"); }
    { State x = s; x.lineg.air = true; expect(x, "3:air_in_line:_pump_stopped__clear_the_line", "air in line"); }  // latched or not
    { State x = s; x.lineg.occluded = true; expect(x, "3:occlusion:_no_flow_delivered__check_the_line_and_the_cannula", "occlusion"); }
    { State x = s; x.lineg.air = x.lineg.air_latched = x.lineg.occluded = true; x.guarded = false;  // guardian off: not its alarms
      expect(x, "3:guardian_switched_off", "guardian switched off"); }
    { State x = s; x.guarded = x.treat = false; expect(x, "none"); }  // no treatment: nothing to guard
    // the operating room (no legacy counterpart: checked on the core decision directly)
    auto orcase = [](OrAlarmView o, const char* list, const char* hi) {
        AlarmInputs a; a.t = 100; a.bed = "or"; a.orv = o; a.selftest_passed = true;
        const std::string got = alarm_list_field(decide_alarms(a)), h = high_alarms(a);
        if (got != list || h != hi) { std::fprintf(stderr, "OR alarm: got %s | %s, want %s | %s\n", got.c_str(), h.c_str(), list, hi); std::exit(1); }
        ++checks;
    };
    { OrAlarmView o; o.arm_torn = true; orcase(o, "3:surgical_arm_tore_the_vessel:_hemorrhage_(clamp_it)", "vessel torn"); }
    { OrAlarmView o; o.arm_fallback = true; orcase(o, "2:arm_AI_benched:_the_tool_is_held_and_withdrawn", ""); }
    { OrAlarmView o; o.arm_fallback = o.arm_locked = true; orcase(o, "2:arm_AI_locked_out:_benched_3_times_in_10_min;_clear_on_the_console:_lockout_clear", ""); }
    { OrAlarmView o; o.anes_alarm = "BIS above 60 for 60 s: risk of awareness"; orcase(o, "3:BIS_above_60_for_60_s:_risk_of_awareness", "risk of awareness"); }
    { OrAlarmView o; o.anes_alarm = "BIS below 40: too deep"; orcase(o, "2:BIS_below_40:_too_deep", ""); }
    { OrAlarmView o; o.ins_cgm = 50; orcase(o, "3:severe_hypoglycemia:_CGM_50_mg/dL", "severe hypoglycemia"); }
    { OrAlarmView o; o.ins_cgm = 65; o.ins_suspended = true; orcase(o, "2:hypoglycemia:_CGM_65_mg/dL,1:insulin_suspended:_low_glucose_predicted", ""); }
    { OrAlarmView o; o.ins_cgm = 260; o.ins_fallback = true; orcase(o, "2:hyperglycemia:_CGM_260_mg/dL,2:insulin_AI_benched:_scheduled_basal_in_charge", ""); }
    { OrAlarmView o; o.knee_injured = o.knee_fallback = true;
      orcase(o, "3:knee_beyond_its_anatomical_range:_joint_injury,2:exoskeleton_AI_benched:_the_leg_is_held", "knee injury"); }
    { OrAlarmView o; o.anes_fallback = o.vaso_on = true;
      orcase(o, "2:anesthesia_AI_benched:_maintenance_rate_in_charge,1:vasopressin_running_(second_line_after_norepinephrine)", ""); }
    // a locked-out AI (anesthesia, insulin): the lockout alarm replaces the bench alarm, as the arm's and the knee's
    { OrAlarmView o; o.anes_fallback = o.anes_locked = true;
      orcase(o, "2:anesthesia_AI_locked_out:_benched_3_times_in_10_min;_clear_on_the_console:_lockout_clear", ""); }
    { OrAlarmView o; o.ins_cgm = 120; o.ins_fallback = o.ins_locked = true;
      orcase(o, "2:insulin_AI_locked_out:_benched_3_times_in_10_h;_clear_on_the_console:_lockout_clear", ""); }
    { OrAlarmView o; o.knee_fallback = o.knee_locked = true;
      orcase(o, "2:exoskeleton_AI_locked_out:_benched_3_times_in_10_min;_clear_on_the_console:_lockout_clear", ""); }
    { State x = s; x.g.alarm = "saturated: MAP still below the floor"; expect(x, "3:low_response_to_fluid:_consider_obstruction_or_uncontrolled_bleeding", "low response to fluid"); }
    { State x = s; x.g.alarm = "volume cap reached"; expect(x, "2:volume_cap_reached:_pump_held_at_0"); }
    { State x = s; x.g.alarm = "deadline missed"; expect(x, "none"); }
    // MAP: severe at any order, hypotension below the order's floor (65 / 50 / 80), not in the first minute
    { State x = s; x.v.map = 49.9; expect(x, "3:severe_hypotension:_MAP_49.9", "severe hypotension"); }
    { State x = s; x.v.map = 62; expect(x, "2:hypotension:_MAP_62.0"); }
    { State x = s; x.v.map = 65; expect(x, "none"); }
    { State x = s; x.v.map = 62; x.t = 59; expect(x, "none"); }
    { State x = s; x.v.map = 49; x.t = 10; expect(x, "3:severe_hypotension:_MAP_49.0", "severe hypotension"); }
    { State x = s; x.v.map = NAN; expect(x, "none"); }
    { State x = s; x.g.order = *find_order("permissive"); x.v.map = 55; expect(x, "none"); }
    { State x = s; x.g.order = *find_order("permissive"); x.v.map = 49.5; expect(x, "3:severe_hypotension:_MAP_49.5", "severe hypotension"); }
    { State x = s; x.g.order = *find_order("head-injury"); x.v.map = 78; expect(x, "2:hypotension:_MAP_78.0"); }
    { State x = s; x.g.order = *find_order("head-injury"); x.v.map = 80; expect(x, "none"); }
    { State x = s; x.g.order = *find_order("head-injury"); x.v.map = 45; expect(x, "3:severe_hypotension:_MAP_45.0", "severe hypotension"); }
    // ventilator: high-priority subset first, else medium; the codes follow the concurrent flags
    { State x = s; x.vg.a_apnea = true; x.vg.alarm = x.vg.alarm_high = "no breath"; expect(x, "3:ventilator:_apnea", "ventilator alarm"); }
    { State x = s; x.vg.a_pressure = x.vg.a_leak = x.vg.a_plateau = true; x.vg.alarm_high = "p | l"; x.vg.alarm = "p | l | plateau";
      expect(x, "3:ventilator:_pressure|leak|plateau", "ventilator alarm"); }
    { State x = s; x.vg.a_plateau = true; x.vg.alarm = "plateau"; expect(x, "2:ventilator:_plateau"); }
    { State x = s; x.vg.a_hypox = true; x.vg.alarm = x.vg.alarm_high = "hypox"; expect(x, "3:ventilator:_hypoxemia", "ventilator alarm"); }
    { State x = s; x.vg.active = vl::Source::Fallback; expect(x, "2:ventilator_controller_benched:_ARDSnet_table_in_charge"); }
    { State x = s; x.vg.active = vl::Source::Fallback; x.line = "t=100 bed=ward alive=1"; expect(x, "none"); }  // ICU bed only
    { State x = s; x.g.locked = true; expect(x, "2:AI_locked_out:_benched_3_times_in_10_min;_clear_on_the_console:_lockout_clear"); }
    { State x = s; x.pcag.hold = true; expect(x, "3:opioid_and_sedative_held_by_the_interlock:_a_clinician_must_resume", "opioid held by the interlock"); }
    // oxygenation (ICU bed) and breathing (ward bed)
    { State x = s; x.v.spo2 = 85; expect(x, "3:hypoxemia:_SpO2_85%", "hypoxemia"); }
    { State x = s; x.v.spo2 = 88; expect(x, "none"); }
    { State x = s; x.v.spo2 = 85; x.line = "t=100 bed=ward alive=1"; expect(x, "none"); }
    { State x = s; x.line = "t=100 bed=ward alive=1"; x.bv.rr = 3; expect(x, "3:no_breath_(apnea)", "no breath (apnea)"); }
    { State x = s; x.line = "t=100 bed=ward alive=1"; x.bv.etco2 = 4; expect(x, "3:no_breath_(apnea)", "no breath (apnea)"); }
    { State x = s; x.line = "t=100 bed=ward alive=1"; x.bv.rr = 7; expect(x, "2:hypoventilation:_RR_7_EtCO2_38"); }
    { State x = s; x.line = "t=100 bed=ward alive=1"; x.bv.etco2 = 52; expect(x, "2:hypoventilation:_RR_14_EtCO2_52"); }
    { State x = s; x.line = "t=100 bed=ward alive=1"; x.bv.rr = NAN; x.bv.etco2 = NAN; expect(x, "none"); }
    { State x = s; x.bv.rr = 3; expect(x, "none"); }  // the ICU bed's breathing is the ventilator's
    // self-test
    { State x = s; x.selftest.passed = false; x.selftest.failed = true; expect(x, "3:pre-use_self-test_failed:_closed_loop_not_started", "self-test failed"); }
    { State x = s; x.selftest.passed = false; expect(x, "1:pre-use_self-test_running:_closed_loop_not_started_yet"); }
    // who doses: benched AI (medium), an order outside the AI's envelope (low: ordered, not a fault), the clinician (low)
    { State x = s; x.g.active = Source::Fallback; expect(x, "2:AI_benched:_fallback_controller_in_charge"); }
    { State x = s; x.g.active = Source::Fallback; x.g.order = *find_order("permissive");
      expect(x, "1:MAP_target_60_(permissive):_outside_the_AI's_validated_target__fallback_in_charge"); }
    { State x = s; x.g.active = Source::Fallback; x.g.order = *find_order("head-injury"); x.v.map = 85;
      expect(x, "1:MAP_target_85_(head-injury):_outside_the_AI's_validated_target__fallback_in_charge"); }
    { State x = s; x.g.active = Source::Fallback; x.g.manual = true; expect(x, "1:closed_loop_suspended:_the_clinician_drives_the_pump"); }
    // sensors
    { State x = s; x.sens.distrust = true; x.sens.artifact = 2; expect(x, "2:a-line_distrusted:_dosing_from_the_cuff"); }
    { State x = s; x.sens.artifact = 2; expect(x, "1:a-line_artifact:_last_good_value_held"); }
    // transfusion advisories
    { State x = s; x.tw.mt = true; expect(x, "1:massive_transfusion:_consider_activating_the_protocol_(ionised_calcium;_fibrinogen_/_viscoelastic_tests;_warming;_tranexamic_acid;_lab_Hb)"); }
    { State x = s; x.tw.mt = x.tw.mt_acked = true; expect(x, "none"); }  // acknowledged: gone for the episode
    { State x = s; x.tw.low_hb = true; x.v.hb = 6.43; expect(x, "2:low_Hb:_6.4_g/dL:_check_a_lab_Hb_(the_loop_doses_on_pressure_only)"); }
    // model update, handover
    { State x = s; x.model_ready = "v2"; expect(x, "1:model_v2_passed_shadow_evaluation:_waiting_for_clinician_confirmation"); }
    { State x = s; x.ho.unconfirmed = true; expect(x, "2:new_patient_not_confirmed:_volume_total_kept_(console:_new_patient_KG_or_same_patient)"); }
    { State x = s; x.ho.unconfirmed = true; x.g.infused = 3000; expect(x, "2:new_patient_not_confirmed:_volume_total_kept_(console:_new_patient_KG_or_same_patient)"); }
    { State x = s; x.ho.unconfirmed = true; x.g.infused = 3200.4;  // less than 1 L of the carried cap left: high
      expect(x, "3:new_patient_not_confirmed:_volume_total_kept__800_mL_left_of_the_volume_cap_(console:_new_patient_KG_or_same_patient)", "new patient not confirmed"); }
    { State x = s; x.ho.unconfirmed = true; x.g.infused = 4100; x.g.alarm = "volume cap reached";
      expect(x, "2:volume_cap_reached:_pump_held_at_0,3:new_patient_not_confirmed:_volume_total_kept__0_mL_left_of_the_volume_cap_(console:_new_patient_KG_or_same_patient)",
             "new patient not confirmed"); }
    // drug library holds
    { State x = s; x.pg.above_soft = true; expect(x, "2:norepinephrine_above_the_soft_limit:_held_at_30_ug/min_(dose_confirm_nor_allows_the_dose_asked__up_to_75)"); }
    { State x = s; x.pg.above_soft = true; x.pg.size(60); expect(x, "2:norepinephrine_above_the_soft_limit:_held_at_24_ug/min_(dose_confirm_nor_allows_the_dose_asked__up_to_60)"); }
    { State x = s; x.pg.above_soft = true; x.pg.confirmed = true; x.pg.confirmed_max = 45; AlarmInputs ai; ai.take(x.pg);
      assert(decide_alarms(ai).back().text == "norepinephrine above the soft limit: held at 45 ug/min (dose confirm nor allows the dose asked, up to 75)"); }
    { State x = s; x.pg.above_soft = true; x.treat = false; expect(x, "none"); }
    { State x = s; x.pg.above_soft = true; x.guarded = false; expect(x, "3:guardian_switched_off", "guardian switched off"); }
    { State x = s; x.pca_pending = &kFentanylBolus; x.pca_pending_v = 45; expect(x, "2:PCA_program_beyond_the_soft_limit:_bolus_45_ug_waits_for_dose_confirm_pca"); }
    { State x = s; x.pca_pending = &kFentanylLimit4h; x.pca_pending_v = 450; expect(x, "2:PCA_program_beyond_the_soft_limit:_limit_450_ug_per_4_h_waits_for_dose_confirm_pca"); }
    { State x = s; x.mida_held = true; x.mida_dose = Dose::AboveHard; x.mida_mgh = 18; x.mida_run_mgh = 3;
      expect(x, "2:midazolam_above_the_hard_limit:_18_mg/h_refused;_the_previous_3_mg/h_keeps_running"); }
    { State x = s; x.mida_held = true; x.mida_dose = Dose::AboveSoft; x.mida_mgh = 9.6; x.mida_run_mgh = 3;
      expect(x, "2:midazolam_above_the_soft_limit:_9.6_mg/h_waits_for_dose_confirm_midazolam;_the_previous_3_mg/h_keeps_running"); }
    { State x = s; x.mida_held = true; x.mida_dose = Dose::AboveSoft; x.mida_mgh = 9.6; x.mida_run_mgh = 0;  // nothing ran before
      expect(x, "2:midazolam_above_the_soft_limit:_9.6_mg/h_waits_for_dose_confirm_midazolam;_not_started_(no_previous_rate)"); }
    // everything at once: the order of the list
    { State x = s; x.pump_ok = false; x.lineg.occluded = x.lineg.air_latched = true; x.g.alarm = "saturated"; x.v.map = 62; x.g.locked = true;
      x.pcag.hold = true; x.line = "t=100 bed=ward alive=0"; x.bv.rr = 7; x.g.active = Source::Fallback; x.sens.artifact = 1; x.tw.mt = true;
      x.model_ready = "v2"; x.ho.unconfirmed = true; x.mida_held = true; x.mida_mgh = 9;
      expect(x, "3:patient_deceased,3:pump_not_answering,3:air_cleared:_fluid_held_until_a_clinician_releases_the_line_(line_clear),"
                "3:occlusion:_no_flow_delivered__check_the_line_and_the_cannula,3:low_response_to_fluid:_consider_obstruction_or_uncontrolled_bleeding,"
                "2:hypotension:_MAP_62.0,2:AI_locked_out:_benched_3_times_in_10_min;_clear_on_the_console:_lockout_clear,"
                "3:opioid_and_sedative_held_by_the_interlock:_a_clinician_must_resume,2:hypoventilation:_RR_7_EtCO2_38,"
                "2:AI_benched:_fallback_controller_in_charge,1:a-line_artifact:_last_good_value_held,"
                "1:massive_transfusion:_consider_activating_the_protocol_(ionised_calcium;_fibrinogen_/_viscoelastic_tests;_warming;_tranexamic_acid;_lab_Hb),"
                "1:model_v2_passed_shadow_evaluation:_waiting_for_clinician_confirmation,"
                "2:new_patient_not_confirmed:_volume_total_kept_(console:_new_patient_KG_or_same_patient),"
                "2:midazolam_above_the_soft_limit:_9_mg/h_waits_for_dose_confirm_midazolam;_not_started_(no_previous_rate)",
             "patient deceased | pump not answering | air in line | occlusion | low response to fluid | opioid held by the interlock"); }
}

// Escalation and latching through the guardian's frame code (both versions on every frame).
static void escalation() {
    Legacy l; Now n;
    static_cast<State&>(l) = base();
    l.v.map = 62;  // hypotension (medium) from t=100; the reading changes, the alarm keeps its clock
    std::string st;
    for (double t = 100; t < 400; ++t) {
        l.t = t; l.v.map = 62 + 0.1 * (int(t) % 3);
        st = both(l, n);
        CHECK(st.find("alarms=2:hypotension:_MAP_6") != std::string::npos && l.log.empty());
    }
    l.t = 400; st = both(l, n);  // 300 s unacknowledged: shown at high priority, sounds, logged once
    CHECK(st == "audio_paused=0 latched=none alarms=3:hypotension:_MAP_62.0_(unacknowledged_5_min)");
    CHECK(l.alarms.since.count("hypotension (unacknowledged 5 min)") == 1);
    CHECK(l.log == "400.000000 alarm escalated to high priority (unacknowledged 5 min): hypotension\n");
    l.t = 401; st = both(l, n);
    CHECK(st.find("alarms=3:hypotension") != std::string::npos && l.log.find("401") == std::string::npos);  // logged once
    l.alarms.ack(401.5); n.alarms = l.alarms;  // console "ack": medium again for as long as it lasts, audio paused 120 s
    l.t = 402; st = both(l, n);
    CHECK(st == "audio_paused=1 latched=none alarms=2:hypotension:_MAP_62.0");
    for (double t = 403; t < 1000; ++t) { l.t = t; st = both(l, n); }
    CHECK(st == "audio_paused=0 latched=none alarms=2:hypotension:_MAP_62.0");
    l.v.map = 74; l.t = 1000; st = both(l, n);  // ended after the ack: nothing latched
    CHECK(st == "audio_paused=0 latched=none alarms=none");
    // a second episode left unacknowledged: escalated, then it ends: latched under its escalated name
    l.v.map = 61;
    for (double t = 1001; t <= 1301; ++t) { l.t = t; st = both(l, n); }
    CHECK(st == "audio_paused=0 latched=none alarms=3:hypotension:_MAP_61.0_(unacknowledged_5_min)");
    l.v.map = 70; l.t = 1302; st = both(l, n);
    CHECK(st == "audio_paused=0 latched=hypotension_(unacknowledged_5_min) alarms=none");
    // high-priority alarms never escalate (already high); a low one never does either
    Legacy l2; Now n2;
    static_cast<State&>(l2) = base();
    l2.pump_ok = false; l2.model_ready = "v2";
    for (double t = 0; t < 700; ++t) { l2.t = t; st = both(l2, n2); }
    CHECK(st == "audio_paused=0 latched=none alarms=3:pump_not_answering,1:model_v2_passed_shadow_evaluation:_waiting_for_clinician_confirmation" && l2.log.empty());
    // ward apnea: high priority and its note once per episode (flumazenil named while midazolam runs)
    Legacy l3; Now n3;
    static_cast<State&>(l3) = base();
    l3.line = "t=100 bed=ward alive=1 midazolam=40"; l3.bv.rr = 2;
    for (double t = 100; t < 105; ++t) { l3.t = t; st = both(l3, n3); }
    CHECK(st == "audio_paused=0 latched=none alarms=3:no_breath_(apnea)");
    CHECK(l3.log == "100.000000 alarm: no breath: open the airway, ventilate; consider naloxone titrated in 40 ug steps (and flumazenil: a benzodiazepine is running)\n");
    l3.bv.rr = 12; l3.t = 105; st = both(l3, n3);
    CHECK(st == "audio_paused=0 latched=no_breath_(apnea) alarms=none");
    // the API alone: escalate_alarms() raises only the medium items marked escalate and names them for latching (a
    // medium item without the flag, here AI benched, stays medium however long it lasts)
    AlarmLatch al;
    AlarmItems items{{3, "pump not answering"}, {2, "AI benched: fallback controller in charge"}, {2, "volume cap reached: pump held at 0", true},
                     {1, "a-line artifact: last good value held"}};
    for (double t = 0; t < 300; ++t) { AlarmItems c = items; CHECK(escalate_alarms(c, al, t).empty() && c == items); }
    AlarmItems c = items;
    CHECK(escalate_alarms(c, al, 300) == "volume cap reached (unacknowledged 5 min)" && al.escalated_event == "volume cap reached");
    CHECK((c[0] == items[0] && c[1] == items[1] && c[3] == items[3] && c[2] == AlarmItem{3, "volume cap reached: pump held at 0 (unacknowledged 5 min)", true}));
    CHECK(alarm_list_field(c) == "3:pump_not_answering,2:AI_benched:_fallback_controller_in_charge,3:volume_cap_reached:_pump_held_at_0_(unacknowledged_5_min),"
                                 "1:a-line_artifact:_last_good_value_held");
    for (double t = 301; t < 3000; ++t) { AlarmItems d = items; escalate_alarms(d, al, t); CHECK(d[1] == items[1]); }
    // an escalated alarm resolved by its own console command (here dose confirm nor) leaves no latch needing an ack
    Legacy l4; Now n4;
    static_cast<State&>(l4) = base();
    l4.pg.above_soft = true;
    for (double t = 100; t <= 400; ++t) { l4.t = t; st = both(l4, n4); }
    CHECK(st.find("alarms=3:norepinephrine_above_the_soft_limit") != std::string::npos);
    l4.alarms.resolved("norepinephrine above the soft limit"); n4.alarms = l4.alarms;  // the guardian's ctl_command, dose confirm nor
    l4.pg.above_soft = false; l4.t = 401; st = both(l4, n4);
    CHECK(st == "audio_paused=0 latched=none alarms=none");
    // the same patient confirmed while "new patient not confirmed" is high (less than 1 L left): not latched either
    l4.ho.unconfirmed = true; l4.g.infused = 3500;
    for (double t = 402; t < 410; ++t) { l4.t = t; st = both(l4, n4); }
    CHECK(st.find("alarms=3:new_patient_not_confirmed") != std::string::npos);
    l4.alarms.resolved("new patient not confirmed"); n4.alarms = l4.alarms;  // ctl_command, same patient
    l4.ho.unconfirmed = false; l4.t = 410; st = both(l4, n4);
    CHECK(st == "audio_paused=0 latched=none alarms=none");
    CHECK(alarm_list_field({}).empty());
}

// Long random runs: every field the alarm code reads changes now and then, the clinician acknowledges at random.
static void random_runs(int runs, int frames, unsigned seed) {
    std::mt19937 rng(seed);
    auto u = [&] { return std::uniform_real_distribution<double>(0, 1)(rng); };
    auto one_of = [&](auto& choices) { return choices[rng() % (sizeof choices / sizeof choices[0])]; };
    const double maps[] = {NAN, 30, 45, 49.94, 50, 52, 58, 62, 64.4, 66, 72, 78, 79.96, 82, 90};
    const double spo2s[] = {NAN, 80, 87.6, 88, 95, 99}, hbs[] = {NAN, 5.96, 6.43, 9, 13};
    const double rrs[] = {NAN, 0, 3.9, 4, 7.4, 8.6, 9, 14}, etco2s[] = {NAN, 0, 4.9, 5, 30, 45, 45.2, 60};
    const char* beds[] = {"icu", "ward", "", "icu", "ward"};
    const char* alives[] = {" alive=1", " alive=0", "", " alive=1", " alive=1", " alive=1"};
    const char* midas[] = {"", " midazolam=0", " midazolam=40", " midazolam=80"};
    const char* galarms[] = {"", "", "saturated: MAP below the floor at the maximum rate", "volume cap reached: 4000 mL", "deadline missed", "saturatedX"};
    const char* readies[] = {"", "", "v2", "v3"};
    const DrugLimit* pendings[] = {nullptr, nullptr, &kFentanylBolus, &kFentanylBasal, &kFentanylLockout, &kFentanylLimit4h};
    const double pending_vs[] = {45, 0.6, 4, 450, NAN};
    const Dose doses[] = {Dose::Ok, Dose::AboveSoft, Dose::AboveHard};
    const double mghs[] = {0, 7.2, 9.6, 18, 2.4000000001}, mida_runs[] = {NAN, 0, 3, 7.2};
    const double kgs[] = {NAN, 20, 60, 77.2, 120, 300};
    const double infuseds[] = {0, 0, 1500, 2999.5, 3000.5, 3900, 4200};
    std::set<std::string> seen;  // "priority:name" of every alarm the old code raised
    long latched_frames = 0, paused_frames = 0;
    for (int r = 0; r < runs; ++r) {
        Legacy l; Now n;
        std::string bed = "icu", alive = " alive=1", mida;
        const double p0 = 1.0;  // first frame: every field drawn
        double p = p0, t = r % 3 == 0 ? 0 : 50 * (r % 7);
        for (int f = 0; f < frames; ++f, t += 1, p = 1.0 / 300) {
            State& s = l;
            auto maybe = [&](auto& field, auto value) { if (u() < p) field = value; };
            auto coin = [&](bool& b, double prob_true) { if (u() < p) b = u() < prob_true; };
            maybe(bed, std::string(one_of(beds))); maybe(alive, std::string(one_of(alives))); maybe(mida, std::string(one_of(midas)));
            s.line = "t=" + std::to_string(int(t)) + " bed=" + bed + alive + mida;
            if (bed.empty()) s.line = "t=" + std::to_string(int(t)) + alive + mida;
            s.t = t;
            if (u() < p * 4) s.v.map = one_of(maps);
            else if (std::isfinite(s.v.map) && u() < 0.2) s.v.map += u() < 0.5 ? 0.1 : -0.1;  // a changing reading
            maybe(s.v.spo2, one_of(spo2s)); maybe(s.v.hb, one_of(hbs)); maybe(s.bv.rr, one_of(rrs)); maybe(s.bv.etco2, one_of(etco2s));
            coin(s.pump_ok, 0.85); coin(s.guarded, 0.85); coin(s.treat, 0.85);
            coin(s.lineg.air, 0.2); coin(s.lineg.air_latched, 0.3); coin(s.lineg.occluded, 0.2);
            maybe(s.g.alarm, std::string(one_of(galarms))); maybe(s.g.order, kMapOrders[rng() % 3]);
            coin(s.g.locked, 0.2); coin(s.g.manual, 0.2);
            if (u() < p) s.g.active = u() < 0.3 ? Source::Fallback : Source::Primary;
            coin(s.vg.a_apnea, 0.2); coin(s.vg.a_pressure, 0.2); coin(s.vg.a_leak, 0.2); coin(s.vg.a_hypox, 0.2); coin(s.vg.a_plateau, 0.2);
            if (u() < p) s.vg.alarm_high = u() < 0.3 ? "a high-priority ventilator alarm" : "";
            if (u() < p) s.vg.alarm = u() < 0.4 ? "a ventilator alarm" : "";
            { bool f = s.vg.benched(); coin(f, 0.2); s.vg.active = f ? vl::Source::Fallback : vl::Source::Primary; }; coin(s.pcag.hold, 0.2);
            coin(s.selftest.passed, 0.8); coin(s.selftest.failed, 0.3);
            coin(s.sens.distrust, 0.2);
            if (u() < p) s.sens.artifact = u() < 0.7 ? 0 : int(rng() % 13);
            coin(s.tw.mt, 0.2); coin(s.tw.low_hb, 0.2); coin(s.ho.unconfirmed, 0.2); coin(s.pg.above_soft, 0.2);
            if (u() < p) s.pg.size(one_of(kgs));
            maybe(s.model_ready, std::string(one_of(readies)));
            maybe(s.pca_pending, one_of(pendings)); maybe(s.pca_pending_v, one_of(pending_vs));
            coin(s.mida_held, 0.3); maybe(s.mida_dose, one_of(doses)); maybe(s.mida_mgh, one_of(mghs)); maybe(s.mida_run_mgh, one_of(mida_runs));
            if (u() < p) s.g.infused = one_of(infuseds);
            if (u() < 0.003) { l.alarms.ack(t - 0.5); n.alarms.ack(t - 0.5); s.tw.ack_mt(); }  // the console's "ack" between frames
            if (u() < p) s.tw.mt_acked = false;  // a new massive-transfusion episode
            const std::string st = both(l, n);
            {  // every priority-3 item (escalated ones aside) has its entry on the high-priority list for latching
                const AlarmInputs ai = inputs_of(l);
                const std::string h = high_alarms(ai);
                int n3 = 0, nh = h.empty() ? 0 : 1;
                for (const AlarmItem& it : decide_alarms(ai)) n3 += it.prio == 3;
                for (size_t k = h.find(" | "); k != std::string::npos; k = h.find(" | ", k + 3)) ++nh;
                if (n3 != nh) { std::fprintf(stderr, "high list \"%s\" misses a priority-3 item (%d items)\n", h.c_str(), n3); std::exit(1); }
                ++checks;
            }
            if (st.find("latched=none") == std::string::npos) ++latched_frames;
            if (st.find("audio_paused=1") != std::string::npos) ++paused_frames;
            std::string list = st.substr(st.find("alarms=") + 7);
            if (list == "none") continue;
            for (size_t a = 0; a <= list.size();) {
                size_t e = list.find(',', a);
                std::string item = list.substr(a, e == std::string::npos ? std::string::npos : e - a);
                std::string name = item.substr(0, item.find(':', 2));
                if (item.find("(unacknowledged_5_min)") != std::string::npos) name += " escalated";
                seen.insert(name);
                if (e == std::string::npos) break;
                a = e + 1;
            }
        }
    }
    // the random runs reached every alarm at each priority it can have, escalation, latching and the audio pause
    const char* expected[] = {
        "3:patient_deceased", "3:pump_not_answering", "3:air_in_line", "3:air_cleared", "3:occlusion", "3:low_response_to_fluid",
        "3:guardian_switched_off", "3:severe_hypotension", "2:hypotension", "3:hypotension escalated", "3:ventilator", "2:ventilator",
        "2:AI_locked_out", "3:opioid_and_sedative_held_by_the_interlock", "3:hypoxemia",
        "3:no_breath_(apnea)", "2:hypoventilation", "3:hypoventilation escalated", "3:pre-use_self-test_failed", "1:pre-use_self-test_running",
        "1:MAP_target_60_(permissive)", "1:MAP_target_85_(head-injury)", "2:AI_benched", "2:a-line_distrusted",
        "3:a-line_distrusted escalated", "1:a-line_artifact", "2:volume_cap_reached", "3:volume_cap_reached escalated", "1:massive_transfusion",
        "2:low_Hb", "2:ventilator_controller_benched", "1:closed_loop_suspended", "1:model_v2_passed_shadow_evaluation",
        "1:model_v3_passed_shadow_evaluation", "2:new_patient_not_confirmed", "3:new_patient_not_confirmed",
        "2:norepinephrine_above_the_soft_limit", "3:norepinephrine_above_the_soft_limit escalated", "2:PCA_program_beyond_the_soft_limit",
        "2:midazolam_above_the_hard_limit", "2:midazolam_above_the_soft_limit"};
    // (changed deliberately with the clinical review's escalation scope: only hypotension, volume cap, a-line distrusted,
    // hypoventilation and norepinephrine at the soft limit escalate; the other medium alarms never reach high priority)
    for (const char* e : expected) {
        if (!seen.count(e)) { std::fprintf(stderr, "random runs never produced %s\n", e); std::exit(1); }
        ++checks;
    }
    CHECK(seen.size() == sizeof expected / sizeof expected[0]);  // and nothing else
    CHECK(latched_frames > 0 && paused_frames > 0);
    std::printf("random runs: %d runs x %d frames, %zu distinct alarm/priority pairs, %ld frames with a latched alarm, %ld with audio paused\n",
                runs, frames, seen.size(), latched_frames, paused_frames);
}

static std::string slurp(const std::string& path) {
    std::ifstream f(path);
    std::stringstream ss;
    ss << f.rdbuf();
    return ss.str();
}

int main(int argc, char** argv) {
    if (argc > 1) {  // the source tree: the copy of the guardian's alarm code above must be the guardian's code
        const std::string me = slurp(std::string(argv[1]) + "/tests/alarm_checks.cpp"), guardian = slurp(std::string(argv[1]) + "/qnx/vl_guardian.cpp");
        const size_t a = me.find("// >>> guardian\n"), b = me.find("        // <<< guardian\n");
        assert(a != std::string::npos && b != std::string::npos && b > a && !guardian.empty());
        const std::string block = me.substr(a + std::strlen("// >>> guardian\n"), b - a - std::strlen("// >>> guardian\n"));
        if (block.size() < 500 || guardian.find(block) == std::string::npos) {
            std::fprintf(stderr, "tests/alarm_checks.cpp: the copy of the guardian's alarm code is not in qnx/vl_guardian.cpp any more\n");
            return 1;
        }
        ++checks;
        std::printf("the guardian's alarm code (%zu bytes) is the code tested here\n", block.size());
    }
    each_alarm();
    escalation();
    random_runs(200, 2000, 11);
    std::printf("alarm_checks: %d checks passed, %d frames identical between the guardian's old and new alarm code\n", checks, frames_compared);
    return 0;
}
