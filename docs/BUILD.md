# Build and run VitalLoop on QNX 8.0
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

**With the security policy enforced (and the packet filter):**
On the secured image, reboot the target before deploying again: the dashboard runs as uid 1006, which the operator's root shell may not signal, so `deploy-qnx.sh` cannot stop the old one.
```sh
EXTRA_OPTS="--secpol=secure --policy=$PWD/policy/vitalloop.pol" scripts/build-image.sh vm-secure vm-key.pub
CPUS=1 scripts/run-qemu.sh vm-secure &                 # one vCPU, as in the results
VL_PF=1 SLM_CONFIG=vitalloop-secpol.slm.xml scripts/deploy-qnx.sh vm-key pulse-build/install/bin
scripts/qnx-evidence.sh vm-key                         # every secured run above, into docs/qnx-runs/ (about 1.5 h)
```
The policy was generated on SDP 8.0.0 build 141. With a different SDP patch level, regenerate it with `--secpol=open` and `secpolgenerate` (see the header of `policy/vitalloop.pol`).

**ICU mode (two beds):**
```sh
scripts/icu-config.py                                  # policy/vitalloop-icu.pol + qnx/vitalloop-icu-secpol.slm.xml
EXTRA_OPTS="--secpol=secure --policy=$PWD/policy/vitalloop-icu.pol" scripts/build-image.sh vm-icu vm-key.pub
BED2_PORT=8082 CPUS=2 MEM=2G scripts/run-qemu.sh vm-icu &
SLM_CONFIG=vitalloop-icu-secpol.slm.xml scripts/deploy-qnx.sh vm-key pulse-build/install/bin
```
Open `http://localhost:8080/station.html`.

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

**Reproducing a run by hand:** `python3 tests/qnx_fault_run.py http://localhost:8080 on 5 out.json`.
- It runs the 40-minute scenario at 5x (about 8 minutes) and injects all faults.
- `VL_FAULTS=crash,hang` limits the faults; `VL_SCHEDULE=700:cpu-hog,900:model=v2` sets your own schedule.
- `VL_LATE=900` starts with a patient in shock; `VL_DECOMPRESS_AFTER=30` decompresses 30 s after the saturation alarm; `VL_HTTP_FLOOD=900:300` floods the dashboard.
- The second argument `off` switches the guardian off. `VL_FLAT_PRIO=1 scripts/deploy-qnx.sh ...` deploys without the priority plan.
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
