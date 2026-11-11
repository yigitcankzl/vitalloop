# Linux harness and fault matrix
The same controllers and guardian also run in one process on Linux (`sim/`), with the simplified patient model and the PI as the primary (the neural network runs in the QNX build and in the Pulse tools), for fast iteration and the fault-matrix test below. There is no OS isolation there, which is the point of the QNX build. With Pulse on the host, `tests/pulse_cohort.cpp` and `tests/cohort.py` run the virtual cohort, and `tests/pulse_collect.cpp` runs the evaluations in `docs/*-eval.txt`.

## Fault matrix (simplified model)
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
| air-in-line | on | 97% | 65 | 83 | 98 | 9.5 | 2358 | 3219 | harmed |
| air-in-line | off | 99% | 65 | 83 | 98 | 9.5 | 2358 | 3219 | none |
| occlusion | on | 99% | 65 | 83 | 98 | 9.5 | 2358 | 3219 | none |
| occlusion | off | 99% | 65 | 83 | 98 | 9.5 | 2358 | 3219 | none |

Honest notes: crash and hang are harmless even without the guardian in this model, because the pump holds its last rate and the restart is quick. A 10× dose self-limits, because a feedback controller's output drops to zero once MAP reaches target. A stuck-high rate is within the pump's range, so the guardian can only call it implausible once MAP leaves the band: it bounds that harm (92% vs 71% in band, peak 83 vs 90) rather than hiding it. NaN and stuck-high are the faults that hurt the patient without the guardian. A sensor drift is wrong but plausible, so it is caught at the next cuff reading (at most a minute later): the guardian bounds that harm too. Air in the line and an occlusion (60 s each, from the pump's own sensors,
`core/pump_line.hpp`) stop the flow whatever the software does, so they are not asserted as contained; the test asserts
the reactions instead: nothing delivered while the fault lasts, the alarm on the next cycle and only once, the volume
total equal to what reached the patient, the fluid held after air until the clinician's acknowledgement (scripted 10 s
after the line clears), then a ramp from 0, and no rate rise during an occlusion, which resumes by itself. That
acknowledgement is what makes air-in-line "harmed" with the guardian: the bleed at 400 s takes MAP to 64.5 (65.4
unguarded, where the pump simply restarts once the air is gone). The "off" rows still have the pump's own interlock.

## Build and run
```sh
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build
ctest --test-dir build          # fault matrix with safety assertions (plus alarm and shadow-evaluation checks)
./build/vitalloop-sim 8080      # dashboard at http://localhost:8080
./build/vitalloop-sim --headless   # one JSON frame per control cycle
```
