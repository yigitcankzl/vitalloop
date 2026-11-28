# VitalLoop: known gaps

What VitalLoop does not do yet, or does only on the host. The [README](../README.md) lists the five that matter most;
this page has all of them. **Not a medical device**: the controllers and thresholds are illustrative and not
clinically validated, and everything ran in QEMU.

- **The guardian's CPU budget is not shown on QNX** (the primary's, nor the arm, knee, anesthesia and insulin AIs' added since). The bench channel's token, the controllers' rlimits
  and the policy changes are in every recorded run; the `spin-busy` run ends with the primary killed as hung after 6
  frames, not by its CPU budget (the commander stops once the spinners start; cause open, run index); `or-arm-hog` and
  `exo-plan` likewise end with the hogging AI killed as hung by the watchdog, not by its CPU budget. The dashboard is a bench interface (token over plain HTTP, read endpoints open to
  any origin); a device would need authenticated TLS. Not fixed, documented in H14: the QTD trust anchor lives on
  writable `/data`, the SLM configs are not signed, root over ssh can `mount -o trusted`, and pf is loaded by deploy,
  not at boot. Also open: bench-only pump commands (`sensor`, `hang`) share `/dev/pump0` with the guardian (root-only 0600 in the source since the hardening pass; the recorded runs had 0666), and
  the controllers still read the guardian's full status (they need only their model name).
