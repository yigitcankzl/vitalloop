# VitalLoop: Devpost form answers (draft)

## Project name
VitalLoop

## Elevator pitch (192 characters)
An AI runs a virtual patient's bedside: IV fluid, pressor, ventilator, opioid pump. On QNX 8.0 the kernel keeps it away from the guardian that bounds it; model updates run sandboxed in shadow.

## About the project

### Inspiration
A trauma patient arrives in shock at 15:00, still bleeding. A closed-loop pump gives them blood, and its dosing brain is
a neural network that never saw a patient this sick. Thirteen seconds in, it has the pump at 99 mL/min with the
pressure at 59, and nothing inside it knows that is too little. Fourteen seconds after arrival a guardian benches it,
and the fallback drives the pump to 220 mL/min
([log](https://github.com/yigitcankzl/vitalloop/blob/main/docs/qnx-runs/secure-shock-v1.txt),
[frames](https://github.com/yigitcankzl/vitalloop/blob/main/docs/qnx-runs/secure-shock-v1.json)).

What must a device team prove before a learned controller touches anyone? That the AI can fail, freeze, run away or
be compromised and the patient still gets safe therapy, and that a fixed AI can ship without opening a hole. Those are
operating-system properties, so we tested them on the RTOS a device would ship on.

### What it does
One QNX 8.0 target runs a bedside's device software against the open Pulse Physiology Engine: a fluid pump with a
vasopressor, a ventilator and an opioid PCA pump. Each therapy's AI is an untrusted process. A guardian judges every
command once a second; a simpler fallback takes over on any fault (Simplex).
- **The AI fails, is fixed, and the fix is gated.** Retrained v2 is hypotensive 5.3% of a held-out case where v1 was
  34.1% ([eval](https://github.com/yigitcankzl/vitalloop/blob/main/docs/mlp-eval.txt)). On the device a tampered v2 is
  refused, a signed but broken v3 is rejected in shadow after 5 frames, v2 passes after 120 and goes live when a
  clinician confirms it ([log](https://github.com/yigitcankzl/vitalloop/blob/main/docs/qnx-runs/secure-model-update.txt)).
  The next shock patient: 5% hypotension against v1's 7%, never benched.
- **Try to break it.** Nine attacks, each recorded with and without the protection
  ([attack page](https://yigitcankzl.github.io/vitalloop/web/attack.html)). The AI sends SIGKILL to the pump and
  SIGSTOP to the guardian: without the policy MAP falls to 33.1, hypotensive 62% of the run; with it every signal is
  refused, 0%.
- **The whole bedside.** On QNX a 900 mL ventilator request is held at 302 mL (4 mL/kg)
  ([log](https://github.com/yigitcankzl/vitalloop/blob/main/docs/qnx-runs/secure-bed-icu.txt)); a runaway PCA basal is
  held at the ordered 0.3 µg/min ([bedside](https://github.com/yigitcankzl/vitalloop/blob/main/docs/bedside.md)).
- **The clinician is in charge.** Orders go in on the device console, a channel neither the AI nor the network
  dashboard can open, each logged in the black box: MAP target, model confirmation, dose confirmation, handover
  and more
  ([console commands](https://github.com/yigitcankzl/vitalloop/blob/main/docs/ifu.md#console-commands)).
- **Since the recorded runs**, in answer to an AI-assisted clinical review written from the roles of an ICU
  anaesthesiologist and a biomedical engineer (no clinician has reviewed VitalLoop yet), the guardian also has a
  weight-sized volume cap, a drug library, line-fault detection and more
  ([clinical review](https://github.com/yigitcankzl/vitalloop/blob/main/docs/clinical-review.md),
  [features](https://github.com/yigitcankzl/vitalloop/blob/main/docs/features.md#added-after-the-recorded-runs)).
  They are checked on the host and recorded on QNX.
- Every run replays in a browser; a one-hour
  [codelab](https://github.com/yigitcankzl/vitalloop/blob/main/docs/codelab.md) boots, breaks and updates it.

**What is new here.** Simplex and a PCA interlock that stops the opioid when breathing fails are known (the
closed-loop PCA work of the MD PnP and Penn groups). VitalLoop adds the field life of the AI on the device: a signed
model update that runs in shadow on the live patient, passes only on patient outcomes, goes live only when a clinician
confirms it, stays on probation and rolls back by itself; and four therapies on one RTOS with rules between them, each
AI in its own kernel-enforced sandbox.

### How we built it
C++17 on QNX SDP 8.0.0, `q++` (GCC 12.2), x86_64 in QEMU 8.2
([BUILD.md](https://github.com/yigitcankzl/vitalloop/blob/main/docs/BUILD.md)). Each QNX feature has a recorded log
([run index](https://github.com/yigitcankzl/vitalloop/tree/main/docs/qnx-runs); per-feature evidence in
[features](https://github.com/yigitcankzl/vitalloop/blob/main/docs/features.md#qnx-technologies-used)):
- **Message passing** with resource managers and deferred replies; **priority inheritance** serves a flood at the
  attacker's priority (`secure-flood.txt`).
- **secpol types and uids:** controllers run as uids 1001-1005, dashboard 1006, pump 1007; secpolmonitor logs
  `vl_controller_t lacks ability SIGNAL(9)` (`secpolmonitor.txt`).
- **procnto -P39:** priority 63 refused, the runaway spins at 38, killed in 7 frames (`secure-escalate.txt`).
  (`secure-guardian-restarts.txt`).
- **server-monitor:** slog2 shows `Sent signal 9 to server 10670102.`: the hung pump (`qnx-os-evidence.txt`).
- **TimerTimeout, PLMS, QTD, fsencrypt, tracelogger, dumper, pf, SCHED_SPORADIC**, each with its own log.
- **slog2** carries the hash-chained black box (`118 events, chain intact`, `qnx-os-evidence.txt`).

Off target: host unit checks, a port of the FDA's virtual cohort, a falsification search in CI, and a 51-hazard risk
file that grades the overall residual risk as not acceptable yet
([risk](https://github.com/yigitcankzl/vitalloop/blob/main/docs/risk.md)).

### Challenges we ran into
All in [findings](https://github.com/yigitcankzl/vitalloop/blob/main/docs/findings.md):
- **A priority inversion through the disk** froze the secured target once: the guardian's black-box write blocked on a
  disk driver running below the runaway; the writer now has its own thread.
- **Our own falsification search found a hole in the guardian:** a primary sending 0 in a third to a half of the
  frames was never benched, and MAP fell to 47.1 on the simplified model. A mean-gap rule now closes it (63.2)
  ([falsification](https://github.com/yigitcankzl/vitalloop/blob/main/docs/falsification.md#around-a-given-model));
  no QNX recording yet.
- **Dropping the guardian to a non-root uid leaked its grants** to the network-facing `sshd_t`. A review caught it and
  we reverted; the guardian runs as root under its own type.

### Accomplishments that we're proud of
- 14 faults and attacks in one secured run: 0% hypotension, every reaction within budget
  ([log](https://github.com/yigitcankzl/vitalloop/blob/main/docs/qnx-runs/secure-1cpu-all-faults.txt)).
- One runaway, two targets differing only in the priority plan: 62% hypotension ending at MAP 38.3, against 1% ending
  at 78.6 ([log](https://github.com/yigitcankzl/vitalloop/blob/main/docs/qnx-runs/twin-cpu-hog.txt)).
- The ventilator's AI attacks the other therapies: without the policy it runs norepinephrine at 100 µg/min, over 3 times
  the label cap of 30; with it, three opens, three `EPERM`.
- On the FDA cohort's 73 most comparable subjects the guardian keeps every one inside its volume cap
  ([FDA cohort](https://github.com/yigitcankzl/vitalloop/blob/main/docs/fda-cohort.md)).

### What we learned
Containing a learned controller is an operating-system job: IEC 62304 lets the AI sit outside the class C core only if
it cannot interfere with the guardian, and QNX enforces that in the kernel. What did not work is published
([known gaps](https://github.com/yigitcankzl/vitalloop/blob/main/docs/known-gaps.md)):
- **QEMU only, no hardware:** no real-time latency is claimed for a device. Inside QEMU, a timer at the guardian's
- **Pulse caps the opioid effect on breathing:** the PCA limits work (30 µg instead of 328 in a host Pulse runaway), but the harm
  they prevent cannot be shown.
- On the FDA model the volume cap binds and the guardian does not reduce hypotension.
- The clinical review's 34 points are each answered, fixed or partly; none was argued away.
- **Thresholds are illustrative. VitalLoop is not a medical device.**

### What's next
Close the open rows of the risk file, boot the aarch64 build
on a board, and drop root with `secpol_transition_type()`
([full list](https://github.com/yigitcankzl/vitalloop/blob/main/docs/known-gaps.md#whats-next)).

## Built with
qnx, qnx-sdp-8.0, qnx-security-policy, slm, qemu, kvm, c++17, cmake, openssl, pulse-physiology-engine, python, numpy,
javascript, html, github-actions

## Tracks and prizes
**Category: Robotics & Medical.** *Technological Implementation:* every claim is a recorded QNX 8.0 run with its event
log; fault runs print a reaction table against a time budget. *Design:* IEC 60601-1-8 alarm priorities, clinician orders on
the device console, instructions for use, replays anyone can open. *Potential
Impact:* AI-enabled medical devices, with an update path modelled on the FDA's PCCP guidance, and the case for an RTOS
in one pair of runs: the same bug ends at MAP 38.3 with flat priorities and 78.6 with the plan. *Innovation:* a
vendor's neural network treated as untrusted software, four therapies and the rules between them on Pulse, and a port
of the FDA's own virtual cohort.

**Bonus: Best use of QNX-specific Technologies.** The safety case rests on QNX itself: message passing with resource
managers, secpol, the `-P39` ceiling, SLM and the rest of the list above, each with a log a reviewer can open; every
refused attack ends in the kernel's `EPERM`. Where 8.0 differs from older releases (no adaptive partitioning, no HAM
in our SDP packages), the design uses what 8.0 ships.
