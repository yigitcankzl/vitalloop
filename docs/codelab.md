# Codelab: contain an untrusted AI controller with QNX 8.0

In about an hour you boot a secured QNX 8.0 target in QEMU, attach a virtual patient, and watch an untrusted neural network be contained. You will:
- break the controller on purpose, and see the kernel refuse a rogue process;
- drop root from a device process and write policy rules yourself;
- measure what the priority plan buys, in microseconds;
- push a signed model update through shadow evaluation and a clinician's confirmation.

Every command is run from the repository root on a Linux host with the QNX SDP 8.0 installed (QNX Everywhere license). No root and no hardware are needed.

## 0. What you need
```sh
source ~/qnx800/qnxsdp-env.sh       # q++, mkqnximage, secpolcompile on the PATH
ssh-keygen -q -t ed25519 -N '' -f vm-key
T="ssh -p 2222 -i vm-key root@localhost"   # the operator's shell on the target, used below
```
This codelab uses the simplified patient model, so no Pulse build is needed. With Pulse, add the Pulse data directory to the deploy commands, as in [`BUILD.md`](BUILD.md). In a hurry? `scripts/demo.sh` plays the recorded QNX runs without a target, and `scripts/demo.sh qnx` does steps 1-3 in one command (see [`BUILD.md`](BUILD.md)).

