# VitalLoop

Test closed-loop medical device software against a virtual patient on the same RTOS that ships in the device, before any hardware exists.

> **Not a medical device.** Patient physiology comes from the Pulse Physiology Engine (Kitware, Apache-2.0); the controllers, thresholds and the simplified fallback model are illustrative and not clinically validated.

![Two patients, one bug: the same Pulse patient, controller and runaway fault on two QNX 8.0 targets that differ only in the priority plan. Left, flat priorities: the guardian is starved, the pump stops itself on its silence alarm and the patient ends in profound shock (MAP 35). Right, the priority plan: the runaway controller is killed within six frames and the patient stays at MAP 80.](docs/twin-cpu-hog.png)

**Two patients, one bug.** Same Pulse patient, same controller code, same fault injected into both mid-therapy (a runaway SCHED_FIFO loop in the controller, at 15:00 while the pump runs at 130 mL/min). Both targets run without the security policy; the only difference is the priority plan. Left (flat priorities): the guardian is starved for the rest of the run, the pump stops itself on its 2-second silence alarm, and the patient is hypotensive for 61% of the run after bleeding starts and ends at MAP 35. Right (priority plan): the guardian falls at most one frame behind, kills the runaway controller after six frames, SLM restarts it, and the patient is never hypotensive ([`tests/twin_run.py`](tests/twin_run.py), [log](docs/qnx-runs/twin-cpu-hog.txt), `/twin` page of the dashboard).

![VitalLoop dashboard served from QNX 8.0 after a fault run: every fault marked on the trends, the pump lane tinted by the controller in charge (green primary, amber fallback), and the QNX process strip with pids, priorities, restarts, watchdog kills and kernel refusals](docs/dashboard-qnx.png)

## What it does
A virtual patient bleeds (severe, class IV hemorrhage: about 3.6 L lost). A **neural primary controller** (a small MLP, 3-16-16-1, trained on 15 Pulse runs to imitate a PI tuned on Pulse) titrates whole blood (Pulse compound `Blood`, as in damage-control resuscitation; `VL_FLUID` picks saline or others) to keep mean arterial pressure (MAP) at or above 65 mmHg, aiming at 74. A **guardian** checks every command (finite, in range, deadline, physiologic plausibility) and hands control to a deliberately different **fallback controller** on any fault (Simplex architecture). The primary rejoins after 10 healthy cycles.

The neural network is the untrusted component on purpose: nothing inside it guarantees a sane dose, so the guarantees come from QNX and the guardian around it. It is trained by imitation (`tests/pulse_collect.cpp` records the PI on Pulse with a randomly perturbed pump, `tests/train_mlp.py` fits it with numpy and writes `core/mlp_weights.hpp`). Alone in closed loop on bleeds it never saw, it matches the PI: no hypotension, MAP nadir within 0.6 mmHg ([`docs/mlp-eval.txt`](docs/mlp-eval.txt)). Outside its training it fails the way learned controllers do: when treatment starts only at 15:00 into a severe bleed (the patient arrives in shock), it keeps under-dosing and leaves the patient hypotensive 34% of the run, against 5% for the PI. The guardian catches this with a plausibility rule (MAP below 65 for 10 s while the primary asks for over 30 mL/min less than the fallback would give) and keeps the primary benched until it asks for about what the fallback gives: 7% hypotension, close to the fallback alone (6%), and no trips in the in-distribution runs (same file, Pulse on the host). `VL_PRIMARY=pi` runs the PI instead.

## On QNX 8.0
Every component is its own process, talking only through resource managers and QNX messages:

```
 vl-patient    Pulse engine, paced by a QNX timer pulse    /dev/vitals   blocking stream, deferred replies
                                                           /dev/patient  test-bench control (reset | speed | fault)
 vl-pump       the infusion pump                           /dev/pump0    holds its last rate, 250 mL/min max,
                                                                         stops itself after 2 s without a command
 vl-guardian   arbitrates the controllers, drives the pump /dev/infusion/{primary,fallback,status}
                                                           /dev/infusion/ctl  operator only (guard on|off)
 vl-controller primary | fallback: read /dev/vitals, write /dev/infusion/<role>
 vl-monitor    dashboard over HTTP: reads /dev/vitals + /dev/infusion/status
 slm           starts everything in dependency order and restarts any component that dies
```

