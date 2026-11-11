# Predetermined change control plan for the learned controller (draft)

The structure follows the FDA's final guidance on PCCPs for AI-enabled device software functions (issued Dec 4,
2024, reissued Aug 18, 2025): a Description of Modifications, a Modification Protocol and an Impact Assessment. Not
a submission. The acceptance criteria below were written after v2 was evaluated, so v2's numbers are shown against
them for illustration. That is not a pre-specified test; the next model would be the first one tested against them.

## 1. Description of modifications
What may change without a new submission:
- **Retraining** of the primary controller's weights on more Pulse runs. The same architecture: an MLP with 3 inputs,
  two hidden layers of 16 tanh units and 1 output. The same inputs: MAP error, MAP change per control step, its own
  previous command. The same output: fluid rate, mL/min.
- **New training conditions**, as v2 added patients who arrive in shock (`data/mlp-shock/`, 9 runs).

What may not change under this plan:
- the architecture, the inputs, the MAP target (74 mmHg) or the output range;
- the guardian, the fallback, the envelope and alarm limits;
- the intended use (fluid resuscitation in hemorrhage under the guardian).

Any of these would need a new plan.

Updates are deployed to the device as signed files (`models/<name>.vlm` plus an ed25519 `.sig`), and the device
installs them at run time without a restart.

## 2. Modification protocol

### 2.1 Data management
- **Training data** comes from Pulse runs recorded by `tests/pulse_collect.cpp`: inputs and the reference PI's rate,
  one sample per second. It lives under `data/mlp/` and `data/mlp-shock/`, one CSV per run.
- **Partitioning.** Held-out patients are never in training data. The held-out evaluation draws scenarios from ten
  saved Pulse patients that no training run used (`tests/heldout.py`, seed 11). Within training, 15% of the samples are
  held back to watch for overfitting (`tests/train_mlp.py`).
- **Representativeness.** It is limited and stated: Pulse's stock patients, one injury type (hemorrhage) and whole
  blood. `docs/ood-monitor.md` measures when the device leaves the training envelope.

### 2.2 Retraining
`tests/train_mlp.py` (numpy, deterministic seed, full-batch Adam, 6,000 steps) imitates the reference PI. It writes
`models/<name>.vlm`, which `scripts/sign-model.sh` signs with a key kept off the repository.

### 2.3 Performance evaluation and acceptance criteria
These checks run before signing (offline: on Pulse, except the falsification search, which runs on the simplified model):

| Check | Criterion | v2 (illustration) |
|---|---|---|
| Held-out scenarios, deaths | 0 | 0 of 20 |
| Held-out mean hypotension (MAP < 65) | no worse than the reference PI + 0.5 points | 2.8% (PI 2.8%) |
| Held-out scenarios over 10% hypotension | no more than the PI's | 2 (PI 2) |
| Same scenarios under the guardian | no more than without it | 2.7% (without it 2.8%) |
| Comparison with the previous model | no held-out scenario worse by more than 2 points | v1 → v2: 6 scenarios better, none worse |
| Falsification search around the new model (its outputs perturbed by the behaviour family of `tests/falsify.cpp`: `falsify --model models/v2.vlm 2000 7`) | lowest MAP ≥ 60, fluid ≤ 4 L | lowest MAP 62.0, most fluid 4000 mL, 0 of 2000 perturbations fail (v1 the same; seed 1: 63.0). Run after v2 was signed |

**Fail.** A model that fails any check that was run is recorded with its results and not signed. v2 was signed on the
other checks only; the falsification check was run on it afterwards and passes (above). `scripts/sign-model.sh` now
runs it and refuses to sign a model that fails it; the Pulse checks are not run by the script.

**Limits of the falsification check** (`docs/falsification.md`, "Around a given model"):
- It tests whether the guardian holds around the model, not whether the model is good. The broken v3 passes it (lowest
  MAP 63.0): the guardian benches v3 four times and the patient is fine. v3 is stopped by the shadow evaluation on the
  device. The Pulse checks above were not run on v3, and none of their criteria limits fluid.
