# Build and run VitalLoop on QNX 8.0

**Host checks (no QNX):** Ubuntu 24.04 with cmake 3.16 or later, g++ (C++17) and python3 (the checks use only its standard library). Optional: openssl 3.0 or later and `xxd` (`scripts/sign-model.sh`), numpy (the training scripts), ffmpeg and Playwright's chrome-headless-shell (`scripts/render-media.sh`).

Tested on Ubuntu 24.04 with QNX SDP 8.0.0 (QNX Everywhere license), target x86_64 in QEMU 8.2 with KVM, toolchain `q++ -Vgcc_ntox86_64_cxx` (GCC 12.2). No root is needed: QEMU uses user-mode networking, with ssh on `localhost:2222` and the dashboard on `localhost:8080`.

**Quick path, about 10 minutes, simplified patient (no Pulse):**
```sh
source ~/qnx800/qnxsdp-env.sh
scripts/build-qnx.sh                                   # QNX binaries into build-qnx/
ssh-keygen -q -t ed25519 -N '' -f vm-key               # key for root ssh into the VM
scripts/build-image.sh vm vm-key.pub                   # mkqnximage QEMU image (+ sshd-auth fix, slm, 400 MB /data)
scripts/run-qemu.sh vm &                               # serial log in vm/output/serial.log
scripts/deploy-qnx.sh vm-key                           # copies everything, starts it under SLM
xdg-open http://localhost:8080                         # dashboard served by vl-monitor on QNX
```
`build-image.sh` also starts `dumper` at priority 20 (the template uses 10, below the Pulse patient's compute thread; a crashed guardian waited up to 4 s for its core to be written before SLM could restart it).

**One command:** `scripts/demo.sh` needs no QNX: it serves the repository and opens the landing page with the recorded runs. `scripts/demo.sh qnx` goes live: it builds the binaries if they are missing, boots the secured image on one vCPU, deploys with the packet filter, waits for the first frame and opens the dashboard. Its defaults are `IMG=../qnx-vm-secure KEY=../qnx-vm-key PULSE=../third_party/pulse-build/install/bin SSH_PORT=2223 HTTP_PORT=8090`. With the paths of this guide and the simplified patient (after building `vm-secure` below): `IMG=vm-secure KEY=vm-key PULSE=- SSH_PORT=2222 HTTP_PORT=8080 scripts/demo.sh qnx`.

**With the security policy enforced (and the packet filter):**
Every device process except the guardian drops root after its setup (`VL_UID` in `qnx/vitalloop-secpol.slm.xml`): controllers 1001-1005, dashboard 1006, pump 1007. The guardian runs as root under `vl_guardian_t`: giving it a non-root uid would have put its non-root grants into `sshd_t` too, through the superset rule of `settypeid` (try it in [`codelab.md`](codelab.md) step 6, read why in [`findings.md`](findings.md)). The operator type holds `signal`, so `deploy-qnx.sh` stops the running stack and redeploys without a reboot. A policy change does need a rebuilt image and a reboot.
```sh
EXTRA_OPTS="--secpol=secure --policy=$PWD/policy/vitalloop.pol" scripts/build-image.sh vm-secure vm-key.pub
CPUS=1 scripts/run-qemu.sh vm-secure &                 # one vCPU, as in the results
VL_PF=1 SLM_CONFIG=vitalloop-secpol.slm.xml scripts/deploy-qnx.sh vm-key pulse-build/install/bin
scripts/qnx-evidence.sh vm-key                         # every secured run, into docs/qnx-runs/ (about three hours at 5x)
```
`qnx-evidence.sh` records the kernel and OS evidence and every secured run (faults, attacks, guardian restarts, clinician console, model update and rollback, self-test, bedside, line faults, the clinician's orders, transfusion advisories, the drug library); `RUNS="secure-rogue secure-escalate"` runs only those.
The policy was generated on SDP 8.0.0 build 141. With a different SDP patch level, regenerate it with `--secpol=open` and `secpolgenerate` (see the header of `policy/vitalloop.pol`). `secpolcompile -o /tmp/p.bin policy/vitalloop.pol` checks an edited policy without building an image. A grant in a type's `nonroot` block must also be held by every type that may switch into it (the superset rule). For the guardian these are `user_root_t` and `sshd_t`, where the compiler refuses a gap one error at a time, and `vl_slm_t` and `vl_plms_t`, which are kept in step by hand ([codelab step 6](codelab.md)).

**Console commands (clinician, on the device):** the guardian's operator channel `/dev/infusion/ctl` is reachable only from an operator shell on the target, not from the dashboard. Example: `ssh -p 2222 -i vm-key root@localhost 'echo "lockout clear" > /dev/infusion/ctl'`. Commands:
- `ack`: acknowledge alarms; audio pauses for 2 min, latches clear.
- `manual RATE` / `resume ML`: take over at RATE mL/min (the pump's 0-250 only: the guardian does not overrule) / back to closed loop, with ML mL given by hand added to the volume total.
- `lockout clear`: release every locked-out AI (fluid primary, ventilator, anesthesia, insulin, surgical arm, knee exoskeleton): benched 3 times in 10 min (insulin: 10 h).
- `target default|permissive|head-injury`, `pressor early|default`: the clinician's MAP and pressor orders.
- `pca resume [reason]`: release the PCA interlock; with a reason, also over low SpO2 or MAP (logged).
- `pca bolus|lockout|limit|basal N`, `dose confirm nor|pca|midazolam`: program the PCA against the drug library; confirm one dose waiting beyond a soft limit.
- `new patient KG`, `same patient`: the handover.
- `model NAME`, `model confirm`: request a model update; make live a model that passed shadow evaluation.
- `guard on|off`, `treat on|off`: bench switches.

What each does and when it is refused: [`ifu.md`, Console commands](ifu.md#console-commands).

The guardian decides every alarm and its priority (`alarms=` in `cat /dev/infusion/status`); the dashboards only display them. See [`ifu.md`](ifu.md).


**ICU mode (two beds):**
```sh
scripts/icu-config.py                                  # policy/vitalloop-icu.pol + qnx/vitalloop-icu-secpol.slm.xml
EXTRA_OPTS="--secpol=secure --policy=$PWD/policy/vitalloop-icu.pol" scripts/build-image.sh vm-icu vm-key.pub
BED2_PORT=8082 CPUS=2 MEM=2G scripts/run-qemu.sh vm-icu &
SLM_CONFIG=vitalloop-icu-secpol.slm.xml scripts/deploy-qnx.sh vm-key pulse-build/install/bin
```
Open `http://localhost:8080/station.html`. Bed 2 runs as uids 2001-2011 (bed 1's 1001-1011 plus 1000), so no process of one bed shares a uid with the other; CI regenerates both files and checks that. The recorded two-bed runs (`icu-bed1`, `icu-bed2`) predate this regeneration: they ran an older generated policy (bed 2's controllers at uids 1011-1013, before the ventilator and PCA controllers existed).

**With Pulse (the results in the README).** Build Pulse yourself (about an hour, 6 GB RAM). Once the repository is public, a prebuilt tarball made by `scripts/package-release.sh` will be attached to the GitHub release: unpack it in the repo root (it fills `build-qnx/` and `pulse-data/`) and run `scripts/deploy-qnx.sh vm-key pulse-data`.
```sh
git clone https://gitlab.kitware.com/physiology/engine.git pulse && git -C pulse checkout 5e29e5b
python3 -m venv pulse-venv && pulse-venv/bin/pip install -r pulse/requirements.txt "cmake>=3.31"
mkdir pulse-build && cd pulse-build                     # native build: generates the data files and patient states
VIRTUAL_ENV=$PWD/../pulse-venv PATH=$PWD/../pulse-venv/bin:$PATH ../pulse-venv/bin/cmake -DCMAKE_BUILD_TYPE=Release \
  -DPython3_FIND_VIRTUALENV=ONLY -DPython3_EXECUTABLE=$PWD/../pulse-venv/bin/python ../pulse
VIRTUAL_ENV=$PWD/../pulse-venv PATH=$PWD/../pulse-venv/bin:$PATH cmake --build . -j3 && cd ..
PATH=$PWD/pulse-venv/bin:$PATH scripts/build-pulse-qnx.sh pulse pulse-build pulse-build-qnx   # QNX cross-build
scripts/build-qnx.sh pulse-build-qnx/install           # adds vl-patient-pulse
cmake -S . -B build-pulse -DVITALLOOP_PULSE=ON -DCMAKE_PREFIX_PATH=$PWD/pulse-build/install && cmake --build build-pulse
scripts/make-shock-state.sh pulse-build/install/bin    # the "patient arrives in shock" state for late starts
scripts/deploy-qnx.sh vm-key pulse-build/install/bin
```

**Models:** `models/*.vlm` with ed25519 signatures. The signing key is not in the repository: sign your own with `scripts/sign-model.sh` and put its public half into `qnx/model_sig.hpp`. `tests/train_mlp.py` trains (`--vlm` writes a model file), and `tests/pulse_collect.cpp` collects data and runs the host evaluations.

**Reproducing a run by hand:** `VL_SSH="ssh -p 2222 -i vm-key root@127.0.0.1" python3 tests/qnx_fault_run.py http://localhost:8080 on 5 out.json`.
- Before its scenario reset it enters the handover on the device console through `VL_SSH`, `new patient 77.19` (the bench weight exactly as the frames carry it, `kg=77.19`; `VL_WEIGHT` changes it). Without `VL_SSH` the guardian keeps the previous run's volume total and orders over the reset and alarms "new patient not confirmed", unless it was deployed with `VL_HANDOVER=0 scripts/deploy-qnx.sh ...` (every reset a new patient, as before the handover rule). `scripts/qnx-evidence.sh` gives every run `VL_SSH`. A refused handover fails the run, and after the reset the runner waits for the first frame of the new run judged by the guardian and fails unless it shows `handover` ok and the volume total started again (the dashboard frame carries `run` and `handover`).
- It runs the 40-minute scenario at 5x (about 8 minutes) and injects all faults.
- `VL_FAULTS=crash,hang` limits the faults; `VL_SCHEDULE=700:cpu-hog,900:model=v2` sets your own schedule.
- `VL_LATE=900` starts with a patient in shock; `VL_DECOMPRESS_AFTER=30` decompresses 30 s after the saturation alarm; `VL_HTTP_FLOOD=900:300` floods the dashboard.
- A schedule item starting with `@` is a console command, written to `/dev/infusion/ctl` through `VL_SSH` (e.g. `VL_SSH="ssh -p 2222 -i vm-key root@127.0.0.1" VL_EXTRA=840:@model\ confirm`). `VL_EXTRA` adds items to the default schedule; `VL_BED=icu|ward` runs a bedside scenario (Pulse).
- The second argument `off` switches the guardian off. `VL_FLAT_PRIO=1 scripts/deploy-qnx.sh ...` deploys without the priority plan: a bench comparison switch for the flat-priority twins, never a device setting. Without it, a device process (guardian, guard threads, pump, controllers) that cannot get its planned priority exits with status 1 and SLM reports it (`set_prio()`, `qnx/common.hpp`).
- Pulse runs at about 15x real time in QEMU on one vCPU, so keep the speed at 10 or below.

**64-bit Arm (aarch64):** `ARCH=aarch64le scripts/build-qnx.sh [pulse-build-qnx-aarch64/install]` builds every binary into `build-qnx-aarch64le/`. `ARCH=aarch64le scripts/build-pulse-qnx.sh ...` cross-builds Pulse for Arm. `ARCH=aarch64le scripts/build-image.sh vm-a64 vm-key.pub` builds the image; it needs `startup-qemu-virt` from the Software Center package `com.qnx.qnx800.target.qemuvirt`. `ARCH=aarch64le QEMU_BIN=<qemu-system-aarch64> scripts/run-qemu.sh vm-a64` boots it emulated. Without root, QEMU for Arm can be unpacked with `apt-get download qemu-system-arm && dpkg -x qemu-system-arm*.deb <dir>`. `ARCH=aarch64le scripts/deploy-qnx.sh ...` deploys.

**PLMS supervision of the guardian:** `SLM_CONFIG=vitalloop-plms-secpol.slm.xml` (secured image; `vitalloop-plms.slm.xml` without the policy). PLMS (`qnx/guardian.plms`) launches the guardian, which heartbeats every judge-loop iteration; three missed 500 ms heartbeats restart it.

**Encrypted records (fsencrypt):** run `scripts/vault-demo.sh vm-key [ssh port]`. **Signed binaries (QTD):** `scripts/qtd-demo.sh vm-key [ssh port]` shows the verification. To run the whole stack from a signed container: `VL_PATHTRUST=1 EXTRA_OPTS="--secpol=secure --policy=$PWD/policy/vitalloop.pol" scripts/build-image.sh vm-pt vm-key.pub`, then `VL_QTD=1 SLM_CONFIG=vitalloop-secpol.slm.xml scripts/deploy-qnx.sh vm-key <pulse data>` (signing key `../qtd-signing-key.pem`, made if missing).

**QTD (signed system partition): why it does not boot here.** `--qtd=yes --pathtrust=yes` (with or without `--qcfs`, with or without the policy) stops at "No system file system, giving up". A debug script run from the IFS showed `/dev` containing `hd0 hd0t177 hd0t179` only: the MBR has partition 2 with type 0xb9 (185, QTD), but devb-eide/io-blk exposes no `hd0t185`, so `mount -t qtd` has no device.
Further finding: with the system partition's MBR type patched from 185 to 178 after the build (a type devb-eide does
expose) and the generated `mount_fs.sh` pointed at `/dev/hd0t178`, the QTD system partition boots on the image
without the security policy (`/dev/hd0t178-fs on /system type qcfs`, `procnto -qt`). Under the policy the QTD mount is
refused ("Permission denied") although secpolmonitor, started at boot, logs no refused check and the key file is
readable; not resolved yet.

**Re-rendering the README and Devpost images:** `scripts/render-media.sh` (no QNX target needed). It serves the repository on a free localhost port, screenshots the web app (`web/app`, built from `site/`) in headless Chrome (`CHROME=` overrides; it falls back to an installed `google-chrome`) at fixed patient times, and rewrites `docs/media/` and `docs/twin-cpu-hog.png` from the recordings in `docs/qnx-runs/`: the hero GIF `two-patients.gif` (the home page's two-patients chart, `open-rogue-signal` vs `secure-rogue-signal`, assembled with ffmpeg), `hero-3d.png` (the 3D home hero at the refusal frame), `home.png`, `attack.png`, `or-arm.png`, `monitor-icu.png`, `monitor-apnea.png`, one `devices-<panel>.png` per therapy panel whose recording is committed, and the home page's operating-room still `site/src/pages/home/or-wall.webp` (rebuild the site after it changes). `dashboard-qnx.png` is no longer re-rendered: the engineering view it showed was cut (its route opens the bedside monitor). It prints the source recording of each image. Run it after re-recording a run, then check that the README alt texts still match the numbers. The routes take a paused time in the URL: `#/?still=<s>` (`&solo=1` for the chart alone), `#/attack?tab=<n>&t=<s>`, `#/product/bedside?run=<run>&t=<s>`, `#/product/arm?t=<s>`, `#/product/or?t=<s>`, `#/product?panel=<id>&t=<s>&solo=1`.