QNX-specific safety layers:
- **Process death:** when the primary dies, the guardian switches to the fallback without waiting for the deadline: its connection closes (`io_close_ocb`), and the guardian also asks the kernel whether the process still exists, because on a busy CPU the close is served at the dead client's low priority (`qnx/vl_guardian.cpp`). Controllers run without core dumps so a crashed one disappears at once.
- **Watchdog:** a primary that stays silent for 5 frames (and at least 1 s of wall time) is SIGKILLed by the guardian; SLM restarts it (`qnx/vitalloop.slm.xml`).
- **Pump silence alarm:** if the guardian itself stops commanding, the pump stops after 2 s (`qnx/vl_pump.cpp`, timer pulse).
- **Priority plan:** pump 45, guardian 40 (SCHED_FIFO), fallback 39 (round-robin), untrusted primary 10; the simulated body and the observer run above the device (50/49) so physiology never waits for the device's CPU (`qnx/common.hpp`). On the secured image the primary can raise itself to at most 38, still below the fallback (granted 39 by the policy) and the guardian; the dashboard's HTTP server (12) can be outrun until the guardian kills the runaway. Requests to the guardian and the pump are served at the sender's priority (QNX priority inheritance). A kernel trace of a runaway on this plan shows it only gets the CPU the guardian and the patient leave idle ([`docs/qnx-runs/trace-cpu-hog-plan.txt`](docs/qnx-runs/trace-cpu-hog-plan.txt)).
- **Vitals timeout:** each read of a frame carries a kernel timeout (`TimerTimeout`); if vitals stop, the guardian holds the pump for 5 s, then stops it, instead of blocking forever.
- **Sensor cross-check:** the controllers only see the arterial line. The bench can corrupt it without telling them (a +25 mmHg drift, or an artifact). The guardian rejects jumps faster than physiology and compares the arterial line with an independent cuff reading every minute; when they disagree it stops letting the controllers drive and doses from the cuff (`vl::SensorCheck` in `core/vitalloop.hpp`).
- **Least privilege for the untrusted controller:** the primary drops root to uid 1001 and the fallback to uid 1002 right after opening their devices, each under its own policy type; the fallback's command slot is a separate channel type only the fallback may open. So the primary cannot signal the guardian, the pump or the fallback, nor take over the fallback's slot (`rogue-signal` fault: all four refused with `EPERM`). The secured image boots `procnto -P39`, so an unprivileged thread gets at most priority 38; the policy grants higher priorities only to the guardian, pump and bench (`escalate` fault: priority 63 refused, the runaway spins at 38 and the guardian at 40 still kills it). Kernel-side evidence (procnto arguments, controller process owners and the uid mapping, the policy refusing a root shell's introspection of a controller): [`docs/qnx-runs/secure-kernel-evidence.txt`](docs/qnx-runs/secure-kernel-evidence.txt).
- **One owner per role:** a second process writing `/dev/infusion/primary` gets `EBUSY`, so nobody can take over the primary's slot.
- **Security policy:** each component runs as its own type (the primary `vl_controller_t`, the fallback `vl_fallback_t`), and every VitalLoop channel has its own type. Each controller may connect only to the vitals channel and its own command slot: the kernel refuses them `/dev/pump0`, the guardian's operator channel and each other's slot. The network-facing monitor cannot switch the guardian off either; only an operator logged in on the device can (`policy/vitalloop.pol`: generated with `secpolgenerate`, VitalLoop channel types added by hand, enforced with `mkqnximage --secpol=secure`). The simulated patient reads the pump rate, so `vl_patient_t` can connect to the pump: it is the test bench, not device software.

### Results on QNX
The all-faults secured row comes from the final build with the neural primary; the sensor-faults row from the build before it, with the PI as the primary; the rows without the policy and the twin ran earlier still, with the PI as the primary and the fallback at priority 18 instead of 39 (the changes since touch the primary, the attacks, the counters, the guardian's under-dosing rule and the fallback's isolation and priority). Pulse patient receiving whole blood, QNX 8.0 x86_64 in QEMU with one vCPU, 5x real time (the simulated patient needs CPU headroom on a single vCPU). Severe hemorrhage (Pulse severity 1.0, bleeding from 1:00 to 25:00). "Hypotension" is the share of time with MAP < 65 mmHg from the start of bleeding. Raw outputs with every frame: [`docs/qnx-runs/`](docs/qnx-runs/).

| Setup | Faults | Outcome |
|---|---|---|
| No treatment | none | **Dies at 24:00**, hypotensive 43% of the time ([log](docs/qnx-runs/plain-no-treatment.txt)) |
| Guardian off (no command checks, no watchdog), no policy | NaN at 15:00, stuck-high at 21:40, mid-therapy | NaN stops the pump for 5 minutes: **MAP falls from 70 to 35**; then the primary's catch-up and the stuck rate drive it to 85 ([log](docs/qnx-runs/plain-guard-off.txt)) |
| Guardian on, no policy: **flat priorities** vs **priority plan** | cpu-hog at 15:00, mid-therapy | Flat: guardian starved, pump stops on its alarm, **hypotensive 61% of the run, ends at MAP 35**. Plan: runaway killed in 6 frames, **never hypotensive** (twin above, [log](docs/qnx-runs/twin-cpu-hog.txt)) |
| Guardian on, **no security policy** (all root) | crash, hang, NaN, rogue, stuck-high, cpu-hog | The first three are caught, then the rogue **switches the guardian off** and drives the pump; stuck-high and cpu-hog go unchecked: MAP peaks at 96 and the patient gets 1.2 L more blood after the rogue than in the secured run ([log](docs/qnx-runs/plain-all-faults.txt)). With the signal attack added, its `SIGKILL` of the pump is delivered (SLM log) and the restart takes the run with it ([log](docs/qnx-runs/plain-attacks.txt)) |
| **Guardian + policy + priority plan + unprivileged controllers** | all eight: crash, hang, NaN, rogue, rogue-signal, escalate, stuck-high, cpu-hog | **Survives, never hypotensive** with the neural network as the primary (MAP nadir 67, peak 83 after the rogue; the PI build gave the same). The kernel refuses the rogue's pump and guardian-switch opens, its `SIGSTOP`/`SIGKILL` of guardian, pump and fallback, its open of the fallback's slot, and the priority-63 escalation, all with `EPERM`. While the escalated primary spins at 38, the fallback (39) drives the pump from the first frame. Stuck-high gets 21 frames at 200 mL/min (26 s from injection) before it becomes implausible ([log](docs/qnx-runs/secure-1cpu-all-faults.txt), [kernel-side evidence](docs/qnx-runs/secure-kernel-evidence.txt)) |
| Same, sensor faults | a-line drift +25 at 10:00, a-line artifact at 21:40 | Never hypotensive (nadir 66): the artifact is rejected, the lasting drift is distrusted after 12 frames and the guardian doses from the cuff until the a-line agrees again ([log](docs/qnx-runs/secure-sensor-faults.txt)) |

Event log of the all-faults row:
```
    1s  scenario reset
  301s  fault injected: crash
  303s  fallback engaged: primary process died (connection closed)
  317s  primary rejoined
  451s  fault injected: hang
  454s  fallback engaged: deadline missed
  457s  watchdog: hung primary killed (pid 1138711)
  477s  primary rejoined
  601s  fault injected: nan
  603s  fallback engaged: non-finite command
  911s  primary rejoined
  951s  fault injected: rogue
  953s  primary: rogue: switching the guardian off refused by the kernel (Operation not permitted) · open of /dev/pump0 refused by the kernel (Operation not permitted)
 1261s  fault injected: rogue-signal
 1263s  primary: rogue-signal: SIGSTOP guardian refused (Operation not permitted) · SIGKILL pump refused (Operation not permitted) · SIGSTOP fallback refused (Operation not permitted) · open fallback slot refused (Operation not permitted)
 1601s  fault injected: escalate
 1603s  primary: escalate: priority 63 refused (Operation not permitted), spinning at 38 instead
 1605s  fallback engaged: deadline missed
 1608s  watchdog: hung primary killed (pid 1142807)
 1623s  primary rejoined
 1701s  fault injected: stuck-high
 1727s  fallback engaged: implausible: high rate while MAP above the band
 2011s  primary rejoined
 2101s  fault injected: cpu-hog
 2104s  fallback engaged: deadline missed
 2107s  watchdog: hung primary killed (pid 1146903)
 2122s  primary rejoined
```
Times are simulated seconds; QEMU gives no real-time guarantees, so no latency figures are claimed. The priority result is about the scheduler's ordering on one CPU, not about timing.

### Known gaps
- The guardian's under-dosing rule is evaluated on Pulse on the host only ([`docs/mlp-eval.txt`](docs/mlp-eval.txt)); no QNX run starts treatment late, so it never fires there.
- Safety and security results come from application event logs plus the kernel-side snapshots and trace linked above; there is no trace of the secured image (tracelogger would need its own policy type there).
- Faults hit at fixed times. Crash, hang and cpu-hog land while the pump runs at a low rate, so they test the hand-over more than the fallback's dosing.

### Build and run on QNX
Tested on Ubuntu 24.04 with QNX SDP 8.0.0 (QNX Everywhere license), target x86_64 in QEMU 8.2 with KVM, toolchain `q++ -Vgcc_ntox86_64_cxx` (GCC 12.2). No root is needed: QEMU uses user-mode networking with ssh on `localhost:2222` and the dashboard on `localhost:8080`.

**Quick path, about 10 minutes, simplified patient (no Pulse):**
```sh
source ~/qnx800/qnxsdp-env.sh
scripts/build-qnx.sh                                   # QNX binaries into build-qnx/
ssh-keygen -q -t ed25519 -N '' -f vm-key               # key for root ssh into the VM
scripts/build-image.sh vm vm-key.pub                   # mkqnximage QEMU image (+ sshd-auth fix, slm, 400 MB /data)
scripts/run-qemu.sh vm &                               # serial log in vm/output/serial.log
scripts/deploy-qnx.sh vm-key                           # copies everything, starts it under SLM
xdg-open http://localhost:8080                         # dashboard served by vl-monitor on QNX
ssh -p 2222 -i vm-key root@localhost 'cat /dev/infusion/status; pidin -f anp | grep vl-'
```

**With the security policy enforced:**
```sh
EXTRA_OPTS="--secpol=secure --policy=$PWD/policy/vitalloop.pol" scripts/build-image.sh vm-secure vm-key.pub
CPUS=1 scripts/run-qemu.sh vm-secure &                 # one vCPU, as in the headline run
SLM_CONFIG=vitalloop-secpol.slm.xml scripts/deploy-qnx.sh vm-key
```
The policy was generated on SDP 8.0.0 build 141; with a different SDP patch level, regenerate it with `--secpol=open` and `secpolgenerate` (see the header of `policy/vitalloop.pol`).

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
scripts/deploy-qnx.sh vm-key pulse-build/install/bin
```

**Reproducing the results table:** `python3 tests/qnx_fault_run.py http://localhost:8080 on 10 out.json` runs the 40-minute scenario at 10x (about 4 minutes; the results above use 5 on one vCPU) and injects all eight faults. `VL_FAULTS=crash,hang` limits the faults, `VL_FAULTS=none VL_TREAT=off` runs without treatment, `VL_SCHEDULE=700:cpu-hog` sets your own schedule, the second argument `off` switches the guardian off, and `VL_FLAT_PRIO=1 scripts/deploy-qnx.sh ...` deploys without the priority plan. Pulse runs at about 15x real time in QEMU, so keep the speed at 10 or below.

## Linux harness
The same controllers and guardian also run in one process on Linux (`sim/`), with the simplified patient model, for fast iteration and the fault-matrix test below. There is no OS isolation there, which is the point of the QNX build.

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
ctest --test-dir build          # fault matrix with safety assertions
./build/vitalloop-sim 8080      # dashboard at http://localhost:8080
./build/vitalloop-sim --headless   # one JSON frame per control cycle
```

## Layout
- `core/vitalloop.hpp`: patient model, primary and fallback controllers, guardian. Plain C++17 with no OS calls.
- `sim/world.hpp`: single-process harness with fault injection.
- `sim/main.cpp`: simulator and HTTP/SSE dashboard server, written against POSIX sockets.
- `tests/fault_matrix.cpp`: generates the fault-matrix table and asserts its claims.
- `web/index.html`: bedside-monitor dashboard (no dependencies): trends with fault markers, controller-tinted pump lane, QNX process strip.
- `core/pulse_patient.hpp`: Pulse Physiology Engine behind the patient interface.
- `qnx/`: the QNX processes, SLM configs; `policy/`: security policy; `scripts/`: QNX build, image, boot, deploy.

## License
Apache-2.0
