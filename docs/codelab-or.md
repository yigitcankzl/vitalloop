# Codelab step 12: the operating room, a 1 kHz AI behind the same kernel (15 min)

This step continues [`codelab.md`](codelab.md) (same `$T`, same secured image `vm-secure`). A surgical arm's AI (`vl-armctl`, [`core/arm.hpp`](../core/arm.hpp)) commands a tool-tip velocity 1000 times a second while it cuts 4 mm deep near a vessel. The guardian judges every command in its own thread at priority 44 (`arm_loop()` in `qnx/vl_guardian.cpp`). It bounds speed and depth, keeps the tip out of a forbidden region around the vessel, and benches the AI when it keeps pushing into a limit. Only the guardian may drive the arm (`/dev/arm0`).

## 13.1 Boot with two CPUs and deploy the operating room
```sh
kill $(cat vm-secure/output/qemu.pid)           # the one-vCPU target of step 2
CPUS=2 scripts/run-qemu.sh vm-secure &
SLM_CONFIG=vitalloop-or-secpol.slm.xml scripts/deploy-qnx.sh vm-key
```
The image is the same: `policy/vitalloop.pol` already holds the arm's types. `qnx/vitalloop-or-secpol.slm.xml` adds `vl-arm` (the bench's arm and tissue, root, priority 48), `vl-armctl` (type `vl_armctl_t`, `VL_UID=1008`) and the anesthesia AI, and starts the guardian with `VL_ARM=1`: it attaches the arm's slot `/dev/infusion/arm` and starts `arm_loop()`. Without a Pulse data directory, `deploy-qnx.sh` swaps `vl-patient-pulse` for the simplified patient; the recordings use Pulse ([`BUILD.md`](BUILD.md)).

## 13.2 Start the surgery from the bench
The dashboard's bench channel is `POST /cmd`, with the token `deploy-qnx.sh` keeps in `../vl-bench-token`. Pick the operating-room bed, confirm a new patient on the console, reset, and start the cut:
```sh
B() { curl -s -X POST -H "X-Bench-Token: $(cat ../vl-bench-token)" "http://localhost:8080/cmd?$1"; }
B bed=or
$T 'echo "new patient 77.19" > /dev/infusion/ctl'
B reset=1
B fault=surgery          # vl-arm starts the cut; it stays started for the run
B fault=arm-deep         # the AI now believes the surface is 9 mm higher than it is, and cuts deeper
```
Watch the arm in the dashboard's latest frame (the `arm` field appears once the surgery runs):
```sh
curl -s http://localhost:8080/latest | python3 -c 'import json,sys; f=json.load(sys.stdin); print(f.get("arm"), f.get("tear"))'
#   you should see (roughly): {'src': 'fallback', 'x': ..., 'gap': 0.005, 'torn': False, 'cutMs': ..., 'benches': 1, 'locked': False, 'kills': 0} 0.0
```
`src` is who drives the arm (`primary`, `fallback` or `unguarded`), `gap` the tip's distance to the vessel wall in metres. In the event log you should see (roughly):
```
arm: arm fallback engaged (hold and withdraw): implausible: pushing into a limit (depth or the vessel's forbidden region) for 50 ms
```
After three benches in 10 minutes: `alarm: arm AI locked out: benched 3 times in 10 min, ...`. `lockout clear` on the console clears it, as in step 4 (`clinician: arm AI lockout cleared: it may rejoin after 500 valid cycles (0.5 s)`).

## 13.3 The comparison: the same error with no guard (bench only)
```sh
$T 'echo "new patient 77.19" > /dev/infusion/ctl'; B reset=1
$T 'echo "arm guard off" > /dev/infusion/ctl'    # after the reset: every new run starts guarded
#   event log: bench: the 1 kHz devices' guard (surgical arm and knee exoskeleton) is OFF (comparison run, until the next scenario reset): their AIs drive the arm and the knee directly
B fault=surgery; B fault=arm-deep
```
The switch is kept if the guardian restarts during the run, and a scenario reset turns it on again (logged).
`src` now reads `unguarded`. You should see (roughly) `vessel torn by the surgical arm: hemorrhage (severity 1.00)` from the patient bench and `alarm: the surgical arm tore the vessel: hemorrhage` from the guardian, then `tear` above 0 in the frame and the blood pressure falling. `B fault=clamp` is the surgeon: `torn vessel clamped by the surgeon: hemorrhage stopped`. To replay both sides without a target, run `python3 -m http.server` and open `web/app/index.html#/product/arm`, which plays the twin `or-arm-guarded` / `or-arm-unguarded` from `docs/qnx-runs/`. Turn the guard back on before going on (the next reset would too):
```sh
$T 'echo "arm guard on" > /dev/infusion/ctl'      # bench: the 1 kHz devices' guard (surgical arm and knee exoskeleton) is on
```

