# VitalLoop

Test closed-loop medical device software against a virtual patient on the same RTOS that ships in the device, before any hardware exists.

> **Status:** development harness on Linux. The QNX 8.0 build (patient sensors and pump as resource managers, sandboxed controller, guardian process) is in progress. See [Roadmap](#roadmap).
>
> **Not a medical device.** The patient model and every threshold here are illustrative and not clinically validated.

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

## Roadmap
1. QNX 8.0 target (x86_64 QEMU): split into processes. Patient sensors and pump become resource managers (`/dev/vitals/*`, `/dev/pump0`), the guardian becomes `/dev/infusion0`, and they communicate with MsgSend/MsgReceive and pulses.
2. Pulse Physiology Engine on QNX replaces the simplified patient model.
3. secpol sandbox for the controller, plus SLM/HAM restart.

## License
Apache-2.0
