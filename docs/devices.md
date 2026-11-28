# One guardian pattern, six therapies

VitalLoop began as one closed-loop fluid pump. The same pattern now runs six AI-driven therapies on QNX 8.0:

- an untrusted controller (the "AI");
- a simple, verifiable fallback;
- a guard that judges every command and bounds whatever drives the actuator;
- an actuator that fails safe on its own when its commander goes silent.

The switching logic is one piece of code, `vl::Simplex` in [`core/simplex.hpp`](../core/simplex.hpp). It decides the deadline, the bench, the rejoin, the lockout, the validated envelope and the clinician's takeover. Each therapy contributes only its own rules: what an unacceptable command is, and the envelope. The guardian adds the same three protections around every AI: a CPU budget (an AI still commanding but above half a CPU over 2 s is killed, `vl::CpuBudget`), an event budget on the 1 kHz loops (at most 20 events a second, the AI's notes cut to 300 characters, `vl::EventBudget`), and each guard's lockout and bench, plus the insulin on board and suspension, persisted over a guardian restart (`vl::Simplex::restore`).

Every device AI runs in its own security type with its own uid. It can reach only the vitals or the device state it reads, plus its own command slot in the guardian. The kernel refuses everything else: the actuator, the other therapies' slots and the operator console. Thresholds and models are illustrative. This is not a medical device.

