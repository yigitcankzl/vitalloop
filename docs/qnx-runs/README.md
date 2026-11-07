# Raw QNX runs
Output of `tests/qnx_fault_run.py` / `tests/twin_run.py` on QNX 8.0 x86_64 in QEMU, Pulse patient (whole blood), all on
the same build (the twin one commit earlier), one vCPU, 5x: event log + summary in `.txt`, every frame (as served to the dashboard) in `.json`.
The `infused` figure in the summary comes from the guardian, so it reads 0 when the guardian is off or switched off;
the fluid given is the sum of the `pump` field.

| Run | Image / setup | Faults |
|---|---|---|
| `secure-1cpu-all-faults` | `--secpol=secure --policy=policy/vitalloop.pol` (procnto -P39), `vitalloop-secpol.slm.xml` (primary uid 1001, fallback uid 1002), priority plan | all eight |
| `secure-sensor-faults` | same | sensor-drift at 600 s, sensor-artifact at 1300 s |
| `secure-kernel-evidence` | same: procnto arguments, controller process owners, thread priorities, refused introspection | - |
| `twin-cpu-hog` (`-L`, `-R`) | two images without the policy; left `VL_FLAT_PRIO=1`, right priority plan | cpu-hog at 900 s on both |
| `plain-all-faults` | no policy, everything root, priority plan | default schedule without rogue-signal and escalate |
| `plain-attacks` | same, full default schedule: the run is lost when the delivered `SIGKILL` restarts the stack | all eight |
| `plain-guard-off` | no policy, guardian off | nan at 900 s, stuck-high at 1300 s |
| `plain-no-treatment` | no policy, treatment off | none |
