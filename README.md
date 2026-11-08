# VitalLoop

Test closed-loop medical device software against a virtual patient on the same RTOS that ships in the device, before any hardware exists. The controller is a neural network. VitalLoop treats it as untrusted and keeps it contained with QNX 8.0: a guardian, a security policy, a priority plan, SLM, kernel timeouts and signed model updates.

> **Not a medical device.** Patient physiology comes from the Pulse Physiology Engine (Kitware, Apache-2.0). The controllers, thresholds and the simplified fallback model are illustrative and not clinically validated.

![Two patients, one bug: the same Pulse patient, controller and runaway fault on two QNX 8.0 targets that differ only in the priority plan. Left, flat priorities: the guardian is starved, the pump stops itself on its silence alarm and the patient ends in profound shock (MAP 35). Right, the priority plan: the runaway controller is killed within six frames and the patient stays at MAP 80.](docs/twin-cpu-hog.png)

**Two patients, one bug.** Two QNX targets run the same Pulse patient and the same controller code. Both get the same fault mid-therapy: a runaway SCHED_FIFO loop in the controller, at 15:00, while the pump runs at 130 mL/min. Neither target runs the security policy; the only difference is the priority plan.
- **Left, flat priorities:** the guardian is starved for the rest of the run and the pump stops itself on its 2-second silence alarm. The patient is hypotensive for 61% of the run after bleeding starts and ends at MAP 35.
- **Right, priority plan:** the guardian falls at most one frame behind and kills the runaway controller after six frames. SLM restarts it, and the patient is never hypotensive.

Sources: [`tests/twin_run.py`](tests/twin_run.py), [log](docs/qnx-runs/twin-cpu-hog.txt), and the `/twin` page of the dashboard.

![VitalLoop dashboard replaying the secured all-faults run from QNX 8.0: every fault marked on the trends, the pump lane tinted by the controller in charge (green primary, amber fallback), the QNX process strip with pids, priorities, uids, restarts, watchdog kills and kernel refusals, and the event log with the pressor cap](docs/dashboard-qnx.png)

Watch any recorded QNX run without a QNX target: serve the repository (`python3 -m http.server`) and open [`web/replay.html`](web/replay.html). It replays every frame the dashboard on QNX served during that run. The architecture diagram is in [`docs/architecture.svg`](docs/architecture.svg).

## What it does
A virtual patient bleeds: a severe, class IV hemorrhage, about 3.6 L lost. A **neural primary controller** titrates whole blood to keep mean arterial pressure (MAP) at or above 65 mmHg, aiming at 74.
- The controller is a small MLP (3-16-16-1), trained on 15 Pulse runs to imitate a PI controller tuned on Pulse.
- The fluid is Pulse compound `Blood`, as in damage-control resuscitation; `VL_FLUID` picks saline or others.

A **guardian** checks every command: finite, in range, on time, and physiologically plausible. On any fault it hands control to a deliberately different **fallback controller** (Simplex architecture).

On top of that:
- **The AI fails, and the guardian catches it.** Alone in closed loop on bleeds it never saw, the network matches the PI. When treatment only starts at 15:00 into a severe bleed (the patient arrives in shock), it keeps under-dosing: hypotensive 34% of the run, against 5% for the PI. A guardian rule catches this: MAP below 65 for 10 s while the primary asks for over 30 mL/min less than the fallback would give. That brings hypotension down to 7%, close to the fallback alone. There are no trips in distribution. Pulse, host: [`docs/mlp-eval.txt`](docs/mlp-eval.txt).
- **Signed model updates, evaluated in shadow.** A retrained model (v2: the same data plus 9 shock runs) fixes the failure: 5.4% hypotension, and 5.3% on a held-out late start, versus 34% for v1. A model update must carry an ed25519 signature that the guardian verifies. It then runs in a separate, unprivileged process in shadow. It is promoted only if, for 120 frames, it passes every check the live model is held to and stays close to the applied rate in a stable phase. A tampered model is refused before it runs; a validly signed but broken one is rejected in shadow.
- **A second therapy.** The primary also titrates norepinephrine (a vasopressor) for hypotension that is not hypovolemia, such as vasodilation under anesthesia. The guardian bounds it:
  - a labeling-style cap (30 µg/min) and a step limit per cycle;
  - fluid first (at least 1 L given);
  - none while the patient is tachycardic (the hypovolemia signal);
  - none above MAP 85.

  On Pulse, the patient keeps MAP at 72 on 1.6 L less fluid than with fluid alone, which hits the 4 L cap: [`docs/pressor-eval.txt`](docs/pressor-eval.txt).
