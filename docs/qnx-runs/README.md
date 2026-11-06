# Raw QNX runs
Output of `tests/qnx_fault_run.py` on QNX 8.0 x86_64 in QEMU, Pulse patient, speed 10:
event log + summary in `.txt`, every frame (as served to the dashboard) in `.json`.

| Run | Image / setup | Faults |
|---|---|---|
| `secure-1cpu-all-faults` | 1 vCPU, `--secpol=secure --policy=policy/vitalloop.pol`, `vitalloop-secpol.slm.xml`, priority plan | all six (the README's headline run) |
| `secure-all-faults` | 2 vCPU, security policy, before the priority plan | crash, hang, nan, rogue, stuck-high |
| `plain-1cpu-flat-prio-cpu-hog` | 1 vCPU, no policy, `VL_FLAT_PRIO=1` (device processes at the default priority) | cpu-hog at 700 s |
| `plain-all-faults` | 2 vCPU, no policy, everything root (an earlier rogue build that only tried the pump) | crash, hang, nan, rogue, stuck-high |
| `plain-guard-off` | 2 vCPU, no policy, guardian switched off | crash, hang, nan, stuck-high (the patient dies first) |
| `plain-no-treatment` | 2 vCPU, treatment off | none |
