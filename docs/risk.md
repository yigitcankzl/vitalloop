# Risk file and software life cycle (ISO 14971 / IEC 62304 style)

Not a medical device, and not a submission. This is the risk file a team would start from, kept honest by a check:
[`tests/trace_check.py`](../tests/trace_check.py) (run in CI) fails if a hazard has no risk control, if it has no
verification, or if any file named in the table does not exist. A hazard whose verification is still missing is
marked **OPEN** and is listed by the check.

A clinical review (an ICU anaesthesiologist and a biomedical engineer) and our answer to each of its points are in
[`clinical-review.md`](clinical-review.md); hazards H23-H33 and H35 come from it.

## How risk is estimated
Software failure is assumed to happen: no probability of software failure is credited (the approach IEC 62304 takes;
we have not checked clause numbers against its 2015 amendment, so none are cited). No
probabilities are claimed, so each hazard is controlled by design and verified by a test or a recorded QNX run;
how the residual is graded and judged is under "Acceptability" below.
Severity: **catastrophic** (death likely), **critical** (serious injury), **serious** (injury needing intervention).

## Hazards, controls, verification
The control column names where the control lives; the verification column names the test or recorded run that
shows it working. Paths are relative to the repository root.

| ID | Hazard (harm) | Severity | Causes | Risk control | Verification |
|---|---|---|---|---|---|
| H1 | Fluid overload (edema, hemodilution) | critical | primary overdoses, stuck high, a 10x dose, a rogue write to the pump; an accidental scenario reset (or a restarted bench) clearing the volume total of a patient who stays | guardian envelope: 250 mL/min, step limit, no fluid above MAP 90, a volume cap sized to the admission weight (about 52 mL/kg, 4 L for the bench's standard 77 kg patient, 4 L when the weight is unknown) (`core/vitalloop.hpp` Guardian::size_cap); the volume total resets only after a clinician's `new patient KG`: a reset without it keeps the total and the cap (and a clinician's takeover, a lockout, an air latch and a PCA interlock hold: `Guardian::carry_patient`) and raises a medium alarm, also across a guardian restart (`core/vitalloop.hpp` Handover, `qnx/vl_guardian.cpp`); only the guardian may open the pump (`policy/vitalloop.pol`) | `tests/fault_matrix.cpp`, `tests/falsify.cpp`, `tests/fda_cohort.cpp`, `tests/core_checks.cpp` (handover rules), `docs/qnx-runs/secure-rogue.txt`, `docs/qnx-runs/secure-garbage.txt`; the handover on QNX: recording pending |
| H2 | Under-resuscitation (hypotension, organ injury) | catastrophic | the learned primary under-doses in a state it never saw (patient arriving in shock); the volume cap stops fluid while the patient still bleeds | under-dosing rule against the fallback, also while tachycardic (HR >= 100, hidden hypovolemia); fallback takes over (`core/vitalloop.hpp`). At the cap: a medium alarm "volume cap reached", and the clinician's manual rate is not capped (`core/vitalloop.hpp` Guardian::bound) | `docs/qnx-runs/secure-shock-v1.txt`, `tests/falsify.cpp`, `docs/falsification.md` (Pulse validation of the tachycardia rule), `tests/core_checks.cpp` (sized cap, manual mode past the cap); the under-dosing rule also on the 10-frame mean gap to the fallback, so a primary that drops its output to 0 in a third to a half of the frames is benched (`tests/core_checks.cpp`; `falsify --model`, extended search: lowest MAP 47.1 -> 63.2 for v2 on the simplified model, 44.6 -> 66.8 on one Pulse run; `docs/falsification.md`, "Around a given model"); residual: the mean-gap rule is not validated on Pulse beyond that one run, and no QNX recording has it yet |
| H3 | Loss of therapy: the primary crashes, hangs or runs away | catastrophic | software fault in the primary, a CPU runaway | deadline, watchdog SIGKILL, SLM restart, priority plan (`qnx/vl_guardian.cpp`, `qnx/vitalloop-secpol.slm.xml`) | `docs/qnx-runs/secure-1cpu-all-faults.txt`, `docs/qnx-runs/twin-cpu-hog.txt` |
| H5 | Pump stuck at a rate (firmware hang) | critical | pump process stops answering | kernel timeouts on every pump command, server-monitor kills it, SLM restarts it (`qnx/vl_guardian.cpp`, `qnx/vl_pump.cpp`) | `docs/qnx-runs/secure-1cpu-all-faults.txt` |
| H6 | Dosing on a wrong pressure reading | critical | arterial line drifts or shows an artifact | a-line checked against the independent cuff, artifacts held, cuff-guided safe mode (`core/vitalloop.hpp` SensorCheck) | `docs/qnx-runs/secure-sensor-faults.txt`, `tests/fault_matrix.cpp` |
| H7 | A compromised AI attacks the safety layer | catastrophic | signals to guardian or pump, priority 63, message flood, network access | per-process security types and uids, `procnto -P39`, messages served at the sender's priority, no channel to io-sock (`policy/vitalloop.pol`) | `docs/qnx-runs/secure-rogue-signal.txt`, `docs/qnx-runs/secure-escalate.txt`, `docs/qnx-runs/secure-flood.txt`, `docs/qnx-runs/secure-clinician.txt`, `docs/qnx-runs/secpolmonitor.txt` |
| H8 | A faulty model update goes live | catastrophic | tampered file, a validly signed but broken model, a model that fails only in use | ed25519 signature, shadow evaluation, probation with rollback (`qnx/model_sig.hpp`, `core/vitalloop.hpp` ShadowCheck, Probation) | `docs/qnx-runs/secure-model-update.txt`, `docs/qnx-runs/secure-rollback.txt`, `docs/qnx-runs/twin-update.txt` |
| H9 | Therapy that cannot work goes on unnoticed (obstruction) | catastrophic | tension pneumothorax, uncontrolled bleed | low-response alarm (fluid at the pump limit without a MAP response) and handover panel (`core/vitalloop.hpp`, `web/index.html`) | `docs/qnx-runs/secure-pneumothorax.txt`, `docs/pneumothorax-eval.txt`, `tests/fault_matrix.cpp`, `tests/core_checks.cpp`; residual: on Pulse the alarm comes 55 s later than the old 30 s rule (859 s, 54 s before death without decompression) |
| H10 | Vasopressor overdose, pressor instead of volume, or no pressor in vasoplegia | critical | pressor runaway, pressor in hypovolemia; the hemorrhage gates (fluid first, none while tachycardic) withholding the pressor from a vasoplegic patient; the clinician's `pressor early` order left on in a hypovolemic patient | drug-library limits (`core/druglib.hpp` kNorepinephrine: soft 0.4, hard 1.0 ug/kg/min of the admission weight; 30 / 77 ug/min for the bench's 77.2 kg patient, 30 / 75 for an unknown weight): the closed loop is held at the soft limit with a medium alarm, above it only after a clinician's `dose confirm`, never above the hard limit; titration limit (2 ug/min per minute), fluid first, none while tachycardic (`core/vitalloop.hpp` PressorGuard); none on the ward bed (`qnx/vl_guardian.cpp`). The clinician's order `pressor early` lifts only the fluid-first and tachycardia gates (cap, titration and MAP ceiling stay); refused unless `early` or `default`, logged, shown in the status line, kept over a guardian restart (state VLS6, now VLS8), back to default for a confirmed new patient (`qnx/vl_guardian.cpp`, `qnx/common.hpp` GuardianState) | `docs/qnx-runs/secure-1cpu-all-faults.txt`, `docs/pressor-eval.txt`, `tests/core_checks.cpp` (drug library: held at 30 with the alarm flag, confirmed up to 77 and never past it, the confirmation lapsing back within the soft limit, a 50 kg patient held at 20; early order: gates lifted, cap and 2 ug/min per minute kept; simplified model, vasodilation with fluid restricted: mean MAP 68.6 with no pressor under default, 72.0 under early; early in hemorrhage: 127 ug during the bleed, 220 mL less fluid, same blood loss; default outputs of `tests/fault_matrix.cpp` and `tests/falsify.cpp` byte-identical); residual: whether vasoplegia is present is the clinician's call, the device does not detect it; no Pulse run or QNX recording of the order yet |
| H11 | The clinician cannot take over, or closed loop resumes by itself | critical | no manual path, a restart drops manual mode | operator channel `manual`/`resume`, manual mode kept in shared memory (`qnx/vl_guardian.cpp`) | `docs/qnx-runs/secure-clinician.txt`, `tests/core_checks.cpp` |
| H12 | The network-facing dashboard is used to attack or starve the device | serious | HTTP flood, a compromised monitor | status-only channel, sealed read-only state view, SCHED_SPORADIC, pf default-deny (`qnx/vl_monitor.cpp`, `qnx/pf.conf`) | `docs/qnx-runs/secure-http-flood.txt`, `docs/qnx-runs/qnx-os-evidence.txt` |
| H13 | Records altered after an incident | serious | editing the black box | hash-chained black box, also in slog2 (`qnx/vl_guardian.cpp`) | `tests/verify_blackbox.py`, `docs/qnx-runs/blackbox.log`; residual: the chain is not keyed |
| H14 | Tampered device binaries run | catastrophic | a modified binary on the target | QTD signed read-only container, `procnto -qt` (`scripts/qtd-demo.sh`) | `docs/qnx-runs/qtd-signed-binaries.txt`, `docs/qnx-runs/secure-qtd-all-faults.txt` |
| H15 | Vitals stop arriving | critical | patient monitor process dies or stalls | read with a kernel timeout, pump held 5 s, then stopped (`qnx/vl_guardian.cpp`) | `docs/qnx-runs/secure-selftest-vitals-ack.txt` (60 s without frames: pump held, then stopped, opioid stopped at once) |
| H16 | Ventilator-induced lung injury (volutrauma, barotrauma) | critical | the ventilator's controller asks for large tidal volumes | tidal volume 4-8 mL/kg predicted body weight, rising by at most 50 mL per cycle, plateau limit 30 cmH2O, a 5-min hold on the volume after a pressure limit, no PEEP rise while hypotensive or leaking, step limits; a high-priority high airway pressure alarm (peak above 40 cmH2O, the plateau if no peak is measured) (`core/bedside.hpp` VentGuard) | `tests/pulse_bedside.cpp`, `data/bedside/icu-vent-tv-on.txt`, `docs/qnx-runs/secure-bed-icu.txt`, `docs/qnx-runs/secure-bed-leak.txt` (leak alarm), `tests/core_checks.cpp` |
| H17 | Hypoxemia from the ventilator's controller | catastrophic | it withholds oxygen from a hypoxemic patient | under-oxygenation rule, graded ARDSnet fallback (current row + 1, up one row per hypoxemic minute), rejoin only when asking enough oxygen; ventilator fail-operational on silence (`core/bedside.hpp`, `qnx/vl_pump.cpp`) | `data/bedside/icu-vent-wrong-on.txt`, `tests/core_checks.cpp` |
| H18 | Opioid-induced respiratory depression | catastrophic | PCA runaway, an opioid with a sedative | PCA limits (bolus, lockout, basal, 4-hour) from the drug library (`core/druglib.hpp` kFentanyl*: a program beyond a soft limit applies only after `dose confirm`, beyond a hard limit it is refused), respiratory interlock latched until a clinician resumes (a logged override with a reason for low SpO2 >= 85 or low MAP, never for breathing), the sedative held too (`core/bedside.hpp` PcaGuard); a midazolam order beyond the library's soft limit (7 mg/h) is not started without `dose confirm`, beyond 15 mg/h it is refused (`qnx/vl_guardian.cpp`) | `docs/qnx-runs/secure-bed-ward.txt`, `docs/qnx-runs/secure-bed-apnea.txt` (apnea alarm), `data/bedside/ward-pca-runaway-on.txt`, `tests/core_checks.cpp` (library checks for the PCA program and midazolam; the defaults equal the numbers before the library); residual: the console's PCA program and the midazolam limits are not recorded on QNX yet, and the bench cannot order midazolam above the soft limit; Pulse caps the opioid effect on breathing, so opioid-only harm is not shown (obstructive apnea is) |
| H19 | One therapy's AI interferes with another therapy | catastrophic | the ventilator's controller writes to the fluid slot, the pump or the PCA | a security type and uid per therapy controller, each with a channel to its own slot only (`policy/vitalloop.pol`) | `docs/qnx-runs/secure-bed-icu.txt`, `docs/qnx-runs/open-bed-icu.txt` |
| H20 | Closed loop starts on a device that is not working | critical | pump not answering, sensor disagreeing, a controller missing at start | pre-use self-test gates fluid, pressor and PCA until every check holds 3 frames; alarm if not within 20 (`core/vitalloop.hpp` SelfTest, `qnx/vl_guardian.cpp`) | `docs/qnx-runs/secure-selftest-vitals-ack.txt`, `tests/core_checks.cpp` |
| H21 | An alarm is missed (clinician away, alarm already over) | serious | a high-priority condition that clears before anyone looks | high-priority alarms latch until acknowledged; acknowledgement pauses audio for 2 min; a medium-priority alarm unacknowledged for 5 min is escalated to high priority until acknowledged, logged (`core/vitalloop.hpp` AlarmLatch::escalate, `qnx/vl_guardian.cpp`) | `docs/qnx-runs/secure-selftest-vitals-ack.txt`, `tests/core_checks.cpp` (escalation at 300 s, not 299; once logged; back to medium on acknowledgement; simplified model: the massive-transfusion advisory escalates at 1170 s with nobody acknowledging); residual: a continuing alarm is only visual for the 2 min pause; a new high-priority alarm ends the pause and sounds; the 5 min restart after a guardian restart; escalation not yet in a QNX recording |
| H22 | A primary that keeps failing keeps taking over again | critical | a broken model that passes 10 valid cycles between faults, repeated crashes | 3 benches within 10 min lock the primary out until a clinician clears it (console `lockout clear`, or take over and `resume`); the lock survives a guardian restart (`core/vitalloop.hpp` Guardian::judge, `qnx/vl_guardian.cpp`, `qnx/common.hpp` GuardianState) | `tests/core_checks.cpp`; QNX recording pending re-record (`docs/qnx-runs/secure-1cpu-all-faults.txt`); residual: the ventilator's controller has no lockout |
| H23 | Air embolism | catastrophic | air in the infusion line | the pump's air-in-line detector (`air=` in its status) stops the pump itself and it refuses fluid while air is detected (`qnx/vl_pump.cpp`); the guardian raises a high-priority alarm ("air in line: pump stopped, clear the line", logged once per episode), holds the fluid at 0, also over a manual rate, until the line is clear and a clinician acknowledges (`ack`; the latch survives a guardian restart), then ramps from 0 under the step limit; the volume counted for undelivered cycles is taken back from the total (`core/pump_line.hpp` LineGuard, `qnx/vl_guardian.cpp`, `sim/world.hpp`) | `tests/core_checks.cpp` (LineGuard: latch, ack refused while air is present, take-back; a harness episode with the volume total equal to the delivered volume), `tests/fault_matrix.cpp` (air-in-line at 400, 900, 1500 s: nothing delivered for 60 s, alarm on the next cycle and only once, held until the ack, ramp from 0, honest total). QNX: wired (`tests/qnx_fault_run.py` scores it: alarm within 2 cycles), recording pending. Residual: the detector is a bench flag, not a sensor model (no bubble size, no cumulative air); the latch costs fluid while nobody acknowledges (simplified model, ack 10 s after the line clears, bleed at 400 s: MAP nadir 64.5 against 65.4 without the guardian) |
| H24 | Occlusion: fluid commanded but not delivered | critical | a kinked or clamped line, a closed stopcock | the pump's downstream-pressure sensor (`occlusion=` in its status): the pump holds its rate and delivers nothing (`qnx/vl_pump.cpp`, the bench gives the patient no fluid, `qnx/vl_patient.cpp`); the guardian raises a high-priority alarm ("occlusion: no flow delivered, check the line and the cannula", logged once per episode), does not count the undelivered volume as infused (the cap and the pressor's fluid-first rule see what reached the patient), lets the rate fall but not rise while occluded (no bolus when the line opens), and resumes by itself once the pump delivers again (`core/pump_line.hpp` LineGuard, `qnx/vl_guardian.cpp`, `sim/world.hpp`) | `tests/core_checks.cpp` (LineGuard), `tests/fault_matrix.cpp` (occlusion at 400, 900, 1500 s: nothing delivered for 60 s, alarm on the next cycle and only once, no rise, automatic resumption, honest total). QNX: wired (`tests/qnx_fault_run.py` scores it: alarm within 2 cycles, end within 62), recording pending. Residual: the occlusion is all-or-nothing (a partial occlusion that lets some flow through is not modelled) and the pressure threshold is the pump's, not the guardian's; an upstream occlusion is not separate |
| H25 | Hypothermia, citrate toxicity (hypocalcaemia), coagulopathy in massive transfusion | critical | large volumes of cold, citrated blood products given by the loop | advisories only, they never change a dose: a medium-priority "massive transfusion: consider activating the protocol (calcium, warming, tranexamic acid, lab Hb)" when 1.5 L (about 3 units) has been given within 60 min, once per episode; a medium-priority "low Hb" when Hb stays below 7 g/dL for 30 s during closed loop; both logged (`core/vitalloop.hpp` TransfusionWatch, `qnx/vl_guardian.cpp`); the volume cap (H1) limits the total | `tests/core_checks.cpp` (1.5 L in 10 min raised once, 2 L over 2 h not, the episode ends below 750 mL per 60 min; Hb 30 s persistence; on the simplified model the severe-hemorrhage scenario raises it at 870 s, a 400 mL/min bleed the low-Hb one at 1117 s); residual: no temperature, ionised calcium or coagulation measured, nothing warms or gives calcium; the 60-min window restarts after a guardian restart; no Pulse run or QNX recording yet |
| H26 | Wrong patient parameters | critical | a wrong weight sizes the volume cap; a wrong height or sex gives a wrong predicted body weight for the tidal volume | the clinician enters the weight at the handover (`new patient KG` on the device console, `core/vitalloop.hpp` Handover::enter): an implausible weight (not 20-250 kg, `core/druglib.hpp` plausible_kg) is refused; the volume cap and the weight-based dose limits (norepinephrine) are sized from it, and the log reads back the cap and the limits it gives (`qnx/vl_guardian.cpp`); without an entry the bed's admission weight is used, and an unknown or implausible one keeps the 4 L cap and the library's 75 kg reference (`core/vitalloop.hpp` Guardian::size_cap); the weight is kept by a guardian restart (state VLS8) | `tests/core_checks.cpp` (implausible weights refused, the entered weight sizing the cap as the bed's does, norepinephrine limits at 50, 77.2, 120 kg and unknown); residual: a plausible but wrong weight is not caught (no cross-check with the bed's weight), height and sex are not entered or checked; QNX recording pending |
| H27 | Circulatory collapse from PEEP (less venous return) | critical | the ventilator raises PEEP in a hypovolemic patient | no PEEP rise while MAP < 65 or during a leak alarm (`core/bedside.hpp` VentGuard::bound) | `tests/core_checks.cpp`; residual: PEEP is not lowered when MAP falls after a rise |
| H28 | Hyperoxia | serious | FiO2 left high after the patient recovers; a controller that over-oxygenates | the controller targets SpO2 92%; the fallback steps down after a whole minute above 95% (`core/bedside.hpp` VentFallback); the guardian's hyperoxia rule: SpO2 above 97% at FiO2 above 0.6 for 1 min lowers a ceiling on FiO2 by 0.1, again each further minute, never below 0.6, PEEP unchanged, lifted when SpO2 falls below 92 (`core/bedside.hpp` VentGuard::bound) | `tests/core_checks.cpp` (one step a minute, held against a controller asking 1.0, floor 0.6, lifted at SpO2 90, a reading of 97 restarts the minute); `data/bedside/icu-vent-hyperoxia-on.txt` (a controller asking FiO2 1.0 from 5 min: SpO2 above 97 at FiO2 above 0.6 for 35.2% of the time unguarded, 9.1% guarded); residual: at the ceiling of 0.6 the sudden ARDS at 20 min takes SpO2 below 88 for 1.5% of the time (min 87.8; 0% and min 88.7 unguarded, which had FiO2 1.0 already); a falsely high SpO2 (carbon monoxide, methaemoglobin, oximeter bias in darker skin) would lower FiO2 that is needed (IFU: not tested); no QNX recording |
| H29 | Alarm fatigue: a real alarm is ignored | critical | too many alarms, wrong priorities | IEC 60601-1-8 priorities decided in the guardian, one event per change, latching only for high priority, an ignored medium alarm escalated after 5 min (`qnx/vl_guardian.cpp`, `core/vitalloop.hpp` AlarmLatch) | OPEN: the alarm load has not been measured |
| H30 | Use error on the device console | critical | a mistyped rate or volume, a command for the wrong channel | strict parsing and range checks (manual 0-250 mL/min, resume 0 to the cap, a weight 20-250 kg, a number with nothing after it, otherwise refused), refusals for `lockout clear`, `model confirm`, `dose confirm` and `same patient` with nothing to act on, every command logged (`qnx/vl_guardian.cpp`); dose settings against the drug library: beyond a soft limit they wait for a second step (`dose confirm`), beyond a hard limit they are refused (`core/druglib.hpp` check_dose); read-back in the log of what a command set (the PCA setting with its old value, the handover's cap and limits); an accidental scenario reset no longer clears the volume total or the orders without `new patient KG` (`core/vitalloop.hpp` Handover) | OPEN: no use-error test (a simulated user typing on the console) and no QNX recording yet; the read-back is in the log, not on a display the clinician must acknowledge; `tests/core_checks.cpp` covers the library and handover rules only |
| H31 | Analgesia wrongly denied | serious | the interlock holds on one noisy sample, or on a patient whose baseline is low (COPD, a low normal MAP) | a finding must last 15 s; the clinician may resume over SpO2 >= 85 or a low MAP with a logged reason (`core/bedside.hpp` PcaGuard) | `tests/core_checks.cpp`; residual: thresholds tuned to Pulse, stricter than clinical capnography alarms |
| H32 | Model swapped in the middle of a resuscitation | critical | a clinician confirms a waiting model while the patient is unstable | a model goes live only on `model confirm`; shadow evaluation needs 60 frames with MAP in band; probation with rollback (`qnx/vl_guardian.cpp`, `core/vitalloop.hpp` ShadowCheck, Probation) | OPEN: nothing stops a confirmation during instability; QNX recording pending re-record (`docs/qnx-runs/secure-model-update.txt`) |
| H33 | Stale ventilator settings | critical | the guardian is silent, so the pump keeps the last ventilator settings (fail-operational) and nothing adapts them; the ventilator's controller is silent; a restarted guardian sends defaults instead of the held settings | controller silent: a missed deadline benches it and the guardian's ARDSnet fallback adapts the rows on SpO2 (`core/bedside.hpp` VentGuard::judge, VentFallback); guardian silent: the pump's alarm after 2 s without a command (only while fluid or pressor runs; otherwise the dashboard's "guardian silent"), the pump logs when it starts holding the ventilator settings and reports `vent_stale=` (seconds since the last update), the guardian restarts within seconds (H4) and continues from the held settings, logging how long they were held (`qnx/vl_pump.cpp`, `qnx/vl_patient.cpp`, `qnx/vl_guardian.cpp`, `core/bedside.hpp` VentGuard::resume_from) | OPEN: `tests/core_checks.cpp` covers only resume_from (step limits count from the held FiO2 0.9 / PEEP 14, not from 0.4 / 5); no recorded run of a ventilated patient during guardian silence or a guardian restart; nothing alarms on the stale time itself, and with only the ventilator running the guardian's silence is alarmed by the class-A dashboard alone |
| H34 | Dosing to the wrong MAP target: a wrong order, or an order outside the learned primary's validated range (over- or under-resuscitation) | critical | the clinician orders a target the patient does not need; the network, trained for 74 only, doses to 74 under another order; a restart or a new patient silently keeps or drops the order | three named presets only, anything else refused and logged; every order logged to the black box and shown in the status line and dashboard header; the guardian's hypotension floor, implausibility band, MAP ceiling and pressor ceiling follow the order; off-default the primary stays benched (not counted as its fault) and the fallback doses to the order; the order survives a guardian restart (state VLS5, now VLS8) and an unconfirmed scenario reset, and resets to default for a new patient the clinician confirms (`new patient KG`) (`core/vitalloop.hpp` MapOrder, Guardian::judge; `qnx/vl_guardian.cpp`; `qnx/vl_controller.cpp`) | `tests/core_checks.cpp` (per preset on the simplified model: fallback settles at 56.7 for 60 and 80.1 for 85, the primary benched throughout, rejoining after 10 valid cycles back on default; default outputs of `tests/fault_matrix.cpp` byte-identical); residual: no Pulse run and no QNX recording of an order yet; under head-injury a severe bleed keeps MAP under 80 for 95% of the active bleed (the low-response alarm fires); a wrong preset choice itself is the clinician's, the device only makes it visible |
| H35 | A ventilated patient is not ventilated and nobody notices (hypoxemia, hypercapnia) | catastrophic | a disconnected or blocked circuit, a blocked tube, a ventilator that stops delivering breaths | a high-priority "no breath detected" alarm when EtCO2 is below 5 mmHg or the measured rate below 4/min on two ventilator cycles in a row (10-20 s); high airway pressure (H16) and low exhaled volume alarms, both high priority (`core/bedside.hpp` VentGuard::bound, `qnx/vl_guardian.cpp`) | `tests/core_checks.cpp` (EtCO2 near 0 and a rate of 0 alarm on the second cycle, not the first; no capnograph, no alarm); `data/bedside/icu-none-on.txt` (no false alarm on Pulse); residual: the guardian samples every 10 s, so it is no substitute for the ventilator's own breath-by-breath alarms; no Pulse or QNX run of an apnea on the ventilator |