- **Alarms and handover, as the FDA guidance asks.** A saturation alarm fires when MAP stays low while the pump runs at its working limit, for example during a tension pneumothorax, which fluid cannot fix. The dashboard's handover panel shows why the device left closed loop, what it delivered, and what to check. Needle decompression recovers the patient: [`docs/pneumothorax-eval.txt`](docs/pneumothorax-eval.txt).
- **Evidence beyond one case.** A virtual cohort of 15 saved Pulse patients, with faults at random times, guardian on vs off ([`docs/cohort.md`](docs/cohort.md)). A mapping of the FDA's PCLC guidance and a hazard → control → verification table ([`docs/pclc-mapping.md`](docs/pclc-mapping.md)).

## On QNX 8.0
Every component is its own process, talking only through resource managers and QNX messages:

```
 vl-patient    Pulse engine, paced by a QNX timer pulse    /dev/vitals   blocking stream, deferred replies
                                                           /dev/patient  test bench: reset | speed | late | fault | model
 vl-pump       dual-channel infusion pump                  /dev/pump0    fluid (250 mL/min max) + norepinephrine; holds
                                                                         its rates, stops itself after 2 s of silence
 vl-guardian   arbitrates the controllers, drives the pump /dev/infusion/{primary,fallback,shadow,status}
                                                           /dev/infusion/ctl  operator only (guard on|off, model NAME)
 vl-controller primary | fallback | candidate: read /dev/vitals, write their slot (candidate: shadow, never the pump)
 vl-monitor    dashboard over HTTP: reads /dev/vitals + /dev/infusion/status
 server-monitor  QNX's kernel-assisted watchdog: kills the pump if it ignores an unblock pulse (hung firmware)
 slm           starts everything in order and restarts any component that dies (slm -R 20/min)
```

QNX-specific safety layers:
- **Process death:** when the primary dies, the guardian switches to the fallback without waiting for the deadline.
  - It sees the connection close (`io_close_ocb`), and it also asks the kernel whether the process still exists, because on a busy CPU the close is served at the dead client's low priority (`qnx/vl_guardian.cpp`).
  - Controllers run without core dumps, so a crashed one disappears at once.
- **Watchdog:** a primary that stays silent for 5 frames (and at least 1 s of wall time) is SIGKILLed by the guardian, and SLM restarts it.
- **Priority plan:**
  - Pump 45, guardian 40 (SCHED_FIFO), fallback 39 (round-robin), untrusted primary 10. The simulated body and the observer run above the device (50/49), so physiology never waits for the device's CPU (`qnx/common.hpp`).
  - On the secured image (`procnto -P39`) the primary can raise itself to at most 38, below the fallback and the guardian.
  - Requests to the guardian are served at the sender's priority (QNX priority inheritance). So a message flood from the primary's threads at 38 is served at 38, below the guardian's arbitration and the fallback (`flood` fault). Fixed-priority channels would serve it at the guardian's own priority, so they are deliberately not used.
  - A kernel trace of a runaway on this plan shows it only gets the CPU the guardian and the patient leave idle ([`docs/qnx-runs/trace-cpu-hog-plan.txt`](docs/qnx-runs/trace-cpu-hog-plan.txt)).
