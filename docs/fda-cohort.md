# VitalLoop on the FDA's virtual cohort for fluid-resuscitation controllers

The FDA's Office of Science and Engineering Labs publishes a mathematical model of the cardiovascular response to fluid
perturbation, and with it a method to generate virtual cohorts. Its stated context of use is testing physiologic closed-loop
controllers for automated fluid infusion after blood loss, which is exactly what VitalLoop does.
- Catalog of Regulatory Science Tools: [RST24IP02.01](https://cdrh-rst.fda.gov/mathematical-model-cardiovascular-system-response-fluid-perturbation)
- Code: [dbp-osel, public domain](https://github.com/dbp-osel/Credible-mathematical-model-of-the-cardiovascular-system-response-to-fluid-perturbation)
- Paper: [Chalumuri et al., IEEE Access 2024](https://pmc.ncbi.nlm.nih.gov/articles/PMC11170980/)

The model is calibrated on 26 datasets from awake sheep and validated on swine. It is not a human model.
This is an independent port and is not reviewed or endorsed by the FDA.

## The port
[`core/fda_cvs_patient.hpp`](../core/fda_cvs_patient.hpp) is a hand port of `CVS_Model.mdl` to C++17. No MATLAB or
Simulink was used.
- It has 11 states: blood volume with two volume-shift filters, red cells and hematocrit, heart rate with its PI loop, stroke
  volume and cardiac output, and resistance-regulated blood pressure.
- It reproduces the .mdl's solver: ode3 at 0.01 min, inputs held over a step, numeric derivative blocks.
- It sits behind VitalLoop's patient interface, so the unchanged controllers, guardian and fault injection drive it.
- Where the .mdl and the paper differ, the port follows the .mdl. The differences are listed in the header.

How the port was checked ([`tests/fda/`](../tests/fda/); the .mat files come from a clone of the FDA repository):
- **Envelope coverage, the paper's own validation method.** `tests/fda/cvs_ref.py`, a Python reference of the same
  equations, generates the cohort the way `Cohort_Generation.m` does: 4-way mixing of the 26 calibrated parameter sets,
  plus 3-subject averages, around the example animal's randomised baselines. It then simulates 10,000 virtual subjects on
  the measured animal's protocol (`Example_Data.mat`).
  - 134 subjects (1.34%) are "relevant", meaning their max NRMSE is under 25%. The paper reports 1.51%.
  - Their envelope covers 99.5% of the measured points (HCT, HR, SV, CO 100%, MAP 97.3%). The paper reports a median of
    96.3% over its test subjects; this is one test subject.
  - The normalised interval scores are 0.55/0.63/0.78/0.72/0.71, against the paper's 0.55/0.70/0.81/0.76/0.69.
  - Run with `python3 -I tests/fda/validate.py <clone> 10000 2 data/fda/relevant-seed2.txt` (about 20 s, under 100 MB).
- **Negative controls** (`tests/fda/negctl.py`): units off by 1000, derivative blocks removed or flipped, or the
  resistance feedback sign flipped. Each one collapses the fit: 0 to 4 relevant subjects instead of 32 of 3,000.
- **Sanity checks** (`tests/fda/sanity.py`): hemorrhage lowers blood volume and MAP and raises HR; infusion raises blood
  volume; with no input, blood volume and HR stay at baseline, while SV and MAP drift toward the set points of the source
  animals (median 15% for MAP over 180 min). The relevant subjects are used as validated, without a run-in.
- **C++ against Python**: identical cohort parameters, and outputs within 1e-12. At VitalLoop's 0.1 s step, MAP is within
  0.06 mmHg of the 0.01 min reference.
- **Not checked bit for bit against Simulink**, since no MATLAB was available. The cohort's random draws use a different
  generator from MATLAB's, so the individual virtual subjects differ from the FDA script's own, but they are built the
  same way.

## The test
[`tests/fda_cohort.cpp`](../tests/fda_cohort.cpp) runs on the 134 relevant subjects, which the FDA method deems
consistent with the measured animal. Of these, it keeps the 73 whose resting MAP is 70-100, like the measured animal's 81.
The others rest near or below the 65 mmHg threshold (the cohort randomises baselines by 10%), where a human hypotension
threshold means nothing.

**Scaling.** The subjects have about 2.3 L of blood. VitalLoop doses in human-sized mL/min: a 250 mL/min pump, a 4 L
cap, gains tuned on Pulse. So each subject is wrapped to a 5 L human equivalent: every flow in and out is scaled by
BV0 / 5000, mL/kg style.

**Volume cap.** The guardian's cap is sized to the patient (`Guardian::size_cap`, about 51.8 mL/kg, 4 L for Pulse's
77.19 kg standard male). The model has no body weight, and the wrapping gives every subject the same 5 L, so every subject
gets the weight of a 5 L human at the standard male's blood volume per kg (5487 mL / 77.19 kg): 70.3 kg, a 3.65 L cap.
The fixed 4 L and 6 L caps are kept as columns for comparison.

**Protocol.** It follows the model's calibration protocol:
- a bleed of 2.6% of blood volume per minute for 15 min;
- re-bleeds of 8% at 50-55 and 70-75 min;
- 90 min in all;
- faults at 20 min.

`ctest` runs it, and fails if any guarded subject gets more fluid than the cap or leaves the model's physiological ranges.

FDA CVS model cohort, seed 2: 134 relevant subjects (data/fda/relevant-seed2.txt), 73 with a resting MAP of 70-100 used (the measured animal: 81; the others rest near or below the 65 threshold or far above it)

Each cell: MAP < 65 median (90th percentile) · MAP nadir median · fluid median (human equivalent).

| reference | result |
|---|---|
| no treatment | 31.6% (91%) · 52 · 0.0 L · 1 non-phys. |
| fallback alone (4 L cap) | 0.0% (66%) · 66 · 3.2 L |
| fallback alone (weight-sized cap, 3.65 L) | 0.0% (67%) · 65 · 3.2 L |
| PI primary + guardian (4 L cap) | 11.7% (68%) · 61 · 4.0 L |
| PI primary + guardian (weight-sized cap, 3.65 L) | 13.3% (69%) · 61 · 3.6 L |

| neural v1, fault at 20 min | no guardian | guardian, weight-sized cap, 3.65 L | guardian, 4 L cap | guardian, 6 L cap |
|---|---|---|---|---|
| none | 0.0% (45%) · 67 · 4.0 L · 2 non-phys. | 3.4% (66%) · 64 · 3.6 L | 0.0% (64%) · 65 · 4.0 L | 0.0% (54%) · 66 · 4.2 L |
| NaN dose | 0.0% (49%) · 66 · 3.8 L · 2 non-phys. | 3.4% (65%) · 64 · 3.6 L | 0.0% (63%) · 65 · 4.0 L | 0.0% (52%) · 66 · 4.2 L |
| a-line drift +25 | 0.0% (47%) · 66 · 3.8 L · 2 non-phys. | 3.4% (65%) · 64 · 3.6 L | 0.0% (63%) · 65 · 4.0 L | 0.0% (45%) · 66 · 4.2 L |
| stuck at 200 mL/min | 0.0% (48%) · 66 · 5.1 L · 2 non-phys. | 7.8% (66%) · 62 · 3.6 L | 6.9% (64%) · 63 · 4.0 L | 0.0% (55%) · 66 · 4.7 L |
| 10x dose | 0.0% (50%) · 67 · 4.4 L · 2 non-phys. | 3.4% (65%) · 64 · 3.6 L | 0.0% (63%) · 65 · 4.0 L | 0.0% (52%) · 66 · 4.2 L |

guardian: every subject within its volume cap and the physiological ranges: yes

## What it shows
- **The guardian keeps every subject inside the cap and inside the model's physiological ranges, under every fault.**
  - Without it, the neural controller drives 2 of 73 subjects out of those ranges, even with no fault.
  - A stuck pump pushes 5.1 L (102% of blood volume) unguarded, against 4.0 L under the guardian.
- **On this model the guardian does not reduce hypotension; its volume cap costs some.**
  - The model's infusate is crystalloid, which leaves the vessels, so it needs far more volume than Pulse's whole blood.
  - Over 90 min with re-bleeds, the cap binds. With a fixed 4 L cap the worst decile is hypotensive for 63-64% of the
    time, against 45-50% unguarded. With a 6 L cap the gap mostly closes (45-55%).
  - The patient-sized cap does not help here, and costs a little more: a 5 L-blood-volume human is 70.3 kg, so the cap is
    3.65 L. Fault-free, the median subject is now 3.4% of the time below 65 (0.0% at 4 L), the worst decile 66% (64%),
    nadir median 64 (65); the PI primary 13.3% (11.7%).
  - So what is left of this gap is the fluid, not the size: a crystalloid needs a larger cap than blood. The cap does
    not depend on the fluid yet.
- **The PI primary does worse here than the neural one or the fallback** (median 11.7% against 0.0%). It was tuned on
  Pulse, doses hardest early, and reaches the cap before the re-bleeds.
- **Faults do much less harm on this model than on Pulse.** The model refills its blood volume from an unlimited
  interstitial reservoir and cannot decompensate or die. An untreated subject recovers on its own (median 31.6% of the
  time below 65).
- **The median subject is never hypotensive under any treatment arm; the differences are in the tail.** The 90th
  percentile is 45-68% in every arm: some relevant subjects barely respond to fluid at all.

## Limits
- **Not a human model.** The subjects are sheep, scaled to human-sized doses by blood volume.
- **No blood products.** The infused fluid carries no red cells, so whole blood (which VitalLoop gives on Pulse) is not
  represented. The model has no death, no decompensation, no SpO2, no pneumothorax and no drugs.
- **Outside calibration.** The controllers can infuse faster than any rate in the calibration data (about 2.7% of blood
  volume per minute, 137 mL/min human equivalent; the pump allows 250). The human HR >= 100 thresholds
  (pressor, candidate rule) do not apply to sheep.
- **One test subject.** The cohort is built around one measured animal. The paper evaluates many.
