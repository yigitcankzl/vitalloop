# VitalLoop on QNX 8.0: processes and safety layers
Every component is its own process, talking only through resource managers and QNX messages. Priorities from
`qnx/common.hpp` (RR: round-robin); uids on the secured image (`VL_UID` in `qnx/vitalloop-secpol.slm.xml`; the image
without the policy runs everything as root); dumper from `scripts/build-image.sh`:

```
 process        role                                         channels                                   prio      uid
 vl-patient     Pulse engine, paced by a QNX timer pulse     /dev/vitals   blocking stream, deferred    50 FIFO   root (bench)
                                                             /dev/patient  bench: reset | speed | late | fault | model
 vl-monitor     dashboard over HTTP: reads /dev/vitals +     -                                          49 reader, 1006
                /dev/infusion/status                                                                    HTTP 12->6 sporadic
 vl-pump        dual-channel infusion pump (fluid 250        /dev/pump0                                 45 FIFO   1007
                mL/min max + norepinephrine) and the bedside channels: after 2 s of silence fluid, pressor and PCA
                stop (fail-safe), the ventilator keeps its last settings (fail-operational)
 vl-guardian    arbitrates the controllers, drives the pump  /dev/infusion/{primary,fallback,shadow,    40 FIFO   root
                                                             vent,pca,status}
                                                             /dev/infusion/ctl  operator console (docs/ifu.md, Console commands)
 vl-controller  fallback: rule-based                         writes /dev/infusion/fallback              39 RR     1002
 vl-controller  primary: the learned controller (untrusted)  writes /dev/infusion/primary               10 RR     1001
 vl-controller  candidate: model under update, shadow only   writes /dev/infusion/shadow                10 RR     1003
 vl-bedctl      vent | pca: bedside controllers (untrusted)  writes /dev/infusion/vent | pca            10 RR     1004 | 1005
 dumper         post-mortem cores (image's post_start)       -                                          20        30
 server-monitor QNX's kernel-assisted watchdog: kills the pump if it ignores an unblock pulse (hung firmware)
 slm            starts everything in order and restarts any component that dies (slm -R 20/min)
```

QNX-specific safety layers:
- **Process death:** when the primary dies, the guardian switches to the fallback without waiting for the deadline.
  - It sees the connection close (`io_close_ocb`), and it also asks the kernel whether the process still exists, because on a busy CPU the close is served at the dead client's low priority (`qnx/vl_guardian.cpp`).
  - Controllers run without core dumps, so a crashed one disappears at once.
- **Watchdog:** a primary that stays silent for 5 frames (and at least 1 s of wall time) is SIGKILLed by the guardian, and SLM restarts it.
  - **CPU budget:** a primary that is not silent but uses more than half a CPU over a trailing 2 s window (its process CPU clock, `clock_getcpuclockid`, which needs the root-only `xprocess_query:1001-1011` of the policy) is SIGKILLed too ("watchdog: primary over its CPU budget (N%) killed"): threads spinning at 38 while one thread keeps sending valid commands would otherwise starve sshd, the console, io-sock, the disk driver and slogger (`spin-busy` fault, run `secure-spin-busy`; added after the recorded runs, not yet run on the target). The same budget holds for the arm, knee, anesthesia and insulin AIs (`CpuWatch`), not yet run on the target either.
  - Controllers set rlimits before dropping root: 8 threads, 256 MB address space and data, 32 files.
- **Priority plan:**
  - Pump 45, guardian 40 (SCHED_FIFO), fallback 39 (round-robin), untrusted primary 10. The guardian's own threads: the 1 kHz guards of the arm and the knee at 44, its watchdog at 39 (one below its judge loop); the 1 kHz device AIs run at 30 (round-robin). The simulated body and the observer run above the device (50/49), so physiology never waits for the device's CPU (`qnx/common.hpp`).
  - On the secured image (`procnto -P39`) the primary can raise itself to at most 38, below the fallback and the guardian.
  - Requests to the guardian are served at the sender's priority (QNX priority inheritance). So a message flood from the primary's threads at 38 is served at 38, below the guardian's arbitration and the fallback (`flood` fault). Fixed-priority channels would serve it at the guardian's own priority, so they are deliberately not used.
  - A kernel trace of a runaway on this plan shows it only gets the CPU the guardian and the patient leave idle ([`docs/qnx-runs/trace-cpu-hog-plan.txt`](qnx-runs/trace-cpu-hog-plan.txt)).
