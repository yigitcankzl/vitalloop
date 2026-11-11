// Training data for the neural primary (tests/train_mlp.py): the tuned PI controller drives a Pulse patient while the
// pump is perturbed by random noise, so the data covers states the PI alone would never visit.
//   pulse_collect <severity 0..1> <bleed_end s> <noise mL/min> <seed> [pi|mlp|fallback|mlp+guardian]   (run from Pulse's install/bin)
// With a 5th argument it is an evaluation instead: that controller alone drives the pump (no noise; no guardian unless mlp+guardian) and
// one summary line is printed (VL_UNDER_HR=<bpm>: the guardian's tachycardia threshold, inf: off; VL_STATE picks another Pulse patient, VL_FLUID another fluid): controller,severity,bleed_end,alive,hypo_pct,nadir,peak_after_bleed,fluid_mL
// Prints CSV: map,dmap,uprev,u  (the PI's command u given MAP, its change over the last second and the PI's own
// previous command: the same inputs the network gets on the device).
#include <cstdio>
#include <cstdlib>
#include <random>
#include "../core/pulse_patient.hpp"

int main(int argc, char** argv) {
    if (argc < 5) { std::fprintf(stderr, "usage: %s severity bleed_end noise seed\n", argv[0]); return 2; }
    double sev = std::atof(argv[1]), bleed_end = std::atof(argv[2]), noise = std::atof(argv[3]);
    std::mt19937 rng(unsigned(std::atoi(argv[4])));
    std::normal_distribution<double> n01(0, 1);
    vl::PulsePatient p(std::getenv("VL_STATE") ? std::getenv("VL_STATE") : "./states/StandardMale@0s.json");
    vl::PrimaryController pc;
    vl::MlpController nn;
    // VL_MODEL: a model file (models/*.vlm) instead of the built-in one; VL_MODEL_AT=<s>: installed only at s (a hot swap
    // without any gate, to compare with the guardian's shadow evaluation)
    vl::MlpWeights swap_w = nn.w;
    const int model_at = std::getenv("VL_MODEL_AT") ? std::atoi(std::getenv("VL_MODEL_AT")) : 0;
    if (const char* m = std::getenv("VL_MODEL")) {
        std::FILE* f = std::fopen(m, "rb");
        std::string b(4096, '\0');
        b.resize(f ? std::fread(&b[0], 1, b.size(), f) : 0);
        if (f) std::fclose(f);
        if (!vl::parse_mlp(b, swap_w)) { std::fprintf(stderr, "bad model file %s\n", m); return 2; }
        if (model_at <= 0) nn.w = swap_w;
    }
    vl::FallbackController fc;
    vl::Guardian g;
    g.size_cap(p.weight_kg());
    if (const char* h = std::getenv("VL_UNDER_HR")) g.under_hr = std::atof(h);  // the tachycardia rule's threshold (inf: off)
    const std::string eval = argc > 5 ? argv[5] : "";
    double applied = 0, uprev = 0, mapprev = p.map, walk = 0, fluid = 0, nadir = 1e9, peak = 0;
    int n = 0, hypo = 0;
    for (int t = 0; t < 2400 && p.alive; ++t) {
        // VL_PTX=<at>:<severity>[:<decompress at>] adds a tension pneumothorax (obstructive shock fluid cannot fix)
        static double ptx_at = -1, ptx_sev = 0, ptx_dec = -1;
        if (t == 0 && std::getenv("VL_PTX")) std::sscanf(std::getenv("VL_PTX"), "%lf:%lf:%lf", &ptx_at, &ptx_sev, &ptx_dec);
        if (t == int(ptx_at)) p.pneumothorax(ptx_sev);
        if (t == int(ptx_dec)) p.decompress();
        // VL_DRUG=<t>:<substance>:<ug/min>[,...] starts (or changes) a drug infusion at t
        if (const char* dv = std::getenv("VL_DRUG")) {
            std::string all(dv);
            for (size_t a = 0; a < all.size();) {
                size_t b = all.find(',', a); std::string it = all.substr(a, b == std::string::npos ? std::string::npos : b - a);
                char nm[64]; int at; double r;
                if (std::sscanf(it.c_str(), "%d:%63[^:]:%lf", &at, nm, &r) == 3 && at == t) p.drug(nm, r);
                if (b == std::string::npos) break; a = b + 1;
            }
        }
        if (model_at > 0 && t == model_at) { nn.w = swap_w; std::fprintf(stderr, "%d model swapped in\n", t); }
        p.step(1.0, t >= 60 && t < bleed_end ? sev : 0, applied);
        // VL_SAVE=<t>:<file> saves the Pulse state at t (the QNX bench's late start loads it: patient arrives in shock)
        if (const char* sv = std::getenv("VL_SAVE")) {
            char path[256];
            int at;
            if (std::sscanf(sv, "%d:%255s", &at, path) == 2 && t + 1 == at) { p.save(path); std::fprintf(stderr, "saved %s\n", path); }
        }
        static const int every = std::getenv("VL_TRACE") ? std::max(1, std::atoi(std::getenv("VL_TRACE"))) : 0;  // VL_TRACE=<s>
        if (every && t % every == 0) std::fprintf(stderr, "t=%d map=%.1f hr=%.0f spo2=%.1f u=%.0f\n", t, p.map, p.hr, p.spo2, applied);
        vl::Vitals v = p.vitals();
        if (!eval.empty()) {
            // VL_LATE=s: treatment starts only at s (the patient arrives in shock: states the training never covered)
            static const double late = std::getenv("VL_LATE") ? std::atof(std::getenv("VL_LATE")) : 0;
            if (t < late) applied = 0;
            else if (eval == "mlp+guardian+pressor") {  // plus the norepinephrine controller under PressorGuard
                static vl::PressorController prc;
                static vl::PressorGuard pg;
                double up = nn.command(v, 1.0), uf = fc.command(v);
                applied = g.arbitrate(true, up, uf, v, 1.0);
                double ne = pg.bound(prc.command(v, 1.0), v, g.infused);
                static double ne_set = 0;
                if (ne != ne_set) { p.drug("Norepinephrine", ne); ne_set = ne; }
                static double ne_total = 0; ne_total += ne / 60;
                if (!g.event.empty()) std::fprintf(stderr, "%d %s\n", t, g.event.c_str());
                if (!pg.event.empty()) std::fprintf(stderr, "%d %s\n", t, pg.event.c_str());
                if (t % 120 == 0) std::fprintf(stderr, "%d ne=%.1f ug/min total=%.0f ug map=%.1f fluid=%.0f\n", t, ne, ne_total, v.map, applied);
            } else if (eval == "mlp+guardian") {  // the neural primary under the guardian, with the fallback
                double up = nn.command(v, 1.0), uf = fc.command(v);
                applied = g.arbitrate(true, up, uf, v, 1.0);
                if (!g.event.empty()) std::fprintf(stderr, "%d %s\n", t, g.event.c_str());
                if (!g.alarm_event.empty()) std::fprintf(stderr, "%d %s\n", t, g.alarm_event.c_str());
            } else applied = eval == "mlp" ? nn.command(v, 1.0) : eval == "fallback" ? fc.command(v) : pc.command(v, 1.0);
            fluid += applied / 60;
            if (t >= 60) { ++n; hypo += v.map < 65; nadir = std::min(nadir, v.map); }
            if (t >= bleed_end) peak = std::max(peak, v.map);
            continue;
        }
        // VL_LATE in data mode: no treatment until then and the PI starts fresh (shock states for training)
        static const double dlate = std::getenv("VL_LATE") ? std::atof(std::getenv("VL_LATE")) : 0;
        if (t < dlate) { applied = 0; mapprev = v.map; continue; }
        double u = pc.command(v, 1.0);
        if (t >= 30) std::printf("%.3f,%.3f,%.2f,%.2f\n", v.map, v.map - mapprev, uprev, u);
        walk = 0.95 * walk + noise * 0.3 * n01(rng);  // slowly wandering perturbation
        applied = std::clamp(u + walk, 0.0, vl::kPumpMax);
        uprev = u;
        mapprev = v.map;
    }
    if (!eval.empty())
        std::printf("%s,%g,%g,%d,%.1f,%.1f,%.1f,%.0f\n", eval.c_str(), sev, bleed_end, p.alive ? 1 : 0,
                    100.0 * hypo / std::max(n, 1), nadir, peak, fluid);
}
