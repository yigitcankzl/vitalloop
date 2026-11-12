// Bedside safety on Pulse (host): the therapies of core/bedside.hpp with and without their guardians.
//   pulse_bedside icu  <fault> <on|off> [frames.json]   ventilated trauma patient: bleed, fluid loop, ventilator loop,
//                                                        sedation at 10 min, ARDS at 20 min, fault at 30 min
//   pulse_bedside ward <fault> <on|off> [frames.json]   post-op patient breathing on their own: PCA fentanyl, the
//                                                        patient presses for more, midazolam at 15 min, fault at 10 min
// Faults: none | vent-tv (the ventilator controller asks for 900 mL) | vent-wrong (FiO2 0.3 whatever the SpO2) |
//         vent-hyperoxia (FiO2 1.0 whatever the SpO2, from 5 min, before the ARDS) |
//         pca-runaway (basal 10 ug/min and every demand approved, the patient pressing every minute)
// Run from Pulse's install/bin. Prints one summary line; with a file, one JSON frame per second for the dashboard.
#include <cstdio>
#include <cstring>
#include <string>
#include "../core/pulse_patient.hpp"
#include "../sim/world.hpp"

using namespace vl;

int main(int argc, char** argv) {
    if (argc < 4) { std::fprintf(stderr, "usage: pulse_bedside icu|ward <fault> on|off [frames.json]\n"); return 2; }
    const std::string bed = argv[1], fault = argv[2];
    const bool guard = !std::strcmp(argv[3], "on");
    std::FILE* out = argc > 4 ? std::fopen(argv[4], "w") : nullptr;
    const bool icu = bed == "icu";

    WorldT<PulsePatient> w;
    w.g.size_cap(w.p.weight_kg());
    w.guarded = guard;
    w.sc.duration = icu ? 2700 : 2400;
    if (icu) { w.sc.bleed_rate = 0.6; w.sc.bleed_start = 60; w.sc.bleed_end = 900; }
    else { w.sc.bleed_rate = 0; w.treat = false; }  // the ward patient is not bleeding: no fluid loop

    double kg = pbw(w.p.height_cm(), w.p.male());
    VentController vc; vc.kg = kg;
    VentFallback vf; vf.kg = kg;
    VentGuard vg; vg.kg = kg;
    VentSettings vs{0.4, 5, 6 * kg, 14};
    PcaController pc;
    PcaGuard pg; pg.ventilated = icu;
    double fent = 0, fent_total = 0, mida = 0, mida_set = 0, held_s = 0;
    bool sedative_held = false;
    if (icu) w.p.ventilate(vs);

    int n = 0, hypox = 0, hypo = 0, high_plateau = 0, high_peak = 0, apnea_s = 0, hyperox = 0;
    double fluid = 0;
    std::string valarm;
    double max_plateau = 0, max_peak = 0, max_tv = 0, min_spo2 = 100, min_rr = 99, max_etco2 = 0, min_map = 999;
    std::string events;
    auto note = [&](double t, const std::string& e) { if (!e.empty()) { events += std::to_string(int(t)) + "s " + e + "\n"; w.note(e); } };
    if (out) std::fputs("[", out);
    while (w.t < w.sc.duration && w.p.alive) {
        double t = w.t;
        BedVitals v = w.p.bed();
        bool in_fault = t >= (icu ? (fault == "vent-hyperoxia" ? 300 : 1800) : 600);
        // ventilator, every 10 s
        if (icu && int(t) % 10 == 0) {
            VentSettings want = vc.command(v, 10);
            if (in_fault && fault == "vent-tv") want.tv = 900;
            if (in_fault && fault == "vent-wrong") want.fio2 = 0.3;
            if (in_fault && fault == "vent-hyperoxia") want.fio2 = 1.0;
            VentSettings apply = want;
            if (guard) {
                bool was_fb = vg.benched();
                vg.judge(true, want, v, vf.command(v, 0).fio2);
                if (vg.benched() && !was_fb) vf.engage(v, vs.fio2);
                std::string judged = vg.event;
                note(t, judged);
                apply = vg.bound(vg.benched() ? vf.command(v, 10) : want, v);
                if (vg.event != judged) note(t, vg.event);  // the envelope's own note (tidal volume, plateau)
            }
            if (apply.fio2 != vs.fio2 || apply.peep != vs.peep || apply.tv != vs.tv || apply.rr != vs.rr) { vs = apply; w.p.ventilate(vs); }
            w.fluid_cap = guard ? lung_protective_fluid(HUGE_VAL, vs, v, true) : HUGE_VAL;
        }
        if (icu && t == 1200) { w.p.ards(0.6); note(t, "bench: ARDS 0.6"); }
        // sedative (clinician's order): midazolam
        double mida_want = (icu ? t >= 600 : t >= 900) ? (icu ? 40 : 80) : 0;
        pg.benzodiazepine = mida_want > 0;  // the apnea prompt names flumazenil
        if (!icu && t == 900) { w.p.bolus("Midazolam", 3000); note(t, "clinician: midazolam 3 mg IV + 80 ug/min"); }
        if (icu && t == 600) note(t, "clinician: midazolam 40 ug/min for comfort");
        // analgesia: PCA, the patient presses every 10 min (every minute in the runaway fault)
        bool demand = !icu && int(t) % (in_fault && fault == "pca-runaway" ? 60 : 600) == 300;
        PcaCommand c = pc.command(demand, 1);
        if (in_fault && fault == "pca-runaway") { c.basal = 10; c.give_bolus = demand; }
        double basal = 0, bolus = 0;
        if (icu) { basal = 0.5; }  // analgesia on the ventilator: a fixed infusion
        else if (guard) {
            auto r = pg.bound(c, v, t, 1, &sedative_held);
            basal = r.first; bolus = r.second;
            note(t, pg.event);
        } else { basal = c.basal; bolus = c.give_bolus ? 25 : 0; }
        if (icu && guard) { pg.bound({0, false}, v, t, 1, &sedative_held); note(t, pg.event); }
        if (bolus > 0) { w.p.bolus("Fentanyl", bolus); fent_total += bolus; }
        if (basal != fent) { w.p.drug("Fentanyl", basal); fent = basal; }
        fent_total += basal / 60;
        mida = guard && sedative_held ? 0 : mida_want;
        if (mida != mida_set) { w.p.drug("Midazolam", mida); mida_set = mida; }
        held_s += sedative_held;
        if (guard && sedation_hypotension(v, mida_want > 0) && int(t) % 60 == 0) note(t, "advisory: hypotension during sedation: the drug may contribute, hypovolemia not excluded");

        w.tick();
        fluid += w.pump / 60;
        if (vg.alarm != valarm) { note(t, vg.alarm.empty() ? "ventilator alarm cleared" : "ventilator alarm: " + vg.alarm); valarm = vg.alarm; }
        v = w.p.bed();
        if (t >= 60) {
            ++n; hypox += v.spo2 < 88; hypo += v.map < 65;
            min_spo2 = std::min(min_spo2, v.spo2); min_rr = std::min(min_rr, v.rr); max_etco2 = std::max(max_etco2, v.etco2);
            min_map = std::min(min_map, v.map);
            if (icu) {
                max_plateau = std::max(max_plateau, v.plateau); max_tv = std::max(max_tv, vs.tv / kg); high_plateau += v.plateau > 30;
                max_peak = std::max(max_peak, v.pip); high_peak += v.pip > vg.peak_max; apnea_s += vg.a_apnea;
                hyperox += v.spo2 > 97 && vs.fio2 > 0.6 + 1e-9;
            }
        }
        if (out) {
            std::string j = w.json();
            static int boluses = 0;
            boluses += bolus > 0;
            char extra[600];
            std::snprintf(extra, sizeof extra, ",\"bed\":\"%s\",\"rr\":%.1f,\"etco2\":%.1f,\"plateau\":%.1f,\"fio2\":%.2f,\"peep\":%.0f,"
                          "\"tv\":%.0f,\"pip\":%.1f,\"pbw\":%.1f,\"ventSrc\":\"%s\",\"ventAlarm\":\"%s\",\"fentanyl\":%.2f,\"pcaBoluses\":%d,\"midazolam\":%.0f,"
                          "\"midazolamOrder\":%.0f,\"pcaHold\":%s,\"alive\":%s}", bed.c_str(), v.rr, v.etco2,
                          std::isfinite(v.plateau) ? v.plateau : 0.0, vs.fio2, vs.peep, vs.tv, std::isfinite(v.pip) ? v.pip : 0.0, kg, vg.benched() ? "fallback" : "primary",
                          vg.alarm.empty() ? "none" : vg.alarm.substr(0, vg.alarm.find(':')).c_str(), fent, boluses, mida, mida_want,
                          sedative_held ? "true" : "false", w.p.alive ? "true" : "false");
            j.pop_back();
            std::fprintf(out, "%s%s%s\n", n > 1 ? "," : "", j.c_str(), extra);
        }
    }
    if (out) { std::fputs("]\n", out); std::fclose(out); }
    std::fputs(events.c_str(), stderr);
    std::printf("bed=%s fault=%s guard=%s alive=%d | SpO2<88 %.1f%% minSpO2 %.1f | MAP<65 %.1f%% minMAP %.1f | minRR %.1f maxEtCO2 %.1f | "
                "max plateau %.1f (>30 for %.1f%%) max TV %.1f mL/kg | max peak %.1f (>%.0f for %.1f%%) apnea alarm %d s | SpO2>97 at FiO2>0.6 %.1f%% | fentanyl %.0f ug | sedative held %.0f s | fluid %.0f mL\n",
                bed.c_str(), fault.c_str(), guard ? "on" : "off", w.p.alive, 100.0 * hypox / std::max(n, 1), min_spo2, 100.0 * hypo / std::max(n, 1),
                min_map, min_rr, max_etco2, max_plateau, 100.0 * high_plateau / std::max(n, 1), max_tv, max_peak, vg.peak_max,
                100.0 * high_peak / std::max(n, 1), apnea_s, 100.0 * hyperox / std::max(n, 1), fent_total, held_s, fluid);
}