- **The dashboard is a bench interface.** Its `POST /cmd` (faults, resets, speed, the bedside scenario) is the test bench's channel, not a clinical one: it needs the bench token `scripts/deploy-qnx.sh` makes (`../vl-bench-token`, given to the monitor as `VL_BENCH_TOKEN` in its SLM config; header `X-Bench-Token`, or `bench=` for `web/app/index.html#/qnx`'s cross-origin no-cors requests). Without a token the channel is closed. It sends no CORS header, refuses `model=` (model updates: operator console only), and clamps speed to 20x. The packet filter passes port 8080 only from the QEMU host (10.0.2.2). The dashboard page asks for the token on the first refused button (or takes `#bench=TOKEN` in its address). Its history is kept in immutable 64-frame chunks, so the priority-49 frame reader only appends, and at most 4 `/history` replies are built at once (more get 503).
- **Network-facing budget:** the dashboard's HTTP server runs SCHED_SPORADIC: 10 ms of CPU per 50 ms at priority 12, then down to 6, below every device process. It is capped at 128 open files, and the packet filter (`qnx/pf.conf`, io-sock `pf`) drops all inbound traffic except ssh, the dashboard and DHCP replies. Twelve clients hammering the dashboard do not cost the primary a single deadline (`secure-http-flood`).
- **Kernel timeouts everywhere:** each read of a frame and each pump command carries a kernel timeout (`TimerTimeout`).
  - If vitals stop, the guardian holds the pump for 5 s, then stops it.
  - The insulin pump (`vl-t1d`) is read and commanded from a thread of its own, each call with a 100 ms timeout; the judge loop waits at most 150 ms for its state and, once the pump is known not to answer, not at all. A hung insulin pump therefore cannot stall the judge loop: that frame the insulin device is not judged and gets no new command (the pump gives its scheduled basal), except a zero rate while the guard suspends insulin; logged once, an alarm after 3 such frames in a row; a command write that times out is written again with the next frame unless a newer one replaced it (`ins_io_loop` in `qnx/vl_guardian.cpp`).
  - A hung pump (`pump-hang` fault) cannot stall arbitration: the timed-out command leaves an unblock pulse the pump never answers, QNX's `server-monitor` kills the pump, and SLM restarts it.
