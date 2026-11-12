// The Simplex arbitration every VitalLoop therapy shares. An untrusted controller (the "primary": a learned model) and
// a simple, verifiable fallback both propose a command each cycle; this decides which one drives the actuator:
//   deadline   the primary sent nothing for deadline_cycles cycles
//   bench      the therapy's guard found the command unacceptable (its own rules: range, plausibility, under-dosing)
//   rejoin     back on the primary after rejoin_cycles valid cycles in a row that the guard also calls fit (an
//              isolated cycle with no new command inside the deadline pauses the count)
//   lockout    benched lock_benches times within lock_window cycles: stays on the fallback until a clinician clears it
//   envelope   the primary is outside what it was validated for (not its fault: no bench counted)
//   takeover   a clinician drives (manual): no switching, no rejoin count
// What is acceptable, and the envelope applied to whatever drives the actuator, stay with each therapy's guard (fluid:
// vl::Guardian; ventilator: vl::VentGuard; surgical arm: vl::ArmGuard; anesthesia, insulin, exoskeleton: theirs). Each
// guard calls step() once per control cycle with its verdict. Plain C++17, no OS calls.
#pragma once
#include <cmath>
#include <cstddef>
#include <deque>
#include <string>
#include <utility>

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
    long last_skip = -1000000;  // the last cycle without a new command while on the fallback
    std::deque<long> benches;  // cycles of the recent benches
    std::string event;         // set when something noteworthy happened this cycle

    enum class Step { None, Benched, Envelope, Rejoined };

    bool benched() const { return active == Source::Fallback; }
    // a clinician clears a lockout: the rejoin count starts from there (the cycles while locked do not count)
    void ack_lockout() { locked = false; benches.clear(); healthy = 0; }
    // A restart of the guard's process in the same run (seeded from the persisted state): a lockout and a bench carry
    // over. A restored bench starts on the fallback and rejoins normally (rejoin_cycles valid cycles, unless locked out);
    // it is not counted as a new bench.
    void restore(bool was_locked, bool was_benched) {
        locked = was_locked;
        if (was_locked || was_benched) { active = Source::Fallback; healthy = 0; }
    }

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
            // an isolated cycle without a new command (one alone, more than deadline_cycles after the last one), with
            // nothing wrong, neither counts towards rejoining nor resets the count: at 1 kHz the AI's counter may skip a
            // tick (timer jitter), and a reset on each one kept an AI with 0.5% skipped ticks from ever reaching 500 valid
            // cycles in a row. Two in a row, or skips closer together (an AI sending every other cycle), reset it.
            const bool idle = !got && missed == 1 && cycle - last_skip > deadline_cycles && fault.empty() && fit && envelope.empty();
            if (!got) last_skip = cycle;
            if (!idle) healthy = ok && envelope.empty() ? healthy + 1 : 0;
            if (healthy >= rejoin_cycles && !locked) { active = Source::Primary; event = rejoined; return Step::Rejoined; }
        }
        return Step::None;
    }
};

// A command slot's sequence number (a frame time or a millisecond count): a write with a non-finite one is refused
// (EINVAL). A NaN never equals the last one seen, so a loop that takes "seq != last_seq" as a new command would count
// it as one on every cycle: neither the deadline nor the watchdog would ever fire.
inline bool valid_seq(double seq) { return std::isfinite(seq); }

// The events a 1 kHz guard loop queues for the black box, at most per_s per second of wall time, so that an AI flooding
// notes stalls neither the loop nor the judge loop that writes them out. The AI's notes may take at most notes_per_s of
// them (the guard's own events, a bench, an alarm, a watchdog kill, keep the rest) and are cut to note_max characters.
// What a second dropped is counted and queued as the next second's first event.
struct EventBudget {
    int per_s = 20, notes_per_s = 10;
    std::size_t note_max = 300;
    double since = -1;  // wall time (s) the current second began
    int used = 0, notes = 0;
    long dropped = 0;   // in the current second
    // Once per cycle at wall time now (s): a new second resets the budget and returns how many events the one before
    // dropped (the caller queues that count, which takes one of this second's events).
    long tick(double now) {
        if (since >= 0 && now >= since && now - since < 1) return 0;
        const long d = dropped;
        since = now; used = notes = 0; dropped = 0;
        if (d > 0) ++used;
        return d;
    }
    // Whether one more event (an AI's note: note) may be queued this second; a refused one is counted.
    bool take(bool note = false) {
        if (used >= per_s || (note && notes >= notes_per_s)) { ++dropped; return false; }
        ++used; notes += note;
        return true;
    }
    std::string cut(const std::string& s) const { return s.size() > note_max ? s.substr(0, note_max) : s; }
};

// The CPU budget of an AI process: its CPU time over a trailing window of wall time. One sample (wall s, process CPU s)
// per control cycle; above budget CPUs over the window while the AI is not silent (a silent one is the deadline
// watchdog's) it is killed. An AI that keeps delivering valid commands from one thread while others spin is never
// silent, so the deadline never fires, yet it starves everything below its priority.
struct CpuBudget {
    double window = 2.0, budget = 0.5;  // s of wall time; CPUs
    std::deque<std::pair<double, double>> s;
    // The share of a CPU over the trailing window, or -1 while less than a whole window has been sampled.
    double sample(double wall, double cpu) {
        s.emplace_back(wall, cpu);
        while (s.size() > 2 && wall - s[1].first >= window) s.pop_front();  // the front: the newest sample >= window old
        return s.size() >= 2 && wall - s.front().first >= window ? (cpu - s.front().second) / (wall - s.front().first) : -1;
    }
    bool over(double share) const { return share > budget; }
    void reset() { s.clear(); }
};

// The guardian's watchdog over its own judge loop. The loop beats once per iteration; a watchdog thread one priority
// below it, on the same CPUs, wakes every period and calls check(). A deadlocked loop is blocked, so the CPU is free and
// the watchdog wakes on time: the stall grows with the wall clock and is stuck past limit. A loop that is only starved
// (ready, but higher-priority work or a paused host has the CPU) holds the lower-priority watchdog back as well, so the
// time the watchdog woke late, after the last beat, is not counted. Seen on QNX on a loaded host: the target throttled in
// sub-second slices never made one of the watchdog's sleeps overrun by 1 s (the pause check this replaces), yet a frame
// took the loop over 1.5 s of wall time, and a healthy guardian was aborted again and again.
struct StallWatch {
    double period = 0.25, limit = 1.5;  // s
    double ceiling = 10;                // s of wall time since the last beat: stuck however late the watchdog woke
    double beat = 0, last = 0, late = 0;  // the last beat seen, the last wake, late time since that beat
    void start(double now, double b) { beat = b; last = now; late = 0; }
    // One wake at wall time now, with the loop's last beat b; true when the loop is stuck (time since its last beat,
    // without the time the watchdog was held back, past limit; or, held back or not, past ceiling).
    bool check(double now, double b) {
        if (b != beat) { beat = b; late = 0; }
        const double from = last + period > beat ? last + period : beat;  // only the late part after the beat counts
        if (now > from) late += now - from;
        last = now;
        return now - beat - late > limit || now - beat > ceiling;
    }
};

}  // namespace vl