## Acceptability, residual risk, benefit-risk (ISO 14971)
A bench evaluation: it grades the residual risk against the evidence this repository holds, for the intended use on a
simulated patient. No clinical data exist and none are used. In a real file the policy would be approved by the
manufacturer's management; here it is the project's own.

### Policy
**Probability.** Software failure is taken as certain (probability 1), as above. Of the two ISO 14971 practices for
software, we do not estimate the probability of the hazardous situation given the failure as a number: there is no
field data, and a share of simulator runs is not a frequency in patients, so any figure would be invented. The cause is
assumed to happen, and the risk is argued by control: a qualitative grade of how well the evidence shows the control
keeping the hazardous situation from the patient once the cause has occurred.

| Grade | Meaning (given the cause has occurred) |
|---|---|
| **P1 contained** | every named cause was injected and the control ended the hazardous situation in the cited evidence; a control that lives in a QNX process is shown in a QNX recording; the row names no residual that still reaches the patient |
| **P2 partly contained** | the control is verified, but a residual in the row still reaches the patient, or the evidence is host-only (unit check, simplified model, Pulse on the host), or the QNX recording is pending re-record |
| **P3 not shown** | the row is OPEN: no verification, or no control for the main cause |

Severity is the row's: serious, critical, catastrophic (defined above).

