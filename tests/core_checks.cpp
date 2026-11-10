// Small checks of guardian logic the scenario tests do not reach: clinician takeover and resume, model probation.
#undef NDEBUG  // the checks must run in every build type
#include <cassert>
#include <cstdio>
#include "../core/vitalloop.hpp"
using namespace vl;

int main() {
    Vitals low{60, 110, 97, 10}, ok{74, 90, 97, 10};
    // takeover: the clinician's rate drives, bounded by the step limit; the primary cannot take over meanwhile
    Guardian g;
    g.take_over(400);  // clamped to the pump's maximum
    assert(g.manual_rate == kPumpMax);
    double u = g.arbitrate(true, 0, 0, low, 1);
    assert(u == g.max_step);  // step limit still applies
    for (int i = 0; i < 20; ++i) g.arbitrate(true, NAN, 0, low, 1);  // a broken primary while manual: no switch
    assert(g.active == Source::Primary && g.manual);
    g.take_over(100);
    for (int i = 0; i < 10; ++i) u = g.arbitrate(true, 0, 0, ok, 1);
    assert(u == 100);
    // resume: what was given by hand counts against the cap; closed loop restarts on the fallback, primary rejoins later
    double before = g.infused;
    g.resume(500);
    assert(!g.manual && g.infused == before + 500 && g.active == Source::Fallback);
    int n = 0;
    while (g.active == Source::Fallback && n < 50) { g.arbitrate(true, 20, 20, ok, 1); ++n; }
    assert(g.active == Source::Primary && n == g.rejoin_cycles);
    g.resume(NAN);  // garbage input adds nothing
    assert(std::isfinite(g.infused));

    // probation: a bench for the model's own reason within the window rolls back, a deadline does not, after it nothing
    Probation p;
    p.start("v1", "");
    assert(!p.update("") && !p.update("fallback engaged: deadline missed") && !p.update("fallback engaged: primary process died (connection closed)"));
    assert(p.update("fallback engaged: implausible: high rate while MAP above the band"));
    assert(!p.update("fallback engaged: non-finite command"));  // already over
    p.start("v1", "");
    for (int i = 0; i < p.frames; ++i) assert(!p.update(""));
    assert(!p.update("fallback engaged: non-finite command"));
    std::puts("core checks passed");
}
