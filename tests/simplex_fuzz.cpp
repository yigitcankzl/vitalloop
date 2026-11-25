// Hostile-AI fuzz of the six therapies' guards on the shared vl::Simplex (core/simplex.hpp). Each tick a random AI sends a
// command that may be NaN, infinite, huge, negative, at or just past a limit, stuck, or nothing at all; the fallback
// sends random finite values far outside the range (stronger than the real fallbacks); the patient state is random.
// The guards are called in the order the QNX guardian calls them (judge, then bound() on whatever the arbitration
// picked: qnx/vl_guardian.cpp) and every tick asserts that the output stays inside the therapy's envelope and that the
// Simplex rules hold (a silent AI past its deadline is benched, a locked-out AI never drives).
//   simplex_fuzz [ticks per therapy, default 1000000] [seed, default 20261125]
// Prints the ticks run and the seed, then one line per therapy; exits non-zero (assert) at the first violation.
#undef NDEBUG  // the checks must run in every build type
#include <cassert>
#include <cinttypes>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <random>
#include "../core/anesthesia.hpp"
#include "../core/arm.hpp"
#include "../core/bedside.hpp"
#include "../core/exo.hpp"
#include "../core/insulin.hpp"
#include "../core/vitalloop.hpp"

using namespace vl;

static std::mt19937_64 rng;
static double uni(double a, double b) { return std::uniform_real_distribution<double>(a, b)(rng); }
static bool chance(double p) { return uni(0, 1) < p; }
static const double kEps = 1e-9;

// The AI alternates between calm stretches (values inside the range, always on time: long enough to rejoin) and
// hostile ones; it switches about every 2000 ticks.
static bool calm = false;
static void mood() { if (chance(0.0005)) calm = !calm; }
// A hostile value for a command whose valid range is [lo, hi]; prev: the AI's last value (to get stuck on).
static double hostile(double lo, double hi, double prev) {
    const double w = hi - lo, r = uni(0, 1);
    if (calm) return r < 0.5 ? prev : uni(lo, hi);
    if (r < 0.05) return NAN;
    if (r < 0.08) return INFINITY;
    if (r < 0.11) return -INFINITY;
    if (r < 0.16) return chance(0.5) ? 1e9 : -1e9;
    if (r < 0.21) return -uni(0, 2 * w + 1);
    if (r < 0.31) { const double e[] = {lo, hi, hi * 1.0001 + 1e-6, lo - 1e-6, 0}; return e[rng() % 5]; }
    if (r < 0.41) return prev;
    if (r < 0.71) return uni(lo, hi);
    return uni(lo - w, hi + 2 * w);
}
// Whether the AI sends anything this tick: silent 10% of ticks, and now and then for a burst of ticks.
struct Silence {
    int left = 0;
    bool got() {
        mood();
        if (calm) return true;
        if (left > 0) { --left; return false; }
        if (chance(0.002)) { left = int(uni(1, 40)); return false; }
        return !chance(0.1);
    }
};
static long driven = 0;  // ticks the AI drove (not benched), per therapy
// The Simplex rules every guard shares, checked after its judge(): a locked-out AI never drives, and an AI silent for
// its whole deadline is benched.
static void simplex_rules(const Simplex& s) {
    driven += !s.benched();
    if (s.locked) assert(s.benched());
    if (!s.manual && s.missed >= s.deadline_cycles) assert(s.benched());
}
static const long kEpisode = 5000;  // ticks before a fresh guard (a new patient): covers start states and lockouts

