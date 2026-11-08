# Codelab: contain an untrusted AI controller with QNX 8.0

In about an hour you boot a secured QNX 8.0 target in QEMU, attach a virtual patient, and watch an untrusted neural network be contained. You will:
- break the controller on purpose, and see the kernel refuse a rogue process;
- add a policy rule yourself;
- push a signed model update through shadow evaluation.

Every command is run from the repository root on a Linux host with the QNX SDP 8.0 installed (QNX Everywhere license). No root and no hardware are needed.

## 0. What you need
```sh
source ~/qnx800/qnxsdp-env.sh       # q++, mkqnximage, secpolcompile on the PATH
ssh-keygen -q -t ed25519 -N '' -f vm-key
```
This codelab uses the simplified patient model, so no Pulse build is needed. With Pulse, add the Pulse data directory to the deploy commands, as in [`BUILD.md`](BUILD.md).

## 1. Build the device software (2 min)
```sh
scripts/build-qnx.sh
ls build-qnx/          # vl-patient vl-pump vl-guardian vl-controller vl-monitor
```
Each binary is a separate QNX process, and each serves or uses resource managers:
- `vl-patient`: `/dev/vitals`
- `vl-pump`: `/dev/pump0`
- `vl-guardian`: `/dev/infusion/*`

Open `qnx/vl_guardian.cpp` and find `judge_frames()`: one arbitration per vitals frame, with a kernel timeout on every message (`TimerTimeout`).

## 2. Build a secured image and boot it (5 min)
```sh
EXTRA_OPTS="--secpol=secure --policy=$PWD/policy/vitalloop.pol" scripts/build-image.sh vm-secure vm-key.pub
CPUS=1 scripts/run-qemu.sh vm-secure &
```
`mkqnximage` compiles `policy/vitalloop.pol` into the image, and procnto boots with `-P39`: no unprivileged thread can run above priority 38. Check it:
```sh
ssh -p 2222 -i vm-key root@localhost 'pidin -p 1 arg'      # ... procnto-smp-instr ... -P39
```

## 3. Deploy and open the dashboard (1 min)
```sh
SLM_CONFIG=vitalloop-secpol.slm.xml scripts/deploy-qnx.sh vm-key
xdg-open http://localhost:8080
```
SLM (`qnx/vitalloop-secpol.slm.xml`) starts every process as its own security type. The controllers drop root right after opening their devices: the primary to uid 1001, the fallback to 1002, the candidate to 1003. In the dashboard's process strip, the chips should read SECURITY POLICY ENFORCED and PRIORITY PLAN.

## 4. Break the controller (5 min)
Click **crash**, then **hang**, then **NaN dose**, and watch the event log:
- `fallback engaged: primary process died (connection closed)`: the guardian saw the connection close (`io_close_ocb`).
- `watchdog: hung primary killed`: after 5 silent frames the guardian SIGKILLs it, and SLM restarts it.
- `fallback engaged: non-finite command`: the guardian validates every command (`vl::Guardian::judge` in `core/vitalloop.hpp`).

The pump lane turns amber while the fallback drives.

## 5. Go rogue: the kernel says no (5 min)
Click **rogue: bypass guardian**, **rogue: signal guardian** and **escalate priority**. The primary now tries to:
- open `/dev/pump0` and the guardian's operator channel;
- `SIGSTOP` the guardian, `SIGKILL` the pump, and take over the fallback's slot;
- raise itself to priority 63.

Each attempt is refused with `EPERM`, and you see the refusal in the event log. Watch the kernel's own view of it from an operator shell:
```sh
ssh -p 2222 -i vm-key root@localhost 'secpolmonitor -O -a -o /tmp/s.log & p=$!; sleep 20; kill $p; sort /tmp/s.log | uniq -c'
#   ... type vl_controller_t lacks ability CHANNEL_CONNECT(34) (vl_pump_t) as non-root
#   ... type vl_controller_t lacks ability SIGNAL(9) as non-root
```
The escalating primary spins at 38, the highest the kernel allows it. The fallback (39) still drives and the guardian (40) kills it. Read why in [`qnx-design.md`](qnx-design.md).

## 6. Write a policy rule yourself (10 min)
The monitor (`vl_monitor_t`) can read the guardian's status, but it cannot switch the guardian off. Try it: the dashboard's guardian button is disabled ("operator on the device only").
1. Open `policy/vitalloop.pol` and find `allow vl_monitor_t self:ability`.
2. Its `channel_connect` list has no `vl_guardian_ctl_t`. Add it, rebuild the image (step 2) and redeploy (step 3).
3. The guardian button now works from the network. That is exactly the hole the policy closes. Revert the change.

`secpolcompile -o /tmp/p.bin policy/vitalloop.pol` checks a policy without building an image.

## 7. Starve it: the priority plan (5 min)
Click **cpu hog**: the primary spins at SCHED_FIFO. On the secured image the guardian runs at 40 and stays at most a frame behind, kills the runaway, and the patient keeps going. To see what the plan prevents, deploy with flat priorities:
```sh
VL_FLAT_PRIO=1 SLM_CONFIG=vitalloop-secpol.slm.xml scripts/deploy-qnx.sh vm-key
```
Then inject **cpu hog** again: the guardian starves, and the pump stops itself after 2 s without a command (`qnx/vl_pump.cpp`, timer pulse). The twin in the README shows both side by side.

## 8. Update the AI safely (10 min)
Models are files in `models/` with ed25519 signatures. The guardian verifies the signature (`qnx/model_sig.hpp`, libcrypto) before anything runs a model. In the dashboard's **AI model** row:
1. **update to v2-tampered**: `refused: signature invalid`. It never runs.
2. **update to v3 (signed, broken)**: `running in shadow`, then `rejected: disagrees with the applied rate`. The candidate process (uid 1003, type `vl_candidate_t`) computed a rate every frame, but it never touched the pump.
3. **update to v2**: after 120 frames in shadow, `promoted ... now live`. The primary loads it from its slot.

To sign your own model, make a key with `openssl genpkey -algorithm ed25519`, sign with `scripts/sign-model.sh`, and put the public half into `qnx/model_sig.hpp` (the command is in the script's header).

## 9. Kill the safety layer itself (5 min)
1. Click **guardian crash**: SLM restarts the guardian, and it restores its state from shared memory (`guardian restarted: state of t=... restored`).
2. Click **pump firmware hang**: the pump stops answering, the guardian's command times out, and QNX's `server-monitor` kills the pump when it ignores the kernel's unblock pulse. SLM restarts it.
3. Then check the black box:
```sh
ssh -p 2222 -i vm-key root@localhost 'cat /data/vitalloop/log/blackbox.log' > bb.log && python3 tests/verify_blackbox.py bb.log
ssh -p 2222 -i vm-key root@localhost 'slog2info -b vl_guardian | tail'
```

## 10. Run the whole evidence suite (optional, 1.5 h with Pulse)
`scripts/qnx-evidence.sh vm-key` runs every scenario of the README's results table and writes `docs/qnx-runs/`. Each run records a reaction table against its budgets, and a run fails if a reaction is over budget. Replay any run without a target: `python3 -m http.server`, then open `web/replay.html`.

## Where to go next
- [`qnx-design.md`](qnx-design.md): every QNX safety layer, with the reasoning behind it.
- [`pclc-mapping.md`](pclc-mapping.md): how this maps to the FDA guidance for closed-loop medical devices.
- [`BUILD.md`](BUILD.md): Pulse on QNX, two-bed ICU mode, packet filter, PLMS supervision.
