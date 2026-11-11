# VitalLoop: Devpost form answers (draft)

## Project name
VitalLoop

## Elevator pitch (192 characters)
An AI runs a virtual patient's bedside: IV fluid, pressor, ventilator, opioid pump. On QNX 8.0 the kernel keeps it away from the guardian that bounds it; model updates run sandboxed in shadow.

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
- **The clinician is in charge.** Orders go in on the device console, a channel neither the AI nor the network
  dashboard can open, and each lands in the black box: the MAP target (`target permissive`: 60, default 74,
  head-injury 85), `pressor early` for vasoplegia, `model confirm` before an update goes live, `lockout clear` for an
  AI benched 3 times in 10 min, `dose confirm` above a drug-library soft limit, `new patient KG` at handover, and the
  PCA program ([console commands](https://github.com/yigitcankzl/vitalloop/blob/main/docs/ifu.md#console-commands)).
- **Safety layers.** Every device process runs under its own security type; all but the guardian also drop root
  (uids 1001-1007), and the guardian's type grants it only what it does. The guardian, the class C item, decides
  every alarm and its priority; the dashboard only shows them. Since the recorded runs it also sizes the volume cap to
  the weight, applies a drug library with soft and hard limits, detects air in the line and occlusion, treats
  tachycardia as hidden hypovolemia, raises massive-transfusion and low-Hb advisories (escalated if unacknowledged),
  and alarms on high airway pressure and no breath. These answer an AI-assisted clinical review written from the roles of an ICU
  anaesthesiologist and a biomedical engineer (no clinician has reviewed VitalLoop yet), point by point ([clinical review](https://github.com/yigitcankzl/vitalloop/blob/main/docs/clinical-review.md)). They are checked on the host;
  the QNX re-record is pending.
- Every recorded run replays in a browser, no QNX needed, and a one-hour
  [codelab](https://github.com/yigitcankzl/vitalloop/blob/main/docs/codelab.md) walks through booting, breaking and updating it.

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
- **secpol types and uids:** controllers run as uids 1001-1005, the dashboard drops to 1006 and the pump to 1007, the guardian runs as root under its own type, and a root shell may not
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

Off target: host unit checks of every guardian rule (`tests/core_checks.cpp`), a C++ port of the FDA's virtual cohort for
fluid controllers, a falsification search in CI, also around a given model (`falsify --model`: `scripts/sign-model.sh`
refuses to sign a model that fails it), and a risk file of 35 hazards with an ISO 14971 acceptability policy and
residual risk ([risk](https://github.com/yigitcankzl/vitalloop/blob/main/docs/risk.md)), which grades the overall residual risk as not acceptable yet.

### Challenges we ran into
- **A priority inversion through the disk** froze the secured target once: the guardian wrote its black box from the
  judge loop and blocked on a disk driver running below the runaway. The writer now has its own thread
  ([findings](https://github.com/yigitcankzl/vitalloop/blob/main/docs/findings.md)).
  image ran `dumper` below the patient model, and a crashed guardian waited for its core to be written (4.8 s): dumper
- **Our own falsification search found a hole in the guardian.** Searching around v2 itself, with delayed, stuck and
  dropped output added, it found a primary that sends 0 in a third to a half of the frames: it never had enough low
  frames in a row to be benched, and MAP fell to 47.1 on the simplified model. A frame now also counts as under-dosing
  when the mean gap to the fallback over the last 10 frames is too large; the same search then finds nothing below
  63.2 ([falsification](https://github.com/yigitcankzl/vitalloop/blob/main/docs/falsification.md#around-a-given-model)). Pulse has one run with the fix; no QNX
  recording yet.
- **Dropping root broke supervision, and once it leaked.** With the pump at uid 1007, `server-monitor` could no longer
  find or signal it after a hang, until its type got `xprocess_query` and `signal` for that uid. With the guardian at
  uid 1008, the self-test could not see the controllers until the guardian got `xprocess_query` for them, as a non-root
  grant. The policy compiler then required every non-root type that can reach the guardian's type to hold the same
  grants, and that included the network-facing `sshd_t`: signal 9, priority 40 and a channel to the pump. A review
  caught it and we reverted; the guardian runs as root under its own type again
  ([finding](https://github.com/yigitcankzl/vitalloop/blob/main/docs/findings.md)).
- **server-monitor cannot see a deadlocked guardian:** the resource-manager layer still answers its unblock pulse, so
  the guardian's own watchdog stays the hang detector ([findings](https://github.com/yigitcankzl/vitalloop/blob/main/docs/findings.md)).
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
- **QEMU only, no hardware:** no real-time latency is claimed for a device. Inside QEMU, a timer at the guardian's
- **Pulse caps the opioid effect on breathing:** the PCA limits work (30 µg instead of 328 in a runaway), but the harm
  they prevent cannot be shown.
- On the FDA model the volume cap binds, fixed at 4 L or sized to weight, and the guardian does not reduce
  hypotension: the cap would have to depend on the fluid.
- A controller could hold MAP at 62-64 for up to 30% of a bleed, against 18.5% for the fallback (simplified model).
  The tachycardia rule brings that to about 20%; it changes the recorded runs, which are being re-recorded.
- A clinical review showed what a guardian built by engineers misses (permissive hypotension, vasoplegia, handover,
  line faults, drug limits). Each of its 34 points is answered, fixed or partly; none was argued away.
- **Thresholds are illustrative. VitalLoop is not a medical device.**

### What's next
- Re-record every QNX run with the clinical-review changes (clinician orders, drug library, handover, line faults,
  ventilator alarms, the mean-gap rule), and repeat the fault-free Pulse runs with the mean-gap rule.
- Close the open rows of the risk file (alarm load, console use error, model swap mid-resuscitation, stale ventilator
  settings) and add a lockout for the ventilator's controller.
- Boot the aarch64 build on a board.
- Drop root with `secpol_transition_type()` instead of setuid, and take the guardian off root through a launcher type
  that sshd and the operator cannot reach.

## Built with
qnx, qnx-sdp-8.0, qnx-security-policy, slm, qemu, kvm, c++17, cmake, openssl, pulse-physiology-engine, python, numpy,
javascript, html, github-actions

## Tracks and prizes
**Category: Robotics & Medical.** A timing- and safety-critical application. *Technological Implementation:* every
claim is a recorded QNX 8.0 run with its event log; fault runs print a reaction table against a time budget. *Design:* a
bedside dashboard with IEC 60601-1-8 alarm priorities, clinician orders and takeover on the device console,
instructions for use, a clinical review answered point by point, replays anyone can open. *Potential Impact:* AI-enabled medical devices, with an update path modelled on the FDA's PCCP guidance, and the
case for an RTOS in one pair of runs: the same bug ends at MAP 38.3 with flat priorities and 78.6 with the plan.
*Innovation:* a vendor's neural network treated as untrusted software, four therapies and the rules between them on
Pulse, and a port of the FDA's own virtual cohort.

**Bonus: Best use of QNX-specific Technologies.** The safety case rests on QNX itself: message passing with resource
managers and priority inheritance, secpol types and uids, the `procnto -P39` ceiling, SLM, server-monitor, PLMS,
TimerTimeout, QTD, fsencrypt, pf, slog2, tracelogger and SCHED_SPORADIC, each with a log a reviewer can open; every
refused attack ends in the kernel's `EPERM`. Where 8.0 differs from older releases (no adaptive
partitioning), the design uses what 8.0 ships; restarts are SLM's (HAM is not in the SDP packages we installed).
