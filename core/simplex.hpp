// The Simplex arbitration every VitalLoop therapy shares. An untrusted controller (the "primary": a learned model) and
// a simple, verifiable fallback both propose a command each cycle; this decides which one drives the actuator:
//   deadline   the primary sent nothing for deadline_cycles cycles
//   bench      the therapy's guard found the command unacceptable (its own rules: range, plausibility, under-dosing)
//   rejoin     back on the primary after rejoin_cycles valid cycles in a row that the guard also calls fit
//   lockout    benched lock_benches times within lock_window cycles: stays on the fallback until a clinician clears it
//   envelope   the primary is outside what it was validated for (not its fault: no bench counted)
//   takeover   a clinician drives (manual): no switching, no rejoin count
// What is acceptable, and the envelope applied to whatever drives the actuator, stay with each therapy's guard (fluid:
// vl::Guardian; ventilator: vl::VentGuard; surgical arm: vl::ArmGuard; anesthesia, insulin, exoskeleton: theirs). Each
// guard calls step() once per control cycle with its verdict. Plain C++17, no OS calls.
#pragma once
#include <deque>
#include <string>

namespace vl {

enum class Source { Primary, Fallback };

struct Simplex {
    int deadline_cycles = 2, rejoin_cycles = 10;
    int lock_benches = 3;
    long lock_window = 600;  // cycles (the fluid loop: 1 s each, 10 min)
    double cycle_s = 1;      // seconds per control cycle (for the lockout's wording)
    // the wording of the events (the QNX status line, the dashboard and the recordings key on the fluid loop's)
    std::string engaged = "fallback engaged: ", rejoined = "primary rejoined", locked_who = "primary";

    Source active = Source::Primary;
    bool locked = false, manual = false;
    long cycle = 0;
    int missed = 0, healthy = 0;
    std::deque<long> benches;  // cycles of the recent benches
    std::string event;         // set when something noteworthy happened this cycle

    enum class Step { None, Benched, Envelope, Rejoined };

    bool benched() const { return active == Source::Fallback; }
    // a clinician clears a lockout: the rejoin count starts from there (the cycles while locked do not count)
    void ack_lockout() { locked = false; benches.clear(); healthy = 0; }

    // One control cycle. got: a command arrived; fault: why the guard rejects it ("" when acceptable; the deadline is
    // decided here when nothing arrived); fit: the guard's extra condition for counting a valid cycle towards rejoining
    // (e.g. no longer under-dosing); envelope: non-empty when the primary is outside its validated envelope (the event
    // text). Clears and sets `event`.
    Step step(bool got, std::string fault, bool fit = true, const std::string& envelope = "") {
        event.clear();
        ++cycle;
        if (!got) {
            if (++missed >= deadline_cycles && fault.empty()) fault = "deadline missed";
        } else {
            missed = 0;
        }
        const bool ok = got && fault.empty() && fit;
        if (manual) return Step::None;  // the clinician drives: resume() of the therapy decides what follows
        if (active == Source::Primary && fault.empty() && !envelope.empty()) {
            active = Source::Fallback; healthy = 0;
            event = envelope;
            return Step::Envelope;
        }
        if (active == Source::Primary && !fault.empty()) {
            active = Source::Fallback; healthy = 0;
            event = engaged + fault;
            benches.push_back(cycle);
            while (benches.front() <= cycle - lock_window) benches.pop_front();
            if (!locked && int(benches.size()) >= lock_benches) {
                locked = true;
                event += " · alarm: " + locked_who + " locked out: benched " + std::to_string(benches.size()) + " times in " +
                         std::to_string(long(lock_window * cycle_s / 60 + 0.5)) + " min, stays on the fallback until a clinician resumes it";
            }
            return Step::Benched;
        }
        if (active == Source::Fallback) {
            healthy = ok && envelope.empty() ? healthy + 1 : 0;
            if (healthy >= rejoin_cycles && !locked) { active = Source::Primary; event = rejoined; return Step::Rejoined; }
        }
        return Step::None;
    }
};

}  // namespace vl
