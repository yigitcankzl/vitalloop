# VitalLoop

**Untrusted AI runs the pumps. QNX 8.0 makes sure it can't take over.** Six medical AIs (fluid, ventilator,
anesthesia, surgical arm, insulin, knee exoskeleton) run as device software on QNX 8.0 against virtual patients.
Each AI sits in its own kernel sandbox, and a guardian checks every command before it reaches the patient.

[![Same attack, two patients: two recorded QNX 8.0 runs (open-rogue-signal and secure-rogue-signal) replayed together from 14:50 to 40:00. At 15:01 the AI tries to SIGKILL the fluid pump and SIGSTOP the guardian. Left, the same design without a security policy, every process root: the pump stops, the guardian stays silent, MAP falls below 65 from 15:48 to a nadir of 33, the patient is hypotensive 62% of the time after the bleed began (1:00) and ends at MAP 36. Right, QNX 8.0 with the policy and a uid per AI: all four calls are refused with EPERM, the guardian keeps running, MAP never falls below 65 (0% hypotensive) and ends at 78](docs/media/two-patients.gif)](web/app/index.html#/attack?tab=1)

*Same attack, two patients, recorded on QNX 8.0: left without the security policy, right with it
([`web/app/index.html#/attack?tab=1`](web/app/index.html#/attack?tab=1)).*

- **The kernel refuses the attack.** The AI sends SIGKILL to the pump and SIGSTOP to the guardian. With no policy and
  every process root the patient is hypotensive 62% of the time after the bleed began (1:00); with the policy and a uid per AI every call gets `EPERM`, 0%
  ([without](docs/qnx-runs/open-rogue-signal.txt), [with](docs/qnx-runs/secure-rogue-signal.txt)).
- **The priority plan saves the patient.** The same runaway AI on two targets that differ only in priorities:
  62% hypotension with flat priorities, 1% with the plan ([log](docs/qnx-runs/twin-cpu-hog.txt)).
- **Model updates are gated.** A tampered update is refused, and a signed but broken one is
  rejected in shadow after 5 frames, and the fix goes live only when a clinician confirms it
  ([log](docs/qnx-runs/secure-model-update.txt)).

**Video:** [2-minute demo](https://youtu.be/fFCYOCrytVg) · **Try it:** [the recorded runs in a browser](https://yigitcankzl.github.io/vitalloop/) · **Judges:**
[`docs/for-judges.md`](docs/for-judges.md) · [verify in 2 minutes](#verify-in-2-minutes) · 144/144 checks of the
headline numbers against the recordings they cite pass ([`tests/claims_check.py`](tests/claims_check.py), in CI).

> **Not a medical device.** Illustrative thresholds and models, not clinically validated; QEMU only, no hardware; the
> clinical review is AI-assisted ([`docs/clinical-review.md`](docs/clinical-review.md)), no clinician has reviewed it.
> Physiology: Pulse (Kitware, Apache-2.0) and the UVA/Padova type 1 diabetes model.

## Verify in 2 minutes
```sh
scripts/demo.sh                     # replay the recorded QNX runs in a browser, no QNX needed (opens web/app/index.html)
cmake -B build -DCMAKE_BUILD_TYPE=Release && cmake --build build -j && ctest --test-dir build -V   # host checks for every therapy, about 1 min
python3 tests/claims_check.py       # the headline numbers against the recordings they cite
```
`scripts/demo.sh qnx` boots the secured QNX 8.0 image in QEMU instead and opens the live dashboard. The pages replay
the frames the QNX dashboard served during the recorded runs (open them through that server; on GitHub the `.html`
links show source): the [landing page](web/app/index.html), the
[bedside monitor](web/app/index.html#/product/bedside?run=secure-bed-icu&from=1840), [Try to break it](web/app/index.html#/attack) (nine attacks by
the AI, each recorded with and without the protection), the [operating room](web/app/index.html#/product/or) (an OR wall display:
four AIs on one ventilated patient, the kernel's refusals and the guardian's restart as alarms), the
[surgical arm twin](web/app/index.html#/product/arm) and the [other devices](web/app/index.html#/product) (these replay the operating-room, insulin and
knee recordings), [how QNX makes it safe](web/app/index.html#/qnx) (each QNX feature, what it stops, its recorded line and source line, with the
[kernel trace](web/app/index.html#/qnx?to=trace)) and the [fault wall](web/app/index.html#/verify).
[`docs/for-judges.md`](docs/for-judges.md) maps each judging criterion to code lines and evidence.

## Terms
- **Guardian:** the trusted process between the AIs and the actuators; it bounds every command and decides every alarm.
- **Benched:** the guardian has taken an AI off the actuator and the simple fallback controller runs instead.
- **Frame:** one control cycle of the guardian, 1 s of patient time (runs are asked to go 5x faster than real time).
- **MAP:** mean arterial pressure in mmHg; below 65 counts as hypotension. **BIS:** depth of anesthesia, 40-60 is the target.
- **secpol, `-P39`:** the QNX 8.0 security policy that gives each process a type and uid, and the kernel option that
  caps unprivileged threads at priority 38.

## Three pillars

1. **The product: an AI-run bedside and operating room.** Six AI-driven therapies: fluid and pressor (blood and
   norepinephrine), ventilator, anesthesia (propofol to a BIS of 50), surgical arm, insulin pump and knee exoskeleton,
   plus a PCA opioid pump on the ward bed. A
   bedside monitor, IEC 60601-1-8 alarms and a clinician console sit on top. In the operating-room deployment four AIs
   share one ventilated Pulse patient (fluid and pressor, ventilator, anesthesia, the arm); when the arm tears a vessel,
   that patient bleeds. The insulin pump and the exoskeleton run in their own deployments.
2. **Safety on QNX: no AI is trusted.** Every therapy has a guardian that judges each command and a simple fallback
   that takes over on any fault, all through one Simplex arbiter, `vl::Simplex` in
   [`core/simplex.hpp`](core/simplex.hpp). QNX makes the guardian trustworthy: each AI has its own security type and
   uid, runs below the guardian's priority, and gets `EPERM` on every path to an actuator, another therapy or the
   guardian. SLM restarts what fails.
3. **The lifecycle: proven before hardware exists.** The device runs against virtual patients under injected faults
   and a falsification search for harm that gets past the guardian. A model update must be signed, pass in shadow and
   be confirmed by a clinician, then serve a probation with rollback. CI checks the headline numbers against the QNX
   recordings they cite ([`tests/claims_check.py`](tests/claims_check.py)).

## Six therapies, one guardian pattern

Each therapy contributes only its own rules and its envelope; the deadline, the bench, the rejoin, the lockout and
the clinician's takeover are the shared Simplex code. Full table, rules and learned policies:
[`docs/devices.md`](docs/devices.md).

| Therapy | AI's uid | Fallback | Fault, without the guard → with it | QNX recordings |
|---|---|---|---|---|
| Fluid, blood and norepinephrine (Pulse) | 1001 | PI to the MAP order | see [Results on QNX](#results-on-qnx) | recorded |
| Ventilator (Pulse) | 1004 | ARDSnet PEEP/FiO2 table | see [Results on QNX](#results-on-qnx) | recorded |
| Anesthesia, propofol (Pulse, Eleveld PK and BIS) | 1009 | the model's maintenance rate | host check, AI aims for BIS 20: BIS 27 → no lower than 38.6 | [`or-anesthesia`](docs/qnx-runs/or-anesthesia.txt): AI aims for BIS 20, BIS 41.2-57.8, 100% in 40-60 |
| Surgical arm, 1 kHz | 1008 | hold and withdraw at 3 mm/s | host check, 9 mm registration error: vessel torn → tip 5.0 mm from the wall | [`or-arm-unguarded`](docs/qnx-runs/or-arm-unguarded.txt) → [`or-arm-guarded`](docs/qnx-runs/or-arm-guarded.txt): torn, 1980 mL lost → intact, 5.0 mm from the wall, 0 mL |
| Insulin pump (UVA/Padova adult#001) | 1010 | the scheduled basal | host check, AI output x4: BG 0 mg/dL → no lower than 99 mg/dL | [`ap-overdose-unguarded`](docs/qnx-runs/ap-overdose-unguarded.txt) → [`ap-overdose`](docs/qnx-runs/ap-overdose.txt): BG 0-170, 41.7% below 70 → BG 102-204, 0.0% below 70 |
| Knee exoskeleton, 1 kHz | 1011 | hold the leg | host check, AI believes the leg 40 degrees more flexed: -15 degrees → no lower than 2.7 | [`exo-runaway-unguarded`](docs/qnx-runs/exo-runaway-unguarded.txt) → [`exo-faults`](docs/qnx-runs/exo-faults.txt): injured, range -15.0-90.0 deg → not injured, 2.7-90.0 deg |

A PCA pump (fentanyl, with a respiratory interlock) completes the ward bed ([`docs/bedside.md`](docs/bedside.md)).
The fluid AI is a trained network; the anesthesia, arm, insulin and knee AIs are small networks learned by imitation
of hand-written teachers, not trained on clinical data; the ventilator's controller is hand-written. Host checks run
with `ctest` (`arm_checks`, `anesthesia_checks`, `insulin_checks`, `exo_checks`, `policy_checks`).

## Why QNX

The guardian is only as good as the isolation around it. These are the QNX 8.0 features the safety case rests on:

- **`secpol` types and uids.** Every device process has its own security type; the AIs run as uids 1001 (fluid),
  1004 (ventilator), 1008 (arm), 1009 (anesthesia), 1010 (insulin) and 1011 (knee). An AI can reach only what it reads
  and its own command slot in the guardian. The kernel refuses the actuator, the other therapies' slots, signals to the
  guardian and the operator console ([kernel evidence](docs/qnx-runs/secure-kernel-evidence.txt),
  [secpolmonitor](docs/qnx-runs/secpolmonitor.txt)).
- **Two layers, each tried alone.** A control keeps the fluid AI root on two images that differ only in the
  policy: with it, its SIGKILL to the pump, SIGSTOP to the fallback and open of the fallback's slot are refused, but its
  SIGSTOP reaches the guardian (root, the AI's own uid), and both patients end 62% hypotensive, nadir 33.1. Dropped to
  uid 1001 without the policy, all four calls are refused too: the signals by the uids, the slot because each command
  slot belongs to its own AI's uid
  ([policy, AI root](docs/qnx-runs/secure-rogue-signal-ai-root.txt), [no policy, AI root and uid 1001](docs/qnx-runs/open-rogue-signal-ai-root.txt)).
- **Repeated 20 times on each image.** The attack at 15:00 with runs cut at 18:20: as deployed with the policy, all four
  calls refused in 20 of 20 runs, 0% hypotensive, MAP 72.3 at 18:20; without it, the guardian silent and the pump
  stopped in 20 of 20, 15% hypotensive, MAP 45.6 (no policy, every process root). Every run gave the same numbers
  ([with](docs/qnx-runs/repeat-rogue-signal-secure.txt), [without](docs/qnx-runs/repeat-rogue-signal-open.txt)).
- **Priorities.** `procnto -P39` caps unprivileged threads at 38: an AI asking for 63 is refused and spins at 38
  ([log](docs/qnx-runs/secure-escalate.txt)). The guardian runs at 40; its 1 kHz guard threads for the arm and the knee
  run at 44 ([`qnx/vitalloop-or-secpol.slm.xml`](qnx/vitalloop-or-secpol.slm.xml)). The pump keeps 45 after its drop to
  uid 1007 on a fixed-priority channel; before, -P39 capped it at 38 while it served, and the AI spinning at 38 starved it
  ([check](docs/qnx-runs/pump-priority-check.txt)).
- **Pinned CPUs.** The 1 kHz deployments boot with two CPUs: the simulated patient (Pulse) runs alone on CPU 1, as a
  separate machine would, and every device process is pinned to CPU 0 (`VL_CPU`, [`qnx/common.hpp`](qnx/common.hpp)),
  so the device itself is still one core.
- **SLM restarts.** SLM restarts a crashed guardian, which restores its state from shared memory, and restarts an AI
  the guardian's watchdog kills ([log](docs/qnx-runs/secure-guardian-restarts.txt)).
- **Resource managers and message passing.** Every component is a process; each AI writes only its own slot under
  `/dev/infusion/` (`primary`, `vent`, `pca`, `anes`, `arm`, `insulin`, `knee`), and only the guardian may open the actuators.

![A runaway AI on two QNX targets: the same Pulse patient and runaway controller on two QNX 8.0 targets that differ only in the priority plan. Left, flat priorities: the guardian is starved and the patient ends in shock. Right, the priority plan: the runaway is killed within six frames.](docs/twin-cpu-hog.png)

**The same bug on two targets.** A runaway SCHED_FIFO loop is injected into the fluid AI at 15:00 on two targets that
differ only in the priority plan. With flat priorities the guardian is starved, the pump stops on its own silence
alarm, and the patient is hypotensive 62% of the time after the bleed began (1:00) and ends at MAP 38. With the plan the guardian kills the runaway
after 6 frames, SLM restarts it, and the patient is hypotensive 1% and ends at MAP 78.6
([log](docs/qnx-runs/twin-cpu-hog.txt)).

Every QNX feature used, with its code location and recording, is in the [table below](#qnx-technologies-used) and in
[`docs/for-judges.md`](docs/for-judges.md#bonus-best-use-of-qnx).

## The fluid AI's life, in four QNX runs
1. **The AI fails.** A patient arrives in shock at 15:00, a state the network never saw in training, and it keeps
   under-dosing. The guardian sees it asking for far less than the fallback while the patient is hypotensive, benches
   it (takes it out of the loop) 14 s after arrival, and the fallback treats ([log](docs/qnx-runs/secure-shock-v1.txt)).
2. **A fix is retrained.** v2 adds 9 shock runs to its training. On a held-out case on the host, alone in the loop
   with no guardian, it is hypotensive 5.3% of the time, where v1 was 34.1% ([`docs/mlp-eval.txt`](docs/mlp-eval.txt)).
3. **The update is gated on the device.** The file must carry a valid ed25519 signature, then runs in shadow (its doses are compared with
   the applied rate, never applied) in its own unprivileged process that never touches the pump: a tampered v2 is refused; a validly signed but broken v3 is
   rejected after 5 frames; v2 passes after 120 frames and goes live only when a clinician confirms it on the console
   ([log](docs/qnx-runs/secure-model-update.txt)). A promoted model then serves a 300-frame probation; one that fails
   in use is rolled back in the same frame ([log](docs/qnx-runs/secure-rollback.txt)).
4. **The next patient in shock is treated by v2**, never benched: 5% hypotension on QNX, against 7% for v1, a figure
   that already includes the guardian benching v1 and its fallback treating ([log](docs/qnx-runs/secure-shock-v2.txt)).

The change control plan behind it is in [`docs/pccp.md`](docs/pccp.md), inspired by the FDA's PCCP guidance.

## Results on QNX
QNX 8.0 x86_64 in QEMU, one vCPU, 5x real time; the Pulse patient bleeds severely from 1:00 to 25:00 and receives
whole blood. Hypotension is the share of time with MAP < 65 mmHg from the start of the bleed (1:00) on, as each run's
summary line computes it; patient times are simulated; reaction times are host
wall seconds (one frame is 0.2 s wall = 1 s of patient time). Each run fails if a reaction exceeds its budget, and CI
checks that these headline numbers match the recordings they cite (`tests/claims_check.py`). All runs and the OS-side
evidence are in the [run index](docs/qnx-runs/); full notes per row are in
[`docs/features.md`](docs/features.md#results-on-qnx-setup-units-and-full-notes). The operating room and the exoskeleton
are recorded on two CPUs with 6d8e3a1's build, the insulin pump with c150289's (no reaction over budget); their results are in [`docs/devices.md`](docs/devices.md#on-qnx), and their
host checks are [above](#six-therapies-one-guardian-pattern).

| Run | Outcome |
|---|---|
| 14 faults and attacks, secured ([log](docs/qnx-runs/secure-1cpu-all-faults.txt)) | **Survives**, 0% hypotension. Every bypass, signal and attempt to take priority 63 is refused (`EPERM`); the message flood and the CPU hog are contained. The guardian is restarted after its crash and its hang, with its state restored. Every reaction in this run is within budget |
| Guardian restarts ([log](docs/qnx-runs/secure-guardian-restarts.txt)) | five crashes, each restarted by SLM within its 2.0 s budget from the state in shared memory |
| Replayed dose ([log](docs/qnx-runs/secure-replay.txt)) | each stale command ignored, fallback after 2 frames; 0% hypotension |
| Shock, v1 / v2 ([v1](docs/qnx-runs/secure-shock-v1.txt), [v2](docs/qnx-runs/secure-shock-v2.txt)) | v1 benched for under-dosing, 7%; v2 never benched, 5% |
| Model update ([log](docs/qnx-runs/secure-model-update.txt)), rollback ([log](docs/qnx-runs/secure-rollback.txt)) | tampered refused, broken rejected, v2 live on clinician confirmation; a failing promoted model rolled back in the same frame |
| Clinician takeover ([log](docs/qnx-runs/secure-clinician.txt)) | `manual 120` on the console survives a guardian crash; 11% hypotension: the clinician held 120 mL/min, and the guardian does not overrule them |
| ICU bed: ventilator ([log](docs/qnx-runs/secure-bed-icu.txt)) | a 900 mL request held at 302 mL (4 mL/kg after the driving-pressure cuts), plateau above 30 for 0.6%; its attack on the other therapies refused |
| Ward bed: PCA ([log](docs/qnx-runs/secure-bed-ward.txt)) | runaway basal held at the ordered 0.3 µg/min (10 µg/min requested by the pca-runaway fault, `qnx/vl_bedctl.cpp`; the request itself is not in the log); opioid and sedative held 26 s after midazolam slows breathing |
| Ventilator leak, ward apnea ([leak](docs/qnx-runs/secure-bed-leak.txt), [apnea](docs/qnx-runs/secure-bed-apnea.txt)) | leak alarm in 30 s; apnea (SpO2 80.1): "no breath: open the airway, ventilate; consider naloxone" in 17 s, recovery after naloxone |
| Self-test, vitals loss, alarms ([log](docs/qnx-runs/secure-selftest-vitals-ack.txt)) | no infusion until the self-test passes (10 s); vitals lost: opioid stopped at once, pump after 5 s; alarms latch until acknowledged |
| Tension pneumothorax ([log](docs/qnx-runs/secure-pneumothorax.txt)) | "low response to fluid" alarm after 86 s; recovers after decompression; 4% |
| Dashboard flood ([log](docs/qnx-runs/secure-http-flood.txt)) | 5,782 requests served (631 MB), 1,365 refused by the cap of 4 concurrent `/history` replies (503, by design), 0 failed; no missed deadline and no frame missing in the whole run |
| Sensor faults ([log](docs/qnx-runs/secure-sensor-faults.txt)) | artifact rejected, drift caught by the cuff after 13 frames, 0% |
| Two beds, one target, earlier build and policy ([bed 1](docs/qnx-runs/icu-bed1.txt), [bed 2](docs/qnx-runs/icu-bed2.txt)) | bed 2's AI attacks bed 1: every `open()` of bed 1's devices refused (`EPERM`), bed 1 never hypotensive |
| No treatment ([log](docs/qnx-runs/plain-no-treatment.txt)) | dies at 24:00 |

Beyond QNX: a C++ port of the FDA's virtual cohort for fluid controllers, a held-out evaluation, a falsification
search in CI and a Pulse cohort ([`docs/features.md`](docs/features.md#beyond-the-qnx-runs)). What the tests found in
our own code is in [`docs/findings.md`](docs/findings.md).

**Hostile-AI fuzz:** a random AI that sends NaN, infinities, huge, negative, stuck or no commands drives all six
guards on `vl::Simplex` for 6,000,000 ticks (1,000,000 per therapy, seed 20261125): every output stays inside its
therapy's envelope ([`tests/simplex_fuzz.cpp`](tests/simplex_fuzz.cpp), `ctest -R simplex_fuzz`).

**Traceability:** every hazard of [`docs/risk.md`](docs/risk.md) to its requirement, code line, test and QNX recording
line in [`docs/traceability.md`](docs/traceability.md); CI fails if a cited line or quote stops matching
([`tests/trace_check.py`](tests/trace_check.py)).

## QNX technologies used
Design: [`docs/qnx-design.md`](docs/qnx-design.md). Diagram: [`docs/architecture.svg`](docs/architecture.svg). Full
list with code locations: [`docs/features.md`](docs/features.md#qnx-technologies-used).

| QNX feature | What it does here | Evidence |
|---|---|---|
| Resource managers, message passing | every component is a process; deferred replies, unblock handling, timer pulses | every run's frames |
| `secpol` types and uids | a type per process and channel; fluid controllers uids 1001-1005, dashboard 1006, pump 1007, arm 1008, anesthesia 1009, insulin 1010, knee 1011, host link 1020; the AI's pump access, signals and sockets refused with `EPERM` | [kernel evidence](docs/qnx-runs/secure-kernel-evidence.txt), [secpolmonitor](docs/qnx-runs/secpolmonitor.txt); new devices: [or-full](docs/qnx-runs/or-full.txt) (arm, anesthesia, ventilator and fluid AIs), [ap-faults](docs/qnx-runs/ap-faults.txt), [exo-faults](docs/qnx-runs/exo-faults.txt) |
| `procnto -P39`, SCHED_FIFO plan, priority inheritance | unprivileged priorities capped at 38; floods served at the attacker's priority; 1 kHz guard threads at 44 | [escalate](docs/qnx-runs/secure-escalate.txt), [flood](docs/qnx-runs/secure-flood.txt), [twin](docs/qnx-runs/twin-cpu-hog.txt) |
| Runmask (`VL_CPU`) | the patient bench alone on CPU 1, the device on CPU 0 | [`vitalloop-or-secpol.slm.xml`](qnx/vitalloop-or-secpol.slm.xml); the `or-*`, `ap-*` and `exo-*` runs ran on two CPUs with it (the recordings do not print the runmask itself) |
| SCHED_SPORADIC | the dashboard gets 10 ms per 50 ms | [HTTP flood](docs/qnx-runs/secure-http-flood.txt), [OS evidence](docs/qnx-runs/qnx-os-evidence.txt) |
| SLM, shared memory | restarts the guardian with its state restored | [restarts](docs/qnx-runs/secure-guardian-restarts.txt) |
| server-monitor, TimerTimeout | a hung pump is killed; a hung command times out, recovered within budget | [OS evidence](docs/qnx-runs/qnx-os-evidence.txt), [all faults](docs/qnx-runs/secure-1cpu-all-faults.txt) |
| PLMS | restarts a hung guardian on missed heartbeats (supported as an alternative) | [PLMS](docs/qnx-runs/plms-guardian-secure.txt) |
| slog2, dumper, tracelogger, pf | hash-chained black box in slog2; crash cores; kernel traces; default-deny inbound | [OS evidence](docs/qnx-runs/qnx-os-evidence.txt), [trace](docs/qnx-runs/trace-cpu-hog-plan.txt) |
| QTD, fsencrypt | binaries run from an ed448-signed container; the black-box archive is encrypted | [QTD](docs/qnx-runs/qtd-signed-binaries.txt), [fsencrypt](docs/qnx-runs/vault-fsencrypt.txt) |

Checked against QNX 8.0, not assumed: adaptive partitioning was discontinued in 8.0, so CPU budgets use
SCHED_SPORADIC and the `-P39` ceiling; HAM is deprecated in QNX 8.0 with PLMS as its replacement, which VitalLoop uses (`plms-guardian-secure.txt`; sources in [`docs/submission/qnx-showcase.md`](docs/submission/qnx-showcase.md)). Everything, Pulse
included, cross-builds for aarch64 ([build log](docs/qnx-runs/aarch64-build.txt); not booted yet).

## The clinician is in charge
Orders go in on the device console (`echo "COMMAND" > /dev/infusion/ctl`), an operator channel that neither the AI nor
the network dashboard can open, and every command and refusal is written to the black box. The clinician sets the MAP
target, lifts the pressor gates for vasoplegia, takes over the pump (the guardian does not overrule them), confirms a
model update, clears a lockout, confirms a dose above a drug-library soft limit, enters a new patient at handover and
programs the PCA ([orders](docs/features.md#the-clinician-is-in-charge), [all commands](docs/ifu.md#console-commands)).

## Safety layers
From the bottom up ([`docs/qnx-design.md`](docs/qnx-design.md), [`docs/risk.md`](docs/risk.md)):
1. **The kernel.** Every device process has its own security type, and all but the guardian drop root; an AI cannot
   reach a device, signal the guardian or rise above priority 38.
2. **The guardian** (the IEC 62304 class C item). It bounds every command and decides every alarm and its
   IEC 60601-1-8 priority; the dashboard only displays them.
3. **The fallback**, a simple controller per therapy that takes over when the guardian benches the AI.
4. **The actuator itself.** The pump stops after 2 s without a command from the guardian.

The ventilator and the PCA pump have their own guardian rules and interlocks ([`docs/bedside.md`](docs/bedside.md));
the anesthesia, arm, insulin and knee guards are in [`docs/devices.md`](docs/devices.md). Mostly in answer to the
clinical review, the fluid guardian also has a weight-sized volume cap, a drug library, line-fault detection, a
tachycardia and a mean-gap under-dosing rule, transfusion advisories and ventilator alarms
([`docs/features.md`](docs/features.md#added-after-the-recorded-runs), [run index](docs/qnx-runs/README.md)).

## Honest limits
- **No hardware.** Everything ran in QEMU, so no real-time latency is claimed for a device. The arm and knee loops
  run at 1 kHz in wall time inside QEMU with a 10 ms deadline; that is not a 1 kHz real-time claim.
- **The 1 kHz guards run on the clock tick.** The high-resolution timer is built in but off by default and off in the
  arm and knee recordings ([`docs/qnx-design.md`](docs/qnx-design.md#the-high-resolution-timer-and-the-kernel-flight-recorder)). The CPU-budget
  kill of a device AI is not shown on QNX: the hogging arm and knee AIs are killed as hung by the watchdog
  ([`docs/devices.md`](docs/devices.md#on-qnx)).
- **The learned AIs copy hand-written teachers.** Behaviour cloning makes them as good as the teachers and no better;
  they are not trained on clinical data.
- **Separate patient models.** The insulin pump's person with type 1 diabetes is not coupled to the Pulse patient.
- **The clinical review was AI-assisted, not by a clinician.**
- **The dashboard is a bench interface** (no TLS); its read channels leak to `sshd_t` through the superset rule.
- **A dropped process keeps root's group.** After its uid drop the pump keeps root's supplementary group 0: the
  policy refuses its `setgroups()`, even to its own gid or to none ([check](docs/qnx-runs/pump-priority-check.txt)); the
  other processes drop root the same way. Not fixed: it needs a policy change and a rebuilt image.
- **Residual risk.** [`docs/risk.md`](docs/risk.md) grades the overall residual risk as not acceptable, even on the
  bench.

All of them, with numbers: [`docs/known-gaps.md`](docs/known-gaps.md).

## Regulatory view
- [`docs/pclc-mapping.md`](docs/pclc-mapping.md): the evidence mapped to items of the FDA's PCLC guidance.
- [`docs/pccp.md`](docs/pccp.md): the change control plan.
- [`docs/risk.md`](docs/risk.md): 51 hazards with their controls and evidence, ISO 14971 policy, IEC 62304 classes
  and the segregation argument.
- [`docs/clinical-review.md`](docs/clinical-review.md) and [`docs/clinical-review-devices.md`](docs/clinical-review-devices.md):
  the AI-assisted clinical reviews, each point with its status and evidence.
- [`docs/ifu.md`](docs/ifu.md): instructions for use, with modes and alarms.

Related work (Simplex, closed-loop PCA, other entries in this hackathon) is in
[`docs/features.md`](docs/features.md#related-work).

## More documentation
[Six therapies](docs/devices.md) · [code tour](docs/code-tour.md) (10 minutes) · [architecture](docs/architecture.svg) ·
[codelab](docs/codelab.md) (about an hour: boot the secured target, break the AI, watch the kernel refuse it) ·
[features](docs/features.md) (all the detail) · [findings](docs/findings.md) · [known gaps](docs/known-gaps.md).

## Build and run
- Step by step: [`docs/codelab.md`](docs/codelab.md), about an hour, no Pulse needed; the operating room is step 12,
  [`docs/codelab-or.md`](docs/codelab-or.md). Standalone, 30 minutes, SDP only:
  [`docs/codelab-secpol/`](docs/codelab-secpol/) (drop root under a security policy: nonroot abilities and the superset rule).
- On QNX (QEMU, no root), ICU mode, models, and reproducing the runs: [`docs/BUILD.md`](docs/BUILD.md) and the
  [run index](docs/qnx-runs/).
- Linux harness: [`docs/linux-harness.md`](docs/linux-harness.md).

Layout: `core/` controllers, guardian, Simplex and patient models (C++17); `qnx/` the QNX processes and configs;
`policy/` the security policies; `web/` the dashboard and replays; `tests/` host checks, Pulse and FDA tools, policy
training, the QNX runner; `docs/` evaluations, recorded runs and regulatory drafts.

## License
Apache-2.0