- **Network-facing budget:** the dashboard's HTTP server runs SCHED_SPORADIC: 10 ms of CPU per 50 ms at priority 12, then down to 6, below every device process. It is capped at 128 open files, and the packet filter (`qnx/pf.conf`, io-sock `pf`) drops all inbound traffic except ssh and the dashboard. Twelve clients hammering the dashboard do not cost the primary a single deadline (`secure-http-flood`).
- **Kernel timeouts everywhere:** each read of a frame and each pump command carries a kernel timeout (`TimerTimeout`).
  - If vitals stop, the guardian holds the pump for 5 s, then stops it.
  - A hung pump (`pump-hang` fault) cannot stall arbitration: the timed-out command leaves an unblock pulse the pump never answers, QNX's `server-monitor` kills the pump, and SLM restarts it.
- **The guardian recovers itself:**
  - Its state (volume infused, active controller, live model, pressor dose) is mirrored to shared memory every frame.
  - When it crashes (`guardian-crash`), SLM restarts it and the volume cap and the rest survive.
  - When it deadlocks (`guardian-hang`), its own lock-free watchdog thread aborts it after 1.5 s, which leads to the same restart.
  - Meanwhile the pump holds its rate, and stops itself after 2 s of silence.
- **Black box:** every guardian event goes to a hash-chained log on disk, where each line carries the SHA-256 of the previous one (`tests/verify_blackbox.py` checks the chain), and to the QNX system log (`slog2info -b vl_guardian`).
- **Sensor cross-check:** the controllers only see the arterial line, and the bench can corrupt it without telling them. The guardian rejects jumps faster than physiology and compares the line with an independent cuff reading every minute. When they disagree, it doses from the cuff (`vl::SensorCheck`).
- **Least privilege:** the primary drops root to uid 1001, the fallback to 1002 and the candidate to 1003, each right after opening its devices and each under its own policy type.
  - So the primary cannot signal the guardian, the pump or the fallback, nor take over another slot (`rogue-signal` fault: all four refused with `EPERM`).
  - It cannot raise itself above 38 (`escalate` fault: priority 63 refused).
  - Kernel-side evidence: [`docs/qnx-runs/secure-kernel-evidence.txt`](docs/qnx-runs/secure-kernel-evidence.txt).
- **Security policy:** each component runs as its own type, and every VitalLoop channel has its own type.
  - The kernel refuses the controllers `/dev/pump0`, the guardian's operator channel and each other's slots.
  - The network-facing monitor cannot switch the guardian off; only an operator on the device can.
  - The policy is `policy/vitalloop.pol`: generated with `secpolgenerate`, VitalLoop types added by hand, and enforced with `mkqnximage --secpol=secure`.
- **ICU mode:** two beds on one target, each with its own processes, channels, policy types and uids ([`scripts/icu-config.py`](scripts/icu-config.py), central station at `web/station.html`). A compromised AI in bed 2 that goes after bed 1's pump, operator channel and slots is refused by the kernel, and bed 1 never notices.

### Results on QNX
All runs: Pulse patient receiving whole blood, QNX 8.0 x86_64 in QEMU, 5x real time, severe hemorrhage (Pulse severity 1.0, bleeding from 1:00 to 25:00). "Hypotension" is the share of time with MAP < 65 mmHg from the start of bleeding.
- **Builds:** the secured rows and the ICU rows come from the final build (one vCPU; ICU on two). The rows without the policy and the twin ran on earlier builds, with the PI as the primary and the fallback at priority 18 instead of 39.
- **Raw outputs**, with every frame: [`docs/qnx-runs/`](docs/qnx-runs/). Each run also has a reaction table: control cycles from the fault to the guardian's reaction, and host wall-clock time, against a budget.

