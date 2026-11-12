# VitalLoop

**Untrusted AI runs a virtual patient's bedside: fluid, vasopressor, ventilator, opioid pump. A guardian bounds every dose; QNX 8.0 keeps each AI in its own sandbox, away from the guardian; a signed model update runs in shadow in its own sandbox before a clinician makes it live.**

[![Same signal, two patients: two recorded QNX 8.0 runs (open-rogue-signal and secure-rogue-signal) replayed together from 14:50 to 40:00. At 15:01 the AI tries to SIGKILL the fluid pump and SIGSTOP the guardian. Left, the same design without a security policy: the pump stops, the guardian stays silent, MAP falls below 65 from 15:48 to a nadir of 33, the patient is hypotensive 62% of the run and ends at MAP 36. Right, QNX 8.0 with the policy: all four calls are refused with EPERM, the guardian keeps running, MAP never falls below 65 (0% hypotensive) and ends at 78](docs/media/two-patients.gif)](web/attack.html#1)

*Same patient, same AI, same attack, recorded on QNX 8.0: left without the security policy
([log](docs/qnx-runs/open-rogue-signal.txt)), right with it ([log](docs/qnx-runs/secure-rogue-signal.txt)).
Full side-by-side: [`web/attack.html#1`](web/attack.html#1).*

A trauma patient is bleeding, and a closed-loop pump titrates blood to hold their pressure. The dosing brain is a
learned controller (here a small neural network, a stand-in for any vendor's): nothing inside it guarantees a sane
dose. VitalLoop asks what a device team has to prove before such a pump touches anyone: that the AI can fail, freeze,
run away or be compromised and the patient still gets safe therapy, and that a fixed AI can be shipped without
opening a hole. It runs the device software on the RTOS it would ship on, against a virtual patient (the open Pulse
Physiology Engine), before any hardware exists.

The network is untrusted. A guardian checks every command once a second, and a simpler fallback takes over on any
fault (a "Simplex" architecture). QNX enforces the isolation that makes the guardian trustworthy: a security policy, a
priority plan, restarts by SLM (QNX's System Launch and Monitor) and kernel timeouts. The patient's pressure moves over seconds, so a 1 Hz loop is enough;
what must be deterministic is that the safety layer always gets its turn, whatever the AI does.

> **Not a medical device.** The controllers and thresholds are illustrative and not clinically validated. Patient
> physiology comes from Pulse (Kitware, Apache-2.0). Everything ran in QEMU; no hardware.

**Start here:** the [2-minute replay](#try-it-in-2-minutes-no-qnx-needed) (no QNX needed) · [for judges](docs/for-judges.md) (each criterion to its evidence) · [code tour](docs/code-tour.md) (10 minutes) · [architecture](docs/architecture.svg) · [`docs/codelab.md`](docs/codelab.md) (about an hour: boot the secured target, break the AI, watch the
kernel refuse it) · [`docs/clinical-review.md`](docs/clinical-review.md) (an AI-assisted review written from the roles
of an ICU anaesthesiologist and a biomedical engineer. No clinician has reviewed VitalLoop yet; answered point by
point) · [`docs/ifu.md`](docs/ifu.md) (instructions for use) · [`docs/features.md`](docs/features.md) (all the detail)
· [`docs/devices.md`](docs/devices.md) (the same guardian pattern on six therapies) · [`docs/known-gaps.md`](docs/known-gaps.md).

## The story in four QNX runs
1. **The AI fails.** A patient arrives in shock at 15:00, a state the network never saw in training, and it keeps
   under-dosing. The guardian sees it asking for far less than the fallback while the patient is hypotensive, benches
   it (takes it out of the loop) 14 s after arrival, and the fallback treats ([log](docs/qnx-runs/secure-shock-v1.txt)).
2. **A fix is retrained.** v2 adds 9 shock runs to its training. On a held-out case it is hypotensive 5.3% of the
   time, where v1 was 34.1% ([`docs/mlp-eval.txt`](docs/mlp-eval.txt)).
3. **The update is gated on the device.** The file must carry a valid ed25519 signature, then runs in shadow (its doses are compared with
   the applied rate, never applied) in its own unprivileged process that never touches the pump: a tampered v2 is refused; a validly signed but broken v3 is
   rejected after 5 frames; v2 passes after 120 frames and goes live only when a clinician confirms it on the console
   ([log](docs/qnx-runs/secure-model-update.txt)). A promoted model then serves a 300-frame probation; one that fails
   in use is rolled back in the same frame ([log](docs/qnx-runs/secure-rollback.txt)).
4. **The next patient in shock is treated by v2**, never benched: 5% hypotension, against 7% with v1
   ([log](docs/qnx-runs/secure-shock-v2.txt)).

The change control plan behind it is in [`docs/pccp.md`](docs/pccp.md), inspired by the FDA's PCCP guidance.

![Two patients, one bug: the same Pulse patient and runaway controller on two QNX 8.0 targets that differ only in the priority plan. Left, flat priorities: the guardian is starved and the patient ends in shock. Right, the priority plan: the runaway is killed within six frames.](docs/twin-cpu-hog.png)

**The same bug on two targets.** A runaway SCHED_FIFO loop is injected into the network at 15:00 on two targets that
differ only in the priority plan. With flat priorities the guardian is starved, the pump stops on its own silence
alarm, and the patient is hypotensive 62% of the run and ends at MAP 38. With the plan the guardian kills the runaway
after 6 frames, SLM restarts it, and the patient is hypotensive 1% and ends at MAP 78.6
([log](docs/qnx-runs/twin-cpu-hog.txt)).

## Try it in 2 minutes (no QNX needed)
```sh
scripts/demo.sh        # serves the repo and opens web/home.html (or: python3 -m http.server 8000, then /web/home.html)
scripts/demo.sh qnx    # live: boots the secured QNX 8.0 image in QEMU, deploys with Pulse, opens the dashboard
```
The pages replay the frames the QNX dashboard served during the recorded runs (open them through that server; on
GitHub the `.html` links show source): the [landing page](web/home.html), the
[bedside monitor](web/monitor.html?run=secure-bed-icu&from=1840), and [Try to break it](web/attack.html), nine
attacks by the AI, each recorded with and without the protection. Screenshots, the attack table and replay notes are
in [`docs/features.md`](docs/features.md#product-tour).

## Results on QNX
QNX 8.0 x86_64 in QEMU, one vCPU, 5x real time; the Pulse patient bleeds severely from 1:00 to 25:00 and receives
whole blood. Hypotension is the share of time with MAP < 65 mmHg; patient times are simulated; reaction times are host
wall seconds (one frame is 0.2 s wall = 1 s of patient time). Each run fails if a reaction exceeds its budget, and CI
checks that these headline numbers match the recordings they cite (`tests/claims_check.py`). All runs and the OS-side
evidence are in the [run index](docs/qnx-runs/); full notes per row are in
[`docs/features.md`](docs/features.md#results-on-qnx-setup-units-and-full-notes).

| Run | Outcome |
|---|---|
| Replayed dose ([log](docs/qnx-runs/secure-replay.txt)) | each stale command ignored, fallback after 2 frames; 0% hypotension |
| Shock, v1 / v2 ([v1](docs/qnx-runs/secure-shock-v1.txt), [v2](docs/qnx-runs/secure-shock-v2.txt)) | v1 benched for under-dosing, 7%; v2 never benched, 5% |
| Model update ([log](docs/qnx-runs/secure-model-update.txt)), rollback ([log](docs/qnx-runs/secure-rollback.txt)) | tampered refused, broken rejected, v2 live on clinician confirmation; a failing promoted model rolled back in the same frame |
| Clinician takeover ([log](docs/qnx-runs/secure-clinician.txt)) | `manual 120` on the console survives a guardian crash; 11% hypotension: the clinician held 120 mL/min, and the guardian does not overrule them |
| ICU bed: ventilator ([log](docs/qnx-runs/secure-bed-icu.txt)) | a 900 mL request held at 302 mL (4 mL/kg after the driving-pressure cuts), plateau above 30 for 0.6%; its attack on the other therapies refused |
| Ward bed: PCA ([log](docs/qnx-runs/secure-bed-ward.txt)) | runaway basal held at the ordered 0.3 µg/min (10 µg/min requested by the pca-runaway fault, `qnx/vl_bedctl.cpp`; the request itself is not in the log); opioid and sedative held 26 s after midazolam slows breathing |
| Ventilator leak, ward apnea ([leak](docs/qnx-runs/secure-bed-leak.txt), [apnea](docs/qnx-runs/secure-bed-apnea.txt)) | leak alarm in 30 s; apnea (SpO2 80.1): "no breath: open the airway, ventilate; consider naloxone" in 17 s, recovery after naloxone |
| Self-test, vitals loss, alarms ([log](docs/qnx-runs/secure-selftest-vitals-ack.txt)) | no infusion until the self-test passes (10 s); vitals lost: opioid stopped at once, pump after 5 s; alarms latch until acknowledged |
| Tension pneumothorax ([log](docs/qnx-runs/secure-pneumothorax.txt)) | "low response to fluid" alarm after 86 s; recovers after decompression; 4% |
| Dashboard flood ([log](docs/qnx-runs/secure-http-flood.txt)) | 5,782 requests served (631 MB), 1,365 refused by the cap of 4 concurrent `/history` replies (503, by design), 0 failed; no missed deadline and no frame missing in the whole run |
| Sensor faults ([log](docs/qnx-runs/secure-sensor-faults.txt)) | artifact rejected, drift caught by the cuff after 13 frames, 0% |
| Two beds, one target ([bed 1](docs/qnx-runs/icu-bed1.txt)) | bed 2's AI attacks bed 1: every `open()` of bed 1's devices refused (`EPERM`), bed 1 never hypotensive |
| No treatment ([log](docs/qnx-runs/plain-no-treatment.txt)) | dies at 24:00 |

Beyond QNX: a C++ port of the FDA's virtual cohort for fluid controllers, a held-out evaluation, a falsification
search in CI and a Pulse cohort ([`docs/features.md`](docs/features.md#beyond-the-qnx-runs)). What the tests found in
our own code is in [`docs/findings.md`](docs/findings.md).

## QNX technologies used
Design: [`docs/qnx-design.md`](docs/qnx-design.md). Diagram: [`docs/architecture.svg`](docs/architecture.svg). Full
list with code locations: [`docs/features.md`](docs/features.md#qnx-technologies-used).

| QNX feature | What it does here | Evidence |
|---|---|---|
| Resource managers, message passing | every component is a process; deferred replies, unblock handling, timer pulses | every run's frames |
| `secpol` types and uids | a type per process and channel; controllers uids 1001-1005, dashboard 1006, pump 1007; the AI's pump access, signals and sockets refused with `EPERM` | [kernel evidence](docs/qnx-runs/secure-kernel-evidence.txt), [secpolmonitor](docs/qnx-runs/secpolmonitor.txt) |
| `procnto -P39`, SCHED_FIFO plan, priority inheritance | unprivileged priorities capped at 38; floods served at the attacker's priority | [escalate](docs/qnx-runs/secure-escalate.txt), [flood](docs/qnx-runs/secure-flood.txt), [twin](docs/qnx-runs/twin-cpu-hog.txt) |
| SCHED_SPORADIC | the dashboard gets 10 ms per 50 ms | [HTTP flood](docs/qnx-runs/secure-http-flood.txt), [OS evidence](docs/qnx-runs/qnx-os-evidence.txt) |
| SLM, shared memory | restarts the guardian with its state restored | [restarts](docs/qnx-runs/secure-guardian-restarts.txt) |
| server-monitor, TimerTimeout | a hung pump is killed; a hung command times out, recovered within budget | [OS evidence](docs/qnx-runs/qnx-os-evidence.txt), [all faults](docs/qnx-runs/secure-1cpu-all-faults.txt) |
| PLMS | restarts a hung guardian on missed heartbeats (supported as an alternative) | [PLMS](docs/qnx-runs/plms-guardian-secure.txt) |
| slog2, dumper, tracelogger, pf | hash-chained black box in slog2; crash cores; kernel traces; default-deny inbound | [OS evidence](docs/qnx-runs/qnx-os-evidence.txt), [trace](docs/qnx-runs/trace-cpu-hog-plan.txt) |
| QTD, fsencrypt | binaries run from an ed448-signed container; the black-box archive is encrypted | [QTD](docs/qnx-runs/qtd-signed-binaries.txt), [fsencrypt](docs/qnx-runs/vault-fsencrypt.txt) |

Checked against QNX 8.0, not assumed: adaptive partitioning was discontinued in 8.0, so CPU budgets use
SCHED_SPORADIC and the `-P39` ceiling; HAM is deprecated in QNX 8.0 with PLMS as its replacement, which VitalLoop uses (`plms-guardian-secure.txt`; sources in [`docs/submission/qnx-showcase.md`](docs/submission/qnx-showcase.md)). Everything, Pulse
included, cross-builds for aarch64 (not booted yet).

## The clinician is in charge
Orders go in on the device console (`echo "COMMAND" > /dev/infusion/ctl`), an operator channel that neither the AI nor
the network dashboard can open, and every command and refusal is written to the black box. The clinician sets the MAP
target, lifts the pressor gates for vasoplegia, takes over the pump (the guardian does not overrule them), confirms a
model update, clears a lockout, confirms a dose above a drug-library soft limit, enters a new patient at handover and
programs the PCA ([orders](docs/features.md#the-clinician-is-in-charge), [all commands](docs/ifu.md#console-commands)).

## Safety layers
From the bottom up ([`docs/qnx-design.md`](docs/qnx-design.md), [`docs/risk.md`](docs/risk.md)):
1. **The kernel.** Every device process has its own security type, and all but the guardian drop root; the AI cannot
   reach a device, signal the guardian or rise above priority 38.
2. **The guardian** (the IEC 62304 class C item). It bounds every command and decides every alarm and its
   IEC 60601-1-8 priority; the dashboard only displays them.
3. **The fallback**, a simple controller that takes over when the guardian benches the AI.
4. **The pump itself** stops after 2 s without a command from the guardian.

The ventilator and the PCA pump have their own guardian rules and interlocks ([`docs/bedside.md`](docs/bedside.md)).
Mostly in answer to the clinical review, the guardian also has a weight-sized volume cap, a drug library,
line-fault detection, a tachycardia and a mean-gap under-dosing rule, transfusion advisories and ventilator alarms.
Each is unit-checked on the host and in the QNX recordings ([`docs/features.md`](docs/features.md#added-after-the-recorded-runs),
[run index](docs/qnx-runs/README.md)).

## Known gaps
- **No hardware.** Everything ran in QEMU, so no real-time latency is claimed for a device.
- **The clinical review was AI-assisted, not by a clinician.**
- **The dashboard is a bench interface** (no TLS); its read channels leak to `sshd_t` through the superset rule
  ([`docs/known-gaps.md`](docs/known-gaps.md)).
- **Clinical limits.** Transfusion is dosed on MAP only; the drug library is illustrative; under a MAP target other
  than 74 the network is benched and the simple fallback doses, settling below the order.
- **Residual risk.** [`docs/risk.md`](docs/risk.md) grades the overall residual risk as not acceptable, even on the
  bench.

All of them, with numbers: [`docs/known-gaps.md`](docs/known-gaps.md).

## Regulatory view
- [`docs/pclc-mapping.md`](docs/pclc-mapping.md): the evidence mapped to items of the FDA's PCLC guidance.
- [`docs/pccp.md`](docs/pccp.md): the change control plan.
- [`docs/risk.md`](docs/risk.md): 51 hazards with their controls and evidence, ISO 14971 policy, IEC 62304 classes
  and the segregation argument.
- [`docs/clinical-review.md`](docs/clinical-review.md): the AI-assisted clinical review's 34 points, each with its
  status and evidence.
- [`docs/ifu.md`](docs/ifu.md): instructions for use, with modes and alarms.

Related work (Simplex, closed-loop PCA, other entries in this hackathon) is in
[`docs/features.md`](docs/features.md#related-work).

## Build and run
- Step by step: [`docs/codelab.md`](docs/codelab.md), about an hour, no Pulse needed. Standalone, 30 minutes, SDP only:
  [`docs/codelab-secpol/`](docs/codelab-secpol/) (drop root under a security policy: nonroot abilities and the superset rule).
- On QNX (QEMU, no root), ICU mode, models, and reproducing the runs: [`docs/BUILD.md`](docs/BUILD.md) and the
  [run index](docs/qnx-runs/).
- Linux harness: [`docs/linux-harness.md`](docs/linux-harness.md).

Layout: `core/` controllers, guardian and patient models (C++17); `qnx/` the QNX processes and configs; `policy/` the
security policies; `web/` the dashboard; `tests/` harness tests, Pulse and FDA tools, the QNX runner; `docs/`
evaluations, recorded runs and regulatory drafts.

## License
Apache-2.0