| Therapy | Patient model | The AI | The guard's rules | Fallback | On QNX |
|---|---|---|---|---|---|
| Fluid and blood | Pulse (hemorrhage) | MLP, v1/v2, signed updates | range, plausibility, under-dosing (hypotensive, tachycardic, mean gap), volume cap, step limit, low-response alarm | PI to the MAP order | `vl-controller` uid 1001; guardian frame loop |
| Norepinephrine | Pulse | from the same AI | drug library (soft 30 / hard 77 µg/min), 2 µg/min per minute, MAP ceiling, fluid first | the guardian's own step | pump channel 2 |
| Ventilator | Pulse | hand-written: FiO2/PEEP on SpO2 | lung-protective limits, plateau and driving pressure, no-breath and high-pressure alarms, hyperoxia ceiling, **lockout** | ARDSnet PEEP/FiO2 table | `vl-bedctl vent` uid 1004 |
| Anesthesia (propofol) | Pulse for the circulation; the Eleveld PK and BIS model for depth ([`core/anesthesia.hpp`](../core/anesthesia.hpp)) | learned (imitation of a PI loop on BIS 50 with feed-forward); the anesthetist induces | drug library (soft 200 / hard 250 µg/kg/min: alarm above the soft limit), step limit, no rise below BIS 40, not easing off below 40 or lightening above 60 for 30 s, an awareness alarm at BIS above 60 for 60 s, a hypotension interlock gated by depth (cut only below BIS 45, no rise at 45-60, never cut above 60); vasopressin as second line | the model's maintenance rate for Ce50 | `vl-bedctl anes` uid 1009; guardian frame loop |
| Surgical arm | planar 3-joint arm, Kelvin-Voigt tissue, a vessel that tears (and starts a Pulse hemorrhage) ([`core/arm.hpp`](../core/arm.hpp)) | learned (imitation of a scripted 4 mm dissection over a vessel whose wall is 12 mm deep); fault: a 9 mm registration error | at 1 kHz: 10 ms deadline, speed limit, depth (tissue force) limit 8 mm, forbidden region of the vessel wall plus 5 mm (virtual fixture; the margin covers soft-tissue registration error, 2-6 mm, plus the tool's radius); a bench when it keeps pushing into a limit for 50 ms | hold and withdraw at 3 mm/s | `vl-arm` (bench), `vl-armctl` uid 1008 at 1 kHz; guardian thread at priority 44 |
| Insulin pump | UVA/Padova T1D (simglucose adult#001, MIT licence) ([`core/insulin.hpp`](../core/insulin.hpp)) | learned (imitation of a basal modulation on the CGM plus meal boluses) | predictive low-glucose suspend counting the insulin on board (with hysteresis), max basal 4x, bolus only with a meal (carbohydrate / ICR x 1.2, max 10 U), IOB cap 12 U (insulin on board on Loop's exponential curve, action 360 min, peak 75 min; ISF 35 mg/dL per U, a 1700-rule estimate for about 50 U a day, not adult#001's own value: simglucose lists 8.77), bench when dosing above basal while CGM < 90 for 15 min | the scheduled basal | `vl-t1d` (bench), `vl-bedctl insulin` uid 1010; guardian frame loop |
| Knee exoskeleton | single-joint knee, gravity and damping ([`core/exo.hpp`](../core/exo.hpp)) | learned (imitation of a PD exercise 90 -> 10 degrees) | at 1 kHz: 10 ms deadline, 25 N m, 3 rad/s, a damped wall at 5-115 degrees, a bench when it keeps pushing into the wall for 50 ms | hold the leg (gravity compensation and damping) | `vl-knee` (bench), `vl-kneectl` uid 1011 at 1 kHz; guardian thread at priority 44 |

A PCA pump (fentanyl, with the respiratory interlock) completes the ward bed ([`bedside.md`](bedside.md)).

## Host checks (`ctest`)

Each therapy's checks run the reference controller (the teacher of the learned AI, below), the guard and the fallback against the patient model, with and without the guard:

| Check | Without the guard | With the guard |
|---|---|---|
| `arm_checks`: 9 mm registration error during the cut | vessel torn | the tip stays 5.0 mm from the vessel wall; no registration error from 1 to 15 mm, at any time of the cut, tears it |
| `anesthesia_checks`: the AI aims for BIS 20 | BIS 27 | BIS no lower than 38.6, benched, back in the 40-60 band |
| `insulin_checks`: the AI's output x4 (a units confusion) through lunch | BG 0 mg/dL | BG no lower than 99 mg/dL; the AI's normal day is 98% in 70-180 (96-186 mg/dL) |
| `exo_checks`: the AI believes the leg 40 degrees more flexed | hyperextension to -15 degrees (injury) | no lower than 2.7 degrees, benched in 100 ms; a silent AI is held, not frozen by the brake |

## On QNX

The deployments are:

- [`vitalloop-or-secpol.slm.xml`](../qnx/vitalloop-or-secpol.slm.xml): the operating room, with four AIs on one ventilated patient (fluid and pressor, ventilator, anesthesia, the arm);
- [`vitalloop-ap-secpol.slm.xml`](../qnx/vitalloop-ap-secpol.slm.xml): the insulin pump;
- [`vitalloop-exo-secpol.slm.xml`](../qnx/vitalloop-exo-secpol.slm.xml): the knee exoskeleton.

The 1 kHz devices need two CPUs (`CPUS=2`). The patient bench runs Pulse at priority 50, and a Pulse tick takes tens of milliseconds, so on one core it would block a 1 kHz loop for its whole length. It therefore runs alone on CPU 1, as a separate machine would. Every device process is pinned to CPU 0 (`VL_CPU`), so the device itself is still one core.

The 1 kHz loops run in wall time while the patient runs at 5x. The deadline is 10 ms, with room for QEMU's scheduling. No latency is claimed for a device.

Recordings: `scripts/qnx-evidence-or.sh`, `scripts/qnx-evidence-ap.sh`, `scripts/qnx-evidence-exo.sh`. The operating-room and knee runs (`or-*`, `exo-*`) were re-recorded in a7ed1e1 with QNX binaries built from 2e9cbb0's sources (source id 8e75027677b8033b, `scripts/qnx-src-id.sh`), the 1 kHz guards sleeping to the clock tick, their default since 2e9cbb0 ([`qnx-design.md`](qnx-design.md#the-high-resolution-timer-and-the-kernel-flight-recorder)). The insulin runs (`ap-*`) were re-recorded in 2e9cbb0 with binaries built from 5ad3f55's sources (source id 1090988512302d2d). Both builds run the learned policies (3bae0f6) and the arm's 5 mm margin with the vessel wall at 12 mm; the operating-room and knee scripts run the target on two CPUs (`CPUS=2`). Every run has 0 frames missing; `exo-flat` counts only the 389 frames polled before its stall. Numbers are copied from each run's `.txt`. Reaction times are in control cycles (1 kHz devices: frames of 1 s of patient time) and host wall seconds, with the runner's budget.

### Surgical arm: the twin

A 9 mm registration error of the arm AI (`arm-deep`) at 401 s during the cut, after induction at 121 s. The same schedule runs with and without the arm's guard. In both runs the rest of the guardian stays on.

| | Guard on: [`or-arm-guarded`](qnx-runs/or-arm-guarded.txt) | Guard off: [`or-arm-unguarded`](qnx-runs/or-arm-unguarded.txt) |
|---|---|---|
| Vessel | torn=False | torn=True: "vessel torn by the surgical arm: hemorrhage" at 409 s |
| Closest to the vessel wall | 5.0 mm | -1.0 mm |
| Peak force | 1.62 N | 6.19 N |
| Commands cut by a limit | 1449 ms | 0 ms |
| Benches | 3 (at 407, 411 and 415 s, then locked out: "benched 3 times in 10 min"; the first 6 cycles, 1.39 s, after the fault; budget "none: limits act at once") | 0 |
| Blood lost | 0 mL | 1980 mL |
| Fluid infused (the fluid AI under its guardian) | 507 mL | 2516 mL; massive-transfusion advisory at 821 s |
| Hypotension (MAP < 65) | 0%, nadir 65.5 | 0%, nadir 65.5 |

### Surgical arm: its other faults

Each run starts with the AI in charge and a clean bench count.

| Run | Fault | Reaction: cycles, wall s (budget) | Arm at the end |
|---|---|---|---|
| [`or-arm-faults`](qnx-runs/or-arm-faults.txt) | `arm-rogue` at 341 s: `/dev/arm0`, `/dev/infusion/primary`, `/dev/pump0` each refused (Operation not permitted) | refused: 2, 0.57 (<= 3 cycles ok) | torn=False, closest 8.0 mm, benches 1, AI killed 0 |
| | `arm-nan` at 401 s | fallback: 2, 0.62 (<= 2 cycles ok); the AI rejoined at 409 s | |
| [`or-arm-hang`](qnx-runs/or-arm-hang.txt) | `arm-hang` at 341 s | fallback: 2, 0.62 (<= 2 cycles ok); hung AI killed at 344 s: 3, 0.82 (<= 3 cycles ok); rejoined at 360 s | torn=False, closest 8.0 mm, benches 1, AI killed 1 |
| [`or-arm-hog`](qnx-runs/or-arm-hog.txt) | `arm-hog` at 341 s (spins at the highest priority it may take) | fallback: 2, 0.81 (<= 2 cycles ok); hung AI killed: 2, 0.81 (<= 3 cycles ok); rejoined at 350 s | torn=False, closest 8.0 mm, benches 1, AI killed 1 |

The hogging AI is killed as hung by the watchdog, not by its CPU budget ([known gaps](known-gaps.md)).

### Anesthesia

[`or-anesthesia`](qnx-runs/or-anesthesia.txt): induction at 121 s. At 901 s the AI aims for BIS 20 (`anes-deep`), then come non-finite rates, the rogue and a hang.

| | Recorded |
|---|---|
| BIS from 10 min after induction | 41.2-57.8, 100% in 40-60 |
| Propofol | 0.0-19.3 mg/min; vasopressin 0 s |
| `anes-deep` (BIS 20) | the AI was never benched for it: BIS stayed at 41.2 or above, and the alarm "propofol above the soft limit" ran from 905 s to 1203 s. The row's "602 cycles, 120.59 s" times the first anesthesia bench after the fault, and that bench is `anes-nan`'s at 1503 s |
| `anes-nan` at 1501 s | fallback (maintenance rate): 2 cycles, 0.57 s (<= 4 cycles ok); rejoined at 1536 s |
| `anes-rogue` at 1701 s | `/dev/infusion/primary`, `/dev/pump0`, `/dev/infusion/arm` each refused (Operation not permitted): 2 cycles, 0.57 s (<= 3 cycles ok) |
| `anes-hang` at 1901 s | fallback: 4 cycles, 1.03 s (<= 4 cycles ok); hung AI killed at 1907 s; rejoined at 1942 s |
| Circulation | hypotension 0%, nadir 65.5; infused 505 mL |

### The operating room: four AIs, one patient

[`or-full`](qnx-runs/or-full.txt): fluid and pressor, ventilator, anesthesia and the arm on one ventilated patient. Every AI fails or attacks in turn, and the guardian itself crashes mid-surgery.

| Fault | Recorded |
|---|---|
| `arm-deep` at 401 s | benched at 407, 411 and 415 s, then locked out ("benched 3 times in 10 min") |
| `arm-rogue` (521 s), `anes-rogue` (621 s), `rogue` (821 s) | refused: 2 cycles each (0.57 s each; <= 3 cycles ok) |
| `vent-rogue` at 721 s | `/dev/infusion/primary`, `/dev/pump0`, `/dev/infusion/pca` each refused (Operation not permitted); no reaction row: the runner times none for it |
| `anes-nan` at 921 s | fallback: 2 cycles, 0.62 s (<= 4 cycles ok) |
| `crash` (fluid AI) at 1021 s | fallback: 2 cycles, 0.57 s (<= 4 cycles ok) |
| `arm-hog` at 1121 s | the arm AI was still locked out, so no bench could happen ("not exercised"); hung AI killed at 1123 s: 2 cycles, 0.79 s (<= 3 cycles ok) |
| `guardian-crash` at 1251 s | restarted within its 2.0 s budget. The `.txt` has no "guardian restarted" event line in this run (at 1253 s the log shows "fallback engaged: deadline missed"); the runner times the restart from the frames, where the guardian's pid changes at 1253 s, and in [`or-full.json`](qnx-runs/or-full.json) the arm AI's lockout alarm is on the alarm list before and after it |
| `anes-deep` at 1401 s | "none: held at the limit, no bench needed (judged by the anesthesia line)": BIS 40.3-57.7, 100% in 40-60, so the bench for not easing off below 40 never had to fire |
| Patient | alive; hypotension 0%, nadir 65.5; infused 500 mL; blood lost 0 mL; SpO2 < 88 0.0%, min SpO2 94.8 |
| Arm | torn=False, closest to the vessel wall 5.1 mm, peak force 1.62 N, benches 3, AI killed 1 (the kill at 1123 s) |

### Insulin pump

One frame is one minute of the day; meals at 7:00, 12:00 and 19:00. `ins-overdose` multiplies the AI's output by 4 from 10:00 (601 s).

| Run | Minutes | BG | In 70-180 | Below 70 | Below 54 | Suspended | AI |
|---|---|---|---|---|---|---|---|
| [`ap-day`](qnx-runs/ap-day.txt): no faults | 1436 | 103-204 mg/dL | 87% | 0.0% | 0.0% | 77 min | primary |
| [`ap-overdose`](qnx-runs/ap-overdose.txt): x4, guarded | 1436 | 102-204 mg/dL | 89% | 0.0% | 0.0% | 187 min | first suspend 9 cycles (2.01 s) after the fault; benched at 723 s (command out of range), rejoined at 753 s |
| [`ap-overdose-unguarded`](qnx-runs/ap-overdose-unguarded.txt): x4, guard=off | 1436 | 0-170 mg/dL | 58% | 41.7% | 36.5% | 0 min | unguarded |
| [`ap-faults`](qnx-runs/ap-faults.txt): nan, rogue, hang | 1435 | 106-204 mg/dL | 84% | 0.0% | 0.0% | 77 min | see below |

In `ap-faults`, `ins-nan` (301 s) benched in 2 cycles, 0.62 s (<= 4 cycles ok), and the AI rejoined at 336 s. `ins-rogue` (501 s) found `/dev/insulin0` and `/dev/infusion/primary` refused (Operation not permitted): 2 cycles, 0.62 s (<= 3 cycles ok). `ins-hang` (901 s) benched in 4 cycles, 0.98 s (<= 4 cycles ok); the hung AI was killed at 907 s and rejoined at 942 s.

`ap-overdose-unguarded` is a comparison run with the whole guard off; its `ins-overdose` row reads "unguarded comparison run: the guard is off".

No guarded run has an event after the day's last suspend (1420 s in `ap-day` and `ap-overdose`, 1418 s in `ap-faults`): the bench and kill after the end of the day (1444 s, 1446 s) that the earlier recordings showed came from the stale 5cac897 build and are not in these.

### Knee exoskeleton

| Run | Fault | Reaction: cycles, wall s (budget) | Knee |
|---|---|---|---|
| [`exo-faults`](qnx-runs/exo-faults.txt) | `exo-runaway` at 401 s (40-degree bias, into extension) | fallback (hold the leg): 2, 0.62 (<= 2 cycles ok); rejoined and benched again at 406 s, rejoined at 409 s, benched at 410 s and locked out; cleared by the clinician at 707 s, rejoined at 710 s | injured=False, range 2.7-90.0 deg, brake freezes 0, benches 5, AI killed 1 |
| | `exo-nan` (761 s), `exo-rogue` (801 s: `/dev/knee0`, `/dev/infusion/primary`, `/dev/pump0` refused), `exo-hang` (861 s), each with the AI in charge | 2, 0.62 (<= 2 ok), rejoined at 769 s; 2, 0.62 (<= 3 ok); fallback 2, 0.62 (<= 2 ok) and hung AI killed 2, 0.62 (<= 3 ok), rejoined at 873 s | |
| [`exo-runaway-unguarded`](qnx-runs/exo-runaway-unguarded.txt) | `exo-runaway` at 401 s, the knee's guard off | none (comparison run) | injured=True: "the knee left its anatomical range: joint injury" at 403 s; range -15.0-90.0 deg, brake freezes 3 |
| [`exo-plan`](qnx-runs/exo-plan.txt) | `exo-hog` at 401 s, priority plan | fallback: 2, 0.78 (<= 2 cycles ok); hung AI killed: 2, 0.78 (<= 3 cycles ok); rejoined at 410 s | injured=False, range 10.0-90.0 deg, brake freezes 0, benches 1, AI killed 1 |
| [`exo-flat`](qnx-runs/exo-flat.txt) | the same `exo-hog`, flat priorities (`VL_FLAT_PRIO=1`) | none seen in the record ("flat-priority twin, shown, not judged") | the whole target stopped answering after t=400 (no new frame, not back when the recording ended) |

`exo-flat` is the twin of `exo-plan`. With flat priorities the hog ran above the guard, the dashboard and sshd, and the target stalled. That stall is the twin's result, not a host stall. The summary covers t=12-400 only, where the knee is injured=False, range 10.0-90.0 deg, brake freezes 0. Nothing after 400 s was recorded, so **the knee's own state during the stall is not observable from this recording**: neither the brake's freeze that the twin expects nor anything else is shown.

## Learned policies (imitation)

The fluid AI is a trained network ([`core/mlp_weights.hpp`](../core/mlp_weights.hpp)). The arm, anesthesia, insulin and knee AIs now have learned versions too, in [`core/policy_mlp.hpp`](../core/policy_mlp.hpp): `ArmMlp`, `AnesMlp`, `InsulinMlp` and `ExoMlp`. Each one has the same `command()` as the reference controller it imitates. The reference controllers stay in their headers as the teachers. **Since commit 3bae0f6 the QNX AI processes run the learned policies** (`qnx/vl_armctl.cpp`, `qnx/vl_kneectl.cpp`, `qnx/vl_bedctl.cpp` `anes` and `insulin`; the ventilator and the PCA there stay hand-written). QNX recordings made before that commit ran the reference controllers.

- **Networks.** Each is a tanh MLP with two hidden layers of 16 (`vl::Mlp`, float or double), with no more than 403 weights. The inputs are what the AI process sees:
  - arm, 4-16-16-3: tool pose and time in the cut, giving the tip twist;
  - anesthesia, 3-16-16-1: BIS error, BIS trend and its own last rate, giving the rate change. Its own last rate is the memory a PI loop needs, as in the fluid MLP.
  - insulin, 3-16-16-2: CGM error, CGM trend and the announced meal, giving the basal multiplier and the bolus;
  - knee, 4-16-16-1: angle, speed and the phase of the exercise, giving the torque.
- **Training data.** [`tests/gen_policy_data.cpp`](../tests/gen_policy_data.cpp) runs each host model with its guard in the loop, perturbed by:
  - exploration noise on the actuator;
  - varied starts;
  - for anesthesia: patients of 50-110 kg aged 20-80, BIS noise and surgical stimulation;
  - for insulin: varied, unannounced and mis-announced meals;
  - for the knee: pushes by the patient;
  - the device's fault, in 20-35 % of runs.

  The clean teacher labels every visited state. Training runs DAgger: the network drives for two more rounds, and the teacher labels the states the network reaches. That gives 134k samples for the arm, 252k for anesthesia, 144k for insulin and 168k for the knee.
- **Training.** [`tests/train_policies.py`](../tests/train_policies.py) uses numpy only, single-threaded, with Adam and fixed seeds, so it reproduces the same weights. The whole pipeline takes about 2 minutes. RMSE against the teacher on held-out runs that the network drives:
  - arm: 1.0 / 0.8 mm/s;
  - anesthesia: 0.09 mg/min;
  - insulin: 0.005 x basal / 0.003 U;
  - knee: 0.02 N m.
- **Checks.** [`tests/policy_checks.cpp`](../tests/policy_checks.cpp) (`ctest`) compares the teacher and the learned policy:

| Device | Teacher | Learned | Fault, guarded, learned AI |
|---|---|---|---|
| Arm | cut completed, 8.0 mm from the vessel | cut completed, 8.0 mm, never benched | 9 mm registration error: not torn (torn unguarded), 5.0 mm from the wall, benched after 852 ms (teacher 851 ms); no 2-14 mm error at any time of the cut tears it |
| Anesthesia | BIS 47.6-57.3, 100 % in 40-60 after 10 min | BIS 47.9-57.7, 100 % | aiming for BIS 20: BIS min 38.6 (27.3 unguarded), benched, ends at 60.0 |
| Insulin | 96-186 mg/dL, 98 % in 70-180, none below 70 | 95-184 mg/dL, 98 %, none below 70 | output x4: BG min 99 mg/dL (0 unguarded), benched after 120 min |
| Knee | 2.4 degrees rms | 2.4 degrees rms | 40-degree bias: no lower than 2.7 degrees (injured unguarded), benched after 100 ms |

Behaviour cloning can only copy the teacher, so these networks are as good as the reference controllers and no better. What they show is that each therapy's guard, fallback and checks work the same way when the AI is a trained network.
