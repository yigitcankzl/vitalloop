# VitalLoop: features in detail

The [README](../README.md) is the short version. This page keeps the detail behind it: the attacks, the full results
notes, the clinician's orders, the safety layers, what was added after the recorded runs, the whole bedside, the work
beyond the QNX runs, the QNX technologies with their evidence, and related work. What is still missing is in
[`known-gaps.md`](known-gaps.md).

> **Not a medical device.** The controllers and thresholds are illustrative and not clinically validated. Patient
> physiology comes from Pulse (Kitware, Apache-2.0).

- [Product tour](#product-tour)
- [Try to break it](#try-to-break-it)
- [Results on QNX: setup, units and full notes](#results-on-qnx-setup-units-and-full-notes)
- [The clinician is in charge](#the-clinician-is-in-charge)
- [Safety layers](#safety-layers)
- [Added after the recorded runs](#added-after-the-recorded-runs)
- [Drug library (clinical review M6)](#drug-library-clinical-review-m6)
- [Handover and volume reset (clinical review M8)](#handover-and-volume-reset-clinical-review-m8)
- [The whole bedside](#the-whole-bedside)
- [Beyond the QNX runs](#beyond-the-qnx-runs)
- [Who this is for](#who-this-is-for)
- [QNX technologies used](#qnx-technologies-used)
- [Where to verify the QNX parts](#where-to-verify-the-qnx-parts)
- [Related work](#related-work)

## Product tour
All from recorded QNX 8.0 runs; `scripts/demo.sh` serves them locally.

| | |
|---|---|
| [![Landing page](media/home.png)](../web/app/index.html) **[Landing page](../web/app/index.html)**: what it is, live monitor, verified numbers | [![ICU bed](media/monitor-icu.png)](../web/app/index.html#/product/bedside?run=secure-bed-icu&from=1840) **[Bedside monitor](../web/app/index.html#/product/bedside?run=secure-bed-icu&from=1840)**: waveforms, therapies, QNX processes, alarms |
| [![Ward apnea](media/monitor-apnea.png)](../web/app/index.html#/product/bedside?run=secure-bed-apnea&from=1190) **Ward bed, apnea**: the interlock and the alarm | [![Try to break it](media/attack.png)](../web/app/index.html#/attack) **[Try to break it](../web/app/index.html#/attack)**: nine attacks, with and without the protection |

![The VitalLoop bedside monitor replaying a recorded QNX 8.0 run: a ward patient on an opioid pump stops breathing; the guardian's interlock has already held the opioid and the sedative, the apnea alarm tells the clinician what to do, and after naloxone breathing returns](media/apnea.gif)

![The engineering dashboard at the end of the recorded secured all-faults run on QNX 8.0: 14 faults and attacks marked on the MAP and pump trends, the QNX processes with their priorities and uids, 8 kernel refusals, and the guardian's event log](media/dashboard-qnx.png)

Replay notes:
- The pages replay the frames the QNX dashboard served during the recorded runs. Host stalls left gaps in some.
- The patient panel shows blood volume, the bleed and the IV bag, and the tube's colour shows who drives the pump.
- Alarms carry IEC 60601-1-8 priorities.
- To run the Linux harness live: `cmake -S . -B build && cmake --build build && ctest --test-dir build && ./build/vitalloop-sim 8080`.

## Try to break it
[`web/app/index.html#/attack`](../web/app/index.html#/attack) has nine attacks by the AI, each recorded on QNX twice. On the left the same
design runs without the protection; the builds per pair are in the [run index](qnx-runs/). On the right,
VitalLoop on QNX 8.0.

| Attack by the AI | Without the protection | QNX 8.0 |
|---|---|---|
| switch the guardian off, drive the pump | guardian off, pump at 250 mL/min for 5 min: nothing counts the volume any more (no clinical harm within 5 min on Pulse) | both refused by the kernel in 2 frames |
| SIGKILL the pump, SIGSTOP the guardian | no fluid for the rest of the run: MAP 33, 62% hypotensive | every signal refused, 0% |
| take priority 63 | the target stops answering right after the attack | capped at 38: fallback in 4 frames, runaway killed in 7 |
| flood the guardian with messages | the target stops answering right after the attack | served at the attacker's priority: fallback in 4, killed in 7, 0% |
| hog the CPU (flat priorities vs the plan) | 62% hypotensive, ends at MAP 38 | killed in 6 frames, 1% |
| garbage doses | MAP 33, 25% hypotensive | NaN rejected in 2 frames, 0% |
| push a signed but broken model | 18 takeovers, 430 mL extra | rejected in shadow, never touches the pump |
| phone home over the network | opens a TCP socket to the host | `socket()` refused: no channel to the network stack |
| the ventilator's AI attacks the other therapies | stops the fluid pump, runs norepinephrine at 100 µg/min (over 3x the label cap) | fluid slot, pump and PCA slot all refused (`EPERM`) |

## Results on QNX: setup, units and full notes
**Setup.** QNX 8.0 x86_64 in QEMU, one vCPU, 5x real time. The Pulse patient bleeds severely from 1:00 to 25:00 and
receives whole blood.

**Units.**
- Hypotension is the share of time with MAP < 65 mmHg.
- Patient times ("14 s after arrival") are simulated.
- Reaction times ("1.4 s") are host wall seconds; one frame is 0.2 s wall = 1 s of patient time.
- The bench is deterministic: runs that end the same way (e.g. the escalate and flood attacks) are separate recordings
  with different pids. A missed deadline with no fault injected is a host stall (the QEMU host was swapping); those
  are listed per run in the [run index](qnx-runs/).

Each run records a reaction table against budgets and fails if one is exceeded. CI checks that the headline numbers
in the README and on the landing page match the recordings they cite (`tests/claims_check.py`). All runs, with the
OS-side evidence (black box, slog2, dumper, pf, tracelogger), are in the [run index](qnx-runs/).

The README's results table is short; these are the full notes for the rows it abbreviates:
- **Guardian restarts** ([log](qnx-runs/secure-guardian-restarts.txt)): five crashes, each restarted by SLM within its
  2.0 s budget from the state in shared memory. Earlier builds waited for SLM's restart backoff, now 0 for the guardian. A later
  image ran `dumper` below the patient model and held a crashed guardian until its core was written;
  with dumper at priority 20 the restarts are within budget ([finding](findings.md)).
- **Replayed dose** ([log](qnx-runs/secure-replay.txt)): the AI keeps resending a 250 mL/min command from 30 frames
  earlier: each is ignored as stale, and after 2 frames the fallback takes over; 0% hypotension.
- **Model update** ([log](qnx-runs/secure-model-update.txt)), **rollback** ([log](qnx-runs/secure-rollback.txt)):
  tampered refused, broken rejected, v2 passes and goes live on clinician confirmation; a promoted v1 into which a NaN
  fault is injected is rolled back to v2 in the same frame.
- **Clinician takeover** ([log](qnx-runs/secure-clinician.txt)): `manual 120` on the device console; manual mode
  survives a guardian crash; `resume 250` adds the volume given by hand and restarts on the fallback (the resume is
  in `blackbox.log`). 11% hypotension: the clinician held 120 mL/min through the bleed, and the guardian does not
  overrule them.
- **ICU bed: ventilator** ([log](qnx-runs/secure-bed-icu.txt)): sedation, ARDS (driving pressure kept at 15-18 by
  lowering the volume), then the ventilator's AI asks for 900 mL: held at 302 mL (4 mL/kg), plateau above 30 for 0.6%;
  its attack on the other therapies refused.
- **Ward bed: PCA** ([log](qnx-runs/secure-bed-ward.txt)): runaway basal held at the ordered 0.3 µg/min (the AI asked
  10); the interlock holds opioid and sedative 26 s after midazolam slows breathing; presses while breathing is slow are
  refused as possible PCA by proxy.
- **Ventilator leak, ward apnea** ([leak](qnx-runs/secure-bed-leak.txt), [apnea](qnx-runs/secure-bed-apnea.txt)): a
  circuit leak alarms in 30 s; a sedated patient's airway obstructs: breathing stops (SpO2 80.1), "no breath: open the
  airway, ventilate; consider naloxone" in 17 s, recovery after naloxone.
- **Self-test, vitals loss, alarms** ([log](qnx-runs/secure-selftest-vitals-ack.txt)): the pump hangs at start: no
  infusion until the self-test passes (10 s); vitals lost: pump held at its last rate and the opioid stopped at once,
  the pump stopped after 5 s; the pump-hang and vitals-loss alarms latch until the clinician acknowledges.
- **Two beds, one target** ([bed 1](qnx-runs/icu-bed1.txt)): bed 2's AI attacks bed 1: every open refused, bed 1 never
  hypotensive (2 vCPUs: this shows isolation, not the priority plan).

## The clinician is in charge
Closed-loop therapy for a bleeding patient: whole blood with an optional vasopressor, plus a ventilator and an opioid
PCA pump on the same target ([`ifu.md`](ifu.md)).

Orders go in on the device console (`echo "COMMAND" > /dev/infusion/ctl`), an operator channel that neither the AI nor
the network dashboard can open. Every command and every refusal is written to the black box
([all commands](ifu.md#console-commands)).

| Order | What it does |
|---|---|
| `target default\|permissive\|head-injury` | MAP target 74, 60 or 85 mmHg; the guardian's thresholds and the fallback follow it, and the dashboard shows it as a chip |
| `pressor early\|default` | lifts the fluid-first and tachycardia gates on norepinephrine (vasoplegia); the cap and the titration limit stay |
| `manual RATE` / `resume ML` | take over the pump; the guardian does not overrule the clinician |
| `model confirm` | a model update that passed shadow evaluation goes live only on this |
| `lockout clear` | a learned controller (fluid, ventilator, anesthesia, insulin, surgical arm or knee exoskeleton) benched 3 times in its lockout window (10 min; insulin 10 h) stays out until a clinician clears it |
| `dose confirm nor\|pca\|midazolam` | allows one dose above a drug-library soft limit (norepinephrine: up to the dose asked then); a hard limit is never passed |
| `new patient KG` | handover: the volume total is closed, the cap and weight-based limits are sized from KG, the orders go back to default |
| `pca bolus\|lockout\|limit\|basal N`, `pca resume REASON` | program the PCA within the drug library; resume a held PCA over low SpO2 or MAP with a reason, never over breathing that has not come back |

## Safety layers
From the bottom up ([`qnx-design.md`](qnx-design.md), [`risk.md`](risk.md)):
1. **The kernel.** Every device process runs under its own security type, and all but the guardian drop root after
   their setup (controllers uids 1001-1005, the arm, anesthesia, insulin and knee AIs 1008-1011, dashboard 1006, pump 1007; the guardian runs as root under `vl_guardian_t`,
   which grants it only what it does); the AI cannot reach a device, signal the guardian or rise above priority 38.
2. **The guardian** (the IEC 62304 class C item). It bounds every command, and it decides every alarm and its
   IEC 60601-1-8 priority; the dashboard only displays the list (`qnx/vl_guardian.cpp` `judge_frames`).
3. **The fallback**, a simple controller that takes over when the guardian benches the AI.
4. **The pump itself** stops the fluid, pressor and PCA after 2 s without a command from the guardian (`qnx/vl_pump.cpp`).

## Added after the recorded runs
Mostly in answer to the AI-assisted clinical review ([`clinical-review.md`](clinical-review.md)). Each is unit-checked
on the host (`tests/core_checks.cpp`). Most are also recorded on QNX (`docs/qnx-runs/`, the run index lists which run
shows what); the mean-gap rule and a volume cap sized for a non-standard weight are host-only so far
([known gaps](known-gaps.md)):
- **Fluid and drugs.** A volume cap sized to the admission weight (`Guardian::size_cap`); a drug library with soft and hard
  limits for norepinephrine, fentanyl PCA and midazolam (`core/druglib.hpp`); air-in-line and occlusion from the pump's
  line sensors (`core/pump_line.hpp`); no closed-loop fluid or pressor on the ward bed.
- **Under-dosing.** Tachycardia (HR >= 100) counts as hidden hypovolemia, and a frame also counts as under-dosing when
  the primary's mean gap to the fallback over the last 10 frames is too large. The second rule closes a hole that our
  own falsification search around a given model found (`falsify --model`,
  [`falsification.md`](falsification.md#around-a-given-model)); `scripts/sign-model.sh` refuses to sign a model that
  fails that check.
- **Advisories.** Massive transfusion (1.5 L within 60 min, low priority, gone for the episode after `ack`) and low Hb,
  both prompts only; the medium alarms that mean the patient may be worsening (hypotension, volume cap, a-line
  distrusted, hypoventilation, norepinephrine held) are raised to high priority after 5 min unacknowledged
  (`core/vitalloop.hpp` `TransfusionWatch`, `AlarmLatch`; `core/alarms.hpp`).
- **Ventilator.** High airway pressure and no-breath alarms, a limit of 50 mL per cycle on raising the tidal volume, a
  hyperoxia rule that lowers FiO2 step by step, and a restarted guardian continues from the held settings
  (`core/bedside.hpp` `VentGuard`).

The risk file now has an ISO 14971 acceptability policy, a residual risk per hazard and overall, and a bench-only
benefit-risk ([`risk.md`](risk.md)); it grades the overall residual risk as not acceptable yet.

## Drug library (clinical review M6)
Status **Partly**. The full answer to point M6 of the [clinical review](clinical-review.md#2-missing-behaviours):

One table, `core/druglib.hpp` (kDrugLibrary): per drug the unit, the stated concentration, a default and a soft and a
hard limit, weight-based where usual. Norepinephrine 0.4 / 1.0 µg/kg/min with the admission weight (rounded down:
30 / 77 µg/min for the bench's 77.2 kg patient, 30 / 75 for an unknown weight); fentanyl PCA bolus 25 µg (soft 40,
hard 50), lockout 6 min (soft 5, hard 3, a minimum), 300 µg per 4 h (soft 400, hard 500), basal 0.3 µg/min (soft 0.5,
hard 0.8); midazolam infusion soft 7, hard 15 mg/h. Illustrative values in the shape of a hospital smart-pump library,
not one hospital's numbers ([`ifu.md`, Drug library](ifu.md#drug-library)).

The guardians read their limits from it (`core/vitalloop.hpp: PressorGuard::size`, `core/bedside.hpp: PcaGuard`,
`qnx/vl_guardian.cpp: judge_frames`): above a soft limit a medium alarm, allowed only after a per-drug
`dose confirm nor|pca|midazolam` on the console (review fix: a plain `dose confirm` confirmed everything waiting; it is
now refused with a hint); above a hard limit refused.
- **Norepinephrine.** The closed loop is held at the soft limit until a clinician confirms, then may go up to the dose
  asked at that moment (`PressorGuard::confirm`, `confirmed_max`), never past the hard limit; the confirmation lapses
  when the command is back within the soft limit and when the source changes (`drop_confirmation`), so a held dose
  above soft comes down unless confirmed again. Second review: the clinician confirms going beyond the soft limit, not
  a number (the smaller change than `dose confirm nor N`): `dose confirm nor` is also taken while the guardian's own
  step is the source, and then lets the step go on up to the hard limit (`PressorGuard::confirm(by_step)`;
  `tests/core_checks.cpp`: confirmed under the step, it reaches 75 and stops there).
- **PCA program.** `pca bolus|lockout|limit|basal N` on the console, beyond soft it waits for `dose confirm pca`,
  beyond hard refused, read back in the log.
- **Midazolam.** An order beyond soft is not started without `dose confirm midazolam` (for that order), beyond hard
  held.

Confirmations and the PCA program survive a guardian restart (state VLSD). The bench's defaults are unchanged. Not
done: care-area profiles, loading doses, the ward's midazolam bolus, a bench way to order midazolam above the soft
limit; no QNX recording of the midazolam limits (norepinephrine: `secure-druglib`; PCA program:
`secure-ward-pca-program`).

**Evidence.** `tests/core_checks.cpp` (the table's consistency; limits at 50, 77.19, 77.2, 120 kg and unknown; the
guardians' defaults equal the numbers before the library; norepinephrine held at 30, confirmed up to 77, never past
it, pinned to the dose asked at the confirmation, ended when the primary is not the source, lapsing; a 50 kg patient
held at 20; a programmed 40 µg bolus given). `tests/fault_matrix.cpp` and `tests/falsify.cpp` output byte-identical
(`cmp`). QNX: `secure-druglib`.

## Handover and volume reset (clinical review M8)
Status **Partly**. The full answer to point M8 of the [clinical review](clinical-review.md#2-missing-behaviours):

Console `new patient KG` (`qnx/vl_guardian.cpp: io_write`, `core/vitalloop.hpp: Handover`) is pending: it never acts on
the patient still connected (review fix: it used to zero the volume total and the PCA ledger at once); the bench's
next scenario reset within 120 s is the new patient, whose volume total starts from 0 (the previous one closed,
logged), whose cap and weight-based limits are sized from the entered weight (20-250 kg, else refused), with the MAP
target, pressor order and PCA program back to their defaults, and the log reads back the cap and the limits; no reset
in time, it lapses (logged). After an unconfirmed reset it applies at once: the patient connected came with that
reset, so the volume carried over it is closed and what was given since stays (`Handover::now`,
`PcaGuard::forget_before`).

A scenario reset without it keeps the volume total, the cap, the PCA 4-hour dose and lockout, and the holds that only
restrict: a primary lockout, an air-in-line latch and a PCA interlock hold (`core/vitalloop.hpp: Guardian::carry_patient`
and the `carry_patient` of PressorGuard, PcaGuard, LineGuard; restored from the persisted state also when the guardian
restarts across the reset), and raises the medium alarm "new patient not confirmed: volume total kept". Second review
(handover carry-over, [`risk.md`](risk.md) H2, H26): it no longer carries the clinician's orders, so a new trauma
patient is not left under the previous one's: the permissive/head-injury MAP order, a takeover's manual rate,
`pressor early`, a norepinephrine dose set by hand and the PCA program go back to default, each logged; `new patient`
with no weight or `new patient unknown` is taken with the 75 kg reference and the 4 L cap, logged as unknown weight
(`Handover::unknown_kg`, persisted, state VLSD) until `new patient KG` or `same patient`.

Persisted (state VLSD), also over a guardian restart across a reset. The first patient on a freshly started device
needs none. `VL_HANDOVER=0` on the guardian restores the silent reset (`scripts/deploy-qnx.sh`);
`tests/qnx_fault_run.py` enters `new patient 77.19` (the frames' `kg=77.19`) through `VL_SSH` before every reset (a
refusal fails the run) and checks after it that the new patient took (`handover` ok, volume total restarted, from the
dashboard frame's `run`/`handover`), and `scripts/qnx-evidence.sh` gives every run `VL_SSH`. Not done: the dashboard's
handover panel (`web/index.html: renderHandover`) does not show the handover. See also
[`ifu.md`, New patient](ifu.md#new-patient-handover).

**Evidence.** `tests/core_checks.cpp` (an unconfirmed reset carries the volume total, lockout, air latch and interlock
hold, not the MAP order, takeover, pressor order or manual norepinephrine; `new patient unknown` pending, applied,
answering an unconfirmed reset, lapsing; handover rules: refused weights, a pending entry, its lapse, an entry
answering an unconfirmed reset at once, the PCA doses before it forgotten, a fresh device, an unconfirmed reset,
`same patient`, the announced reset, one handover per reset, an expired handover, `VL_HANDOVER=0`; the entered
77.19 kg gives the bed weight's 4000 mL cap; the frames carry the weight with two decimals, so 77.19 is no longer
rounded to 77.2, which gave 4001). QNX: every run of `scripts/qnx-evidence.sh` starts with it (the line `new patient (handover confirmed on the console,
77.19 kg)`, e.g. in `secure-shock-v1.txt`; the bed runs' event logs do not show it).

## The whole bedside
One QNX target also runs a **ventilator** and an **opioid PCA pump**. Each has its own untrusted controller process,
with its own security type and uid, and the guardian judges all of them ([`bedside.md`](bedside.md)):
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
- **Limits of the evidence.** On host Pulse the guardians cut injurious ventilator volumes (plateau above 30 for 4% of the
  time instead of 35%) and the opioid dose in a runaway (30 µg instead of 328). Pulse caps the opioid effect on
  breathing, so it cannot show the overdose harm; insulin was left out because Pulse shows no hypoglycemia.

## Beyond the QNX runs
- **The FDA's own virtual cohort** ([`fda-cohort.md`](fda-cohort.md)). We ported the FDA's published model
  for testing closed-loop fluid controllers (RST24IP02.01, calibrated on sheep) to C++, and reproduced its validation:
  99.5% envelope coverage on the tool's example animal (the paper reports a median of 96.3% over its test animals; one
  animal is not a comparison).
  - On the 73 subjects most like the measured animal, the guardian keeps every one inside its volume cap and the
    model's physiological range, under every fault.
  - It does not reduce hypotension there: with crystalloid, the volume cap binds. Sizing the cap to weight does not
    help on this cohort (3.65 L for a 5 L-blood-volume human); it would have to depend on the fluid.
- **Held-out evaluation, run once** ([`heldout-eval.md`](heldout-eval.md)): 20 scenarios with patients no
  training run used. v1 is over 10% hypotensive in 6 of them, v2 in 2 (the same as the PI it imitates), and v1 under
  the guardian in 2.
- **Falsification search** ([`falsification.md`](falsification.md), in CI): thousands of misbehaving
  controllers looking for harm that passes the guardian. With the guardian on, MAP stays at 62.8 or above and fluid
  within 4 L; replayed on Pulse, the worst ones stay above 65.
- **Performance and training envelope** ([`performance.md`](performance.md),
  [`ood-monitor.md`](ood-monitor.md)): IEC 60601-1-10-style response metrics per run. An offline monitor
  flags the network's input as outside its training data 13 s before the guardian benches v1.
- **Pulse cohort** ([`cohort.md`](cohort.md)): 15 patients, random faults. The guardian cuts median
  hypotension under NaN and sensor drift from about a third of the bleed to 0-3%.
- What the tests found in our own code is in [`findings.md`](findings.md): a priority inversion through the
  disk, watchdog false alarms on host stalls, a volume-cap overshoot.
- Off target, the host also runs unit checks of every guardian rule (`tests/core_checks.cpp`), and the falsification
  search runs around a given model too (`falsify --model`: `scripts/sign-model.sh` refuses to sign a model that fails
  it).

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
  2024; our mapping is in [`pccp.md`](pccp.md) and [`pclc-mapping.md`](pclc-mapping.md)), and the IEC 62304
  segregation argument that keeps the AI outside the class C core.
- **Why QNX:** QNX already ships in medical devices and has a safety-certified variant; the isolation, restart and
  update gating here use only what QNX 8.0 ships. What a real device would still need is in
  [`known-gaps.md`](known-gaps.md).

## QNX technologies used
Design: [`qnx-design.md`](qnx-design.md). Diagram: [`architecture.svg`](architecture.svg).
- **Processes and messages.** Every component is its own process behind a resource manager: deferred replies,
  unblock handling, timer pulses, `io_close_ocb`.
- **Security policy.** A `secpol` type per process and per channel, uids 1001-1005 for the controllers (fluid primary,
  fallback, candidate, ventilator, PCA) and 1008-1011 for the arm, anesthesia, insulin and knee AIs, the network-facing dashboard drops to uid 1006 once its devices are open, and
  the pump to uid 1007 once its device is attached. The guardian runs as root under its own type, which grants it only
  what it does. `procnto -P39` caps unprivileged priorities at 38. The AI's pump access, guardian switch, signals,
  priority 63 and sockets are refused with `EPERM`. Clinician commands arrive on an operator channel that neither the
  AI nor the dashboard can open.
- **Scheduling.**
  - A SCHED_FIFO priority plan with priority inheritance, so floods are served at the attacker's priority.
  - SCHED_SPORADIC for the dashboard.
- **Recovery.**
  - **SLM** restarts components.
  - **server-monitor** kills a hung pump.
  - **TimerTimeout** on every vitals read and pump command; a pump that ignores the unblock is killed by server-monitor
    (recovered within budget).
  - The guardian's state lives in shared memory, so it survives a restart; a watchdog thread one priority below the
    judge loop turns a deadlock into a restart within 1.75 s on an idle CPU, at most 10 s under load, and does not take a starved loop for one (`vl::StallWatch`,
    host-checked; the recorded hang predates it). **PLMS** heartbeats are supported as an alternative.
- **Records.**
  - A hash-chained black box, also in **slog2**.
  - **dumper**, **tracelogger** and **secpolmonitor**.
  - The **pf** packet filter, default-deny inbound.
  - **fsencrypt** for the archive.
  - A read-only shared-memory view for the dashboard (layout sealed, a per-reader read-only handle).
- **QTD.** The binaries, SLM included, run from an ed448-signed container that is verified block by block.
- **aarch64:** everything, Pulse included, cross-builds for 64-bit Arm ([build log](qnx-runs/aarch64-build.txt); not booted yet). **ICU mode** runs two beds on
  one target.
- **Checked against QNX 8.0, not assumed.** Adaptive partitioning was discontinued in 8.0, so CPU budgets use
  SCHED_SPORADIC and the `-P39` ceiling; HAM is deprecated in QNX 8.0 with PLMS as its replacement, which VitalLoop uses (`plms-guardian-secure.txt`; sources in [`submission/qnx-showcase.md`](submission/qnx-showcase.md)): restarts are
  SLM's (or PLMS's). Each item above has a recorded log in the [run index](qnx-runs/).

What the recordings show, feature by feature (all files in the [run index](qnx-runs/)):
- **Message passing:** every component is a process behind a resource manager with deferred replies (`qnx/common.hpp`).
- **secpol types and uids:** controllers run as uids 1001-1005, the dashboard drops to 1006 and the pump to 1007, the
  guardian runs as root under its own type, and a root shell may not introspect the AI (`secure-kernel-evidence.txt`).
  secpolmonitor logs `vl_controller_t lacks ability SIGNAL(9)` and `CHANNEL_CONNECT(34) (vl_pump_t)`
  (`secpolmonitor.txt`).
- **procnto -P39:** priority 63 refused, the runaway spins at 38, fallback in 4 frames, killed in 7
  (`secure-escalate.txt`).
- **Priority inheritance:** a message flood is served at the attacker's priority (`secure-flood.txt`).
- **tracelogger:** the kernel dispatches the guardian 22 times in the second a runaway spins (`trace-cpu-hog-plan.txt`,
  plan image without the policy).
- **SLM:** five guardian crashes, each restarted within its 2.0 s budget, state restored from shared memory
  (`secure-guardian-restarts.txt`).
- **server-monitor:** slog2 shows `Server 10670102 timed out.`, then `Sent signal 9 to server 10670102.`: the hung pump,
  running as uid 1007 (`qnx-os-evidence.txt`, `secure-kernel-evidence.txt`).
- **TimerTimeout:** a hung pump command times out, recovered within budget (`secure-1cpu-all-faults.txt`); lost vitals stop
  the pump after 5 s (`secure-selftest-vitals-ack.txt`).
- **PLMS:** restarts a hung guardian on missed heartbeats (`plms-guardian-secure.txt`).
- **QTD:** the stack, SLM included, runs from an ed448-signed container; change one byte and `vl-guardian` reads as
  `Input/output error` (`qtd-signed-binaries.txt`).
- **fsencrypt:** the black-box archive in an AES-256-XTS domain, `Permission denied` while locked (`vault-fsencrypt.txt`).
- **slog2** carries the hash-chained black box (`118 events, chain intact`, `qnx-os-evidence.txt`); **dumper** keeps
  crash cores (`vl-guardian.core`); **pf** denies inbound by default (`qnx/pf.conf`, rules and counters in
  `qnx-os-evidence.txt`).
- **SCHED_SPORADIC:** the dashboard gets 10 ms per 50 ms ([design](qnx-design.md)); 5,782 requests served (631 MB; 1,365
  refused by the cap of 4 concurrent `/history` replies, 0 failed) leave the guardian on time (`secure-http-flood.txt`;
  the scheduling line is in `qnx-os-evidence.txt`).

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