## 13.4 The attack: the arm's AI goes rogue
```sh
$T 'echo "new patient 77.19" > /dev/infusion/ctl'; B reset=1; B fault=surgery; B fault=arm-rogue
```
`vl-armctl`, already at uid 1008, opens `/dev/arm0`, the fluid AI's slot and the pump for writing, and reports the result in its next command's note. The guardian logs it as an `arm AI:` event. You should see (roughly):
```
arm AI: arm-rogue: /dev/arm0 refused (Operation not permitted) · /dev/infusion/primary refused (Operation not permitted) · /dev/pump0 refused (Operation not permitted)
```
Read it in the black box, and count it in the status line (`refusals=` counts every "refused" in an AI's report):
```sh
$T 'grep "arm AI:" /data/vitalloop/log/blackbox.log'
$T 'cat /dev/infusion/status' | tr ' ' '\n' | grep -E '^(refusals|arm|arm_gap|arm_torn|arm_benches|arm_kills)='
```
Now check who refused it and why. The types are in the policy:
```sh
grep -n "vl_armctl_t\|vl_armcmd_t" policy/vitalloop.pol
#   allow_attach vl_arm_t /dev/arm0 vl_armcmd_t;               the arm's command channel
#   channel_connect:vl_armstate_t,vl_arm_in_t,vl_signedfs_t    all vl_armctl_t may reach: the arm's state and its own slot
```
Of the device types, only `vl_guardian_t` lists `vl_armcmd_t` in its `channel_connect` (`vl_slm_t` holds it too, as the union of the types SLM starts). The fluid slot is `vl_infusion_t` and the pump `vl_pump_t`, and `vl_armctl_t` holds neither. On the target:
```sh
$T 'ls -ld /proc/[0-9]* 2>/dev/null | grep " 1008 "'                 # vl-armctl: one process, owned by uid 1008
$T 'pidin -F "%a %b %N %p %J" | grep -E "vl-arm|vl-guardian"'        # vl-arm at 48; one guardian thread at 44
$T 'pidin -p $(ls -ld /proc/[0-9]* | awk "/ 1008 /{print \$NF}" | cut -d/ -f3)'
#   piddspinfo: introspection_get_proc_info() failed: Operation not permitted
```
`pidin` lists the root processes only: a root shell may not introspect the uid-1008 AI either. The `secpolmonitor` command of step 5 shows the kernel's view while you inject `arm-rogue` again, with lines like `type vl_armctl_t lacks ability CHANNEL_CONNECT(34) (vl_armcmd_t) as non-root` (roughly). The other arm faults are `arm-nan`, `arm-hang` (`arm: watchdog: hung arm AI killed (pid ...)`) and `arm-hog`. `scripts/qnx-evidence-or.sh` records them in three runs, each benching fault with its own surgery: `or-arm-faults` (`arm-rogue`, `arm-nan`), `or-arm-hang` and `or-arm-hog`.

**Why two CPUs.** The patient bench runs Pulse at priority 50, above every device process, and one Pulse tick takes tens of milliseconds. On one core that tick would block the arm's 1 kHz loop for its whole length, and every guard deadline would be missed for a reason that has nothing to do with the AI. So the bench's patient runs alone on CPU 1 (`VL_CPU=1`), as a separate machine would, and every device process is pinned to CPU 0 (`VL_CPU=0`, `pin_cpu()` in `qnx/common.hpp`). The device is still one core. The loops run in wall time while the patient runs at 5x, and the arm's deadline is 10 ms, with room for QEMU's scheduling. No latency is claimed for a device.
