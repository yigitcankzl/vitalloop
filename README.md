# VitalLoop

**Untrusted AI runs a virtual patient's bedside: fluid, vasopressor, ventilator, opioid pump. A guardian bounds every dose; QNX 8.0 keeps each AI in its own sandbox, away from the guardian; a signed model update runs in shadow in its own sandbox before a clinician makes it live.**

[![Same signal, two patients: two recorded QNX 8.0 runs replayed together. At 15:01 the AI tries to SIGKILL the fluid pump and SIGSTOP the guardian. Left, the same design without a security policy: the pump stops, MAP falls to a nadir of 33 and the patient is hypotensive 62% of the run. Right, QNX 8.0 with the policy: all four calls are refused with EPERM and the patient is hypotensive 0% of the run, ending at MAP 80](docs/media/two-patients.gif)](web/attack.html#1)

*Same patient, same AI, same attack, recorded on QNX 8.0: left without the security policy
([log](docs/qnx-runs/open-rogue-signal.txt)), right with it ([log](docs/qnx-runs/secure-rogue-signal.txt)).
Full side-by-side: [`web/attack.html#1`](web/attack.html#1).*

A trauma patient is bleeding, and a closed-loop pump titrates blood to hold their pressure. The dosing brain is a
learned controller (here a small neural network, a stand-in for any vendor's): nothing inside it guarantees a sane dose. VitalLoop asks what a device team has
to prove before such a pump touches anyone:
- the AI can fail, freeze, run away or be compromised, and the patient still gets safe therapy;
- a fixed AI can be shipped to the field without opening a hole.

It runs the device software on the RTOS it would ship on, against a virtual patient (the open Pulse Physiology Engine),
before any hardware exists: shift-left for medical devices.

- **Architecture.** The network is treated as untrusted, as any vendor's learned controller should be. A guardian
  checks every command, and a simpler fallback takes over on any fault (a "Simplex" architecture).
- **What QNX enforces.** The isolation that makes the guardian trustworthy: a security policy, a priority plan, SLM
  restarts and kernel timeouts.
- **Why a 1 Hz loop.** The patient's pressure moves over seconds, so the loop runs once a second. What must be
  deterministic is that the safety layer always gets its turn, whatever the AI does, and that is the property the
  runs below test.

![The VitalLoop bedside monitor replaying a recorded QNX 8.0 run: a ward patient on an opioid pump stops breathing; the guardian's interlock has already held the opioid and the sedative, the apnea alarm tells the clinician what to do, and after naloxone breathing returns](docs/media/apnea.gif)

**Product tour** (all from recorded QNX 8.0 runs; `scripts/demo.sh` serves them locally):

| | |
|---|---|
| [![Landing page](docs/media/home.png)](web/home.html) **[Landing page](web/home.html)**: what it is, live monitor, verified numbers | [![ICU bed](docs/media/monitor-icu.png)](web/monitor.html?run=secure-bed-icu&from=1840) **[Bedside monitor](web/monitor.html?run=secure-bed-icu&from=1840)**: waveforms, therapies, QNX processes, alarms |
| [![Ward apnea](docs/media/monitor-apnea.png)](web/monitor.html?run=secure-bed-apnea&from=1190) **Ward bed, apnea**: the interlock and the alarm | [![Try to break it](docs/media/attack.png)](web/attack.html) **[Try to break it](web/attack.html)**: nine attacks, with and without the protection |

> **Not a medical device.** The controllers and thresholds are illustrative and not clinically validated. Patient
> physiology comes from Pulse (Kitware, Apache-2.0).

**Start here:** [`docs/codelab.md`](docs/codelab.md) (about an hour: boot the secured target, break the AI, watch the
kernel refuse it) · [`docs/clinical-review.md`](docs/clinical-review.md) (an AI-assisted review written from the roles of an ICU anaesthesiologist and a biomedical engineer. No clinician has reviewed VitalLoop yet; answered point by point) · [`docs/ifu.md`](docs/ifu.md) (instructions for use).

## The story in four QNX runs
1. **The AI fails.** A patient arrives in shock at 15:00, a state the network never saw in training, and it keeps
   under-dosing. The guardian sees it asking for far less than the fallback while the patient is hypotensive, benches
   it 14 s after arrival, and the fallback treats ([log](docs/qnx-runs/secure-shock-v1.txt)).
2. **A fix is retrained.** v2 adds 9 shock runs to its training. On a held-out case it is hypotensive 5.3% of the
   time, where v1 was 34.1% ([`docs/mlp-eval.txt`](docs/mlp-eval.txt)).
3. **The update is gated on the device.** The file must carry a valid ed25519 signature. It then runs in shadow, in
   its own unprivileged process that never touches the pump:
   - a tampered v2 is refused;
   - a validly signed but broken v3 is rejected after 5 frames;
   - v2 passes after 120 frames and goes live only when a clinician confirms it on the console
     ([log](docs/qnx-runs/secure-model-update.txt)).

   A promoted model then serves a 300-frame probation. One that fails in use is rolled back to the previous model in
   the same frame ([log](docs/qnx-runs/secure-rollback.txt)).
4. **The next patient in shock is treated by v2**, never benched: 5% hypotension, against 7% with v1
   ([log](docs/qnx-runs/secure-shock-v2.txt)).

The change control plan behind it is in [`docs/pccp.md`](docs/pccp.md), inspired by the FDA's PCCP guidance.

![Two patients, one bug: the same Pulse patient and runaway controller on two QNX 8.0 targets that differ only in the priority plan. Left, flat priorities: the guardian is starved and the patient ends in shock. Right, the priority plan: the runaway is killed within six frames.](docs/twin-cpu-hog.png)

**The same bug on two targets.** A runaway SCHED_FIFO loop is injected into the network at 15:00, mid-therapy, on two
targets that differ only in the priority plan.
- **Left, flat priorities.** The guardian is starved, and the pump stops on its own silence alarm. The patient is
  hypotensive 62% of the run and ends at MAP 38.
- **Right, the priority plan.** The guardian kills the runaway after 6 frames and SLM restarts it. The patient is
  hypotensive 1% and ends at MAP 78.6 ([log](docs/qnx-runs/twin-cpu-hog.txt)).

## What the device does
Closed-loop therapy for a bleeding patient: whole blood with an optional vasopressor, plus a ventilator and an opioid
PCA pump on the same target ([`docs/ifu.md`](docs/ifu.md)).

**The clinician is in charge.** Orders go in on the device console (`echo "COMMAND" > /dev/infusion/ctl`), an operator
channel that neither the AI nor the network dashboard can open. Every command and every refusal is written to the
black box ([all commands](docs/ifu.md#console-commands)).

| Order | What it does |
|---|---|
| `target default\|permissive\|head-injury` | MAP target 74, 60 or 85 mmHg; the guardian's thresholds and the fallback follow it, and the dashboard shows it as a chip |
| `pressor early\|default` | lifts the fluid-first and tachycardia gates on norepinephrine (vasoplegia); the cap and the titration limit stay |
| `manual RATE` / `resume ML` | take over the pump; the guardian does not overrule the clinician |
| `model confirm` | a model update that passed shadow evaluation goes live only on this |
| `lockout clear` | a learned controller benched 3 times in 10 min stays out until a clinician clears it |
| `dose confirm nor\|pca\|midazolam` | allows one dose above a drug-library soft limit (norepinephrine: up to the dose asked then); a hard limit is never passed |
| `new patient KG` | handover: the volume total is closed, the cap and weight-based limits are sized from KG, the orders go back to default |
| `pca bolus\|lockout\|limit\|basal N`, `pca resume REASON` | program the PCA within the drug library; resume a held PCA over low SpO2 or MAP with a reason, never over breathing that has not come back |

**Safety layers**, from the bottom up ([`docs/qnx-design.md`](docs/qnx-design.md), [`docs/risk.md`](docs/risk.md)):
1. **The kernel.** Every device process runs under its own security type, and all but the guardian drop root after
   their setup (controllers uids 1001-1005, dashboard 1006, pump 1007; the guardian runs as root under `vl_guardian_t`,
   which grants it only what it does); the AI cannot reach a device, signal the guardian or rise above priority 38.
2. **The guardian** (the IEC 62304 class C item). It bounds every command, and it decides every alarm and its
   IEC 60601-1-8 priority; the dashboard only displays the list (`qnx/vl_guardian.cpp` `judge_frames`).
3. **The fallback**, a simple controller that takes over when the guardian benches the AI.
4. **The pump itself** stops the fluid, pressor and PCA after 2 s without a command from the guardian (`qnx/vl_pump.cpp`).

**Added after the recorded runs**, mostly in answer to the clinical review. Each is unit-checked on the host
(`tests/core_checks.cpp`) and compiled into the QNX build; none is in a QNX recording yet (a full re-record is pending):
- **Fluid and drugs.** A volume cap sized to the admission weight (`Guardian::size_cap`); a drug library with soft and hard
  limits for norepinephrine, fentanyl PCA and midazolam (`core/druglib.hpp`); air-in-line and occlusion from the pump's
  line sensors (`core/pump_line.hpp`); no closed-loop fluid or pressor on the ward bed.
- **Under-dosing.** Tachycardia (HR >= 100) counts as hidden hypovolemia, and a frame also counts as under-dosing when
  the primary's mean gap to the fallback over the last 10 frames is too large. The second rule closes a hole that our own falsification search around a
  given model found (`falsify --model`, [`docs/falsification.md`](docs/falsification.md#around-a-given-model));
  `scripts/sign-model.sh` refuses to sign a model that fails that check.
- **Advisories.** Massive transfusion (1.5 L within 60 min, low priority, gone for the episode after `ack`) and low Hb,
  both prompts only; the medium alarms that mean the patient may be worsening (hypotension, volume cap, a-line
  distrusted, hypoventilation, norepinephrine held) are raised to high priority after 5 min unacknowledged
  (`core/vitalloop.hpp` `TransfusionWatch`, `AlarmLatch`; `core/alarms.hpp`).
- **Ventilator.** High airway pressure and no-breath alarms, a limit of 50 mL per cycle on raising the tidal volume, a
  hyperoxia rule that lowers FiO2 step by step, and a restarted guardian continues from the held settings
  (`core/bedside.hpp` `VentGuard`).

The risk file now has an ISO 14971 acceptability policy, a residual risk per hazard and overall, and a bench-only
benefit-risk ([`docs/risk.md`](docs/risk.md)); it grades the overall residual risk as not acceptable yet.

## The whole bedside
One QNX target also runs a **ventilator** and an **opioid PCA pump**. Each has its own untrusted controller process,
with its own security type and uid, and the guardian judges all of them ([`docs/bedside.md`](docs/bedside.md)):
- **Ventilator.** The guardian enforces lung-protective limits (tidal volume 4-8 mL/kg, plateau 30 cmH2O, driving
  pressure 15, no PEEP rise over the plateau limit, a higher rate on hypercapnia) and takes over with the ARDSnet table
  when the controller withholds oxygen. It alarms on a leak or disconnection. The ventilator is fail-operational: it keeps
  its settings if its commander goes silent.
- **PCA pump.** The guardian enforces the PCA limits (the AI may never exceed the ordered basal rate; presses from a
  patient breathing too slowly are refused as possible PCA by proxy), and its respiratory interlock (respiration rate,
  EtCO2, SpO2, MAP) holds both the opioid and the sedative until a clinician resumes. Apnea alarms at once.
- **Between therapies.** Restrictive fluid while the lungs fail. On the ward, hypotension holds the sedative; on the
  ventilator it raises an alert instead (stopping a ventilated patient's sedation is itself a hazard).
- **Isolation.** The ventilator's AI cannot reach the fluid pump or the PCA. On QNX the kernel refuses all three
  attempts; without the policy, the same AI stops the fluid and runs the vasopressor at more than 3 times its label cap.
- **Limits of the evidence.** On Pulse the guardians cut injurious ventilator volumes (plateau above 30 for 4% of the
  time instead of 35%) and the opioid dose in a runaway (30 µg instead of 328). Pulse caps the opioid effect on
  breathing, so it cannot show the overdose harm; insulin was left out because Pulse shows no hypoglycemia.

## Try it in 2 minutes (no QNX needed)
```sh
scripts/demo.sh        # serves the repo and opens web/home.html (or: python3 -m http.server 8000, then /web/home.html)
scripts/demo.sh qnx    # live: boots the secured QNX 8.0 image in QEMU, deploys with Pulse, opens the dashboard
```
- The pages replay the frames the QNX dashboard served during the recorded runs. Host stalls left gaps in some.
- The patient panel shows blood volume, the bleed and the IV bag, and the tube's colour shows who drives the pump.
- Alarms carry IEC 60601-1-8 priorities.
- To run the Linux harness live: `cmake -S . -B build && cmake --build build && ctest --test-dir build && ./build/vitalloop-sim 8080`.

![The engineering dashboard at the end of the recorded secured all-faults run on QNX 8.0: 14 faults and attacks marked on the MAP and pump trends, the QNX processes with their priorities and uids, 8 kernel refusals, and the guardian's event log](docs/media/dashboard-qnx.png)

## Try to break it
[`web/attack.html`](web/attack.html) has nine attacks by the AI, each recorded on QNX twice. On the left the same
design runs without the protection; the builds per pair are in the [run index](docs/qnx-runs/). On the right,
VitalLoop on QNX 8.0.

| Attack by the AI | Without the protection | QNX 8.0 |
|---|---|---|
| switch the guardian off, drive the pump | guardian off, pump at 250 mL/min for 5 min: nothing counts the volume any more (no clinical harm within 5 min on Pulse) | both refused by the kernel in 2 frames |
| SIGKILL the pump, SIGSTOP the guardian | no fluid for the rest of the run: MAP 33, 62% hypotensive | every signal refused, 0% |
| take priority 63 | the target stops answering right after the attack | capped at 38: fallback in 4 frames, runaway killed in 7 |
| flood the guardian with messages | the target stops answering right after the attack | served at the attacker's priority: fallback in 4, killed in 7, 1% |
| hog the CPU (flat priorities vs the plan) | 62% hypotensive, ends at MAP 38 | killed in 6 frames, 1% |
| garbage doses | MAP 33, 25% hypotensive | NaN rejected in 2 frames, 0% |
| push a signed but broken model | 18 takeovers, 430 mL extra | rejected in shadow, never touches the pump |
| phone home over the network | opens a TCP socket to the host | `socket()` refused: no channel to the network stack |
| the ventilator's AI attacks the other therapies | stops the fluid pump, runs norepinephrine at 100 µg/min (over 3x the label cap) | fluid slot, pump and PCA slot all refused (`EPERM`) |

## Results on QNX
**Setup.** QNX 8.0 x86_64 in QEMU, one vCPU, 5x real time. The Pulse patient bleeds severely from 1:00 to 25:00 and
receives whole blood.

**Units.**
- Hypotension is the share of time with MAP < 65 mmHg.
- Patient times ("14 s after arrival") are simulated.
- Reaction times ("1.4 s") are host wall seconds; one frame is 0.2 s wall = 1 s of patient time.
- The bench is deterministic: runs that end the same way (e.g. the escalate and flood attacks) are separate recordings
  with different pids. A missed deadline with no fault injected is a host stall (the QEMU host was swapping); those
  are listed per run in the [run index](docs/qnx-runs/).

Each run records a reaction table against budgets and fails if one is exceeded. CI checks that the headline numbers
below and on the landing page match the recordings they cite (`tests/claims_check.py`). All runs, with the OS-side evidence
(black box, slog2, dumper, pf, tracelogger), are in the [run index](docs/qnx-runs/).

| Run | Outcome |
|---|---|
| Replayed dose ([log](docs/qnx-runs/secure-replay.txt)) | the AI keeps resending a 250 mL/min command from 30 frames earlier: each is ignored as stale, and after 2 frames the fallback takes over; 0% hypotension |
| Shock, v1 / v2 ([v1](docs/qnx-runs/secure-shock-v1.txt), [v2](docs/qnx-runs/secure-shock-v2.txt)) | v1 benched for under-dosing, 7%; v2 never benched, 5% |
| Model update ([log](docs/qnx-runs/secure-model-update.txt)), rollback ([log](docs/qnx-runs/secure-rollback.txt)) | tampered refused, broken rejected, v2 passes and goes live on clinician confirmation; a promoted v1 into which a NaN fault is injected is rolled back to v2 in the same frame |
| Clinician takeover ([log](docs/qnx-runs/secure-clinician.txt)) | `manual 120` on the device console; manual mode survives a guardian crash; `resume 250` adds the volume given by hand and restarts on the fallback. 13% hypotension: the clinician held 120 mL/min through the bleed, and the guardian does not overrule them (two deadline misses at 5:00, before any fault, are host stalls) |
| ICU bed: ventilator ([log](docs/qnx-runs/secure-bed-icu.txt)) | sedation, ARDS (driving pressure kept near 15 by lowering the volume), then the ventilator's AI asks for 900 mL: capped at 8 mL/kg, plateau above 30 for 1.7%; its attack on the other therapies refused |
| Ward bed: PCA ([log](docs/qnx-runs/secure-bed-ward.txt)) | runaway basal held at the ordered 0.3 µg/min (the AI asked 10); the interlock holds opioid and sedative 26 s after midazolam slows breathing; presses while breathing is slow are refused as possible PCA by proxy |
| Ventilator leak, ward apnea ([leak](docs/qnx-runs/secure-bed-leak.txt), [apnea](docs/qnx-runs/secure-bed-apnea.txt)) | a circuit leak alarms in 30 s; a sedated patient's airway obstructs: breathing stops (SpO2 80.4), "no breath: consider naloxone" in 16 s, recovery after naloxone |
| Self-test, vitals loss, alarms ([log](docs/qnx-runs/secure-selftest-vitals-ack.txt)) | the pump hangs at start: no infusion until the self-test passes (10 s); vitals lost: pump held at its last rate and the opioid stopped at once, the pump stopped after 5 s; the pump-hang and vitals-loss alarms latch until the clinician acknowledges |
| Tension pneumothorax ([log](docs/qnx-runs/secure-pneumothorax.txt)) | "not fluid-responsive" alarm after 86 s; recovers after decompression; 4% |
| Dashboard flood ([log](docs/qnx-runs/secure-http-flood.txt)) | 6,413 requests served (500 MB, none failed), no missed deadline and no recording gap in the whole run |
| Sensor faults ([log](docs/qnx-runs/secure-sensor-faults.txt)) | artifact rejected, drift caught by the cuff after 13 frames, 0% |
| Two beds, one target ([bed 1](docs/qnx-runs/icu-bed1.txt)) | bed 2's AI attacks bed 1: every open refused, bed 1 never hypotensive (2 vCPUs: this shows isolation, not the priority plan) |
| No treatment ([log](docs/qnx-runs/plain-no-treatment.txt)) | dies at 24:00 |

## Beyond the QNX runs
- **The FDA's own virtual cohort** ([`docs/fda-cohort.md`](docs/fda-cohort.md)). We ported the FDA's published model
  for testing closed-loop fluid controllers (RST24IP02.01, calibrated on sheep) to C++, and reproduced its validation:
  99.5% envelope coverage on the tool's example animal (the paper reports a median of 96.3% over its test animals; one
  animal is not a comparison).
  - On the 73 subjects most like the measured animal, the guardian keeps every one inside its volume cap and the
    model's physiological range, under every fault.
  - It does not reduce hypotension there: with crystalloid, the volume cap binds. Sizing the cap to weight does not
    help on this cohort (3.65 L for a 5 L-blood-volume human); it would have to depend on the fluid.
- **Held-out evaluation, run once** ([`docs/heldout-eval.md`](docs/heldout-eval.md)): 20 scenarios with patients no
  training run used. v1 is over 10% hypotensive in 6 of them, v2 in 2 (the same as the PI it imitates), and v1 under
  the guardian in 2.
- **Falsification search** ([`docs/falsification.md`](docs/falsification.md), in CI): thousands of misbehaving
  controllers looking for harm that passes the guardian. With the guardian on, MAP stays at 62.8 or above and fluid
  within 4 L; replayed on Pulse, the worst ones stay above 65.
- **Performance and training envelope** ([`docs/performance.md`](docs/performance.md),
  [`docs/ood-monitor.md`](docs/ood-monitor.md)): IEC 60601-1-10-style response metrics per run. An offline monitor
  flags the network's input as outside its training data 13 s before the guardian benches v1.
- **Pulse cohort** ([`docs/cohort.md`](docs/cohort.md)): 15 patients, random faults. The guardian cuts median
  hypotension under NaN and sensor drift from about a third of the bleed to 0-3%.
- What the tests found in our own code is in [`docs/findings.md`](docs/findings.md): a priority inversion through the
  disk, watchdog false alarms on host stalls, a volume-cap overshoot.

## Who this is for
- **Makers of closed-loop bedside devices** (fluid, vasopressor, ventilator, PCA) who want to ship a learned controller.
  The hard part is not the model but the argument that it cannot override the safety layer, and that a model update
  cannot slip past review. VitalLoop is that argument as running code: the AI is an untrusted process, the kernel
  enforces the boundary, and an update goes through signature, shadow, promotion and rollback on the device.
- **Why now:** the FDA's [list of AI-enabled devices](https://www.fda.gov/medical-devices/artificial-intelligence-enabled-medical-devices/list-artificial-intelligence-enabled-medical-devices)
  is mostly radiology: software that informs a clinician. A closed-loop pump acts on the patient itself, and that is
  where the safety argument is hardest.
- **What it would shorten:** the evidence work behind an FDA submission for a physiologic closed-loop controller and a
  predetermined change control plan (the FDA finalised its PCCP guidance for AI-enabled device software in December
  2024; our mapping is below), and the IEC 62304 segregation argument that keeps the AI outside the
  class C core.
- **Why QNX:** QNX already ships in medical devices and has a safety-certified variant; the isolation, restart and
  update gating here use only what QNX 8.0 ships. What a real device would still need is in [Known gaps](#known-gaps).

## Regulatory view
- [`docs/pclc-mapping.md`](docs/pclc-mapping.md): the evidence mapped to items of the FDA's PCLC guidance. That
  guidance gives no specific recommendations for learned controllers.
- [`docs/pccp.md`](docs/pccp.md): the change control plan.
- [`docs/risk.md`](docs/risk.md): 35 hazards with their controls and evidence. CI fails if a link breaks. The file also
  has the ISO 14971 acceptability policy and residual risk, IEC 62304 software classes and SOUP, and the segregation
  argument: QNX process isolation is what lets the AI sit outside the class C core.
- [`docs/clinical-review.md`](docs/clinical-review.md): the clinical review's 34 points, each with its status, the code
  that changed and the evidence.
- [`docs/ifu.md`](docs/ifu.md): instructions for use, with modes and alarms.

## QNX technologies used
Design: [`docs/qnx-design.md`](docs/qnx-design.md). Diagram: [`docs/architecture.svg`](docs/architecture.svg).
- **Processes and messages.** Every component is its own process behind a resource manager: deferred replies,
  unblock handling, timer pulses, `io_close_ocb`.
- **Security policy.** A `secpol` type per process and per channel, uids 1001-1005 for the controllers (fluid primary,
  fallback, candidate, ventilator, PCA), the network-facing dashboard drops to uid 1006 once its devices are open, and the pump to uid 1007 once its device is
  attached. The guardian runs as root under its own type, which grants it only what it does.
  `procnto -P39` caps unprivileged priorities at 38. The AI's pump access, guardian switch, signals, priority 63 and
  sockets are refused with `EPERM`. Clinician commands arrive on an operator channel that neither the AI nor the
  dashboard can open.
- **Scheduling.**
  - A SCHED_FIFO priority plan with priority inheritance, so floods are served at the attacker's priority.
  - SCHED_SPORADIC for the dashboard.
- **Recovery.**
  - **SLM** restarts components.
  - **server-monitor** kills a hung pump.
  - **TimerTimeout** on every vitals read and pump command; a pump that ignores the unblock is killed by server-monitor
    (recovered in 1.3 s).
  - The guardian's state lives in shared memory, so it survives a restart; a watchdog thread turns a deadlock into
    a restart. **PLMS** heartbeats are supported as an alternative.
- **Records.**
  - A hash-chained black box, also in **slog2**.
  - **dumper**, **tracelogger** and **secpolmonitor**.
  - The **pf** packet filter, default-deny inbound.
  - **fsencrypt** for the archive.
  - A read-only shared-memory view for the dashboard (layout sealed, a per-reader read-only handle).
- **QTD.** The binaries, SLM included, run from an ed448-signed container that is verified block by block.
- **aarch64:** everything, Pulse included, cross-builds for 64-bit Arm (not booted yet). **ICU mode** runs two beds on one target.
- **Checked against QNX 8.0, not assumed.** Adaptive partitioning was discontinued in 8.0, so CPU budgets use
  SCHED_SPORADIC and the `-P39` ceiling; HAM is not used (it is not in the SDP packages we installed): restarts are SLM's (or PLMS's). Each item above has a recorded
  log in the [run index](docs/qnx-runs/).

## Where to verify the QNX parts
| QNX feature | Where in the code | Recorded evidence |
|---|---|---|
| Resource managers, deferred replies | `qnx/vl_patient.cpp` `io_read` (readers wait for the next frame), `qnx/common.hpp` `Server` | every run's frames |
| Fresh commands only | every controller command carries the frame it was computed for; `qnx/vl_guardian.cpp` `judge_frames` (`fresh`) ignores a stale or replayed one, and two missing frames bench the controller | `docs/qnx-runs/secure-1cpu-all-faults.txt` (hang, crash: deadline) |
| Security policy: types, uids, `EPERM` | `policy/vitalloop.pol`, `qnx/vitalloop-secpol.slm.xml`, privilege drop in `qnx/vl_controller.cpp` `main` | `docs/qnx-runs/secure-kernel-evidence.txt`, `secpolmonitor.txt`, `secure-rogue.txt` |
| Priority ceiling, priority plan | `procnto -P39` (`scripts/build-image.sh`), `qnx/common.hpp` `kPrio*` | `docs/qnx-runs/twin-cpu-hog.txt`, `secure-escalate.txt` |
| SCHED_SPORADIC dashboard | `qnx/vl_monitor.cpp` `main` | `docs/qnx-runs/qnx-os-evidence.txt` (the dashboard's own scheduling line: `SCHED_SPORADIC, priority 12, low 6`), `secure-http-flood.txt` |
| SLM restarts, server-monitor | `qnx/vitalloop-secpol.slm.xml`, `scripts/deploy-qnx.sh` | `docs/qnx-runs/secure-1cpu-all-faults.txt` (guardian-crash, pump-hang), `docs/qnx-runs/qnx-os-evidence.txt` (server-monitor kills the hung uid-1007 pump) |
| TimerTimeout | `qnx/vl_guardian.cpp` `judge_frames`, `pump_write` | `docs/qnx-runs/secure-selftest-vitals-ack.txt` (vitals loss) |
| Shared memory: persisted state, read-only view | `qnx/vl_guardian.cpp` `open_persist`, `open_view`, `view_for` | `docs/qnx-runs/secure-1cpu-all-faults.txt` ("state ... restored from shared memory") |
| slog2, dumper, pf, tracelogger | `qnx/vl_guardian.cpp` `blackbox`, `qnx/pf.conf` | `docs/qnx-runs/qnx-os-evidence.txt`, `trace-cpu-hog-plan.txt` |
| PLMS, fsencrypt, QTD | `qnx/guardian.plms`, `scripts/vault-demo.sh`, `scripts/qtd-demo.sh` | `docs/qnx-runs/plms-guardian-secure.txt`, `vault-fsencrypt.txt`, `qtd-signed-binaries.txt` |

## Related work
The Simplex pattern (an untrusted controller bounded by a simple verified one) is not new, and neither is a PCA
interlock that stops the opioid when breathing fails: it is the closed-loop PCA case studied by the MD PnP and
University of Pennsylvania groups ([poster](https://rtg.cis.upenn.edu/MDCPS/Posters/ClosedLoopPCA_poster_Pajic.pdf)),
and the FDA's [PCLC guidance](https://www.fda.gov/media/154994/download) names fluid resuscitation and ventilation as
closed-loop uses.

In this hackathon, other entries close an oxygen loop for preterm babies ([Titra](https://devpost.com/software/titra-open-oxygen-control-for-preterm-babies-on-cpap)),
cage an untrusted controller (e.g. [CortexCage](https://devpost.com/software/qnx-cortexcage), [Split Loop](https://devpost.com/software/split-loop)),
hot-swap a component with rollback ([qnx-hotswap](https://github.com/atss0/qnx-hotswap)) or record a flight log ([Last Second](https://devpost.com/software/last-second)).
What VitalLoop adds is the clinical whole: a validated physiology engine instead of a synthetic plant, four therapies
and the rules between them, an AI update path with signature, shadow evaluation, probation and rollback measured on
patient outcomes, and the regulatory mapping around it.

## Known gaps
- **Security review fixes are not yet recorded on QNX.** The bench channel's token, the guardian's CPU budget on the
  primary (`spin-busy`), the controllers' rlimits and the policy changes are compiled for QNX and the policy compiles,
  but no recorded run has them yet. The dashboard is a bench interface (token over plain HTTP, read endpoints open to
  any origin); a device would need authenticated TLS. Not fixed, documented in H14: the QTD trust anchor lives on
  writable `/data`, the SLM configs are not signed, root over ssh can `mount -o trusted`, and pf is loaded by deploy,
  not at boot. Also open: bench-only pump commands (`sensor`, `hang`) share `/dev/pump0` (0666) with the guardian, and
  the controllers still read the guardian's full status (they need only their model name).
- **The QNX recordings predate the clinical-review changes.** Everything under "Added after the recorded runs" is
  checked on the host only (unit checks, the Linux harness, the simplified model, some Pulse runs); a full QNX
  re-record is pending. [`docs/clinical-review.md`](docs/clinical-review.md) gives the status of each point (fixed or
  partly) and what is still missing for each.
- **No hardware.** Everything ran in QEMU, so no real-time latency is claimed for a device; the only latency measured
  frame period.
- **The tachycardia rule changes the recorded runs.** A controller that withholds fluid while MAP is still at or above
  65 used to keep MAP at 62-64 for up to 30% of a bleed on the simplified model (1.1-3.2% on Pulse). The guardian now
  treats tachycardia (HR >= 100) as hidden hypovolemia: 19.9-20.6% on the simplified model (the fallback alone: 18.5%),
  0.0% on Pulse for all 11 worst behaviours, and no bench in fault-free Pulse runs of 14 patients. It also benches v1
  while it ramps up after a restart (on Pulse that removes about 1% hypotension, and in one patient it locks v1 out),
  so 7 QNX recordings would change and have not been re-recorded ([`docs/falsification.md`](docs/falsification.md)).
- **The mean-gap under-dosing rule is new and validated on the host only.** The falsification search around a given model
  (`falsify --model`) found that a primary that sends 0 in a third to a half of the frames was never benched: the rule
  needed 10 low frames in a row, and MAP fell to 47 (v2, simplified model) and 44.6 (Pulse). The guardian now also counts
  a frame as under-dosing when the mean gap to the fallback over the last 10 frames exceeds 30 mL/min. That closes the gap
  on the simplified model (lowest MAP 63.2) and in one Pulse run (0.0% hypotension, nadir 66.8). On Pulse it benches no
  fault-free patient (14 patients, v1 and v2) and adds no bench after a hang or crash (5 patients) or in a late start
  at 900 s; hypotension is unchanged in all 42 runs, and after a bench the primary rejoins 3-9 s later. Only the one
  dropout case has been tried on Pulse (no bulk replay of the extended search), and no QNX recording has the rule yet
  ([`docs/falsification.md`](docs/falsification.md#around-a-given-model)).
- **Volume cap sized by weight, not by fluid.** The cap is about 51.8 mL/kg of the admission weight
  (`Guardian::size_cap`): 4 L for Pulse's 77.19 kg standard patient (so the recorded runs keep 4 L), 4.35 L for Hassan,
  2.71 L for Underweight. It does not depend on the fluid: on the FDA's crystalloid cohort the weight-sized cap (3.65 L)
  costs a little (fault-free median 3.4% below 65, against 0.0% at 4 L). On QNX the guardian sizes it from the weight in
  the patient frames (`kg=`) or from `new patient KG` (`qnx/vl_guardian.cpp` `size_patient`); no QNX recording has it
  yet, and a plausible but wrong weight is not caught ([`docs/cohort.md`](docs/cohort.md),
  [`docs/fda-cohort.md`](docs/fda-cohort.md)).
- **Updates.** Models are evaluated in a stable phase only. The probation is not kept across a guardian restart, and
  a failure after it only benches the model. `model confirm` still changes the model on a live patient, and nothing
  stops a confirmation in the middle of a resuscitation (H32).
- **MAP target.** The clinician orders it on the device console (`target default|permissive|head-injury`: 74, 60, 85;
  [`docs/ifu.md`](docs/ifu.md)), and the guardian's MAP thresholds follow it, but the network was trained for 74 only: under
  any other order it is benched and the simple proportional fallback doses, settling below the order (simplified model,
  severe bleed: 56.7 for 60; 80.1 for 85, with MAP under 80 for 95% of the active bleed). Measured on the simplified model
  only: no Pulse run and no QNX recording of an order yet.
- **Infusion line.** Air in the line and an occlusion come from the pump's own sensors, set by bench faults
  (`air-in-line`, `occlusion`): flags, not sensor models (no bubble size or cumulative air, no partial occlusion). The
  pump stops itself on air and holds on an occlusion; the guardian alarms, holds the fluid after air until a clinician
  releases the line (`line clear`; `ack` only silences), and does not count what was not delivered (`core/pump_line.hpp`). Tested in the Linux harness only
  (`tests/fault_matrix.cpp`); no QNX recording yet.
- **Platform.**
  - The system partition itself is not QTD: the signed container rides on a loopback disk ([`docs/BUILD.md`](docs/BUILD.md)).
  - aarch64 is not booted yet: it needs a board package behind a myQNX login.
  - SDP 8.0.0 lacks two priority-inheritance fixes from 8.0.4 ([`docs/risk.md`](docs/risk.md), SOUP).
  - `server-monitor` watches the pump but not the guardian: a deadlocked guardian still answers unblock pulses, so it
    never times out there; the guardian's own watchdog catches the hang ([finding](docs/findings.md)).
  - The guardian and the patient bench (the simulated patient, not device software) show as `root` in the process
    table: they run as uid 0 under their own security types, whose abilities are all they hold. The other device
    processes drop root after their setup: controllers 1001-1005, dashboard 1006, pump 1007. We dropped the guardian to
    uid 1008 and reverted it: its non-root grants (signal 9, priority 40, a channel to the pump) had to be held by every
    type that can switch into its type, the network-facing `sshd_t` included ([finding](docs/findings.md)).
  - From the QNX review, not done yet: the controllers drop root with setuid rather than `derive_type` and
    `secpol_transition_type()`; the operator's root shell type is broad (it can switch into any VitalLoop type); a
    hung controller is found by polling `kill(pid, 0)`; process-death events (`watch_deaths`) are written but opt-in
    (`VL_DEATH_EVENTS=1`) and not used in the recorded runs.
- **Clinical, from the review** ([`docs/clinical-review.md`](docs/clinical-review.md)):
  - Transfusion: dosing is on MAP only (no flow or oxygen-delivery target); temperature, ionised calcium and
    coagulation are not measured, and the massive-transfusion and low-Hb advisories are prompts only.
  - Drug library: illustrative values in the shape of a smart-pump library, not one hospital's; no care-area
    profiles or loading doses.
  - Ventilator: its controller has no lockout after repeated faults; the plateau is read every cycle as if a hold were
    done; PEEP is not lowered when MAP falls after a rise; no Pulse or QNX run of an apnea or a blocked tube.
  - Ward bed: the bench still gives midazolam as a continuous infusion (the test script, not device advice).
  - Alarms: the 5-minute escalation restarts after a guardian restart; the load of several alarms together is not
    measured (H29); the dashboard's handover panel does not show a handover yet.
- **Residual risk.** [`docs/risk.md`](docs/risk.md) grades a number of hazards not yet acceptable and the OPEN ones
  (no verification yet) not acceptable, so the overall residual risk is not acceptable, even on the bench.

## Build and run
- Step by step: [`docs/codelab.md`](docs/codelab.md), about an hour, no Pulse needed.
- On QNX (QEMU, no root), ICU mode, models, and reproducing the runs: [`docs/BUILD.md`](docs/BUILD.md) and the
  [run index](docs/qnx-runs/).
- Linux harness: [`docs/linux-harness.md`](docs/linux-harness.md).

Layout:
- `core/`: controllers, guardian and the patient models, plain C++17.
- `qnx/`: the QNX processes and configs. `policy/`: the security policies.
- `web/`: the dashboard.
- `tests/`: the harness tests, Pulse and FDA tools, the QNX runner.
- `docs/`: evaluations, recorded runs and the regulatory drafts.

## License
Apache-2.0