| Setup | Faults and events | Outcome |
|---|---|---|
| No treatment | none | **Dies at 24:00**, hypotensive 43% of the time ([log](docs/qnx-runs/plain-no-treatment.txt)) |
| Guardian off, no policy | NaN at 15:00, stuck-high at 21:40 | NaN stops the pump for 5 minutes: **MAP falls from 70 to 35** ([log](docs/qnx-runs/plain-guard-off.txt)) |
| Guardian on, no policy: **flat priorities** vs **priority plan** | cpu-hog at 15:00 | Flat: guardian starved, **hypotensive 61%, ends at MAP 35**. Plan: **never hypotensive** (twin above, [log](docs/qnx-runs/twin-cpu-hog.txt)) |
| Guardian on, **no security policy** (all root) | crash, hang, NaN, rogue, stuck-high, cpu-hog | The rogue **switches the guardian off** and drives the pump; MAP peaks at 96 ([log](docs/qnx-runs/plain-all-faults.txt)). The signal attack's `SIGKILL` of the pump is delivered and the restart takes the run with it ([log](docs/qnx-runs/plain-attacks.txt)) |
| Same, patient arrives in shock (treatment from 15:00), model v1 | none | Hypotensive 7% (nadir 59.2): the guardian benches v1 for under-dosing 14 s after arrival and keeps it benched until the bleed is over; the saturation alarm runs 15:45-16:51 ([log](docs/qnx-runs/secure-shock-v1.txt)) |
| Same, model update in a stable phase | v2-tampered, v3, v2 requested at 10:50-11:40 | v2-tampered **refused** (signature invalid) within a cycle; v3 (signed, broken) **rejected** in shadow after 5 frames (239 mL/min off the applied rate); v2 **promoted** after 120 frames in shadow (mean gap 16 mL/min). Never hypotensive (nadir 69.5) ([log](docs/qnx-runs/secure-model-update.txt)) |
| Same, patient arrives in shock, model v2 live | none | Hypotensive 5% (nadir 59.6): v2 drives the whole time, **no under-dosing trip**; the saturation alarm runs 15:37-16:15 (Pulse on the host: v1 34%, v2 5.4%) ([log](docs/qnx-runs/secure-shock-v2.txt)) |
| Same, tension pneumothorax | pneumothorax at 10:00, needle decompression 30 s after the alarm | The saturation alarm fires 86 s after the pneumothorax; decompressed 30 s later, the alarm clears 34 s after that. Survives, hypotensive 4% (nadir 57.7). v2 is live from the update run on ([log](docs/qnx-runs/secure-pneumothorax.txt)) |
| Same, dashboard flooded | 12 clients fetching the full history from 15:00 for 5 minutes | Never hypotensive (nadir 69.7), guardian lag ≤ 1 frame, and the primary never misses a deadline: the HTTP server drops to priority 6 when its budget is spent ([log](docs/qnx-runs/secure-http-flood.txt)) |
| Same, sensor faults | a-line drift +25 at 10:00, a-line artifact at 21:40 | Never hypotensive (nadir 66.4): the artifact is rejected, the lasting drift is distrusted after 13 frames and the guardian doses from the cuff until the a-line agrees again ([log](docs/qnx-runs/secure-sensor-faults.txt)) |
| ICU mode, two beds | bed 2: rogue-neighbor, flood, escalate, cpu-hog; bed 1: none | Bed 2's compromised AI is refused all four opens of bed 1's devices (`EPERM`); its flood, escalation and CPU hog are killed by bed 2's watchdog and bed 2 survives (1% hypotension). **Bed 1 never notices: never hypotensive, nadir 69.3, guardian lag ≤ 1 frame** ([bed 1](docs/qnx-runs/icu-bed1.txt), [bed 2](docs/qnx-runs/icu-bed2.txt)) |

