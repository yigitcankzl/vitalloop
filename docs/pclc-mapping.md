# VitalLoop against the FDA PCLC guidance, and a small assurance case

VitalLoop is a research demo, not a medical device. This page maps what the FDA asks of physiologic closed-loop
controlled (PCLC) devices to what VitalLoop does, and links each claim to a file or log in this repository.

Source: FDA, *Technical Considerations for Medical Devices with Physiologic Closed-Loop Control Technology*, final
guidance, 29 Sep 2023 (https://www.fda.gov/media/154994/download). Section numbers below are that document's. The
guidance gives no specific recommendations for machine-learning controllers (it asks for a pre-submission), though §V.B(1)
still lists what to describe for them: model architecture, training process, data partitioning and representativeness. VitalLoop's answer
is to keep the learned controller untrusted, check it with a guardian, and have the OS enforce the isolation.

Related standards: IEC 60601-1-10 (physiologic closed-loop controllers), IEC 62304 (software life cycle), ISO 14971
(risk management), FDA's guidance on predetermined change control plans for AI-enabled device software (final Dec
2024, reissued Aug 18, 2025). We have not checked clause numbers of those standards, so none are cited.

## Guidance items and where VitalLoop meets them

| PCLC guidance | What VitalLoop does | Evidence |
|---|---|---|
| §V.B(5) fallback modes | A rule-based fallback, deliberately different from the neural primary, takes over on any detected fault: missed deadline, dead process, non-finite or out-of-range command, implausible rate, under-dosing while hypotensive. It runs in its own process, type and uid, at a priority above anything the primary can reach. | `core/vitalloop.hpp` (`Guardian::judge`), `docs/qnx-runs/secure-1cpu-all-faults.txt` |
| §V.B(5) limits on delivery: upper/lower bound, total dose, rate of change | Every source of commands is bounded by the guardian's envelope: 250 mL/min hardware limit, a step limit of 60 mL/min per cycle, no fluid above MAP 90, and a 4 L cap on total volume. The volume total survives a guardian crash because it is mirrored to shared memory. | `Guardian::bound`, `qnx/vl_guardian.cpp` (`Persist`), the guardian-crash rows in the all-faults run |
| §V.B(5) data logging, for root-cause analysis | Every guardian event (mode switches and their reasons, refusals, alarms, model updates, restarts) goes to a hash-chained black box on disk and to the QNX system log (slog2). The dashboard records every frame. | `qnx/vl_guardian.cpp` (`blackbox`), `tests/verify_blackbox.py`, `docs/qnx-runs/*.json` |
| §V.B(5) alarms | A low-response alarm fires when MAP is below 65 and has not responded to the fluid given at the pump limit (180 mL/min or more) since it fell: 1 L with MAP up less than 5 mmHg, or 250 mL with MAP still falling ("low response to fluid: consider obstruction or uncontrolled bleeding"). An ordinary resuscitation, where MAP rises, raises none. It is advisory and never changes the dose. A volume-cap alarm fires too, and the pump raises its own alarm when commands stop. | `Guardian::bound`, `docs/pneumothorax-eval.txt`, `docs/qnx-runs/secure-pneumothorax.txt` |
| §V.B(5) the user can take over delivery without impediment; §V.B(6) on resuming automatic mode, prompt for therapy delivered by the user; §V.B(5) log clinician inputs | `manual RATE` on the operator channel (device console only, its own security type) hands the pump to the clinician, bounded only by the pump's 0-250 mL/min range: the guardian does not overrule the
clinician and only alarms above the volume cap. It survives a guardian restart. `resume ML` adds what was given by hand to the volume total and restarts closed loop on the fallback; the primary rejoins after 10 valid cycles. Each command goes to the black box. | `core/vitalloop.hpp` (`Guardian::take_over`, `resume`), `qnx/vl_guardian.cpp`, `docs/qnx-runs/secure-clinician.txt` |
| §VIII labeling: confirm device functionality before use | Pre-use self-test per patient: vitals, a-line vs cuff, pump, fallback, primary, model signature; closed-loop infusion gated until it passes. | `core/vitalloop.hpp` (`SelfTest`), `docs/qnx-runs/secure-selftest-vitals-ack.txt` |
| §V.B(5) alarms (IEC 60601-1-8 acknowledgement, latching) | Console `ack` pauses audio 2 min; ended high-priority alarms latch until acknowledged. | `core/vitalloop.hpp` (`AlarmLatch`), same run |
| PCCP guidance §VII.B(4) real-world monitoring and corrective action | A promoted model is on probation for 300 frames; benched for its own fault (an invalid, implausible or under-dosing command) it is rolled back to the previous signed model. | `core/vitalloop.hpp` (`Probation`), `docs/qnx-runs/secure-rollback.txt` |
| §V.B(6) say why the device left closed loop, what it delivered, and warn when delivery is saturated without reaching the target | Each fallback event carries its reason. The dashboard's handover panel shows the reason, the current mode, fluid delivered, MAP and pump over the last 5 minutes, and what to check. | `web/index.html` (`renderHandover`) |
| §V.A concurrent therapies and clinical disturbances | A tension pneumothorax during the hemorrhage is an obstructive shock that fluid cannot fix. The low-response alarm flags it, and needle decompression recovers the patient. | `docs/pneumothorax-eval.txt`, `docs/qnx-runs/secure-pneumothorax.txt` |
| §V.A inter- and intra-patient variability | A virtual cohort of saved Pulse patients with faults at random times, guardian on vs off. A patient who arrives in shock (treatment from 15:00) exposes the learned controller's failure. | `docs/cohort.md`, `docs/mlp-eval.txt` |
| V&V: worst-case disturbances, fault injection | Fourteen injected faults and events in one QNX run: process death, hang, NaN, stuck-high, rogue bypass, rogue signals, message flood, priority escalation, CPU hog, pump firmware hang, guardian crash, guardian hang, anesthesia, pressor runaway; two sensor faults, a pneumothorax, a late start and model updates in their own runs. Each fault's reaction is measured in control cycles and host wall-clock time against a budget. | `tests/qnx_fault_run.py`, `docs/qnx-runs/` |
| §VI.B(2) fully virtual testing and model credibility | Testing is fully virtual on a published physiology engine (Kitware Pulse), and the same engine runs on QNX. We have not done a model-credibility assessment (ASME V&V 40); Pulse's own validation is the starting point. | `core/pulse_patient.hpp`, README |
| PCCP for AI software (related guidance): data management, re-training, performance evaluation, update procedure, monitoring | A model update must carry a valid ed25519 signature, then run in shadow under the same checks as the live controller for 120 cycles, and stay close to the rate the guardian applied while the live model drives and MAP is in band (a stable phase). Only then is it promoted; any violation rejects it. The training data and the training script are in the repo. | `qnx/vl_guardian.cpp` (`request_model`), `core/vitalloop.hpp` (`ShadowCheck`), `models/`, `docs/qnx-runs/secure-model-update.txt` |

