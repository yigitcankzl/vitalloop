# Risk file and software life cycle (ISO 14971 / IEC 62304 style)

Not a medical device, and not a submission. This is the risk file a team would start from, kept honest by a check:
[`tests/trace_check.py`](../tests/trace_check.py) (run in CI) fails if a hazard has no risk control, if it has no
verification, or if any file named in the table does not exist. A hazard whose verification is still missing is
marked **OPEN** and is listed by the check.

A clinical review (an ICU anaesthesiologist and a biomedical engineer) and our answer to each of its points are in
[`clinical-review.md`](clinical-review.md); hazards H23-H33 come from it.

## How risk is estimated
Software failure is assumed to happen: no probability of software failure is credited (the approach IEC 62304 takes;
we have not checked clause numbers against its 2015 amendment, so none are cited). No
probabilities are claimed, so each hazard is controlled by design and verified by a test or a recorded QNX run.
Severity: **catastrophic** (death likely), **critical** (serious injury), **serious** (injury needing intervention).

## Hazards, controls, verification
The control column names where the control lives; the verification column names the test or recorded run that
shows it working. Paths are relative to the repository root.

| ID | Hazard (harm) | Severity | Causes | Risk control | Verification |
|---|---|---|---|---|---|
| H1 | Fluid overload (edema, hemodilution) | critical | primary overdoses, stuck high, a 10x dose, a rogue write to the pump | guardian envelope: 250 mL/min, step limit, no fluid above MAP 90, a volume cap sized to the admission weight (about 52 mL/kg, 4 L for the bench's standard 77 kg patient, 4 L when the weight is unknown) (`core/vitalloop.hpp` Guardian::size_cap); only the guardian may open the pump (`policy/vitalloop.pol`) | `tests/fault_matrix.cpp`, `tests/falsify.cpp`, `tests/fda_cohort.cpp`, `docs/qnx-runs/secure-rogue.txt`, `docs/qnx-runs/secure-garbage.txt` |
| H2 | Under-resuscitation (hypotension, organ injury) | catastrophic | the learned primary under-doses in a state it never saw (patient arriving in shock); the volume cap stops fluid while the patient still bleeds | under-dosing rule against the fallback, also while tachycardic (HR >= 100, hidden hypovolemia); fallback takes over (`core/vitalloop.hpp`). At the cap: a medium alarm "volume cap reached", and the clinician's manual rate is not capped (`core/vitalloop.hpp` Guardian::bound) | `docs/qnx-runs/secure-shock-v1.txt`, `tests/falsify.cpp`, `docs/falsification.md` (Pulse validation of the tachycardia rule), `tests/core_checks.cpp` (sized cap, manual mode past the cap) |
| H3 | Loss of therapy: the primary crashes, hangs or runs away | catastrophic | software fault in the primary, a CPU runaway | deadline, watchdog SIGKILL, SLM restart, priority plan (`qnx/vl_guardian.cpp`, `qnx/vitalloop-secpol.slm.xml`) | `docs/qnx-runs/secure-1cpu-all-faults.txt`, `docs/qnx-runs/twin-cpu-hog.txt` |
| H5 | Pump stuck at a rate (firmware hang) | critical | pump process stops answering | kernel timeouts on every pump command, server-monitor kills it, SLM restarts it (`qnx/vl_guardian.cpp`, `qnx/vl_pump.cpp`) | `docs/qnx-runs/secure-1cpu-all-faults.txt` |
| H6 | Dosing on a wrong pressure reading | critical | arterial line drifts or shows an artifact | a-line checked against the independent cuff, artifacts held, cuff-guided safe mode (`core/vitalloop.hpp` SensorCheck) | `docs/qnx-runs/secure-sensor-faults.txt`, `tests/fault_matrix.cpp` |
| H7 | A compromised AI attacks the safety layer | catastrophic | signals to guardian or pump, priority 63, message flood, network access | per-process security types and uids, `procnto -P39`, messages served at the sender's priority, no channel to io-sock (`policy/vitalloop.pol`) | `docs/qnx-runs/secure-rogue-signal.txt`, `docs/qnx-runs/secure-escalate.txt`, `docs/qnx-runs/secure-flood.txt`, `docs/qnx-runs/secure-clinician.txt`, `docs/qnx-runs/secpolmonitor.txt` |
| H8 | A faulty model update goes live | catastrophic | tampered file, a validly signed but broken model, a model that fails only in use | ed25519 signature, shadow evaluation, probation with rollback (`qnx/model_sig.hpp`, `core/vitalloop.hpp` ShadowCheck, Probation) | `docs/qnx-runs/secure-model-update.txt`, `docs/qnx-runs/secure-rollback.txt`, `docs/qnx-runs/twin-update.txt` |
| H9 | Therapy that cannot work goes on unnoticed (obstruction) | catastrophic | tension pneumothorax, uncontrolled bleed | low-response alarm (fluid at the pump limit without a MAP response) and handover panel (`core/vitalloop.hpp`, `web/index.html`) | `docs/qnx-runs/secure-pneumothorax.txt`, `docs/pneumothorax-eval.txt`, `tests/fault_matrix.cpp`, `tests/core_checks.cpp`; residual: on Pulse the alarm comes 55 s later than the old 30 s rule (859 s, 54 s before death without decompression) |
| H10 | Vasopressor overdose or pressor instead of volume | critical | pressor runaway, pressor in hypovolemia | pressor cap, titration limit (2 ug/min per minute), fluid first, none while tachycardic (`core/vitalloop.hpp` PressorGuard); none on the ward bed (`qnx/vl_guardian.cpp`) | `docs/qnx-runs/secure-1cpu-all-faults.txt`, `docs/pressor-eval.txt`, `tests/core_checks.cpp` |
| H11 | The clinician cannot take over, or closed loop resumes by itself | critical | no manual path, a restart drops manual mode | operator channel `manual`/`resume`, manual mode kept in shared memory (`qnx/vl_guardian.cpp`) | `docs/qnx-runs/secure-clinician.txt`, `tests/core_checks.cpp` |
| H12 | The network-facing dashboard is used to attack or starve the device | serious | HTTP flood, a compromised monitor | status-only channel, sealed read-only state view, SCHED_SPORADIC, pf default-deny (`qnx/vl_monitor.cpp`, `qnx/pf.conf`) | `docs/qnx-runs/secure-http-flood.txt`, `docs/qnx-runs/qnx-os-evidence.txt` |
| H13 | Records altered after an incident | serious | editing the black box | hash-chained black box, also in slog2 (`qnx/vl_guardian.cpp`) | `tests/verify_blackbox.py`, `docs/qnx-runs/blackbox.log`; residual: the chain is not keyed |
| H14 | Tampered device binaries run | catastrophic | a modified binary on the target | QTD signed read-only container, `procnto -qt` (`scripts/qtd-demo.sh`) | `docs/qnx-runs/qtd-signed-binaries.txt`, `docs/qnx-runs/secure-qtd-all-faults.txt` |
| H15 | Vitals stop arriving | critical | patient monitor process dies or stalls | read with a kernel timeout, pump held 5 s, then stopped (`qnx/vl_guardian.cpp`) | `docs/qnx-runs/secure-selftest-vitals-ack.txt` (60 s without frames: pump held, then stopped, opioid stopped at once) |
| H16 | Ventilator-induced lung injury (volutrauma, barotrauma) | critical | the ventilator's controller asks for large tidal volumes | tidal volume 4-8 mL/kg predicted body weight, plateau limit 30 cmH2O, a 5-min hold on the volume after a pressure limit, no PEEP rise while hypotensive or leaking, step limits (`core/bedside.hpp` VentGuard) | `tests/pulse_bedside.cpp`, `data/bedside/icu-vent-tv-on.txt`, `docs/qnx-runs/secure-bed-icu.txt`, `docs/qnx-runs/secure-bed-leak.txt` (leak alarm), `tests/core_checks.cpp` |
| H17 | Hypoxemia from the ventilator's controller | catastrophic | it withholds oxygen from a hypoxemic patient | under-oxygenation rule, graded ARDSnet fallback (current row + 1, up one row per hypoxemic minute), rejoin only when asking enough oxygen; ventilator fail-operational on silence (`core/bedside.hpp`, `qnx/vl_pump.cpp`) | `data/bedside/icu-vent-wrong-on.txt`, `tests/core_checks.cpp` |
| H18 | Opioid-induced respiratory depression | catastrophic | PCA runaway, an opioid with a sedative | PCA limits (bolus, lockout, basal, 4-hour), respiratory interlock latched until a clinician resumes (a logged override with a reason for low SpO2 >= 85 or low MAP, never for breathing), the sedative held too (`core/bedside.hpp` PcaGuard) | `docs/qnx-runs/secure-bed-ward.txt`, `docs/qnx-runs/secure-bed-apnea.txt` (apnea alarm), `data/bedside/ward-pca-runaway-on.txt`, `tests/core_checks.cpp`; residual: Pulse caps the opioid effect on breathing, so opioid-only harm is not shown (obstructive apnea is) |
| H19 | One therapy's AI interferes with another therapy | catastrophic | the ventilator's controller writes to the fluid slot, the pump or the PCA | a security type and uid per therapy controller, each with a channel to its own slot only (`policy/vitalloop.pol`) | `docs/qnx-runs/secure-bed-icu.txt`, `docs/qnx-runs/open-bed-icu.txt` |
| H20 | Closed loop starts on a device that is not working | critical | pump not answering, sensor disagreeing, a controller missing at start | pre-use self-test gates fluid, pressor and PCA until every check holds 3 frames; alarm if not within 20 (`core/vitalloop.hpp` SelfTest, `qnx/vl_guardian.cpp`) | `docs/qnx-runs/secure-selftest-vitals-ack.txt`, `tests/core_checks.cpp` |
| H21 | An alarm is missed (clinician away, alarm already over) | serious | a high-priority condition that clears before anyone looks | high-priority alarms latch until acknowledged; acknowledgement pauses audio for 2 min (`core/vitalloop.hpp` AlarmLatch) | `docs/qnx-runs/secure-selftest-vitals-ack.txt`, `tests/core_checks.cpp`; residual: a continuing alarm is only visual for the 2 min pause; a new high-priority alarm ends the pause and sounds |
| H22 | A primary that keeps failing keeps taking over again | critical | a broken model that passes 10 valid cycles between faults, repeated crashes | 3 benches within 10 min lock the primary out until a clinician clears it (console `lockout clear`, or take over and `resume`); the lock survives a guardian restart (`core/vitalloop.hpp` Guardian::judge, `qnx/vl_guardian.cpp`, `qnx/common.hpp` GuardianState) | `tests/core_checks.cpp`; QNX recording pending re-record (`docs/qnx-runs/secure-1cpu-all-faults.txt`); residual: the ventilator's controller has no lockout |
| H23 | Air embolism | catastrophic | air in the infusion line | none in the code: the bench pump has no air-in-line detector (a real pump's own detector is outside the bench) | OPEN: no control, no test |
| H24 | Occlusion: fluid commanded but not delivered | critical | a kinked or clamped line, a closed stopcock | none in the code: no occlusion pressure; the low-response alarm (H9) would fire only once MAP stays low | OPEN: no control, no test |
| H25 | Hypothermia, citrate toxicity (hypocalcaemia), coagulopathy in massive transfusion | critical | large volumes of cold, citrated blood products given by the loop | none in the code: no temperature, calcium or Hb rule, no massive-transfusion advisory; the volume cap (H1) limits the total | OPEN: no control, no test |
| H26 | Wrong patient parameters | critical | a wrong weight sizes the volume cap; a wrong height or sex gives a wrong predicted body weight for the tidal volume | an implausible weight (not 20-250 kg) keeps the 4 L default (`core/vitalloop.hpp` Guardian::size_cap); no entry or confirmation step, the bench supplies the values (`qnx/vl_patient.cpp`) | `tests/core_checks.cpp` (implausible weights); residual: a plausible but wrong value is not caught, and height/sex are not checked |
| H27 | Circulatory collapse from PEEP (less venous return) | critical | the ventilator raises PEEP in a hypovolemic patient | no PEEP rise while MAP < 65 or during a leak alarm (`core/bedside.hpp` VentGuard::bound) | `tests/core_checks.cpp`; residual: PEEP is not lowered when MAP falls after a rise |
| H28 | Hyperoxia | serious | FiO2 left high after the patient recovers | the controller targets SpO2 92%; the fallback steps down only after a whole minute above 95% (`core/bedside.hpp` VentFallback); no hyperoxia rule | OPEN: no rule, no test |
| H29 | Alarm fatigue: a real alarm is ignored | critical | too many alarms, wrong priorities | IEC 60601-1-8 priorities decided in the guardian, one event per change, latching only for high priority (`qnx/vl_guardian.cpp`, `core/vitalloop.hpp` AlarmLatch) | OPEN: the alarm load has not been measured |
| H30 | Use error on the device console | critical | a mistyped rate or volume, a command for the wrong channel | strict parsing and range checks (manual 0-250 mL/min, resume 0 to the cap, otherwise refused), refusals for `lockout clear` and `model confirm` with nothing to act on, every command logged (`qnx/vl_guardian.cpp`) | OPEN: no read-back or confirmation, no use-error test; QNX recording pending re-record (`docs/qnx-runs/secure-clinician.txt`) |
| H31 | Analgesia wrongly denied | serious | the interlock holds on one noisy sample, or on a patient whose baseline is low (COPD, a low normal MAP) | a finding must last 15 s; the clinician may resume over SpO2 >= 85 or a low MAP with a logged reason (`core/bedside.hpp` PcaGuard) | `tests/core_checks.cpp`; residual: thresholds tuned to Pulse, stricter than clinical capnography alarms |
| H32 | Model swapped in the middle of a resuscitation | critical | a clinician confirms a waiting model while the patient is unstable | a model goes live only on `model confirm`; shadow evaluation needs 60 frames with MAP in band; probation with rollback (`qnx/vl_guardian.cpp`, `core/vitalloop.hpp` ShadowCheck, Probation) | OPEN: nothing stops a confirmation during instability; QNX recording pending re-record (`docs/qnx-runs/secure-model-update.txt`) |
| H33 | Stale ventilator settings | critical | the guardian is silent, so the pump keeps the last ventilator settings (fail-operational) and nothing adapts them | the pump's alarm after 2 s without a command (`qnx/vl_pump.cpp`); the guardian restarts within seconds (H4) | OPEN: no recorded run of a ventilated patient during guardian silence |
| H34 | Dosing to the wrong MAP target: a wrong order, or an order outside the learned primary's validated range (over- or under-resuscitation) | critical | the clinician orders a target the patient does not need; the network, trained for 74 only, doses to 74 under another order; a restart or a new patient silently keeps or drops the order | three named presets only, anything else refused and logged; every order logged to the black box and shown in the status line and dashboard header; the guardian's hypotension floor, implausibility band, MAP ceiling and pressor ceiling follow the order; off-default the primary stays benched (not counted as its fault) and the fallback doses to the order; the order survives a guardian restart (state VLS5) and resets to default for a new patient (`core/vitalloop.hpp` MapOrder, Guardian::judge; `qnx/vl_guardian.cpp`; `qnx/vl_controller.cpp`) | `tests/core_checks.cpp` (per preset on the simplified model: fallback settles at 56.7 for 60 and 80.1 for 85, the primary benched throughout, rejoining after 10 valid cycles back on default; default outputs of `tests/fault_matrix.cpp` byte-identical); residual: no Pulse run and no QNX recording of an order yet; under head-injury a severe bleed keeps MAP under 80 for 95% of the active bleed (the low-response alarm fires); a wrong preset choice itself is the clinician's, the device only makes it visible |

## Acceptability, residual risk, benefit-risk (ISO 14971)
Not done. There is no written acceptability policy, no evaluation of the overall residual risk and no benefit-risk
analysis. Each hazard above is reduced by design as far as the test bench allows, and its residual is written in its
row; whether those residuals are acceptable for patients is a judgment this project cannot make on a simulator.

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
