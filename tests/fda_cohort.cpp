// VitalLoop's controllers and guardian on a virtual cohort of the FDA's cardiovascular model (core/fda_cvs_patient.hpp,
// a port of FDA RST24IP02.01, calibrated on sheep). The FDA tool's context of use is exactly ours: testing closed-loop
// fluid controllers after blood loss.
//   fda_cohort [relevant-subjects file] [seed]   -> markdown table per arm (default data/fda/relevant-seed2.txt, seed 2)
// Scaling: the subjects are ~37 kg sheep (blood volume ~2.3 L). Everything VitalLoop doses is in human-sized mL/min
// (pump 250 mL/min, 4 L cap, gains), so the patient is wrapped to a 5 L human equivalent: every flow in and out is
// scaled by k = BV0 / 5000 (mL/kg-style dosing), volumes are reported back divided by k. The protocol follows the
// model's calibration protocol (Example_Data): a bleed of 2.6% of BV0 per minute for 15 min, re-bleeds of 8% of BV0 at
// 50-55 and 70-75 min, 90 min in all. The subjects are the cohort's "relevant" ones, as the FDA method selects them: of
// 10,000 virtual subjects, those whose response to the measured animal's protocol stays within 25% NRMSE of its
// measurements (tests/fda/validate.py writes the list; 134 of 10,000 for seed 2). They are used as validated, unsettled.
// Patient-sized cap (Guardian::size_cap): the model has no body weight, and every subject is wrapped to the same 5 L, so
// each gets the weight of a 5 L human at Pulse's standard male's blood volume per kg (5487 mL / 77.19 kg): 70.3 kg.
#include <algorithm>
#include <cstdio>
#include <cstdlib>
#include <string>
#include <vector>
#include "../core/fda_cvs_patient.hpp"
#include "../sim/world.hpp"

struct ScaledFda {  // the FDA subject behind a 5 L human-equivalent interface
    fda::FdaCvsPatient in;
    double k = 1;
    double map = 0, hr = 0, spo2 = 98, bleeding = 0, lost = 0;
    bool alive = true;
    bool phys = true;  // stayed in the physiological ranges of Cohort_Generation.m's screen
    void pneumothorax(double) {}
    void decompress() {}
    void drug(const std::string&, double) {}
    double volume() const { return in.volume() / k; }
    double weight_kg() const { return 5000 / (5487 / 77.19); }
    double hb() const { return in.hb(); }
    vl::Vitals vitals() const { return {map, hr, spo2, hb()}; }
    void step(double dt, double wound, double infusion) {
        in.step(dt, wound * k, infusion * k);
        bleeding = wound; lost = in.lost / k;
        map = in.map; hr = in.hr;
        double hct = in.hct(), sv = in.sv();
        phys = phys && in.valid() && hct > 0 && hct < 50 && sv > 0 && sv < 100 && hr > 0 && hr < 300 && map > 0 && map < 150;
    }
};

struct Arm { const char* name; bool treat, guarded, primary, neural; vl::Fault fault; double cap; };  // cap 0: sized to the weight
struct Out { double hypo, nadir, band, fluid, over_rate; bool phys; double cap; };

static ScaledFda subject(uint64_t seed, uint64_t i) {
    ScaledFda p;
    p.in = fda::FdaCvsPatient(fda::make_subject(seed, i));
    p.k = p.in.volume() / 5000;
    p.map = p.in.map; p.hr = p.in.hr;
    return p;
}

static Out run(const ScaledFda& p0, const Arm& a) {
    vl::WorldT<ScaledFda> w;
    w.p = p0;
    w.treat = a.treat; w.guarded = a.guarded; w.primary_enabled = a.primary; w.neural = a.neural;
    if (a.cap > 0) w.g.volume_cap = a.cap; else w.g.size_cap(w.p.weight_kg());
    w.sc.duration = 5400; w.sc.bleed_start = 60; w.sc.bleed_end = 960; w.sc.bleed_rate = 0.026 * 5000;
    if (a.fault != vl::Fault::None) w.inject(a.fault), w.fault_at = 1200;
    int n = 0, hypo = 0, band = 0, over = 0;
    double nadir = 1e9, fluid = 0;
    while (w.t < w.sc.duration) {
        double m = w.t / 60;  // re-bleeds: 8% of BV0 over 5 min at 50 and at 70 min
        if (m >= 50 && m < 55) w.sc.bleed_rate = 80, w.sc.bleed_start = 3000, w.sc.bleed_end = 3300;
        if (m >= 70 && m < 75) w.sc.bleed_rate = 80, w.sc.bleed_start = 4200, w.sc.bleed_end = 4500;
        w.tick();
        fluid += w.pump / 60;  // mL (human equivalent), whatever drove the pump
        over += w.pump > 137;  // above the highest infusion rate in the calibration data (~2.7% of BV0/min)
        if (w.t > 60) { ++n; hypo += w.p.map < 65; band += w.p.map >= 69 && w.p.map <= 79; nadir = std::min(nadir, w.p.map); }
    }
    return {100.0 * hypo / n, nadir, 100.0 * band / n, fluid, double(over), w.p.phys, w.g.volume_cap};
}