- **Not every clinical-review change is recorded on QNX.** Of the changes under
  [Added after the recorded runs](features.md#added-after-the-recorded-runs), the committed recordings show the drug
  library (`secure-druglib`), the infusion-line faults (`secure-line-faults`), the clinician's MAP orders
  (`secure-orders`), the transfusion advisory (`secure-transfusion`), the PCA program (`secure-ward-pca-program`) and the
  no-breath alarm (`secure-bed-apnea`); the [run index](qnx-runs/README.md) lists which run shows what. The mean-gap
  under-dosing rule and a volume cap sized for a weight other than the standard patient's are checked on the host only
  (unit checks, the Linux harness, the simplified model, some Pulse runs). The operating-room, insulin-pump and
  exoskeleton recordings are committed (`or-*` and `exo-*` in 2fa34de on 6d8e3a1's build, `ap-*` in 6d8e3a1 on
  c150289's; results in [`devices.md`](devices.md#on-qnx)).
  [`clinical-review.md`](clinical-review.md) gives the status of each point (fixed or partly) and what is still missing
  for each. The clinical review itself was AI-assisted, written from the roles of an ICU anaesthesiologist and a
  biomedical engineer; no clinician has reviewed VitalLoop yet.
- **No hardware.** Everything ran in QEMU, so no real-time latency is claimed for a device. Reaction times are bounded by the 5x
  frame period.
- **The tachycardia rule changes the recorded runs.** A controller that withholds fluid while MAP is still at or above
  65 used to keep MAP at 62-64 for up to 30% of a bleed on the simplified model (1.1-3.2% on Pulse). The guardian now
  treats tachycardia (HR >= 100) as hidden hypovolemia: 19.9-20.6% on the simplified model (the fallback alone: 18.5%),
  0.0% on Pulse for all 11 worst behaviours, and no bench in fault-free Pulse runs of 14 patients. It also benches v1
  while it ramps up after a restart (on Pulse that removes about 1% hypotension, and in one patient it locks v1 out),
  so 7 QNX recordings would change and have not been re-recorded ([`falsification.md`](falsification.md)).
- **The mean-gap under-dosing rule is new and validated on the host only.** The falsification search around a given model
  (`falsify --model`) found that a primary that sends 0 in a third to a half of the frames was never benched: the rule
  needed 10 low frames in a row, and MAP fell to 47 (v2, simplified model) and 44.6 (Pulse). The guardian now also counts
  a frame as under-dosing when the mean gap to the fallback over the last 10 frames exceeds 30 mL/min. That closes the gap
  on the simplified model (lowest MAP 63.2) and in one Pulse run (0.0% hypotension, nadir 66.8). On Pulse it benches no
  fault-free patient (14 patients, v1 and v2) and adds no bench after a hang or crash (5 patients) or in a late start
  at 900 s; hypotension is unchanged in all 42 runs, and after a bench the primary rejoins 3-9 s later. Only the one
  dropout case has been tried on Pulse (no bulk replay of the extended search), and no QNX recording has the rule yet
  ([`falsification.md`](falsification.md#around-a-given-model)).
- **Volume cap sized by weight, not by fluid.** The cap is about 51.8 mL/kg of the admission weight
  (`Guardian::size_cap`): 4 L for Pulse's 77.19 kg standard patient (so the recorded runs keep 4 L), 4.35 L for Hassan,
  2.71 L for Underweight. It does not depend on the fluid: on the FDA's crystalloid cohort the weight-sized cap (3.65 L)
  costs a little (fault-free median 3.4% below 65, against 0.0% at 4 L). On QNX the guardian sizes it from the weight in
  the patient frames (`kg=`) or from `new patient KG` (`qnx/vl_guardian.cpp` `size_patient`); no QNX recording has it
  yet, and a plausible but wrong weight is not caught ([`cohort.md`](cohort.md),
  [`fda-cohort.md`](fda-cohort.md)).
- **Updates.** Models are evaluated in a stable phase only. The probation is not kept across a guardian restart, and
  a failure after it only benches the model. `model confirm` still changes the model on a live patient, and nothing
  stops a confirmation in the middle of a resuscitation (H32).
- **MAP target.** The clinician orders it on the device console (`target default|permissive|head-injury`: 74, 60, 85;
  [`ifu.md`](ifu.md)), and the guardian's MAP thresholds follow it, but the network was trained for 74 only: under
  any other order it is benched and the simple proportional fallback doses, settling below the order (simplified model,
  severe bleed: 56.7 for 60; 80.1 for 85, with MAP under 80 for 95% of the active bleed). The settling is measured on
  the simplified model only: `secure-orders` shows the orders followed on QNX and a malformed one refused, but it
  changes the order every few minutes, so no recording shows a settled MAP under one order.
- **Infusion line.** Air in the line and an occlusion come from the pump's own sensors, set by bench faults
  (`air-in-line`, `occlusion`): flags, not sensor models (no bubble size or cumulative air, no partial occlusion). The
  pump stops itself on air and holds on an occlusion; the guardian alarms, holds the fluid after air until a clinician
  releases the line (`line clear`; `ack` only silences), and does not count what was not delivered
  (`core/pump_line.hpp`). Tested in the Linux harness (`tests/fault_matrix.cpp`) and recorded on QNX
  ([`secure-line-faults`](qnx-runs/secure-line-faults.txt)).
- **Platform.**
  - The system partition itself is not QTD: the signed container rides on a loopback disk ([`BUILD.md`](BUILD.md)).
  - aarch64 is not booted yet: it needs a board package behind a myQNX login.
  - SDP 8.0.0 lacks two priority-inheritance fixes from 8.0.4 ([`risk.md`](risk.md), SOUP).
  - `server-monitor` watches the pump but not the guardian: a deadlocked guardian still answers unblock pulses, so it
    never times out there; the guardian's own watchdog catches the hang ([finding](findings.md)).
  - The guardian and the patient bench (the simulated patient, not device software) show as `root` in the process
    table: they run as uid 0 under their own security types, whose abilities are all they hold. The other device
    processes drop root after their setup: controllers 1001-1005, dashboard 1006, pump 1007. We dropped the guardian to
    uid 1008 and reverted it: its non-root grants (signal 9, priority 40, a channel to the pump) had to be held by every
    type that can switch into its type, the network-facing `sshd_t` included ([finding](findings.md)).
  - From the QNX review, not done yet: the controllers drop root with setuid rather than `derive_type` and
    `secpol_transition_type()`; the operator's root shell type is broad (it can switch into any VitalLoop type); a
    hung controller is found by polling `kill(pid, 0)`; process-death events (`watch_deaths`) are written but opt-in
    (`VL_DEATH_EVENTS=1`) and not used in the recorded runs.
  - A process that drops root keeps root's supplementary group 0: under the policy `setgroups()` is refused, to its own
    gid and to an empty list alike (checked for `vl_pump_t`, [`pump-priority-check.txt`](qnx-runs/pump-priority-check.txt);
    the other processes drop root the same way). Not fixed: it needs a policy change and a rebuilt image.
- **Clinical, from the review** ([`clinical-review.md`](clinical-review.md)):
  - Transfusion: dosing is on MAP only (no flow or oxygen-delivery target); temperature, ionised calcium and
    coagulation are not measured, and the massive-transfusion and low-Hb advisories are prompts only.
  - Drug library: illustrative values in the shape of a smart-pump library, not one hospital's; no care-area
    profiles or loading doses.
  - Ventilator: the plateau is read every cycle as if a hold were
    done; PEEP is not lowered when MAP falls after a rise; no Pulse or QNX run of an apnea or a blocked tube.
  - Ward bed: the bench still gives midazolam as a continuous infusion (the test script, not device advice).
  - Alarms: the 5-minute escalation restarts after a guardian restart; the load of several alarms together is not
    measured (H29); the dashboard's handover panel does not show a handover yet.
- **Pulse limits.** Pulse caps the opioid effect on breathing: the PCA limits work (30 µg instead of 328 in a runaway),
  but the harm they prevent cannot be shown; insulin was left out because Pulse shows no hypoglycemia
  ([`bedside.md`](bedside.md)).
- **The other devices** ([`devices.md`](devices.md); hazards H36-H51 in [`risk.md`](risk.md)):
  - The models are illustrative: a planar three-joint arm in Kelvin-Voigt tissue with a circular vessel, a seated
    single-joint knee, and one virtual adult with type 1 diabetes (UVA/Padova, simglucose adult#001). The anesthesia
    depth comes from the Eleveld propofol model, not an EEG.
  - The arm, anesthesia, insulin and knee AIs are small networks (2x16 tanh MLPs, [`core/policy_mlp.hpp`](../core/policy_mlp.hpp)),
    and the QNX processes run them since commit e57c9eb, but they are learned by imitation (behaviour cloning plus
    DAgger) of hand-written teachers: a scripted dissection path, a PI loop on BIS, a basal modulation with meal
    boluses, a PD controller. They are not trained on clinical data, so they are as good as those teachers and no
    better, and the guards are tested against faults injected into them (or into the teachers, in each device's own
    checks), not against the errors of a policy trained on patients. QNX recordings made before e57c9eb ran the
    teachers. The ventilator's controller is still hand-written.
  - QEMU is not a real-time platform: the arm and knee loops run at 1 kHz in wall time inside QEMU, with a 10 ms
    deadline. Nothing here is a 1 kHz real-time claim for a device.
  - The 1 kHz devices need two CPUs (`CPUS=2`): the Pulse bench shares the target, and on one vCPU a Pulse tick (priority
    50, tens of ms) blocked the arm's loop for its whole length. The bench runs alone on CPU 1 and the device on CPU 0;
    on a real device the patient would be a separate machine ([finding](findings.md)).
  - Vasopressin, the anesthesia's second-line pressor, is dosed in Pulse's units (1 µg/min, its maximal effect there,
    about +9 mmHg), not the clinical 0.03 U/min.
  - The person with type 1 diabetes is a separate model from the Pulse patient: the insulin pump's deployment runs a
    Pulse trauma patient who is not bleeding and plays no part; the two models are not coupled.
  - The fixes from the adversarial review of these AIs ([finding](findings.md)): two are recorded on QNX, the arm
    AI's lockout kept over a guardian restart (`or-full.json`, on the alarm list) and `lockout clear` for the knee AI (`exo-faults`). The rest
    are host-checked only: the persisted bench and insulin on board, `lockout clear` for the other AIs, the event and
    CPU budgets, the pump's one-minute insulin command. A new induction or day still resets a lockout, and the insulin guard's CGM trend is not
    persisted (a restarted guard predicts without a trend for its first 3 readings).
  - The dashboard has no arm, anesthesia, insulin or knee panel: these devices show on the alarm list and in the
    status line only.
  - Host stalls during recordings: on a loaded or swapping host QEMU pauses for seconds. The guardian's own watchdog
    discounts such pauses ([finding](findings.md)), and each run's log records its validity (missing frames, freezes,
    effective speed, host load), but the arm's and knee's 200 ms watchdogs measure wall time without that discount, so
    a pause of the whole VM can look like a silent AI.
  - **The 1 kHz guards run on the clock tick.** The high-resolution timer is built in but off
    by default and in the arm and knee recordings (why:
    [`qnx-design.md`](qnx-design.md#the-high-resolution-timer-and-the-kernel-flight-recorder)).
  - In `or-full` the guardian's restart (1253 s) has no "guardian restarted" event line in the `.txt`: the runner
    times it from the guardian's new pid, and the arm AI's kept lockout shows only on the alarm list of the frames
    (`or-full.json`), not as an event. The state itself was restored (infused stays 500 mL across 1250-1256 in the
    frames, the arm lockout is kept); a short scratch run of the same build (guardian-crash at 300 s, not committed)
    did log "guardian restarted: state of t=300 restored from shared memory". After the restart the fluid and anesthesia
    AIs, which exit when their guardian goes ("guardian gone, exiting (SLM restarts us)"), miss their deadline and are
    benched until they rejoin (`or-full`: 1253 s and 1254 s, back at 1272 s and 1288 s).
  - The flat-priority twin `exo-flat` stalls the whole target after t=400. It shows the guard starved (no bench, no
    kill), but not what the knee did: the brake's freeze it is meant to show is not observable from the recording.
- **Residual risk.** [`risk.md`](risk.md) grades a number of hazards not yet acceptable and the OPEN ones
  (no verification yet) not acceptable, so the overall residual risk is not acceptable, even on the bench.
- **No heart-rate alarm.** The alarm system (`core/alarms.hpp`) makes no heart-rate check: HR is displayed only, so a
  bradycardia or tachycardia raises no alarm on the monitors (the guardian does use HR, to hold the pressor while the
  patient is tachycardic). The web pages say "display only, no alarm" next to HR.

## What's next
- Record the mean-gap rule on QNX, re-record the older runs on the current build, and repeat the fault-free Pulse runs
  with the mean-gap rule.
- Close the open rows of the risk file (alarm load, console use error, model swap mid-resuscitation, stale ventilator
  settings). The ventilator controller now has the same lockout as the fluid one (shared `core/simplex.hpp`); not yet recorded on QNX.
- Boot the aarch64 build on a board.
- Drop root with `secpol_transition_type()` instead of setuid, and take the guardian off root through a launcher type
  that sshd and the operator cannot reach.

## The dashboard's read channels and the superset rule
The dashboard (uid 1006) keeps two non-root abilities after dropping root, to reconnect to the vitals and the guardian's
status when either restarts. By the settypeid superset rule the operator type and the network-facing `sshd_t` must hold
the same non-root channels, so a non-root `sshd_t` process could read the vitals and the status line. That is read-only
(no route to a command slot or the pump), but it is the leak pattern the codelab teaches
([`codelab-secpol`](codelab-secpol/README.md), step 4). The fix is the same as for the guardian: open both channels once
before the drop and restart the dashboard instead of reconnecting, or launch it from a type outside sshd and the
operator. Not done: it changes the policy and needs a re-recording.

## Who was dosing when each fault hit, in the all-faults run
The all-faults run benches the AI three times in its first 10 minutes (crash, hang, NaN), which locks it out by design.
After the clinician clears the lockout at 700 s, the patient is still bleeding and tachycardic (HR 110-117), and the
AI asks for clearly less than the fallback. The under-dosing rule for compensated shock therefore keeps it benched
until 1571 s. So the guardian-crash, rogue, pump-hang, rogue-signal, guardian-hang and flood faults hit a loop the
fallback was driving. They test the guardian, the pump and the kernel policy, not the AI. The AI was in charge for the
faults aimed at it (crash, hang, NaN, escalate, cpu-hog). The fault named `anesthesia` in that run is a bench event, a propofol infusion
that causes vasodilation (`sim/world.hpp`); it is not the anesthesia AI, which runs only in the operating-room
deployment. Its "anesthesia: pressor running" row times the pressor
starting after the second lockout clear (1900 s), not a reaction of the AI. From the next recording on, the runner
prints who was in charge in each reaction row. A run that keeps the AI in charge through the infrastructure faults
would have to space the AI faults more than 10 minutes apart, or schedule them after the bleeding stops.
