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


Recordings: `scripts/qnx-evidence-or.sh`, `scripts/qnx-evidence-ap.sh`, `scripts/qnx-evidence-exo.sh` (results below once recorded).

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