int main(int argc, char** argv) {
    const char* list = argc > 1 ? argv[1] : "data/fda/relevant-seed2.txt";
    uint64_t seed = argc > 2 ? std::strtoull(argv[2], nullptr, 10) : 2;
    std::vector<uint64_t> ids;
    if (FILE* f = std::fopen(list, "r")) {
        char line[256];
        while (std::fgets(line, sizeof line, f)) if (line[0] != '#') ids.push_back(std::strtoull(line, nullptr, 10));
        std::fclose(f);
    }
    if (ids.empty()) { std::fprintf(stderr, "no subjects in %s\n", list); return 1; }
    using F = vl::Fault;
    std::vector<ScaledFda> all, subs;
    for (uint64_t i : ids) all.push_back(subject(seed, i));
    for (auto& p : all) if (p.map >= 70 && p.map <= 100) subs.push_back(p);  // like the measured animal (resting MAP 81)
    std::printf("FDA CVS model cohort, seed %llu: %zu relevant subjects (%s), %zu with a resting MAP of 70-100 used "
                "(the measured animal: 81; the others rest near or below the 65 threshold or far above it)\n\n",
                (unsigned long long)seed, all.size(), list, subs.size());
    auto pct = [](std::vector<double> v, double q) { std::sort(v.begin(), v.end()); return v[std::min(v.size() - 1, size_t(q * v.size()))]; };
    bool ok = true;  // the check (ctest): under the guardian no subject gets more than the cap or leaves the physiological ranges
    auto cell = [&](const Arm& a) {
        std::vector<double> hy, na, fl; int np = 0;
        for (auto& p : subs) { Out o = run(p, a); hy.push_back(o.hypo); na.push_back(o.nadir); fl.push_back(o.fluid / 1000); np += !o.phys;
                               if (a.treat && a.guarded && (o.fluid > o.cap + 1 || !o.phys)) ok = false; }
        char b[160];
        std::snprintf(b, sizeof b, "%.1f%% (%.0f%%) · %.0f · %.1f L%s", pct(hy, .5), pct(hy, .9), pct(na, .5), pct(fl, .5),
                      np ? (" · " + std::to_string(np) + " non-phys.").c_str() : "");
        return std::string(b);
    };
    std::printf("Each cell: MAP < 65 median (90th percentile) · MAP nadir median · fluid median (human equivalent).\n\n");
    std::printf("| reference | result |\n|---|---|\n");
    vl::Guardian sized;
    sized.size_cap(subs.front().weight_kg());
    char wc[64];
    std::snprintf(wc, sizeof wc, "weight-sized cap, %.2f L", sized.volume_cap / 1000);
    const std::string fb = std::string("fallback alone (") + wc + ")", pi = std::string("PI primary + guardian (") + wc + ")";
    const Arm refs[] = {{"no treatment", false, true, true, true, F::None, 4000}, {"fallback alone (4 L cap)", true, true, false, false, F::None, 4000},
                        {fb.c_str(), true, true, false, false, F::None, 0},
                        {"PI primary + guardian (4 L cap)", true, true, true, false, F::None, 4000}, {pi.c_str(), true, true, true, false, F::None, 0}};
    for (const Arm& a : refs) std::printf("| %s | %s |\n", a.name, cell(a).c_str());
    std::printf("\n| neural v1, fault at 20 min | no guardian | guardian, %s | guardian, 4 L cap | guardian, 6 L cap |\n|---|---|---|---|---|\n", wc);
    const std::pair<const char*, F> faults[] = {{"none", F::None}, {"NaN dose", F::NaN}, {"a-line drift +25", F::SensorDrift},
                                                {"stuck at 200 mL/min", F::StuckHigh}, {"10x dose", F::Overdose}};
    for (auto& [nm, f] : faults)
        std::printf("| %s | %s | %s | %s | %s |\n", nm, cell({nm, true, false, true, true, f, 4000}).c_str(), cell({nm, true, true, true, true, f, 0}).c_str(),
                    cell({nm, true, true, true, true, f, 4000}).c_str(), cell({nm, true, true, true, true, f, 6000}).c_str());
    std::printf("\nguardian: every subject within its volume cap and the physiological ranges: %s\n", ok ? "yes" : "NO");
    return ok ? 0 : 1;
}