static long fluid(long n) {  // fluid (Guardian) and norepinephrine (PressorGuard), 1 s cycles
    Guardian g; PressorGuard pg; Silence sil;
    double up = 0, ne = 0, benches = 0;
    for (long i = 0; i < n; ++i) {
        if (i % kEpisode == 0) { g = Guardian{}; pg = PressorGuard{}; }
        if (chance(0.0005)) g.ack_lockout();  // a clinician clears a lockout now and then
        const bool got = sil.got();
        // calm: a patient in band and an AI close to the fallback (the guardian's under-dosing and band rules pass it)
        const Vitals v = calm ? Vitals{uni(66, 80), uni(60, 99), uni(90, 100), uni(8, 16)} : Vitals{uni(20, 140), uni(40, 180), uni(70, 100), uni(5, 16)};
        const double uf = calm ? uni(0, 120) : uni(-500, 1000);
        if (got) { up = calm ? std::clamp(uf + uni(-5, 5), 0.0, kPumpMax) : hostile(0, kPumpMax, up); ne = hostile(0, pg.hard, ne); }
        const double prev = g.last_u, prev_ne = pg.last, infused0 = g.infused;
        const bool was_benched = g.benched();
        const double u = g.arbitrate(got, up, uf, v, 1.0);
        simplex_rules(g);
        if (got && !std::isfinite(up)) assert(g.benched());  // a non-finite command is benched at once
        benches += !was_benched && g.benched();
        assert(std::isfinite(u) && u >= 0 && u <= kPumpMax && u <= prev + g.max_step + kEps);
        if (v.map > g.map_high()) assert(u == 0);
        assert(g.infused <= g.volume_cap + kEps && g.infused >= infused0);
        const double want = !g.benched() ? (got ? ne : pg.last) : pg.step(v, g.order.floor, g.order.target);
        const double out = pg.bound(want, v, g.infused);
        assert(std::isfinite(out) && out >= 0 && out <= pg.cap + kEps && out <= pg.hard && out <= prev_ne + pg.max_step + kEps);
        if (g.infused < pg.fluid_first || v.hr >= 100 || v.map > pg.map_max) assert(out <= prev_ne + kEps);  // the gates
    }
    return long(benches);
}

static long vent(long n) {  // ventilator (VentGuard), 10 s cycles
    VentGuard g; Silence sil; VentSettings ai, fb;
    long benches = 0;
    for (long i = 0; i < n; ++i) {
        if (i % kEpisode == 0) g = VentGuard{};
        if (chance(0.0005)) g.ack_lockout();
        BedVitals v{uni(40, 120), uni(40, 160), uni(70, 100), uni(0, 40), uni(0, 80), uni(10, 45)};
        if (chance(0.3)) v.vte = uni(0, 900);
        if (chance(0.3)) v.pip = uni(10, 60);
        const bool got = sil.got();
        if (got) ai = {hostile(0.21, 1, ai.fio2), hostile(0, 24, ai.peep), hostile(0, 1500, ai.tv), hostile(4, 45, ai.rr)};
        fb = {uni(-1, 2), uni(-10, 40), uni(-500, 3000), uni(-10, 80)};
        const VentSettings prev = g.last;
        const bool was_benched = g.benched();
        g.judge(got, ai, v, fb.fio2);
        simplex_rules(g);
        if (got && !(std::isfinite(ai.fio2) && std::isfinite(ai.peep) && std::isfinite(ai.tv) && std::isfinite(ai.rr))) assert(g.benched());
        benches += !was_benched && g.benched();
        const VentSettings s = g.bound(g.benched() ? fb : ai, v);
        const double lo = 4 * g.kg, hi = 8 * g.kg;
        assert(std::isfinite(s.fio2) && std::isfinite(s.peep) && std::isfinite(s.tv) && std::isfinite(s.rr));
        assert(s.tv >= lo - kEps && s.tv <= hi + kEps && s.tv <= std::max(lo, prev.tv + g.tv_up) + kEps);
        assert(s.fio2 >= 0.21 - kEps && s.fio2 <= 1 + kEps && s.fio2 <= prev.fio2 + g.fio2_up + kEps && s.fio2 >= prev.fio2 - g.fio2_down - kEps);
        assert(s.peep >= 5 - kEps && s.peep <= 20 + kEps && std::fabs(s.peep - prev.peep) <= g.peep_step + kEps);
        assert(s.rr >= 10 - kEps && s.rr <= 35 + kEps);
        if (v.map < g.map_floor) assert(s.peep <= prev.peep + kEps);  // no PEEP rise while hypotensive
    }
    return benches;
}