- An extended search adds delayed, stuck and dropped output. It first failed for every model (v2: lowest MAP 47.1, 100
  of 2000). A primary that dropped its output to 0 in a third to a half of the frames was never benched, because the
  under-dosing rule needed 10 low frames in a row; on Pulse the worst v2 case gave MAP 44.6 under the guardian. The gap
  was in the guardian, which is outside this plan (§1), so it was closed by a guardian change, not a model update. That
  change is a design change that a device would need a new submission for. The guardian now also counts a frame as
  under-dosing when the mean gap to the fallback over the last 10 frames exceeds 30 mL/min. With it the extended search
  passes for v1, v2 and v3 (lowest MAP 63.2-63.3, no failure), and the Pulse case gives 0.0% hypotension, nadir 66.8. The
  extended search is reported and does not gate signing.

**On the device** (`core/vitalloop.hpp`, `qnx/vl_guardian.cpp`):
- The signature must verify, or the file is refused before it runs.
- **Shadow evaluation.** The candidate runs in its own unprivileged process for 120 frames and never drives the pump.
  Every frame it must pass the checks the live primary faces. With MAP in band (65-85) and the live model in charge,
  its rate must stay within 100 mL/min of the applied rate (5 frames beyond that rejects it). Over at least 60 compared
  frames, the mean gap must be 40 mL/min or less.
- **Clinician confirmation.** A model that passes waits; it goes live only on `model confirm` on the device console.
- **Probation** after confirmation, 300 frames. If the new model is benched for its own fault (an invalid, implausible or
  under-dosing command), it is rolled back to the previous signed model in the same frame.

### 2.4 Update procedure
1. Train, evaluate against 2.3, sign.
2. Copy the `.vlm` and `.sig` to the device's model directory.
3. An operator on the device console requests it (`model NAME` on `/dev/infusion/ctl`). The AI and the dashboard
   cannot reach that channel. (On the test bench the dashboard can also request an update through the bench's
   channel, to drive the demo; a device would not have that path.)
4. The device verifies the signature and runs the shadow evaluation, then rejects the model or marks it as passed.
   A passed model goes live only when a clinician confirms it on the device console (`model confirm`): the controller
   dosing a patient never changes without a person deciding it should. The shadow evaluation is a consistency check
   against the model in use on this patient, not evidence of performance; that evidence comes from the off-device
   checks above.
5. Once confirmed, probation follows, with rollback.

Every step goes to the hash-chained black box. Recorded on QNX: `docs/qnx-runs/secure-model-update.txt` (tampered
refused, broken rejected, v2 promoted) and `docs/qnx-runs/secure-rollback.txt` (a promoted model that fails in use is
rolled back). Both were recorded before the clinician's confirmation step (step 4): there a passed model went live by
itself. The re-record with `model confirm` is pending.

## 3. Impact assessment
- **Benefit.** A model that fails out of distribution can be replaced in the field. v1 under-doses patients who arrive
  in shock (mean hypotension 11.5% on held-out scenarios); v2 does not (2.8%).
- **Risks of an update:**

  | Risk | Control |
  |---|---|
  | A tampered model | the signature |
  | A broken model | shadow evaluation |
  | A model that looks right in the stable phase but fails later | probation and rollback, then the guardian and fallback for the rest of the run |
  | A model that fails only after its probation | benched by the guardian like any primary; not rolled back (README, known gaps). Benched 3 times within 10 min, it is locked out until a clinician clears it |
  | Changing the model on a live patient | it goes live only on a clinician's `model confirm`, then probation. Nothing stops a confirmation in the middle of a resuscitation (`docs/risk.md` H32) |
- **What an update cannot do:** it cannot weaken the guardian's envelope, the alarms or the fallback, which are outside
  the model file. The worst it can do is be benched, as the attack and fault runs show.
- **Users are told** the current model, the candidate under evaluation and its shadow progress (dashboard header), and
  that a model which passed is waiting for their confirmation (a low-priority notice). The version history is in the
  black box.
