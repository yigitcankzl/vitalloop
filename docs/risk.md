# Risk file and software life cycle (ISO 14971 / IEC 62304 style)

Not a medical device, and not a submission. This is the risk file a team would start from, kept honest by a check:
[`tests/trace_check.py`](../tests/trace_check.py) (run in CI) fails if a hazard has no risk control, if it has no
verification, or if any file named in the table does not exist. A hazard whose verification is still missing is
marked **OPEN** and is listed by the check.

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
| H1 | Fluid overload (edema, hemodilution) | critical | primary overdoses, stuck high, a 10x dose, a rogue write to the pump | guardian envelope: 250 mL/min, step limit, no fluid above MAP 90 (the target + 16 under another MAP order, H23), 4 L cap (`core/vitalloop.hpp`); only the guardian may open the pump (`policy/vitalloop.pol`) | `tests/fault_matrix.cpp`, `tests/falsify.cpp`, `tests/fda_cohort.cpp`, `docs/qnx-runs/secure-rogue.txt`, `docs/qnx-runs/secure-garbage.txt` |
| H2 | Under-resuscitation (hypotension, organ injury) | catastrophic | the learned primary under-doses in a state it never saw (patient arriving in shock) | under-dosing rule against the fallback, also while tachycardic (HR >= 100, hidden hypovolemia); fallback takes over (`core/vitalloop.hpp`) | `docs/qnx-runs/secure-shock-v1.txt`, `tests/falsify.cpp`, `docs/falsification.md` (Pulse validation of the tachycardia rule) |
| H3 | Loss of therapy: the primary crashes, hangs or runs away | catastrophic | software fault in the primary, a CPU runaway | deadline, watchdog SIGKILL, SLM restart, priority plan (`qnx/vl_guardian.cpp`, `qnx/vitalloop-secpol.slm.xml`) | `docs/qnx-runs/secure-1cpu-all-faults.txt`, `docs/qnx-runs/twin-cpu-hog.txt` |
| H5 | Pump stuck at a rate (firmware hang) | critical | pump process stops answering | kernel timeouts on every pump command, server-monitor kills it, SLM restarts it (`qnx/vl_guardian.cpp`, `qnx/vl_pump.cpp`) | `docs/qnx-runs/secure-1cpu-all-faults.txt` |
| H6 | Dosing on a wrong pressure reading | critical | arterial line drifts or shows an artifact | a-line checked against the independent cuff, artifacts held, cuff-guided safe mode (`core/vitalloop.hpp` SensorCheck) | `docs/qnx-runs/secure-sensor-faults.txt`, `tests/fault_matrix.cpp` |
| H7 | A compromised AI attacks the safety layer | catastrophic | signals to guardian or pump, priority 63, message flood, network access | per-process security types and uids, `procnto -P39`, messages served at the sender's priority, no channel to io-sock (`policy/vitalloop.pol`) | `docs/qnx-runs/secure-rogue-signal.txt`, `docs/qnx-runs/secure-escalate.txt`, `docs/qnx-runs/secure-flood.txt`, `docs/qnx-runs/secure-clinician.txt`, `docs/qnx-runs/secpolmonitor.txt` |
| H8 | A faulty model update goes live | catastrophic | tampered file, a validly signed but broken model, a model that fails only in use | ed25519 signature, shadow evaluation, probation with rollback (`qnx/model_sig.hpp`, `core/vitalloop.hpp` ShadowCheck, Probation) | `docs/qnx-runs/secure-model-update.txt`, `docs/qnx-runs/secure-rollback.txt`, `docs/qnx-runs/twin-update.txt` |
| H9 | Therapy that cannot work goes on unnoticed (obstruction) | catastrophic | tension pneumothorax, uncontrolled bleed | low-response alarm (fluid at the pump limit without a MAP response) and handover panel (`core/vitalloop.hpp`, `web/index.html`) | `docs/qnx-runs/secure-pneumothorax.txt`, `docs/pneumothorax-eval.txt`, `tests/fault_matrix.cpp`, `tests/core_checks.cpp`; residual: on Pulse the alarm comes 55 s later than the old 30 s rule (859 s, 54 s before death without decompression) |
| H10 | Vasopressor overdose or pressor instead of volume | critical | pressor runaway, pressor in hypovolemia | pressor cap, titration limit (2 ug/min per minute), fluid first, none while tachycardic (`core/vitalloop.hpp` PressorGuard) | `docs/qnx-runs/secure-1cpu-all-faults.txt`, `docs/pressor-eval.txt`, `tests/core_checks.cpp` |
| H11 | The clinician cannot take over, or closed loop resumes by itself | critical | no manual path, a restart drops manual mode | operator channel `manual`/`resume`, manual mode kept in shared memory (`qnx/vl_guardian.cpp`) | `docs/qnx-runs/secure-clinician.txt`, `tests/core_checks.cpp` |
| H12 | The network-facing dashboard is used to attack or starve the device | serious | HTTP flood, a compromised monitor | status-only channel, sealed read-only state view, SCHED_SPORADIC, pf default-deny (`qnx/vl_monitor.cpp`, `qnx/pf.conf`) | `docs/qnx-runs/secure-http-flood.txt`, `docs/qnx-runs/qnx-os-evidence.txt` |
| H13 | Records altered after an incident | serious | editing the black box | hash-chained black box, also in slog2 (`qnx/vl_guardian.cpp`) | `tests/verify_blackbox.py`, `docs/qnx-runs/blackbox.log`; residual: the chain is not keyed |
| H14 | Tampered device binaries run | catastrophic | a modified binary on the target | QTD signed read-only container, `procnto -qt` (`scripts/qtd-demo.sh`) | `docs/qnx-runs/qtd-signed-binaries.txt`, `docs/qnx-runs/secure-qtd-all-faults.txt` |
| H15 | Vitals stop arriving | critical | patient monitor process dies or stalls | read with a kernel timeout, pump held 5 s, then stopped (`qnx/vl_guardian.cpp`) | `docs/qnx-runs/secure-selftest-vitals-ack.txt` (60 s without frames: pump held, then stopped, opioid stopped at once) |
| H22 | A primary that keeps failing keeps taking over again | critical | a broken model that passes 10 valid cycles between faults, repeated crashes | 3 benches within 10 min lock the primary out until a clinician resumes (`core/vitalloop.hpp` Guardian::judge) | `tests/core_checks.cpp`, `tests/falsify.cpp`; residual: not yet wired on QNX (`qnx/vl_guardian.cpp` has no command to clear it besides take over and resume) |
| H23 | Dosing to the wrong MAP target: a wrong order, or an order outside the learned primary's validated range (over- or under-resuscitation) | critical | the clinician orders a target the patient does not need; the network, trained for 74 only, doses to 74 under another order; a restart or a new patient silently keeps or drops the order | three named presets only, anything else refused and logged; every order logged to the black box and shown in the status line and dashboard header; the guardian's hypotension floor, implausibility band, MAP ceiling and pressor ceiling follow the order; off-default the primary stays benched (not counted as its fault) and the fallback doses to the order; the order survives a guardian restart (state VLS5) and resets to default for a new patient (`core/vitalloop.hpp` MapOrder, Guardian::judge; `qnx/vl_guardian.cpp`; `qnx/vl_controller.cpp`) | `tests/core_checks.cpp` (per preset on the simplified model: fallback settles at 56.7 for 60 and 80.1 for 85, the primary benched throughout, rejoining after 10 valid cycles back on default; default outputs of `tests/fault_matrix.cpp` byte-identical); residual: no Pulse run and no QNX recording of an order yet; under head-injury a severe bleed keeps MAP under 80 for 95% of the active bleed (the low-response alarm fires); a wrong preset choice itself is the clinician's, the device only makes it visible |
| H20 | Closed loop starts on a device that is not working | critical | pump not answering, sensor disagreeing, a controller missing at start | pre-use self-test gates fluid, pressor and PCA until every check holds 3 frames; alarm if not within 20 (`core/vitalloop.hpp` SelfTest, `qnx/vl_guardian.cpp`) | `docs/qnx-runs/secure-selftest-vitals-ack.txt`, `tests/core_checks.cpp` |
| H21 | An alarm is missed (clinician away, alarm already over) | serious | a high-priority condition that clears before anyone looks | high-priority alarms latch until acknowledged; acknowledgement pauses audio for 2 min (`core/vitalloop.hpp` AlarmLatch) | `docs/qnx-runs/secure-selftest-vitals-ack.txt`, `tests/core_checks.cpp`; residual: a continuing alarm is only visual for the 2 min pause; a new high-priority alarm ends the pause and sounds |
| H16 | Ventilator-induced lung injury (volutrauma, barotrauma) | critical | the ventilator's controller asks for large tidal volumes | tidal volume 4-8 mL/kg predicted body weight, plateau limit 30 cmH2O, a 5-min hold on the volume after a pressure limit, no PEEP rise while hypotensive or leaking, step limits (`core/bedside.hpp` VentGuard) | `tests/pulse_bedside.cpp`, `data/bedside/icu-vent-tv-on.txt`, `docs/qnx-runs/secure-bed-icu.txt`, `docs/qnx-runs/secure-bed-leak.txt` (leak alarm), `tests/core_checks.cpp` |
| H17 | Hypoxemia from the ventilator's controller | catastrophic | it withholds oxygen from a hypoxemic patient | under-oxygenation rule, graded ARDSnet fallback (current row + 1, up one row per hypoxemic minute), rejoin only when asking enough oxygen; ventilator fail-operational on silence (`core/bedside.hpp`, `qnx/vl_pump.cpp`) | `data/bedside/icu-vent-wrong-on.txt`, `tests/core_checks.cpp` |
| H18 | Opioid-induced respiratory depression | catastrophic | PCA runaway, an opioid with a sedative | PCA limits (bolus, lockout, basal, 4-hour), respiratory interlock latched until a clinician resumes (a logged override with a reason for low SpO2 >= 85 or low MAP, never for breathing), the sedative held too (`core/bedside.hpp` PcaGuard) | `docs/qnx-runs/secure-bed-ward.txt`, `docs/qnx-runs/secure-bed-apnea.txt` (apnea alarm), `data/bedside/ward-pca-runaway-on.txt`, `tests/core_checks.cpp`; residual: Pulse caps the opioid effect on breathing, so opioid-only harm is not shown (obstructive apnea is) |
| H19 | One therapy's AI interferes with another therapy | catastrophic | the ventilator's controller writes to the fluid slot, the pump or the PCA | a security type and uid per therapy controller, each with a channel to its own slot only (`policy/vitalloop.pol`) | `docs/qnx-runs/secure-bed-icu.txt`, `docs/qnx-runs/open-bed-icu.txt` |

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