Reaction table of the all-faults row (cycles: simulated control cycles from the fault taking effect; wall: host clock, polled every 50 ms):
```
fault           reaction                 cycles  wall s  budget
crash           fallback engaged              2    0.60  <= 4 cycles ok
hang            fallback engaged              3    0.80  <= 4 cycles ok
hang            watchdog                      6    1.40  <= 8 cycles ok
nan             fallback engaged              2    0.60  <= 4 cycles ok
guardian-crash  guardian restarted            6    1.40  <= 2.0 s ok
rogue           refused                       2    0.60  <= 3 cycles ok
pump-hang       pump answering again          7    1.34  <= 2.0 s ok
rogue-signal    refused                       2    0.60  <= 3 cycles ok
guardian-hang   guardian restarted           14    3.00  <= 3.5 s ok
flood           fallback engaged              -       -  fallback was already in charge
flood           watchdog                      7    1.60  <= 8 cycles ok
escalate        fallback engaged              4    0.00  <= 4 cycles ok
escalate        watchdog                      7    1.60  <= 8 cycles ok
stuck-high      fallback engaged             83   16.80  none: plausibility acts once MAP > 80 ok
anesthesia      pressor                      19    4.00  - ok
pressor-runaway pressor capped                2    0.60  - ok
cpu-hog         fallback engaged              3    0.80  <= 4 cycles ok
cpu-hog         watchdog                      6    1.40  <= 8 cycles ok
(escalate's 0.00 s: the runaway delays the dashboard, which first shows the reaction frame together with the fault frame)
```
OS-side evidence from the same session: black box chain verification, slog2 lines, the HTTP thread's scheduling policy, the SLM log, a dumper core of the crashed guardian, pf counters and a tracelogger capture on the secured image ([`docs/qnx-runs/qnx-os-evidence.txt`](docs/qnx-runs/qnx-os-evidence.txt)).

Times are simulated seconds unless marked as wall time. QEMU gives no real-time guarantees, so no latency figures are claimed beyond the host-clock reaction times above, which are bounded by the 5x frame period.

### Known gaps
- **Fixed volume cap.** The guardian's 4 L cap does not scale with the patient: in the cohort a large patient (Hassan) needs more and sits just under MAP 65 once the cap holds the pump at 0.
- **No signed system partition.** The QNX image tool's QTD (signed system partition) with pathtrust did not boot here: the image tool's own mount script fails to mount the file system inside the QTD container ("Invalid argument"), with and without the policy. So the binaries run from `/data` and are not signature-checked; model files are.
- **No `secpolmonitor`.** It is refused on the secured image ("failed to attach to /dev/name/local/_tracelog"); refusals come from the application's own reports plus the kernel-side evidence. `tracelogger` itself works there.
- **The guardian is watched by itself.** `server-monitor` watches the pump only. For the guardian it would have to query the timed-out client's threads, and the policy forbids introspecting the unprivileged controllers, so the guardian watches itself.
- **Model update timing.** A model update is evaluated in a stable phase. During a shock the right dose is uncertain and the candidate is only checked, not compared, so it cannot be promoted there.
- **Faults hit at fixed times.** The cohort randomizes times, but only on the host harness.

### Build and run on QNX
Tested on Ubuntu 24.04 with QNX SDP 8.0.0 (QNX Everywhere license), target x86_64 in QEMU 8.2 with KVM, toolchain `q++ -Vgcc_ntox86_64_cxx` (GCC 12.2). No root is needed: QEMU uses user-mode networking, with ssh on `localhost:2222` and the dashboard on `localhost:8080`.

**Quick path, about 10 minutes, simplified patient (no Pulse):**
```sh
source ~/qnx800/qnxsdp-env.sh
scripts/build-qnx.sh                                   # QNX binaries into build-qnx/
ssh-keygen -q -t ed25519 -N '' -f vm-key               # key for root ssh into the VM
scripts/build-image.sh vm vm-key.pub                   # mkqnximage QEMU image (+ sshd-auth fix, slm, 400 MB /data)
scripts/run-qemu.sh vm &                               # serial log in vm/output/serial.log
scripts/deploy-qnx.sh vm-key                           # copies everything, starts it under SLM
xdg-open http://localhost:8080                         # dashboard served by vl-monitor on QNX
```

**With the security policy enforced (and the packet filter):**
```sh
EXTRA_OPTS="--secpol=secure --policy=$PWD/policy/vitalloop.pol" scripts/build-image.sh vm-secure vm-key.pub
CPUS=1 scripts/run-qemu.sh vm-secure &                 # one vCPU, as in the results
VL_PF=1 SLM_CONFIG=vitalloop-secpol.slm.xml scripts/deploy-qnx.sh vm-key pulse-build/install/bin
scripts/qnx-evidence.sh vm-key                         # every secured run above, into docs/qnx-runs/ (about 1.5 h)
```
The policy was generated on SDP 8.0.0 build 141. With a different SDP patch level, regenerate it with `--secpol=open` and `secpolgenerate` (see the header of `policy/vitalloop.pol`).