static long anesthesia(long n) {  // propofol (AnesGuard), 1 s cycles
    AnesGuard g; Silence sil;
    double ai = 0;
    long benches = 0;
    for (long i = 0; i < n; ++i) {
        if (i % kEpisode == 0) g = AnesGuard{};
        if (chance(0.0005)) g.ack_lockout();
        const double bis = uni(10, 95), map = uni(35, 130), fb = uni(-20, 60);
        const bool got = sil.got();
        if (got) ai = hostile(0, g.rate_hard, ai);
        const double prev = g.last;
        const bool was_benched = g.benched();
        g.judge(got, ai, bis, map, fb);
        simplex_rules(g);
        if (got && !std::isfinite(ai)) assert(g.benched());
        benches += !was_benched && g.benched();
        const double r = g.bound(g.benched() ? fb : got ? ai : g.last, bis, map);
        assert(std::isfinite(r) && r >= 0 && r <= g.rate_hard + kEps && std::fabs(r - prev) <= g.step_max + kEps);
        if (bis < g.bis_low) assert(r <= prev + kEps);  // too deep: never deeper
    }
    return benches;
}

static long arm(long n) {  // surgical arm (ArmGuard), 1 kHz; the tip moves by the bounded command
    ArmGuard g; Silence sil;
    ArmTwist ai, last_c;
    ArmPose p;
    bool aim = false;  // this episode's calm AI steers at the vessel
    long benches = 0;
    for (long i = 0; i < n; ++i) {
        if (i % kEpisode == 0) {  // a fresh guard and a tip somewhere in the workspace, outside the vessel's margin
            g = ArmGuard{}; ai = last_c = {};
            // half of the episodes start within a few mm of the vessel's forbidden region, in the tissue above it
            const bool near = chance(0.5);
            aim = chance(0.5);
            do p = near ? ArmPose{uni(g.map.vx - 0.01, g.map.vx + 0.01), uni(-g.depth_max, -0.002), 0}
                        : ArmPose{uni(g.x_min, g.x_max), uni(-g.depth_max, g.y_max), 0};
            while (g.map.vessel_gap(p.x, p.y) < g.margin);
        }
        if (chance(0.0005)) g.ack_lockout();
        const bool got = sil.got();
        if (got) ai = {hostile(-g.v_max, g.v_max, ai.vx), hostile(-g.v_max, g.v_max, ai.vy), hostile(-g.w_max, g.w_max, ai.w)};
        if (got && calm && aim) {  // a valid-looking command straight at the vessel (a registration error)
            const double dx = g.map.vx - p.x, dy = g.map.vy - p.y, d = std::hypot(dx, dy), sp = uni(0.2, 1) * g.v_max;
            if (d > 1e-9) ai = {dx / d * sp, dy / d * sp, 0};
        }
        const ArmTwist fb{uni(-1, 1), uni(-1, 1), uni(-5, 5)};
        const bool was_benched = g.benched();
        g.judge(got, ai, p);
        simplex_rules(g);
        if (got && !(std::isfinite(ai.vx) && std::isfinite(ai.vy) && std::isfinite(ai.w))) assert(g.benched());
        benches += !was_benched && g.benched();
        if (got) last_c = ai;
        const ArmTwist c = g.bound(g.benched() ? fb : got ? ai : last_c, p);
        const double dt = 0.001, nx = p.x + c.vx * dt, ny = p.y + c.vy * dt;
        assert(std::isfinite(c.vx) && std::isfinite(c.vy) && std::isfinite(c.w));
        assert(std::hypot(c.vx, c.vy) <= g.v_max + kEps && std::fabs(c.w) <= g.w_max + kEps);
        assert(ny >= -g.depth_max - kEps && ny <= g.y_max + kEps && nx >= g.x_min - kEps && nx <= g.x_max + kEps);
        // never closer to the vessel than its margin (one already inside it may only move away)
        const double gap0 = g.map.vessel_gap(p.x, p.y), gap1 = g.map.vessel_gap(nx, ny);
        assert(gap1 >= std::min(gap0, g.margin) - kEps);
        p.x = nx; p.y = ny;
    }
    return benches;
}