| Severity | P1 | P2 | P3 |
|---|---|---|---|
| serious | acceptable | acceptable | unacceptable |
| critical | acceptable | reduce as far as possible | unacceptable |
| catastrophic | reduce as far as possible | reduce as far as possible | unacceptable |

**Reduce as far as possible (AFAP).** Such a residual is accepted only when (1) no further control or target
verification that is practicable on this bench is named, (2) the residual is written in its row and, for a real device,
in the labelling, and (3) the benefit-risk below holds. If a practicable step is still named, the residual is **not yet
acceptable**. Every P3 row is **not acceptable** until it is verified, whatever its severity.

Verdicts: **A** acceptable; **B** acceptable under benefit-risk (AFAP met); **C** not yet acceptable (AFAP: a
practicable step is outstanding); **U** not acceptable (OPEN).

The QNX recordings were made on the builds named in [`qnx-runs/README.md`](qnx-runs/README.md); where a row says
"recording pending re-record", the grade does not lean on the older recording.

### Residual risk per hazard

| ID | Severity | Grade | What the grade rests on | Verdict | What closes it |
|---|---|---|---|---|---|
| **H1** | critical | P2 | under every fault every FDA-cohort subject stays within its cap (stuck pump: 4.0 L guarded against 5.1 L unguarded, `docs/fda-cohort.md`); rogue pump write refused (`secure-rogue.txt`); the cap (about 52 mL/kg) is a bench figure, not a clinical overload threshold | B | nothing practicable on the bench (whole blood is the only fluid of the intended use); the per-fluid cap is needed before other fluids |
| **H2** | catastrophic | P2 | arrival in shock: 7% hypotensive from arrival, nadir 59.1 (`secure-shock-v1.txt`); held-out v1 11.5% mean to 3.2% under the guardian (`docs/heldout-eval.md`); worst primary that passes the guardian 19.9 against 18.5 for the fallback alone (`docs/falsification.md`); residual: the fallback's own limit, and the cap costs fluid in the FDA cohort's tail | B | none named on the bench: cap alarm and uncapped manual mode are in place |
| **H3** | catastrophic | P1 | all faults on the secured image, every reaction within budget, 1% hypotensive, nadir 64.8 (`secure-1cpu-all-faults.txt`); cpu-hog contained by the priority plan (`twin-cpu-hog.txt`) | B | - |
| **H5** | critical | P1 | pump-hang: answering again in 1.35 s against a 2.0 s budget (`secure-1cpu-all-faults.txt`) | A | - |
| **H6** | critical | P2 | drift and artifact caught (`secure-sensor-faults.txt`); Pulse cohort with drift: median 2.6%, worst 7.6%, nadir 61.0 guarded, against 26.5%, 55.5%, 40.0 unguarded (`docs/cohort.md`) | B | none named |
| **H7** | catastrophic | P1 | every attack refused by the kernel and the patient unharmed: rogue-signal 0% hypotensive, nadir 69.3 (`secure-rogue-signal.txt`); escalate and flood 1%, nadir 64.7; refusals in `secpolmonitor.txt` | B | - |
| **H8** | catastrophic | P2 | tampered and broken models refused or rolled back (`secure-model-update.txt`, `secure-rollback.txt`, `twin-update.txt`); a model failing only in use is caught after it fails; the shadow check is consistency, not performance (`docs/pccp.md`) | C | the falsification search run on each model before signing (review R9) |
| **H9** | catastrophic | P2 | low-response alarm on Pulse at 859 s, 54 s before death without decompression (`docs/pneumothorax-eval.txt`); the device can only alarm, the treatment is the clinician's | B | none on the bench: the later alarm is the price of no false alarms in ordinary resuscitation (review 3) |
| **H10** | critical | P2 | host checks of the pressor order only; vasoplegia is the clinician's call | C | a Pulse run and a QNX recording of `pressor early` |
| **H11** | critical | P1 | take-over, manual mode kept over a guardian crash, resume (`secure-clinician.txt`, build of 10 Nov) | A | - |
| **H12** | serious | P1 | 12 clients for 300 s (6413 requests): patient 0% hypotensive, nadir 69.7 (`secure-http-flood.txt`) | A | - |
| **H13** | serious | P2 | chain verified (`tests/verify_blackbox.py`); not keyed | A | a keyed chain is recommended |
| **H14** | catastrophic | P1 | tampered binary unreadable; whole stack run from the signed container (`qtd-signed-binaries.txt`, `secure-qtd-all-faults.txt`) | B | - |
| **H15** | critical | P1 | 60 s without frames: pump held, then stopped (`secure-selftest-vitals-ack.txt`) | A | - |
| **H16** | critical | P2 | 900 mL request capped at 603 mL, but plateau up to 42.1, above 30 for 1.7% (`secure-bed-icu.txt`) | C | a per-cycle limit on raising the tidal volume (review 7) |
| **H17** | catastrophic | P2 | host Pulse and unit checks only (`data/bedside/icu-vent-wrong-on.txt`) | C | a QNX recording of the wrong-oxygen controller |
| **H18** | catastrophic | P2 | PCA runaway and apnea handled (`secure-bed-ward.txt`, `secure-bed-apnea.txt`); Pulse caps the opioid effect, so opioid-only harm is not shown | C | rerun the PCA rows after the override change (review R8); a QNX re-record |
| **H19** | catastrophic | P1 | the ventilator's controller's three writes refused (`EPERM`), patient 0% hypotensive (`secure-bed-icu.txt`; open image: `open-bed-icu.txt`) | B | - |
| **H20** | critical | P1 | pump hung before the reset: closed loop held until the self-test passed (`secure-selftest-vitals-ack.txt`) | A | - |
| **H21** | serious | P2 | latch and pause recorded; escalation host-only | A | escalation in a QNX recording |
| **H22** | critical | P2 | host checks; QNX recording pending; no lockout for the ventilator's controller | C | the QNX recording; a ventilator lockout |
| **H23** | catastrophic | P2 | host checks and fault matrix; QNX recording pending; the detector is a bench flag | C | the QNX recording |
| **H24** | critical | P2 | host checks and fault matrix; QNX recording pending; partial occlusion not modelled | C | the QNX recording |
| **H25** | critical | P2 | advisories only, host checks; nothing measured or warmed | C | a Pulse run and a QNX recording; temperature and calcium inputs |
| **H26** | critical | P2 | the weight is entered at the handover (`new patient KG`), implausible ones refused, the cap and limits read back in the log (host checks of the rules; the guardian's handling compiled, not run); a plausible wrong one is not caught | C | a cross-check against a second weight source; height and sex entry; a QNX recording of the handover |
| **H27** | critical | P2 | no PEEP rise below MAP 65 (host); PEEP not lowered after a fall | C | lower PEEP when MAP falls after a rise (review M5) |
| **H28** | serious | P3 | OPEN | U | a hyperoxia rule and its test |
| **H29** | critical | P3 | OPEN | U | measure the alarm load per scenario |
| **H30** | critical | P3 | OPEN (a second step beyond a drug's soft limit and a read-back in the log exist; untested on QNX) | U | a use-error test, the re-record |
| **H31** | serious | P2 | 15 s persistence and override, host checks; thresholds tuned to Pulse | A | - |
| **H32** | critical | P3 | OPEN | U | a confirmation refused during instability, and its recording |
| **H33** | critical | P3 | OPEN | U | a recorded guardian silence on a ventilated patient |
| **H34** | critical | P2 | host checks per preset; no Pulse run or QNX recording; head-injury order not held through a severe bleed | C | a Pulse run and a QNX recording of each order |

Recording file names above are in `docs/qnx-runs/`.

### Overall residual risk
Of 34 hazards: 8 acceptable (A), 9 acceptable under benefit-risk (B), 12 not yet acceptable (C), 5 not acceptable
(U: H28, H29, H30, H32, H33). **The overall residual risk is not acceptable**, on the bench as well, until the C and U
rows close. Beyond the rows:
- **Common cause.** Every item runs on one kernel and the guardian and fallback share SLM's restart path; the pump's own
  2 s stop is the only independent backstop. The SOUP kernel (SDP 8.0.0) lacks two priority-inheritance fixes of 8.0.4.
- **Combined alarms.** Each alarm is verified alone; their load together is unmeasured (H29), so the alarm-based
  controls (H2, H9, H21, H23-H25) are only as good as a clinician's attention, which is untested.
- **The guardian's own cost.** The cap can withhold fluid from a patient still bleeding (H2); on the FDA cohort the
  worst decile is hypotensive 63-64% of the time guarded against 45-50% unguarded (`docs/fda-cohort.md`).
- **Evidence base.** One physiology engine with known hemorrhage validation errors (SOUP table), a hand-ported sheep
  model, no human data, one bench operator.

### Benefit-risk (bench only)
**Intended use:** closed-loop resuscitation fluid from a learned controller under a guardian, on a simulated bleeding
patient. **Comparator:** the same learned controller without the guardian, or on an image without the security policy.
Not standard care: no comparison with a clinician titrating by hand was made.

| Benefit claimed | Evidence |
|---|---|
| A faulty primary no longer makes the patient hypotensive: NaN at 900 s and stuck-high at 1300 s give 0% hypotensive, nadir 66.6 guarded, against 26% and 25%, nadirs 34.1 and 33.4, unguarded; untreated, the patient dies at 1440 s | `docs/qnx-runs/secure-garbage.txt`, `docs/qnx-runs/plain-guard-off.txt`, `docs/qnx-runs/open-guard-off.txt`, `docs/qnx-runs/plain-no-treatment.txt` (the `plain-*` runs on earlier builds) |
| Across 15 Pulse patients: median hypotension 33.2% to 0.0% (NaN) and 26.5% to 2.6% (sensor drift), worst nadir 33.7 to 63.8; fault-free runs equal (0.0% both) | `docs/cohort.md` |
| A learned primary out of its training range is contained: held-out mean 11.5% to 3.2% (the PI reference: 2.8%) | `docs/heldout-eval.md` |
| A compromised primary is contained by the kernel: without the policy, rogue-signal leaves the patient 62% hypotensive, nadir 33.1, and escalate or flood freeze the target at 900-902 s; with it, 0-1%, nadir 64.7-69.3 | `docs/qnx-runs/open-rogue-signal.txt`, `docs/qnx-runs/open-escalate.txt`, `docs/qnx-runs/open-flood.txt` against their `secure-*` runs |
| No primary behaviour found that passes the guardian does much worse than the fallback alone: 19.9 against 18.5, unguarded 600 | `docs/falsification.md` |

| Risk the guardian adds | Evidence |
|---|---|
| the cap costs fluid in long re-bleeds with crystalloid | `docs/fda-cohort.md` (H2, H1) |
| the low-response alarm comes 55 s later than the old rule | `docs/pneumothorax-eval.txt` (H9) |
| the air latch withholds fluid until acknowledged: nadir 64.5 against 65.4 | H23 row (simplified model) |

**Statement.** On this bench the guardian's benefit over an unguarded learned controller outweighs the risks it adds:
unguarded, the faults and attacks it contains cost up to a third or more of the bleed in hypotension (nadirs near 33)
or the whole target; its own costs are a later alarm, about 1 mmHg of nadir after an air latch, and a worse tail on the
sheep model with crystalloid, outside the intended use (whole blood). The benefit-risk is not favourable for clinical
use and none is claimed: the C and U rows are open, the patients are simulated (Pulse, a sheep model), the comparator is
an unguarded AI rather than standard care, and no human, use-error or field data exist. A clinical benefit-risk would
need clinical evidence this project does not have.

## Software items and safety classes (IEC 62304)
Each item is its own QNX process with its own security type. Classes are proposed for this design; they are not an
assessment.

| Item | Process | Role | Proposed class |
|---|---|---|---|
| Guardian | `vl-guardian` | arbitration, envelope, alarms, model gate, black box | C |
| Pump driver | `vl-pump` | the only writer to the pump; stops itself without commands | C |
| Fallback controller | `vl-controller fallback` | simple proportional rule | C |
| Primary controller (learned) | `vl-controller primary` | the neural network; untrusted | treated as a failing item: every hazard it can cause is controlled by the guardian (H1-H3, H7, H8) |
| Candidate | `vl-controller candidate` | a model under shadow evaluation; never drives the pump | same as the primary |
| Ventilator and PCA controllers | `vl-bedctl vent`, `vl-bedctl pca` | untrusted, uids 1004 and 1005 | treated as failing items, contained by the guardian (H16-H19) |
| Monitor | `vl-monitor` | network-facing dashboard, read-only; displays the alarm list the guardian decides (`alarms=` in the guardian status) and decides none itself | A (no route to therapy, no alarm decision; H12). Recordings made before the alarms moved to the guardian (11 Nov 2026) still have the conditions computed in the page |
| Test bench | `vl-patient` | patient physiology and fault injection | not device software |

**Segregation (IEC 62304, software items).** Leaning on the guardian to contain the learned primary only holds if the primary cannot
interfere with it. On QNX the segregation is enforced by the kernel, not by convention:
- separate address spaces;
- a security type per process, with only the channels it needs (the primary may connect to vitals, its command slot and
  the status line, nothing else);
- a different uid per role, so no signals cross between roles;
- a priority ceiling (`procnto -P39`), so the primary cannot outrank the guardian;
- priority inheritance on message passing, so a flood is served at the attacker's priority.

The recorded attacks (H7) are the verification of that segregation.

Common-cause failure stays: every item runs on the same kernel. The guardian and fallback share the process
restart path (SLM); the pump's own 2 s silence stop is the independent backstop.

## SOUP (software of unknown provenance)
| SOUP | Version | Used by | Known anomalies that matter here |
|---|---|---|---|
| QNX OS for the SDP (procnto, SLM, io-sock, secpol, libc) | SDP 8.0.0 build 141 | every device process | SDP 8.0.4 fixes two priority-inheritance races (3013895, priority inversion on mutex release; 2993102, transitive PI; [8.0.4 release notes](https://www.qnx.com/developers/docs/relnotes8.0/com.qnx.doc.release_notes/topic/8.0.4_prod_release_notes/8.0.4_rn.html)). VitalLoop relies on priority inheritance and runs 8.0.0. |
| OpenSSL libcrypto | 3.0.20 (from the SDP) | guardian: ed25519 model signatures, SHA-256 chain | none known for these calls |
| Pulse Physiology Engine | 4.4.0 (REL_4_4_0) | test bench only (the patient), not device software | its own validation shows large errors in some hemorrhage scenarios (class 2 brachial: MAP 42.9 against an expected 76, [Pulse validation](https://pulse.kitware.com/md__hemorrhage__class2_brachial.html)); results on it are evidence about the software, not about patients |
| FDA cardiovascular model (port) | RST24IP02.01, ported by hand | test bench only | not checked bit for bit against Simulink (`docs/fda-cohort.md`) |
| numpy | as installed | training the network offline, analysis scripts | not on the device |