**ICU mode (two beds):** run `scripts/icu-config.py`, build an image with `--policy=$PWD/policy/vitalloop-icu.pol`, then:
```sh
BED2_PORT=8082 CPUS=2 MEM=2G scripts/run-qemu.sh vm-icu &
SLM_CONFIG=vitalloop-icu-secpol.slm.xml scripts/deploy-qnx.sh ...
```
Open `http://localhost:8080/station.html`.

**With Pulse (the results above).** Either unpack the prebuilt tarball made by `scripts/package-release.sh` in the repo root (it fills `build-qnx/` and `pulse-data/`) and run `scripts/deploy-qnx.sh vm-key pulse-data`, or build Pulse yourself (about an hour, 6 GB RAM):
```sh
git clone https://gitlab.kitware.com/physiology/engine.git pulse && git -C pulse checkout 5e29e5b
python3 -m venv pulse-venv && pulse-venv/bin/pip install -r pulse/requirements.txt "cmake>=3.31"
mkdir pulse-build && cd pulse-build                     # native build: generates the data files and patient states
VIRTUAL_ENV=$PWD/../pulse-venv PATH=$PWD/../pulse-venv/bin:$PATH ../pulse-venv/bin/cmake -DCMAKE_BUILD_TYPE=Release \
  -DPython3_FIND_VIRTUALENV=ONLY -DPython3_EXECUTABLE=$PWD/../pulse-venv/bin/python ../pulse
VIRTUAL_ENV=$PWD/../pulse-venv PATH=$PWD/../pulse-venv/bin:$PATH cmake --build . -j3 && cd ..
PATH=$PWD/pulse-venv/bin:$PATH scripts/build-pulse-qnx.sh pulse pulse-build pulse-build-qnx   # QNX cross-build
scripts/build-qnx.sh pulse-build-qnx/install           # adds vl-patient-pulse
cmake -S . -B build-pulse -DVITALLOOP_PULSE=ON -DCMAKE_PREFIX_PATH=$PWD/pulse-build/install && cmake --build build-pulse
scripts/make-shock-state.sh pulse-build/install/bin    # the "patient arrives in shock" state for late starts
scripts/deploy-qnx.sh vm-key pulse-build/install/bin
```

**Models:** `models/*.vlm` with ed25519 signatures. The signing key is not in the repository: sign your own with `scripts/sign-model.sh` and put its public half into `qnx/model_sig.hpp`. `tests/train_mlp.py` trains (`--vlm` writes a model file), and `tests/pulse_collect.cpp` collects data and runs the host evaluations.

**Reproducing a run by hand:** `python3 tests/qnx_fault_run.py http://localhost:8080 on 5 out.json`.
- It runs the 40-minute scenario at 5x (about 8 minutes) and injects all faults.
- `VL_FAULTS=crash,hang` limits the faults; `VL_SCHEDULE=700:cpu-hog,900:model=v2` sets your own schedule.
- `VL_LATE=900` starts with a patient in shock; `VL_DECOMPRESS_AFTER=30` decompresses 30 s after the saturation alarm; `VL_HTTP_FLOOD=900:300` floods the dashboard.
- The second argument `off` switches the guardian off. `VL_FLAT_PRIO=1 scripts/deploy-qnx.sh ...` deploys without the priority plan.
- Pulse runs at about 15x real time in QEMU on one vCPU, so keep the speed at 10 or below.

## Linux harness
The same controllers and guardian also run in one process on Linux (`sim/`), with the simplified patient model, for fast iteration and the fault-matrix test below. There is no OS isolation there, which is the point of the QNX build. With Pulse on the host, `tests/pulse_cohort.cpp` and `tests/cohort.py` run the virtual cohort, and `tests/pulse_collect.cpp` runs the evaluations in `docs/*-eval.txt`.