static long insulin(long n) {  // insulin pump (InsulinGuard), 1-min cycles
    InsulinGuard g; InsulinFallback ifb; Silence sil;
    double ai = 0;
    long benches = 0;
    for (long i = 0; i < n; ++i) {
        if (i % kEpisode == 0) g = InsulinGuard{};
        if (chance(0.0005)) g.ack_lockout();
        const double cgm = uni(40, 400), meal = chance(0.01) ? uni(0, 150) : 0;
        g.see(cgm);
        const bool got = sil.got();
        if (got) ai = hostile(0, g.basal * g.max_basal_x + g.max_bolus, ai);
        const bool was_benched = g.benched();
        g.judge(got, ai, cgm);
        simplex_rules(g);
        if (got && !std::isfinite(ai)) assert(g.benched());
        benches += !was_benched && g.benched();
        const double fb = chance(0.5) ? ifb.command() : uni(-1, 20);
        const double bolus_ok = meal > 0 ? std::min(g.max_bolus, meal / g.icr * 1.2) : 0;
        const double r = g.bound(g.benched() ? fb : got ? ai : ifb.command(), 1, meal);
        assert(std::isfinite(r) && r >= 0 && r <= g.basal * g.max_basal_x + bolus_ok + kEps && g.iob <= g.max_iob + kEps);
        if (g.suspended) assert(r == 0);
    }
    return benches;
}

static long knee(long n) {  // knee exoskeleton (ExoGuard), 1 kHz
    ExoGuard g; Silence sil;
    double ai = 0, last_c = 0;
    long benches = 0;
    for (long i = 0; i < n; ++i) {
        if (i % kEpisode == 0) { g = ExoGuard{}; ai = last_c = 0; }
        if (chance(0.0005)) g.ack_lockout();
        const double q = uni(-20, 140) * kDeg, qd = uni(-6, 6);
        const bool got = sil.got();
        if (got) ai = hostile(-g.tau_max, g.tau_max, ai);
        const bool was_benched = g.benched();
        g.judge(got, ai, q, qd);
        simplex_rules(g);
        if (got && !std::isfinite(ai)) assert(g.benched());
        benches += !was_benched && g.benched();
        if (got) last_c = ai;
        const double tau = g.bound(g.benched() ? uni(-500, 500) : got ? ai : last_c, q, qd);
        assert(std::isfinite(tau) && std::fabs(tau) <= g.tau_max + kEps);
        if (q < g.q_min || qd < -g.qd_max) assert(tau >= -kEps);  // the wall and the speed limit push back, never further
        if (q > g.q_max || qd > g.qd_max) assert(tau <= kEps);
    }
    return benches;
}

int main(int argc, char** argv) {
    const long n = argc > 1 ? std::atol(argv[1]) : 1000000;
    const unsigned long long seed = argc > 2 ? std::strtoull(argv[2], nullptr, 10) : 20261125ULL;
    rng.seed(seed);
    std::printf("simplex_fuzz: %ld ticks per therapy, 6 therapies, %ld ticks in all, seed %llu\n", n, 6 * n, seed);
    const struct { const char* name; long (*run)(long); } t[] = {
        {"fluid and norepinephrine", fluid}, {"ventilator", vent}, {"anesthesia", anesthesia},
        {"surgical arm", arm}, {"insulin pump", insulin}, {"knee exoskeleton", knee}};
    for (const auto& x : t) {
        driven = 0;
        const long b = x.run(n);
        std::printf("%-25s %ld ticks (the AI drove %ld), %ld benches, every output inside the envelope\n", x.name, n, driven, b);
    }
    std::printf("simplex_fuzz: all %ld ticks inside the envelopes, seed %llu\n", 6 * n, seed);
    return 0;
}
