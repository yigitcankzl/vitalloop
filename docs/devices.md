# One guardian pattern, six therapies

VitalLoop began as one closed-loop fluid pump. The same pattern now runs six AI-driven therapies on QNX 8.0:

- an untrusted controller (the "AI");
- a simple, verifiable fallback;
- a guard that judges every command and bounds whatever drives the actuator;
- an actuator that fails safe on its own when its commander goes silent.

The switching logic is one piece of code, `vl::Simplex` in [`core/simplex.hpp`](../core/simplex.hpp). It decides the deadline, the bench, the rejoin, the lockout, the validated envelope and the clinician's takeover. Each therapy contributes only its own rules: what an unacceptable command is, and the envelope.

Every device AI runs in its own security type with its own uid. It can reach only the vitals or the device state it reads, plus its own command slot in the guardian. The kernel refuses everything else: the actuator, the other therapies' slots and the operator console. Thresholds and models are illustrative. This is not a medical device.

| Therapy | Patient model | The AI (stand-in) | The guard's rules | Fallback | On QNX |
|---|---|---|---|---|---|
| Fluid and blood | Pulse (hemorrhage) | MLP, v1/v2, signed updates | range, plausibility, under-dosing (hypotensive, tachycardic, mean gap), volume cap, step limit, low-response alarm | PI to the MAP order | `vl-controller` uid 1001; guardian frame loop |
| Norepinephrine | Pulse | from the same AI | drug library (soft 30 / hard 77 µg/min), 2 µg/min per minute, MAP ceiling, fluid first | the guardian's own step | pump channel 2 |
| Ventilator | Pulse | FiO2/PEEP on SpO2 | lung-protective limits, plateau and driving pressure, no-breath and high-pressure alarms, hyperoxia ceiling, **lockout** | ARDSnet PEEP/FiO2 table | `vl-bedctl vent` uid 1004 |
| Anesthesia (propofol) | Pulse for the circulation; the Eleveld PK and BIS model for depth ([`core/anesthesia.hpp`](../core/anesthesia.hpp)) | PI on BIS 50 with feed-forward; the anesthetist induces | drug library (soft 150 / hard 250 µg/kg/min: alarm above the soft limit), step limit, no rise below BIS 40, not easing off below 40 or lightening above 60 for 30 s, hypotension interlock; vasopressin as second line | the model's maintenance rate for Ce50 | `vl-bedctl anes` uid 1009; guardian frame loop |
| Surgical arm | planar 3-joint arm, Kelvin-Voigt tissue, a vessel that tears (and starts a Pulse hemorrhage) ([`core/arm.hpp`](../core/arm.hpp)) | a 4 mm dissection; fault: an 8 mm registration error | at 1 kHz: 10 ms deadline, speed limit, depth (tissue force) limit, forbidden region around the vessel (virtual fixture); a bench when it keeps pushing into a limit for 50 ms | hold and withdraw at 3 mm/s | `vl-arm` (bench), `vl-armctl` uid 1008 at 1 kHz; guardian thread at priority 44 |
| Insulin pump | UVA/Padova T1D (simglucose adult#001, MIT licence) ([`core/insulin.hpp`](../core/insulin.hpp)) | basal modulation on the CGM plus meal boluses | predictive low-glucose suspend counting the insulin on board (with hysteresis), max basal 4x, bolus only with a meal (carbohydrate / ICR x 1.2, max 10 U), IOB cap 12 U, bench when dosing above basal while CGM < 90 for 15 min | the scheduled basal | `vl-t1d` (bench), `vl-bedctl insulin` uid 1010; guardian frame loop |
| Knee exoskeleton | single-joint knee, gravity and damping ([`core/exo.hpp`](../core/exo.hpp)) | PD exercise 90 -> 10 degrees | at 1 kHz: 10 ms deadline, 25 N m, 3 rad/s, a damped wall at 5-115 degrees, a bench when it keeps pushing into the wall for 50 ms | hold the leg (gravity compensation and damping) | `vl-knee` (bench), `vl-kneectl` uid 1011 at 1 kHz; guardian thread at priority 44 |

A PCA pump (fentanyl, with the respiratory interlock) completes the ward bed ([`bedside.md`](bedside.md)).

## Host checks (`ctest`)

Each therapy's checks run the AI, the guard and the fallback against the patient model, with and without the guard:

| Check | Without the guard | With the guard |
|---|---|---|
| `arm_checks`: 8 mm registration error during the cut | vessel torn | the tip stays 2.0 mm from the vessel wall; no registration error from 1 to 15 mm, at any time of the cut, tears it |
| `anesthesia_checks`: the AI aims for BIS 20 | BIS 27 | BIS no lower than 38.6, benched, back in the 40-60 band |
| `insulin_checks`: the AI's output x4 (a units confusion) through lunch | BG 0 mg/dL | BG no lower than 85 mg/dL; the AI's normal day is 100% in 70-180 |
| `exo_checks`: the AI believes the leg 40 degrees more flexed | hyperextension to -15 degrees (injury) | no lower than 2.7 degrees, benched in 100 ms; a silent AI is held, not frozen by the brake |

## On QNX

The deployments are:

- [`vitalloop-or-secpol.slm.xml`](../qnx/vitalloop-or-secpol.slm.xml): the operating room, with four AIs on one ventilated patient (fluid and pressor, ventilator, anesthesia, the arm);
- [`vitalloop-ap-secpol.slm.xml`](../qnx/vitalloop-ap-secpol.slm.xml): the insulin pump;
- [`vitalloop-exo-secpol.slm.xml`](../qnx/vitalloop-exo-secpol.slm.xml): the knee exoskeleton.

The 1 kHz devices need two CPUs (`CPUS=2`). The patient bench runs Pulse at priority 50, and a Pulse tick takes tens of milliseconds, so on one core it would block a 1 kHz loop for its whole length. It therefore runs alone on CPU 1, as a separate machine would. Every device process is pinned to CPU 0 (`VL_CPU`), so the device itself is still one core.


Recordings: `scripts/qnx-evidence-or.sh`, `scripts/qnx-evidence-ap.sh`, `scripts/qnx-evidence-exo.sh` (results below once recorded).
