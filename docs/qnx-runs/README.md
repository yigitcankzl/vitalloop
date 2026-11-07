# Raw QNX runs
Output of `tests/qnx_fault_run.py` / `tests/twin_run.py` on QNX 8.0 x86_64 in QEMU, Pulse patient (whole blood):
event log + summary in `.txt`, every frame (as served to the dashboard) in `.json`. One vCPU and 5x unless noted.

| Run | Image / setup | Faults |
|---|---|---|
| `secure-1cpu-all-faults` | `--secpol=secure --policy=policy/vitalloop.pol` (procnto -P39), `vitalloop-secpol.slm.xml` (controllers drop to uid 1001), priority plan | all eight |
| `secure-sensor-faults` | same | sensor-drift at 600 s, sensor-artifact at 1300 s |
| `twin-cpu-hog` (`-L`, `-R`) | two images without the policy; left `VL_FLAT_PRIO=1`, right priority plan | cpu-hog at 900 s on both |
| `plain-all-faults` | 2 vCPU, 10x, no policy, everything root (earlier build) | crash, hang, nan, rogue, stuck-high |
| `plain-guard-off` | 2 vCPU, 10x, no policy, guardian switched off (earlier build) | crash, hang, nan, stuck-high (the patient dies first) |
| `plain-no-treatment` | 2 vCPU, 10x, treatment off (earlier build) | none |