### Fault matrix (simplified model)
Each fault is injected at three moments (active bleeding, bleeding just controlled, recovery) and the worst outcome is shown. "Patient impact: none" means every outcome stays within a small margin of the fault-free run.

| Fault | Guardian | MAP in 65-80 | MAP nadir | MAP peak | Min SpO2 | Min Hb | Blood lost mL | Fluid mL | Patient impact |
|---|---|---|---|---|---|---|---|---|---|
| no treatment | - | 7% | 35 | 83 | 97 | 14.0 | 2041 | 0 | harmed |
| none | on | 99% | 68 | 83 | 98 | 9.6 | 2358 | 3218 | none |
| none | off | 99% | 68 | 83 | 98 | 9.6 | 2358 | 3218 | none |
| crash | on | 99% | 68 | 83 | 98 | 9.6 | 2358 | 3216 | none |
| crash | off | 99% | 68 | 83 | 98 | 9.6 | 2358 | 3217 | none |
| hang | on | 99% | 67 | 83 | 98 | 9.6 | 2358 | 3214 | none |
| hang | off | 99% | 68 | 83 | 98 | 9.6 | 2358 | 3215 | none |
| nan | on | 99% | 65 | 83 | 98 | 9.5 | 2358 | 3233 | none |
| nan | off | 75% | 47 | 83 | 98 | 9.5 | 2358 | 3208 | harmed |
| overdose | on | 99% | 65 | 83 | 98 | 9.5 | 2358 | 3233 | none |
| overdose | off | 98% | 67 | 83 | 98 | 9.3 | 2403 | 3287 | none |
| stuck-high | on | 92% | 68 | 83 | 98 | 9.2 | 2389 | 3266 | harmed |
| stuck-high | off | 71% | 68 | 90 | 98 | 8.4 | 2389 | 3422 | harmed |
| sensor-drift | on | 93% | 64 | 83 | 98 | 9.6 | 2358 | 3205 | harmed |
| sensor-drift | off | 75% | 47 | 83 | 98 | 9.6 | 2358 | 3194 | harmed |
| sensor-artifact | on | 99% | 68 | 83 | 98 | 9.6 | 2358 | 3219 | none |
| sensor-artifact | off | 99% | 68 | 83 | 98 | 9.6 | 2359 | 3219 | none |

Honest notes: crash and hang are harmless even without the guardian in this model, because the pump holds its last rate and the restart is quick. A 10× dose self-limits, because a feedback controller's output drops to zero once MAP reaches target. A stuck-high rate is within the pump's range, so the guardian can only call it implausible once MAP leaves the band: it bounds that harm (92% vs 71% in band, peak 83 vs 90) rather than hiding it. NaN and stuck-high are the faults that hurt the patient without the guardian. A sensor drift is wrong but plausible, so it is caught at the next cuff reading (at most a minute later): the guardian bounds that harm too.

## Build and run (Linux harness)
```sh
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build
ctest --test-dir build          # fault matrix with safety assertions (plus alarm and shadow-evaluation checks)
./build/vitalloop-sim 8080      # dashboard at http://localhost:8080
./build/vitalloop-sim --headless   # one JSON frame per control cycle
```

## Layout
- `core/vitalloop.hpp`: patient model, controllers (PI, neural MLP, fallback, pressor), guardian, pressor guard, sensor check, shadow evaluation. Plain C++17 with no OS calls.
- `core/pulse_patient.hpp`: Pulse Physiology Engine behind the patient interface (hemorrhage, fluids, drugs, pneumothorax).
- `qnx/`: the QNX processes, SLM configs, packet filter rules, model signature check. `policy/`: security policies (one bed, ICU).
- `scripts/`: QNX build, image, boot, deploy, evidence runs, ICU config, model signing.
- `models/`: signed model files. `data/`: training data and cohort results. `docs/`: evaluations, QNX runs, FDA mapping, diagram.
- `sim/`: single-process Linux harness and dashboard server. `web/`: dashboard (live, replay, twin, central station).
- `tests/`: fault matrix, Pulse tools (collect, cohort, tune), QNX scenario runner, trainer, black box verifier.

## License
Apache-2.0
