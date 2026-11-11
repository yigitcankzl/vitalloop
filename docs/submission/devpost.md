# VitalLoop: Devpost form answers (draft)

## Project name
VitalLoop

## Elevator pitch (182 characters)
An AI runs a virtual patient's bedside: IV fluid, pressor, ventilator, opioid pump. On QNX 8.0 the kernel keeps it away from the guardian that bounds it and gates every model update.

## About the project

### Inspiration
A trauma patient arrives in shock at 15:00, still bleeding. A closed-loop pump gives them blood, and its dosing brain is
a neural network that never saw a patient this sick. Thirteen seconds in, it has the pump at 99 mL/min with the
pressure at 59, and nothing inside it knows that is too little. Fourteen seconds after arrival a guardian sees it asking for far less than a simple fallback would while the
patient is hypotensive, benches it, and the fallback drives the pump to 220 mL/min
([log](https://github.com/yigitcankzl/vitalloop/blob/main/docs/qnx-runs/secure-shock-v1.txt),
[frames](https://github.com/yigitcankzl/vitalloop/blob/main/docs/qnx-runs/secure-shock-v1.json)).

What must a device team prove before a learned controller touches anyone? That the AI can fail, freeze, run away or
be compromised and the patient still gets safe therapy, and that a fixed AI can ship without opening a hole. Those are operating-system properties, so we tested them on the RTOS a device would ship on.

### What it does
One QNX 8.0 target runs a bedside's device software against the open Pulse Physiology Engine: a fluid pump with a
vasopressor, a ventilator and an opioid PCA pump. Each therapy's AI is an untrusted process. A guardian judges every
command once a second; a simpler fallback takes over on any fault (Simplex).
- **The AI fails, is fixed, and the fix is gated.** Retrained v2 is hypotensive 5.3% of a held-out case where v1 was
  34.1% ([eval](https://github.com/yigitcankzl/vitalloop/blob/main/docs/mlp-eval.txt)). On the device a tampered v2 is
  refused, a signed but broken v3 is rejected in shadow after 5 frames, v2 passes after 120 and goes live when a clinician confirms it
  ([log](https://github.com/yigitcankzl/vitalloop/blob/main/docs/qnx-runs/secure-model-update.txt)). The next shock
  patient: 5% hypotension against v1's 7%, never benched.
- **Try to break it.** Nine attacks, each recorded with and without the protection
  ([attack page](https://yigitcankzl.github.io/vitalloop/web/attack.html)). The AI sends SIGKILL to the pump
  and SIGSTOP to the guardian: without the policy MAP falls to 33.1, hypotensive 62% of the run; with it every signal
  is refused, 0%.
- **The whole bedside.** A 900 mL ventilator request is capped at 8 mL/kg (603 mL); a runaway PCA basal is held at the
  ordered 0.3 µg/min ([bedside](https://github.com/yigitcankzl/vitalloop/blob/main/docs/bedside.md)).
- Every recorded run replays in a browser, no QNX needed.

**What is new here.** Caging an untrusted controller behind a simple one (Simplex) is a known pattern, and so is a
PCA interlock that stops the opioid when breathing fails (the closed-loop PCA work of the MD PnP and Penn groups). What
VitalLoop adds is the field life of the AI on the device: a signed model update that runs in shadow on the live
patient, passes only on patient outcomes, goes live only when a clinician confirms it, stays on probation and rolls back by itself; and four therapies on one
RTOS with rules between them (fluid capped while the lungs fail, opioid held when breathing slows), each AI in its own
kernel-enforced sandbox.

### How we built it
C++17 on QNX SDP 8.0.0, `q++` (GCC 12.2), x86_64 in QEMU 8.2
([BUILD.md](https://github.com/yigitcankzl/vitalloop/blob/main/docs/BUILD.md)). Each QNX feature has a recorded log
([run index](https://github.com/yigitcankzl/vitalloop/tree/main/docs/qnx-runs)):
- **Message passing:** every component is a process behind a resource manager with deferred replies (`qnx/common.hpp`).
- **secpol types and uids:** controllers run as uids 1001-1005, the dashboard drops to 1006 and the pump to 1007, and a root shell may not
  introspect the AI (`secure-kernel-evidence.txt`). secpolmonitor logs `vl_controller_t lacks ability SIGNAL(9)` and
  `CHANNEL_CONNECT(34) (vl_pump_t)` (`secpolmonitor.txt`).
- **procnto -P39:** priority 63 refused, the runaway spins at 38, fallback in 4 frames, killed in 7
  (`secure-escalate.txt`).
- **Priority inheritance:** a message flood is served at the attacker's priority (`secure-flood.txt`).
- **tracelogger:** the kernel dispatches the guardian 22 times in the second a runaway spins (`trace-cpu-hog-plan.txt`,
  plan image without the policy).
  (`secure-guardian-restarts.txt`).
- **server-monitor:** slog2 shows `Server 2232344 timed out.`, then `Sent signal 9 to server 2232344.`: the hung pump, running as uid 1007
  (`qnx-os-evidence.txt`, `secure-kernel-evidence.txt`).
- **TimerTimeout:** a hung pump command times out, recovered in 1.3 s (`secure-1cpu-all-faults.txt`); lost vitals stop
  the pump after 5 s (`secure-selftest-vitals-ack.txt`).
- **PLMS:** restarts a hung guardian on missed heartbeats (`plms-guardian-secure.txt`).
- **QTD:** the stack, SLM included, runs from an ed448-signed container; change one byte and `vl-guardian` reads as
  `Input/output error` (`qtd-signed-binaries.txt`).
- **fsencrypt:** the black-box archive in an AES-256-XTS domain, `Permission denied` while locked (`vault-fsencrypt.txt`).
- **slog2** carries the hash-chained black box (`52 events, chain intact`, `qnx-os-evidence.txt`); **dumper** keeps
  crash cores (`vl-guardian.core`); **pf** denies inbound by default (`qnx/pf.conf`, rules and counters in `qnx-os-evidence.txt`).
- **SCHED_SPORADIC:** the dashboard gets 10 ms per 50 ms
  ([design](https://github.com/yigitcankzl/vitalloop/blob/main/docs/qnx-design.md)); 6,413 requests (500 MB, 0 failed)
  leave the guardian on time (`secure-http-flood.txt`; the scheduling line is in `qnx-os-evidence.txt`).

Off target: a C++ port of the FDA's virtual cohort for fluid controllers, a falsification search in CI, and a risk file
of 21 hazards ([risk](https://github.com/yigitcankzl/vitalloop/blob/main/docs/risk.md)).

### Challenges we ran into
- **A priority inversion through the disk** froze the secured target once: the guardian wrote its black box from the
  judge loop and blocked on a disk driver running below the runaway. The writer now has its own thread
  ([findings](https://github.com/yigitcankzl/vitalloop/blob/main/docs/findings.md)).
  image ran `dumper` below the patient model, and a crashed guardian waited for its core to be written (4.8 s): dumper
- **Host stalls are not hangs:** a swapping host paused QEMU and the watchdog restarted a healthy guardian.
- **QNX 8.0 has no adaptive partitioning,** so CPU budgets use SCHED_SPORADIC and the `-P39` ceiling.

### Accomplishments that we're proud of
- 14 faults and attacks in one secured run: 1% hypotension, every reaction within budget
  ([log](https://github.com/yigitcankzl/vitalloop/blob/main/docs/qnx-runs/secure-1cpu-all-faults.txt)).
- One runaway, two targets differing only in the priority plan: 62% hypotension ending at MAP 38.3, against 1% ending
  at 78.6 ([log](https://github.com/yigitcankzl/vitalloop/blob/main/docs/qnx-runs/twin-cpu-hog.txt)).
- The ventilator's AI attacks the other therapies: without the policy it runs norepinephrine at 100 µg/min, over 3 times
  the label cap of 30; with it, three opens, three `EPERM`.
- On the FDA cohort's 73 most comparable subjects the guardian keeps every one inside its volume cap
  ([FDA cohort](https://github.com/yigitcankzl/vitalloop/blob/main/docs/fda-cohort.md)).

### What we learned
Containing a learned controller is an operating-system job: IEC 62304 lets the AI sit outside the class C core only if
it cannot interfere with the guardian, and QNX enforces that in the kernel. We also publish what did not work:
- **QEMU only, no hardware:** no real-time latency is claimed.
- **Pulse caps the opioid effect on breathing:** the PCA limits work (30 µg instead of 328 in a runaway), but the harm
  they prevent cannot be shown.
- On the FDA model the fixed 4 L cap binds and the guardian does not reduce hypotension.
- A controller can hold MAP at 62-64 for up to 30% of a bleed, against 18.5% for the fallback (simplified model).
- **Thresholds are illustrative. VitalLoop is not a medical device.**

### What's next
- Boot the aarch64 build on a board.
- Drop root with `secpol_transition_type()` instead of setuid, move the guardian and the patient bench off uid 0, and
  let server-monitor watch the guardian too.
- A patient-sized volume cap, and the hidden-hypovolemia rule validated on Pulse.

## Built with
qnx, qnx-sdp-8.0, qnx-security-policy, slm, qemu, kvm, c++17, cmake, openssl, pulse-physiology-engine, python, numpy,
javascript, html, github-actions

## Tracks and prizes
**Category: Robotics & Medical.** A timing- and safety-critical application. *Technological Implementation:* every
claim is a recorded QNX 8.0 run with its event log; fault runs print a reaction table against a time budget. *Design:* a
bedside dashboard with IEC 60601-1-8 alarm priorities, clinician takeover, instructions for use, replays anyone can
open. *Potential Impact:* AI-enabled medical devices, with an update path modelled on the FDA's PCCP guidance, and the
case for an RTOS in one pair of runs: the same bug ends at MAP 38.3 with flat priorities and 78.6 with the plan.
*Innovation:* a vendor's neural network treated as untrusted software, four therapies and the rules between them on
Pulse, and a port of the FDA's own virtual cohort.

**Bonus: Best use of QNX-specific Technologies.** The safety case rests on QNX itself: message passing with resource
managers and priority inheritance, secpol types and uids, the `procnto -P39` ceiling, SLM, server-monitor, PLMS,
TimerTimeout, QTD, fsencrypt, pf, slog2, tracelogger and SCHED_SPORADIC, each with a log a reviewer can open; every
refused attack ends in the kernel's `EPERM`. Where 8.0 differs from older releases (no adaptive
partitioning), the design uses what 8.0 ships; restarts are SLM's (HAM is not in the SDP packages we installed).
