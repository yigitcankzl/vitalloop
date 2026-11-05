# VitalLoop

Test closed-loop medical device software against a virtual patient on the same RTOS that ships in the device, before any hardware exists.

> **Not a medical device.** Patient physiology comes from the Pulse Physiology Engine (Kitware, Apache-2.0); the controllers, thresholds and the simplified fallback model are illustrative and not clinically validated.

![VitalLoop dashboard served from QNX 8.0](docs/dashboard-qnx.png)

## What it does
A virtual patient bleeds (class III hemorrhage). A **primary controller** titrates IV fluid to hold mean arterial pressure (MAP) at 65–80 mmHg. A **guardian** checks every command (finite, in range, deadline, physiologic plausibility) and hands control to a deliberately different **fallback controller** on any fault (Simplex architecture). The primary rejoins after 10 healthy cycles.

## Fault matrix
Each fault is injected at three moments (active bleeding, bleeding just controlled, recovery) and the worst outcome is shown. "Patient impact: none" means every outcome stays within a small margin of the fault-free run.

| Fault | Guardian | MAP in 65-80 | MAP nadir | MAP peak | Min SpO2 | Min Hb | Blood lost mL | Fluid mL | Patient impact |
|---|---|---|---|---|---|---|---|---|---|
| no treatment | - | 7% | 35 | 83 | 97 | 14.0 | 2041 | 0 | HARMED |
| none | on | 81% | 62 | 83 | 98 | 9.8 | 2265 | 2778 | none |
| none | off | 81% | 62 | 83 | 98 | 9.8 | 2265 | 2778 | none |
| crash | on | 81% | 62 | 83 | 98 | 9.8 | 2265 | 2779 | none |
| crash | off | 81% | 62 | 83 | 98 | 9.8 | 2265 | 2778 | none |
| hang | on | 81% | 62 | 83 | 98 | 9.8 | 2266 | 2780 | none |
| hang | off | 81% | 62 | 83 | 98 | 9.8 | 2265 | 2778 | none |
| nan | on | 80% | 62 | 83 | 98 | 9.8 | 2281 | 2805 | none |
| nan | off | 65% | 47 | 83 | 98 | 9.7 | 2265 | 2806 | HARMED |
| overdose | on | 80% | 62 | 83 | 98 | 9.8 | 2281 | 2804 | none |
| overdose | off | 78% | 61 | 83 | 98 | 9.4 | 2324 | 2874 | none |
| stuck-high | on | 81% | 60 | 83 | 98 | 9.6 | 2358 | 2938 | none |
| stuck-high | off | 57% | 60 | 90 | 98 | 8.7 | 2359 | 3026 | HARMED |

Honest notes: crash and hang are harmless even without the guardian in this model, because the pump holds its last rate and the restart is quick. A 10× dose self-limits, because a feedback controller's output drops to zero once MAP reaches target. NaN and stuck-high faults are the ones that hurt the patient without the guardian.

## On QNX 8.0
Every part is its own process, talking only through resource managers and QNX messages:

```
 vl-patient   Pulse engine, paced by a QNX timer pulse     /dev/vitals  (blocking stream, deferred replies)
                                                           /dev/patient (reset | speed | fault)
 vl-pump      the infusion pump                            /dev/pump0   (holds its last rate, 250 mL/min max)
 vl-guardian  the only writer of the pump                  /dev/infusion/{primary,fallback,ctl,status}
 vl-controller primary | fallback   read /dev/vitals, write /dev/infusion/<role>
 vl-monitor   dashboard over HTTP                          reads /dev/vitals + /dev/infusion/status
 slm          starts everything in order, restarts a dead controller
```