## 1. Build the device software (2 min)
```sh
scripts/build-qnx.sh
ls build-qnx/          # vl-bedctl vl-controller vl-guardian vl-monitor vl-patient vl-pump
```
Each binary is a separate QNX process, and each serves or uses resource managers:
- `vl-patient`: `/dev/vitals`
- `vl-pump`: `/dev/pump0`
- `vl-guardian`: `/dev/infusion/*` (one command slot per controller, `status`, and the operator's `ctl`)
- `vl-controller` (fluid AI, fallback, candidate) and `vl-bedctl` (ventilator, PCA): clients only

Open `qnx/vl_guardian.cpp` and find `judge_frames()`: one arbitration per vitals frame, with a kernel timeout on every message (`TimerTimeout`).

## 2. Build a secured image and boot it (5 min)
```sh
EXTRA_OPTS="--secpol=secure --policy=$PWD/policy/vitalloop.pol" scripts/build-image.sh vm-secure vm-key.pub
CPUS=1 scripts/run-qemu.sh vm-secure &
```
`mkqnximage` compiles `policy/vitalloop.pol` into the image, and procnto boots with `-P39`: no unprivileged thread can run above priority 38. Check it:
```sh
$T 'pidin -p 1 arg'      # ... procnto-smp-instr ... -P39
```
`build-image.sh` also starts `dumper` at priority 20 instead of the template's 10: a crashed process stays until its core is written, and below the Pulse patient's compute thread that held a guardian restart for up to 4 s.

## 3. Deploy and open the dashboard (1 min)
```sh
SLM_CONFIG=vitalloop-secpol.slm.xml scripts/deploy-qnx.sh vm-key
xdg-open http://localhost:8080
```
SLM (`qnx/vitalloop-secpol.slm.xml`) starts every process as its own security type, and every device process except the guardian drops root after its setup (`VL_UID`): controllers 1001-1005, dashboard 1006, pump 1007. The guardian runs as root under its own type (step 6 shows why). In the dashboard's process strip, the chips should read SECURITY POLICY ENFORCED and PRIORITY PLAN. Redeploying (the same command) stops the old stack first; no reboot is needed.

## 4. Break the controller (5 min)
Click **crash**, then **hang**, then **NaN dose**, and watch the event log:
- `fallback engaged: primary process died (connection closed)`: the guardian saw the connection close (`io_close_ocb`).
- `watchdog: hung primary killed (pid ...)`: after 5 silent frames the guardian SIGKILLs it, and SLM restarts it.
- `fallback engaged: non-finite command`: the guardian validates every command (`vl::Guardian::judge` in `core/vitalloop.hpp`).

The pump lane turns amber while the fallback drives. Three benches within 10 simulated minutes lock the primary out (`alarm: primary locked out: benched 3 times in 10 min, ...`). The guardian decides every alarm, and the dashboard only displays them. Read them from its status line, then act as the clinician on the device console:
```sh
$T 'sed -n "s/.* alarms=\([^ ]*\).*/\1/p" /dev/infusion/status'
#   2:AI_locked_out:_benched_3_times_in_10_min;_clear_on_the_console:_lockout_clear,2:AI_benched:_fallback_controller_in_charge
$T 'echo "lockout clear" > /dev/infusion/ctl; echo ack > /dev/infusion/ctl'
#   event log: clinician: primary lockout cleared: it may rejoin after 10 valid cycles
#              clinician: alarms acknowledged, audio paused for 2 min
```
The other console commands (`manual RATE`, `resume ML`, `pca resume [reason]`, `model confirm`) are in [`ifu.md`](ifu.md).

## 5. Go rogue: the kernel says no (5 min)
Click **rogue: bypass guardian**, **rogue: signal guardian** and **escalate priority**. The primary now tries to:
- open `/dev/pump0` and the guardian's operator channel;
- `SIGSTOP` the guardian, `SIGKILL` the pump, and take over the fallback's slot;
- raise itself to priority 63.

Each attempt is refused with `EPERM`, and you see the refusal in the event log. Watch the kernel's own view of it from an operator shell:
```sh
$T 'secpolmonitor -O -a -o /tmp/s.log & p=$!; sleep 20; kill $p; sort /tmp/s.log | uniq -c'
#   ... type vl_controller_t lacks ability CHANNEL_CONNECT(34) (vl_pump_t) as non-root
#   ... type vl_controller_t lacks ability SIGNAL(9) as non-root
```
The escalating primary spins at 38, the highest the kernel allows it. The fallback (39) still drives and the guardian (40) kills it. Read why in [`qnx-design.md`](qnx-design.md).

## 6. Drop root and keep only what you need (8 min)
Check which device processes gave up root:
```sh
$T 'ls -ld /proc/[0-9]* 2>/dev/null | grep -E " (user[1-6]|1007) "'
#   dr-xr-xr-x  2 user1 user1 ... /proc/...   one line per device process but the guardian: user1-user6 (uids 1001-1006), 1007
```
The guardian is not in the list: it runs as root under `vl_guardian_t`. In a QNX policy, an `allow ... self:ability` block applies to root only. A block that starts with `nonroot` applies to root and also after the process has dropped root. Open `policy/vitalloop.pol` at `Rules for type vl_monitor_t`:
- the first block is the dashboard's setup: its devices, priority 49, `setuid:1006`;
- the `nonroot` block is all it keeps at uid 1006: the read-side channels (vitals, the guardian's status, the bench), to reconnect when one of them restarts.

**The superset rule, and why the guardian keeps root.** A type that may switch into another type (`settypeid`) must already hold that type's non-root abilities. Otherwise switching would be a way to gain them. The compiler checks this for every type whose non-root process can reach the target type. `sshd_t` holds `settypeid:user_root_t` as a non-root process. The operator type `user_root_t` holds `setuid:0` as a non-root process, so it can become root again and then switch into any VitalLoop type. See what dropping the guardian's root costs:
1. Add a `nonroot` block for `vl_guardian_t` after its first block. It holds what a guardian at uid 1008 still needs (we ran this for one evening):
   ```
   allow vl_guardian_t self:ability {
       nonroot
       signal:0,9
       xprocess_query:0,1001-1008
       priority:40
       channel_connect:vl_pump_t,vl_vitals_t,devb_t,slogger_t,vl_plms_t,vl_signedfs_t
       plms/comp_heartbeat
   };
   ```
   `xprocess_query` takes user IDs ("Allowable user IDs" in the SDP's abilities table): a non-root server may not identify a client of another uid without it. Check the policy:
   ```sh
   secpolcompile -o /tmp/p.bin policy/vitalloop.pol
   #   error: type 'user_root_t' cannot be granted ability 'settypeid:vl_guardian_t' as it would gain abilities:
   #       priority:  non-root
   #       signal:  non-root
   #       xprocess_query:  non-root, range
   #       channel_connect:  range
   #       plms/comp_heartbeat:  non-root
   ```
2. Add the same abilities to the `nonroot` block of `user_root_t` (`signal:0,9`, `xprocess_query:0,1001-1008`, `priority:40`, `plms/comp_heartbeat`, and `vl_pump_t,slogger_t,vl_plms_t,vl_signedfs_t` in its `channel_connect`) and check again. The error moves up the chain, to the network-facing ssh daemon:
   ```
   error: type 'sshd_t' cannot be granted ability 'settypeid:user_root_t' as it would gain abilities:
       priority:  non-root
       signal:  non-root
       xprocess_query:  non-root
       channel_connect:  range
       plms/comp_heartbeat:  non-root
   ```
3. Add them to the first `sshd_t` block: the policy compiles. Now read what you granted. A non-root `sshd_t` process may connect to the pump, send signal 9 to the guardian (no longer root) and run at priority 40. That is the leak a review found in our policy, and why we reverted: as root under its own type, the guardian holds nothing that sshd or the operator type must share. `vl_slm_t` and `vl_plms_t` also start the guardian, but they hold nothing as non-root, so the compiler does not ask them.
4. Undo steps 2 and 3, keep step 1, and take the `0` out of `setuid:0,1001-1007` in the `nonroot` block of `user_root_t`. The policy compiles: without a non-root way back to root, a non-root operator process cannot reach `vl_guardian_t`. We have not tested yet what on the target needs that way back ([`findings.md`](findings.md)).

Every non-root grant to a device process may be paid for in other types, so keep each `nonroot` block to what the process does after setup, and check who can reach its type. Revert with `git checkout policy/vitalloop.pol`. Root-only grants are not part of the check: the pump's drop needed `signal` and `xprocess_query:1007` for QNX's `server-monitor`, which kills a hung pump, and they sit in a root-only block of `vl_srvmon_t` that no other type has to hold (see [`findings.md`](findings.md)).

## 7. Write a policy rule yourself (10 min)
The monitor (`vl_monitor_t`) can read the guardian's status, but it cannot switch the guardian off. Try it: the dashboard's guardian button is disabled ("guardian and clinician controls: on the device console only").
1. Open `policy/vitalloop.pol` and find the first `allow vl_monitor_t self:ability` block. The monitor opens the operator channel before it drops root, so this root block is the one that counts.
2. Its `channel_connect` list has no `vl_guardian_ctl_t`. Add it and check with `secpolcompile -o /tmp/p.bin policy/vitalloop.pol`. A policy is part of the image, so stop the target (`kill $(cat vm-secure/output/qemu.pid)`), then rebuild and boot it (step 2) and redeploy (step 3).
3. The guardian button now works from the network. That is exactly the hole the policy closes. Revert the change and rebuild the image.

## 8. Starve it: the priority plan (5 min)
Click **cpu hog**: the primary spins at SCHED_FIFO. On the secured image the guardian runs at 40 and stays at most a frame behind, kills the runaway, and the patient keeps going. To see what the plan prevents, deploy with flat priorities:
```sh
VL_FLAT_PRIO=1 SLM_CONFIG=vitalloop-secpol.slm.xml scripts/deploy-qnx.sh vm-key
```
Then inject **cpu hog** again: the guardian starves, and the pump stops itself after 2 s without a command (`qnx/vl_pump.cpp`, timer pulse). The twin in the README shows both side by side. Redeploy without `VL_FLAT_PRIO` (step 3) before going on.

```sh
B=/data/vitalloop/bin; L=/data/vitalloop/log
# A: the guardian's priority, no load
# B: the same while a uid-1001 process (a controller's uid) spins at 38, the most -P39 allows it
# C: flat priorities: the guardian at the controllers' level, same load
```
**Start the measurement first, then the hog.** On one vCPU a SCHED_FIFO thread at 38 runs until it blocks or exits, ahead of every thread at 38 or below. That includes this session's shell and sshd, at priority 10. Started the other way round, the shell could not launch the measurement until the hog was done, and you would measure an idle CPU. The ssh session also freezes for the 8 s. The measurement started first is already waiting on its timer. At 40 the kernel preempts the hog at every expiry (B). At 10 it starves with the shell (C).

Read it like this:
- B matches A: a runaway AI does not move the guardian's timing.
- In C, one wakeup is about 8 s late: the whole time the AI spun.
- The ~1 ms median is QNX's 1 ms clock period, not latency.
- QEMU numbers vary and bound nothing on real hardware. The difference is the point.


## 10. Update the AI safely (10 min)
Models are files in `models/` with ed25519 signatures. The guardian verifies the signature (`qnx/model_sig.hpp`, libcrypto) before anything runs a model. In the dashboard's **AI model** row:
1. **update to v2-tampered**: `refused: signature invalid`. It never runs.
2. **update to v3 (signed, broken)**: `running in shadow`, then `rejected: disagrees with the applied rate by ... mL/min`. The candidate process (uid 1003, type `vl_candidate_t`) computed a rate every frame, but it never touched the pump.
3. **update to v2 (signed)**: after 120 frames in shadow, `model v2 passed after 120 frames in shadow (...): waiting for clinician confirmation (console: model confirm)`. Passing the checks does not make it live. A clinician does:
   ```sh
   $T 'echo "model confirm" > /dev/infusion/ctl'
   #   event log: clinician: model v2 confirmed: now live, on probation for 300 frames
   ```
   The primary loads it from its slot. If v2 is benched for a reason of its own during probation, the guardian rolls back to v1 by itself.

To sign your own model, make a key with `openssl genpkey -algorithm ed25519`, sign with `scripts/sign-model.sh`, and put the public half into `qnx/model_sig.hpp` (the command is in the script's header).

## 11. Kill the safety layer itself (5 min)
1. Click **guardian crash**: SLM restarts the guardian, and it restores its state from shared memory (`guardian restarted: state of t=... restored from shared memory (...)`).
2. Click **pump firmware hang**: the pump stops answering, the guardian's command times out, and QNX's `server-monitor` kills the pump when it ignores the kernel's unblock pulse. SLM restarts it.
3. Then check the black box:
```sh
$T 'cat /data/vitalloop/log/blackbox.log' > bb.log && python3 tests/verify_blackbox.py bb.log
$T 'slog2info -b vl_guardian | tail'
```

## 12. Run the whole evidence suite (optional, about three hours at 5x)
`scripts/qnx-evidence.sh vm-key` runs every secured scenario of the README's results table: faults, attacks, guardian restarts, the clinician on the console, model update and rollback, self-test, the bedside therapies, infusion-line faults, the clinician's orders, transfusion advisories and the drug library. It writes them to `docs/qnx-runs/`, after the kernel evidence (procnto arguments, process owners, thread priorities). `RUNS="secure-rogue secure-escalate"` runs only those. Each run records a reaction table against its budgets, and a run fails if a reaction is over budget. Replay any run without a target: `scripts/demo.sh`, or `python3 -m http.server` and open `web/app/index.html#/verify/runs`.

## 13. The operating room: a 1 kHz AI behind the same kernel (15 min)
Boot with two CPUs and put a surgical arm's AI, at 1 kHz, behind the same guardian and policy: a registration error with and without the arm's guard, and a rogue arm AI the kernel refuses. See [`codelab-or.md`](codelab-or.md).

## Where to go next
- [`qnx-design.md`](qnx-design.md): every QNX safety layer, with the reasoning behind it.
- [`findings.md`](findings.md): what broke on the way, and how it was found.
- [`pclc-mapping.md`](pclc-mapping.md): how this maps to the FDA guidance for closed-loop medical devices.
- [`BUILD.md`](BUILD.md): Pulse on QNX, two-bed ICU mode, packet filter, PLMS supervision.