- **The guardian recovers itself:**
  - Its state (volume infused, active controller, live model, pressor dose, the other AIs' benches and lockouts, the operator's `guard` and `treat` switches and the bench's `arm guard` comparison switch) is mirrored to shared memory every frame.
  - When it crashes (`guardian-crash`), SLM restarts it and the volume cap and the rest survive.
  - When it deadlocks (`guardian-hang`), its own lock-free watchdog thread aborts it, which leads to the same restart. The watchdog runs one priority below the judge loop (`kPrioWatchdog` 39) and wakes every 0.25 s; it aborts once the loop has not progressed for 1.5 s, not counting the time the watchdog itself woke late. A loop that is only starved (higher-priority work, a paused or throttled host) holds the watchdog back too and is not aborted; a deadlocked one is aborted within 1.75 s on an idle CPU, at most 10 s under load (a ceiling of 10 s since the last beat, however late the watchdog woke; `vl::StallWatch` in `core/simplex.hpp`, checked in `core_checks`). The guardian-hang recordings predate this watchdog.
  - Meanwhile the pump holds its rate, and stops itself after 2 s of silence.
- **Black box:** every guardian event goes to a hash-chained log on disk, where each line carries the SHA-256 of the previous one (`tests/verify_blackbox.py` checks the chain), and to the QNX system log (`slog2info -b vl_guardian`).
- **Sensor cross-check:** the controllers only see the arterial line, and the bench can corrupt it without telling them. The guardian rejects jumps faster than physiology and compares the line with an independent cuff reading every minute. When they disagree, it doses from the cuff (`vl::SensorCheck`).
- **Least privilege:** the primary drops root to uid 1001, the fallback to 1002 and the candidate to 1003, each right after opening its devices and each under its own policy type.
  - So the primary cannot signal the guardian, the pump or the fallback, nor take over another slot (`rogue-signal` fault: its three signals and the slot takeover are refused with `EPERM`).
  - It cannot raise itself above 38 (`escalate` fault: priority 63 refused).
  - Kernel-side evidence: [`docs/qnx-runs/secure-kernel-evidence.txt`](qnx-runs/secure-kernel-evidence.txt).
- **Security policy:** each component runs as its own type, and every VitalLoop channel has its own type.
  - The kernel refuses the controllers `/dev/pump0`, the guardian's operator channel and each other's slots.
  - The network-facing monitor cannot switch the guardian off; only an operator on the device can.
  - The policy is `policy/vitalloop.pol`: generated with `secpolgenerate`, VitalLoop types added by hand, and enforced with `mkqnximage --secpol=secure`.
- **ICU mode:** two beds on one target, each with its own processes, channels, policy types and uids (bed 1 1001-1011, bed 2 2001-2011; [`scripts/icu-config.py`](../scripts/icu-config.py), central station at `web/app/index.html#/attack/beds`). A compromised AI in bed 2 that goes after bed 1's pump, operator channel and slots is refused by the kernel; in the two-bed run bed 1 stays never hypotensive (on two vCPUs, so this shows isolation, not the priority plan).

Run outputs and their index: [`qnx-runs/`](qnx-runs/). Policy: [`../policy/vitalloop.pol`](../policy/vitalloop.pol).

## Bedside therapies, the dashboard's uid, restart timing
- **One guardian, several therapies.** The ventilator's and the PCA's controllers are separate untrusted processes
  (`vl-bedctl vent`, `vl-bedctl pca`). Each has its own security type, uid (1004, 1005) and command slot
  (`/dev/infusion/vent`, `/dev/infusion/pca`, typed `vl_vent_in_t`, `vl_pca_in_t`). The guardian judges the ventilator
  every 10 frames and the PCA every frame (`core/bedside.hpp`). It sends both to the pump process with the fluid rate.
  - The ventilator channel is **fail-operational**: when its commander goes silent the pump keeps the last settings.
  - The PCA channel is **fail-safe**: it stops.
  - One therapy's controller has no channel to another's slot, to the fluid slot or to `/dev/pump0`. The
    `vent-rogue` fault tries all three (`docs/qnx-runs/secure-bed-icu.txt`).
- **The guardian runs as root under its own type.** `vl_guardian_t` holds only what the guardian does: its slots,
  signal 9 (a hung controller), `xprocess_query:1001-1011` (the AIs' CPU budget), priority 40 and its channels, all in a root-only block. We dropped it to uid 1008 for one
  evening and reverted: a `nonroot` block for `vl_guardian_t` must also be held, by the superset rule of `settypeid`, by
  every type whose non-root process can reach it, and that includes the network-facing `sshd_t` (through the operator
  type, which keeps `setuid:0` as a non-root process). `sshd_t` would then have held signal 9, priority 40 and a channel
  to the pump as a non-root process (`docs/findings.md`). The opt-in `VL_UID` path stays in `qnx/vl_guardian.cpp`.
- **The pump runs as uid 1007** after attaching `/dev/pump0`, setting its priority and arming its silence timer
  (`VL_UID` in the SLM file; the policy grants `vl_pump_t` `setuid:1007`). server-monitor needs `signal` and
  `xprocess_query:1007` (the range is a set of uids) to find and kill it when it hangs (`docs/findings.md`). Both are
  root-only grants: the superset rule does not pass them on to the types that may start server-monitor or the pump.
- **The dashboard runs as uid 1006.**
  - **The drop.** `vl-monitor` opens its devices and its listening socket as root, sets its reader's priority, then
    drops to uid 1006.
  - **What it protects.** It then shares no uid with the guardian, pump or SLM, so it cannot signal them or open the
    guardian's persisted state (a root-owned `0600` object).
  - **Reconnecting.** A second, `nonroot` allow block in the policy keeps only its read-side channels (vitals and
    status), so it can reconnect when the guardian or the patient restarts. Abilities otherwise apply to root only.
  - **The superset rule.** Types that can switch into `vl_monitor_t` must hold those read channels too; that is why
    `user_root_t` and `sshd_t` list them.
- **Restart timing.** SLM's `<SLM:repair backoff="1">` delayed some guardian restarts. With `backoff="0"` for the
  guardian, each of the five crashes of `docs/qnx-runs/secure-guardian-restarts.txt` is restarted within its budget. The image's `dumper` must run above the patient model's compute thread (12; it runs at 20), or a crashed guardian waits for its core to be
  written (`docs/findings.md`). `slm -R 20/min` still bounds a crash loop.
- **Persisted state.** It carries a magic number that is also the layout version (`kStateMagic`, now "VLSD") and an FNV-1a checksum, and is written byte-exact
  with `memcpy`. A torn, stale-layout or altered state is not restored. The checksum is not keyed: it catches
  corruption, not a root attacker.

## The high-resolution timer and the kernel flight recorder
Both run on the secured image (12 Nov). The flight recorder is recorded: [`qnx-runs/flightrec-arm-hang.txt`](qnx-runs/flightrec-arm-hang.txt) (an arm-hang; the guardian's "hung arm AI killed" user events, codes 4 and 5, are in the frozen kernel trace, and tracelogger stopped at the trip). Under SLM a secured component needs a type, so `scripts/deploy-qnx.sh` starts the recorder from the operator's shell (`user_root_t`, which holds `trace`) rather than as an SLM component.
- **High-resolution timer for the 1 kHz guards.** The arm's and the knee's guard threads (priority 44) sleep by
  default with `clock_nanosleep` to each 1 ms deadline. An implicit sleep wakes on the next clock tick (1 ms by default).
  - With `VL_HRT=1` each guard waits for the pulse of a periodic 1 ms timer (`Ticker` in `qnx/common.hpp`). The timer's tolerance is
    set to 10 us, below the clock tick, before it is armed, and that makes it a high-resolution timer (QNX 8.0,
    "Timer tolerance"). The kernel then programs the timer hardware for each expiry instead of rounding it to the tick.
  - This needs the `high_resolution_timer` ability, granted to `vl_guardian_t` in its root-only block (`policy/vitalloop.pol`).
  - A loop that overran takes one pulse and drops the pulses already queued. So it runs once and goes back to the
    timer's grid without a catch-up burst, the same rule as `next_tick()`.
  - If the timer cannot be set up (no ability), the guard says so once on stderr and sleeps to the clock tick as before.
  - **Off by default since 13 Nov (`VL_HRT=1` turns it on).** The AIs the guards judge still wake on the clock tick.
    With the guard on the timer, the re-recorded `or-arm-faults` schedule showed the arm AI never rejoining in the 94 s
    after an arm-nan bench; the exo-faults run showed the knee AI the same (those runs are not committed). With
    `VL_HRT=0` the arm AI rejoined 3 s after the fault ended (scratch run, the same schedule); the committed recordings
    on the tick show the arm and knee AIs rejoining after each bench short of a lockout (`or-arm-faults`: benched at 403 s, rejoined at
    409 s; [`devices.md`](devices.md#on-qnx)). The likely cause is not measured: on its own grid the guard's
    cycle can sit at the AI's wakeup, so its skipped cycles come close together and reset the rejoin count
    (`core/simplex.hpp`). So the guards stay in phase with their AIs on the tick. Putting the AIs on the timer too would
    need the ability for their types and a fixed phase between the two; that is not done.
- **Kernel flight recorder.** Each guardian event also goes into the kernel trace as a user event (`trace_logf`). It
  sits between the scheduling, message and interrupt events around it.
  - Codes are `_NTO_TRACE_USERFIRST` plus: 0 for other events, 1 fallback engaged, 2 rejoined, 3 lockout, 4 AI
    killed, 5 trip.
  - The 1 kHz guards mark their events in the loop, when they happen. Their black-box lines are written later, by
    the judge loop.
  - The secured SLM configs (one-bed, ICU, OR, AP, exo) start `tracelogger -r -w -S 8M -f /data/fr.kev` as the
    `flightrec` component. In ring mode it holds the latest 8 MB of wide kernel events in memory. They give the
    guardian `VL_FLIGHTREC=1`.
  - A trip makes the guardian call `TraceEvent(_NTO_TRACE_STOP)`, and tracelogger then writes its ring to
    `/data/fr.kev`. The trips are:
    - an AI killed by a watchdog: the fluid primary, the anesthesia, insulin, arm or knee AI;
    - an AI killed for going over its CPU budget;
    - the guardian's own watchdog finding the judge loop stuck, just before it aborts.
  - `fr_trip()` takes no lock and writes no file (its note goes to slog2), so the 1 kHz loops and the watchdog of a
    deadlocked judge loop can call it.
  - The guardian needs the `trace` ability, granted to `vl_guardian_t` in its root-only block.
  - tracelogger runs as SLM's own type, the operator's `user_root_t`, which already held `trace`.
  - SLM does not restart it (`repair none`), so a later trip cannot overwrite the first trip's recording. To re-arm it,
    run the same command by hand.
  - Every image built by `scripts/build-image.sh` boots `procnto-smp-instr`, the only kernel the SDP ships, and
    carries `tracelogger`, so the recorder is on by default.
  - `scripts/deploy-qnx.sh` leaves it out with `VL_FLIGHTREC=0`, and with `VL_QTD=1`, where SLM runs as `vl_slm_t`
    without `trace`.
  - What the wide ring costs the 1 kHz guards on the target is not measured yet. To compare, deploy once with
    `VL_FLIGHTREC=0`.
- **`arm_mu` stays a default mutex.** QNX mutexes already use priority inheritance. A `PTHREAD_PRIO_PROTECT` ceiling at 44
  would refuse a locker above 44. `io_close_ocb` takes `arm_mu` and runs at the closing client's priority. That is 49
  when the dashboard's reader closes its status connection after a failed read (`qnx/vl_monitor.cpp`).
## Host-timed reactions: the host link on COM2
The wall-clock reactions in the run tables are timed by `tests/qnx_fault_run.py` on the host, but through the
dashboard: the injection travels over io-sock and the HTTP server, and the reaction is a frame polled every 50 ms. The
host link takes both out of the timed path:
- **Host side.** `VL_SER2=/tmp/vl-ser2.sock scripts/run-qemu.sh` gives the guest a second serial port (COM2) on that
  Unix socket. `tests/host_timed_faults.py` writes `fault NAME` to it, stamped with the host's `time.monotonic_ns()`, and
  stamps each actuator line on arrival. A reaction is the first actuator line of the fault's kind after the write, minus
  the write. It is an upper bound that includes both serial transits; the guest's clock is not involved.
- **Guest side.** `scripts/build-image.sh` gives the console's `devc-ser8250` COM1 only and starts a second one for
  COM2 (`/dev/ser2`) under its own type `vl_ser2_t` (as root, confined by the type), with its interrupt work at 46. `vl-hostlink` (priority
  45, type `vl_hostlink_t`, uid 1020) forwards each `fault NAME` line to `/dev/patient`. It forwards nothing else, at most
  10 a second; its channels are `/dev/ser2` and the bench channel only. `vl-pump` is the only writer of `/dev/ser2`: a
  line `<seq> <rate> <stop> <gen>` (16 bytes at most) on every change of its fluid rate, its own stop, or its commander
  (`gen`: a new writer pid, a restarted guardian). It writes `O_NONBLOCK` under a 2 ms kernel timeout, so a full buffer
  or a stuck driver drops a line (a gap in `seq`) and never stalls the pump. Bed 1 only.
- **What it can time.**
  - `pump-hang`: a new pump process, commanded again.
  - `guardian-crash` and `guardian-hang`: a new commander on the pump, or the pump's own stop.
  - These are the reactions with wall budgets, and they are judged against those budgets.
  - For a fault answered by a controller switch, the fluid rate changes every cycle anyway. The first change after the
    write is then routine titration (`busy` in the table) and is shown, but not taken as a reaction time.
  - With `--dashboard`, the guest-measured cycles from the device's history are shown next to each host time.
- **Status.** It runs on the secured image: the second devc-ser8250 starts at boot as root under `vl_ser2_t` (the operator's
  type may not grant a uid drop for it: the policy's superset rule), vl-hostlink forwards injections, and the pump's
  actuator lines arrive on the host.
- **Recorded series:** not published: they time QNX services (SLM, server-monitor) as well as VitalLoop, and the QNX licence (4.6(i)) does not allow publishing evaluations of QNX software.
