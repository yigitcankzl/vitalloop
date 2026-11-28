# VitalLoop: QNX 8.0 technologies, with evidence
Recorded on QNX 8.0 x86_64 in QEMU; files in [`docs/qnx-runs/`](../qnx-runs/).

| QNX technology | What it does here | Evidence |
|---|---|---|
| Resource managers, deferred replies, pulses | one process per component; `SIGEV_PULSE` timers pace them | `qnx/common.hpp`; every run |
| `secpol` types and uids | a type per process and channel; the AI gets `EPERM` | `secure-kernel-evidence.txt`, `secure-rogue-signal.txt` |
| secpolmonitor | logs the kernel's refusals (`lacks ability SIGNAL(9)`) | `secpolmonitor.txt` |
| `procnto -P39`, SCHED_FIFO plan, priority inheritance | AI capped at 38; floods served at the attacker's priority | `secure-escalate.txt`, `secure-flood.txt`, `twin-cpu-hog.txt` |
| SCHED_SPORADIC | dashboard: 10 ms per 50 ms | `qnx-os-evidence.txt`, `secure-http-flood.txt` |
| Process CPU clocks (`clock_getcpuclockid`) | per-AI CPU budget | code only (`secure-spin-busy` does not show the kill) |
| Runmask (`VL_CPU`) | bench and device on separate CPUs | `qnx/common.hpp`, `qnx/vitalloop-or-secpol.slm.xml` |
| SLM, shared memory | guardian restarted, state restored | `secure-guardian-restarts.txt` |
| Sealed shared memory, per-reader handles | read-only dashboard view (`SHMCTL_SEAL`, `shm_create_handle`) | `qnx/vl_guardian.cpp` `open_view` |
| PLMS | restarts on missed heartbeats | `plms-guardian-secure.txt` |
| server-monitor, `TimerTimeout` | hung pump killed and restarted | `qnx-os-evidence.txt`, `secure-1cpu-all-faults.txt` |
| slog2, dumper | a hash-chained black box; crash cores | `qnx-os-evidence.txt` |
| tracelogger | guardian dispatched 22 times while a runaway spins | `trace-cpu-hog-plan.txt` |
| io-sock `pf` | default-deny inbound | `qnx/pf.conf`, `qnx-os-evidence.txt` |
| QTD, pathtrust | stack runs from an ed448-signed container | `qtd-signed-binaries.txt` |
| fsencrypt | encrypted black-box archive | `vault-fsencrypt.txt` |

## Checked, not used
- **Adaptive partitioning:** discontinued in 8.0, with no replacement named ([notice](https://www.qnx.com/developers/docs/relnotes8.0/com.qnx.doc.discontinuation_notice/topic/general.html)).
- **HAM:** deprecated; QPLMS is the replacement, and we already use PLMS. **PPS:** discontinued (same notice).
- **Hypervisor:** no Hypervisor Core package installed; release notes list Intel Raptor Lake for x86-64, not QEMU ([support](https://support.qnx.com/developers/docs/relnotes8.0/com.qnx.doc.release_notes/topic/hypervisor8.0_rn.html)).
- **Secure boot:** needs a hardware root of trust ([doc](https://qnx.com/developers/docs/8.0/com.qnx.doc.security.system/topic/manual/secure_boot.html)).
- **TPM and QFIM measurement:** `mkqnximage --tcg` needs `libtcti_ibmswtpm2.so.1`, and `--qfim` needs `qfimd`. Neither is installed here.
- **QNX OS for Safety:** not available under our license. It is certified to IEC 62304 Class C ([product page](https://qnx.software/en/software/products-and-solutions/qnx-os-and-os-for-safety)), which is the class our guardian is in.

## Top 3 additions, ranked by judge value per hour
**1. QNX's integrator security checklist, item by item (1 hour, no code).** Already true, never claimed: the image boots `procnto -mr -d 0777 -u 0777` (`../qnx-vm-secure/output/build/ifs.build`); binaries are PIE, full RELRO, stack-protected.
- `scripts/qnx-evidence.sh` records into `docs/qnx-runs/hardening.txt`: the procnto line, `readelf -hld` per binary, guardian mappings across two restarts (ASLR), `umask`, mount options, no qconn.
- Map each of the [14 items](https://qnx.com/developers/docs/8.0/com.qnx.doc.security.system/topic/manual/integrator_checklist.html) to its evidence, and admit the gaps (the guardian runs as root).

**2. Kernel traces: flat vs plan, and secpol refusals in the trace (half a day).** The only trace so far is of the plan image.
- Trace the twin's flat image; count the guardian's dispatches against the plan's 22.
- Trace `rogue-signal` on the secured image with [`tracelogger -a`](https://qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.utilities/topic/t/tracelogger.html) (Security class events). Check first that `traceprinter` decodes them.
- Extend the trace block of `scripts/qnx-evidence.sh`; record `trace-cpu-hog-flat.txt`, `trace-rogue-signal-secure.txt`.

**3. A revocable, physically backed view for the dashboard (half a day to a day).**
- In `qnx/vl_guardian.cpp` `open_view`/`view_for`, add `SHMCTL_PHYS | SHMCTL_REVOCABLE`, and create handles with `SHM_CREATE_HANDLE_OPT_NOFD`.
- Call `shm_revoke(view_fd, pid)` when a reader closes, and on a console command `view revoke`.
- `qnx/vl_monitor.cpp` should map the view with `mmap_handle` and fall back to the status channel when that fails.
- Evidence: a run where the guardian cuts the network-facing process out of its memory and the monitor degrades ([pattern](https://qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.prog/topic/shared_memory_secure.html), [`shm_ctl`](https://qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/s/shm_ctl.html)). The docs do not say what happens to a mapping that already exists, so record what you see.