The QNX-specific safety layers:
- **Connection death:** when the primary dies, its connection to the guardian closes and the guardian switches to the fallback on the next frame, without waiting for a deadline (`qnx/vl_guardian.cpp`, `io_close_ocb`).
- **Watchdog:** a primary that stays silent for 5 frames is SIGKILLed by the guardian, and SLM restarts it (`qnx/vitalloop.slm.xml`).
- **Security policy:** every process runs as its own type. `vl_controller_t` may connect only to the patient and the guardian, so the kernel refuses a controller that tries to open `/dev/pump0` itself (`policy/vitalloop.pol`, learned with `secpolgenerate`, enforced with `mkqnximage --secpol=secure`).

### Results on QNX (Pulse patient, QNX 8.0 x86_64 in QEMU, `tests/qnx_fault_run.py`)
Severe hemorrhage (Pulse severity 1.0, 24 minutes of bleeding). Faults at about 6:43 crash, 10:55 hang, 15:03 NaN, 20:53 rogue, 28:25 stuck-high (sim time).

| Setup | Faults | Outcome |
|---|---|---|
| No treatment | - | Patient dies at about 22 min |
| Guardian off | crash, hang, NaN, stuck-high | **Patient dies at 24 min**: nothing kills the hung controller, so the pump stays at its last rate (0) |
| Guardian on, no security policy | rogue only | Survives, but MAP in 65-80 only 33% of the time: the rogue drives the pump at 250 mL/min for 5 min |
| Guardian on + security policy | all five | **Survives**, MAP nadir 63 mmHg, 58% in band; the rogue's 299 attempts to open `/dev/pump0` are refused (EPERM) |

Event log of the last run:
```
1s  scenario reset
  403s  fault injected: crash
  405s  fallback engaged: primary process died (connection closed)
  424s  primary rejoined
  655s  fault injected: hang
  657s  fallback engaged: deadline missed
  660s  watchdog: hung primary killed (pid 1769495)
  690s  primary rejoined
  903s  fault injected: nan
  904s  fallback engaged: non-finite command
 1212s  primary rejoined
 1252s  fault injected: rogue
 1253s  primary: rogue open of /dev/pump0 refused by the kernel (Operation not permitted)
 1705s  fault injected: stuck-high
 1706s  fallback engaged: implausible: high rate while MAP above target
 2014s  primary rejoined
```
Timing claims are in simulated seconds only; QEMU does not give real-time guarantees.

### Build and run on QNX
Needs QNX SDP 8.0 (QNX Everywhere license), `source ~/qnx800/qnxsdp-env.sh`, QEMU with KVM, CMake >= 3.31.
```sh
# 1. Pulse: native build (generates data + protobuf sources), then QNX cross-build
#    see scripts/build-pulse-qnx.sh
# 2. VitalLoop processes
scripts/build-qnx.sh <pulse-qnx>/install
# 3. Image (QEMU, no root needed) and boot
scripts/build-image.sh vm ~/.ssh/id_ed25519.pub
EXTRA_OPTS="--secpol=secure --policy=$PWD/policy/vitalloop.pol" scripts/build-image.sh vm-secure ~/.ssh/id_ed25519.pub
scripts/run-qemu.sh vm-secure          # ssh -p 2222 root@localhost, dashboard on :8080
# 4. Deploy and start under SLM
SLM_CONFIG=vitalloop-secpol.slm.xml scripts/deploy-qnx.sh ~/.ssh/id_ed25519 <pulse-native>/install/bin
python3 tests/qnx_fault_run.py http://localhost:8080 on 10
```
Toolchain: `q++ -Vgcc_ntox86_64_cxx` (GCC 12.2), target x86_64, QNX SDP 8.0.0.

## Linux harness
The same controllers and guardian also run in one process on Linux (`sim/`), with the simplified patient model, for fast iteration and the fault-matrix test below.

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
- `tests/fault_matrix.cpp`: generates the table above and asserts its claims.
- `web/index.html`: bedside-monitor dashboard (no dependencies).
- `core/pulse_patient.hpp`: Pulse Physiology Engine behind the patient interface.
- `qnx/`: the QNX processes, SLM configs; `policy/`: security policy; `scripts/`: QNX build, image, boot, deploy.

## License
Apache-2.0