## Assurance case: hazard → control → verification

| Hazard (ISO 14971 style) | Risk control | Verified by |
|---|---|---|
| Learned controller doses wrongly in an unseen state (under-dosing in shock) | Guardian under-dosing rule, fallback, and rejoin only once the primary agrees with the fallback; a retrained model (v2) through the signed shadow update | Pulse: `docs/mlp-eval.txt` (34% → 7% hypotension, v2 5.4%); QNX: `secure-shock-v1` (benched), `secure-shock-v2` (no trip) |
| Controller crashes or hangs | Connection-close detection, deadline, watchdog SIGKILL, SLM restart | `secure-1cpu-all-faults` (crash, hang) |
| Controller emits NaN, out-of-range or implausible rates | Validity and plausibility checks, step limit, MAP ceiling | `secure-1cpu-all-faults` (nan, stuck-high), `tests/fault_matrix.cpp` |
| Compromised controller drives the pump or disables the guardian | secpol: no channel to the pump or the guardian's operator channel; uid drop | `rogue` refusals (EPERM), `docs/qnx-runs/secure-kernel-evidence.txt` |
| Compromised controller signals the guardian, pump or fallback | Different uids and types, no `signal` ability | `rogue-signal` refusals |
| Compromised controller starves the safety layer (CPU or message flood) | Priority plan, procnto -P39 ceiling, priority inheritance serving the flood at the attacker's priority | `escalate`, `cpu-hog`, `flood` rows; `docs/qnx-runs/trace-cpu-hog-plan.txt` |
| Network clients overload the device | Dashboard HTTP on SCHED_SPORADIC with a CPU budget; the monitor cannot reach the guardian's operator channel | `docs/qnx-runs/secure-http-flood.txt` |
| Pump firmware hangs | Kernel timeouts on every pump message; server-monitor kills the pump when it ignores the unblock; SLM restarts it | `pump-hang` row |
| Guardian itself crashes | SLM restart; state (volume total, active source, live model) restored from shared memory; the pump stops on its own after 2 s of silence | `guardian-crash` row |
| Guardian itself hangs (deadlock) | The guardian's own lock-free watchdog thread aborts it after 1.5 s without a judge-loop iteration; then as above | `guardian-hang` row |
| Arterial line drifts or shows an artifact | Rate-of-change rejection, cross-check against the cuff, cuff-guided safe mode | `docs/qnx-runs/secure-sensor-faults.txt` |
| Malicious or corrupted model update | Signature check before anything runs it; shadow evaluation before promotion | `secure-model-update` (tampered refused, broken model rejected) |
| Obstructive shock that fluid cannot fix | Saturation alarm, handover panel | `secure-pneumothorax` |
