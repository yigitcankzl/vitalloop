#!/bin/bash
# Copy VitalLoop (binaries, dashboard, SLM configs and, optionally, Pulse data) to a running QNX target and
# start it under SLM.
#   scripts/deploy-qnx.sh <ssh key> [pulse data dir | -] [ssh port]
# Pulse data dir: Pulse's install/bin from a native build (or pulse-data/ from the release tarball).
# Without it ("-" or omitted) the target runs the simplified patient model (vl-patient) instead of Pulse.
# Expects the QEMU port forwarding from run-qemu.sh (ssh on localhost:2222).
# SLM_CONFIG=vitalloop-secpol.slm.xml starts every process as its own security type.
# VL_FLAT_PRIO=1 (bench comparison only, never a device setting) leaves the device processes at the default priority, to
#   show what the priority plan prevents (the flat twins twin-cpu-hog-L and exo-flat); see set_prio() in qnx/common.hpp.
# VL_HRT=1 runs the 1 kHz guards on the high-resolution timer instead of the clock tick (off: see docs/qnx-design.md).
# ARCH=aarch64le deploys the 64-bit Arm binaries (build-qnx-aarch64le/).
# VL_QTD=1 runs the VitalLoop binaries from a QTD container signed with ed448 (key ../qtd-signing-key.pem, made if
#   missing, outside the repository): verified by fs-qtd at mount, served by a loopback disk of type vl_signedfs_t,
#   mounted read-only on /data/vlsigned; the SLM configs then start the binaries from there.
# VL_UNGATED=1 lets the guardian install a model requested as "!NAME" at once, without shadow evaluation (only for the
#   update-twin comparison: one target gated, one not).
# VL_HANDOVER=0 lets every scenario reset start a new patient without the console's "new patient KG" (the bench before the
#   handover rule). Default: the guardian keeps the volume total and orders over an unconfirmed reset and alarms.
#   A deploy is a fresh device: the guardian's persisted state (/dev/shmem/vl-guardian*) is removed.
# The dashboard's bench channel (POST /cmd: faults, resets, speed) needs a bench token: VL_BENCH_TOKEN, else the one in
#   ../vl-bench-token (outside the repository; made if missing), given to every vl-monitor through its SLM config.
#   tests/qnx_fault_run.py and tests/twin_run.py read the same file; the dashboard asks for it once (or #bench=TOKEN).
# VL_PF=1 loads qnx/pf.conf into the packet filter: inbound traffic other than ssh and the dashboard is dropped.
# VL_FLIGHTREC=0 leaves out the secured configs' kernel flight recorder (tracelogger ring, /data/fr.kev; docs/qnx-design.md).
# Host link (tests/host_timed_faults.py): every SLM config starts vl-hostlink, which forwards "fault NAME" lines from
#   /dev/ser2 to the bench; the pump writes its actuator lines there. /dev/ser2 needs an image from scripts/build-image.sh
#   (its own devc-ser8250, type vl_ser2_t) booted with VL_SER2=<socket> scripts/run-qemu.sh. Without it vl-hostlink idles
#   and the pump runs without the link.
set -euo pipefail
KEY=${1:?usage: deploy-qnx.sh <ssh key> [pulse data dir | -] [ssh port]}
KEY=$(realpath "$KEY"); PULSE=${2:--}; PORT=${3:-2222}
[ "$PULSE" = - ] || PULSE=$(realpath "$PULSE")
cd "$(dirname "$0")/.."
BQ=build-qnx$([ "${ARCH:-x86_64}" = x86_64 ] || echo "-$ARCH"); TA=${ARCH:-x86_64}
S="-i $KEY -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR"
R="ssh -p $PORT $S root@127.0.0.1"
BINS="vl-pump vl-patient vl-guardian vl-controller vl-monitor vl-bedctl  vl-arm vl-armctl vl-t1d vl-knee vl-kneectl vl-hostlink"
if [ "$PULSE" != - ]; then
  [ -f "$PULSE/states/StandardMale@0s.json" ] || { echo "no Pulse data in $PULSE (states/StandardMale@0s.json missing)"; exit 1; }
  [ -x $BQ/vl-patient-pulse ] || { echo "build-qnx/vl-patient-pulse missing: scripts/build-qnx.sh <pulse qnx install>"; exit 1; }
  BINS="$BINS vl-patient-pulse"
fi
for b in $BINS; do [ -x $BQ/$b ] || { echo "$BQ/$b missing: run scripts/build-qnx.sh"; exit 1; }; done
[ "$(cat $BQ/SOURCE 2>/dev/null)" = "$(scripts/qnx-src-id.sh)" ] ||
  { echo "$BQ was not built from the current qnx/, core/, sim/ sources: run scripts/build-qnx.sh"; exit 1; }

$R 'slay -f slm server-monitor vl-hostlink vl-monitor vl-bedctl vl-armctl vl-arm vl-t1d vl-knee vl-kneectl vl-controller vl-guardian vl-patient-pulse vl-patient vl-pump 2>/dev/null; rm -f /dev/shmem/vl-guardian*; rm -rf /data/vitalloop; mkdir -p /data/vitalloop/bin /data/vitalloop/log /data/vitalloop/pulse/states'
tar -cf - -C $BQ $BINS | $R 'tar -xf - -C /data/vitalloop/bin'
tar -cf - -C "${QNX_TARGET:?source qnxsdp-env.sh}/$TA/sbin" server-monitor | $R 'tar -xf - -C /data/vitalloop/bin'  # kernel-assisted pump watchdog
tar -cf - -C "$QNX_TARGET/$TA" usr/sbin/plms usr/lib/libplms.so.1 | $R 'mkdir -p /data/vitalloop/lib && tar -xf - -C /data/vitalloop && mv /data/vitalloop/usr/sbin/plms /data/vitalloop/bin/ && mv /data/vitalloop/usr/lib/libplms.so.1 /data/vitalloop/lib/ && rm -rf /data/vitalloop/usr'  # PLMS (optional supervisor of the guardian)
tar -cf - -C qnx guardian.plms guardian-secpol.plms | $R 'tar -xf - -C /data/vitalloop'
tar -cf - models | $R 'tar -xf - -C /data/vitalloop'   # model files for hot updates (with their signatures)
if [ "$PULSE" != - ]; then
  tar -cf - web -C qnx vitalloop.slm.xml vitalloop-secpol.slm.xml vitalloop-icu-secpol.slm.xml vitalloop-or-secpol.slm.xml vitalloop-ap-secpol.slm.xml vitalloop-exo-secpol.slm.xml vitalloop-plms.slm.xml vitalloop-plms-secpol.slm.xml | $R 'tar -xf - -C /data/vitalloop'
  tar -cf - -C "$PULSE" substances environments patients config ecg nutrition PulseConfiguration.json states/StandardMale@0s.json states/VitalLoopShock@900s.json \
    | $R 'tar -xf - -C /data/vitalloop/pulse'
else  # same configs, launching the simplified patient
  tar -cf - web | $R 'tar -xf - -C /data/vitalloop'
  for c in vitalloop.slm.xml vitalloop-secpol.slm.xml vitalloop-icu-secpol.slm.xml vitalloop-or-secpol.slm.xml vitalloop-ap-secpol.slm.xml vitalloop-exo-secpol.slm.xml vitalloop-plms.slm.xml vitalloop-plms-secpol.slm.xml; do
    sed 's|bin/vl-patient-pulse|bin/vl-patient|' qnx/$c | $R "cat > /data/vitalloop/$c"
  done
fi
if [ -n "${VL_UNGATED:-}" ]; then
  $R 'for c in /data/vitalloop/*.slm.xml; do sed -i "/<SLM:component name=\"vl-guardian\">/a\\        <SLM:envvar>VL_UNGATED_UPDATES=1</SLM:envvar>" $c; done'
fi
if [ "${VL_HANDOVER:-}" = 0 ]; then
  $R 'for c in /data/vitalloop/*.slm.xml; do sed -i "/<SLM:component name=\"vl-guardian\">/a\\        <SLM:envvar>VL_HANDOVER=0</SLM:envvar>" $c; done'
fi
# The kernel flight recorder (the secured SLM configs' "flightrec" tracelogger, and VL_FLIGHTREC=1 for the guardian):
# the previous deploy's recorder is stopped; VL_FLIGHTREC=0 leaves it out, and so does VL_QTD=1 (SLM then runs as
# vl_slm_t, which has no trace ability, and could only start binaries from the signed container).
$R 'slay -f tracelogger 2>/dev/null' || true
# SLM under a security policy needs a type for every component, and the recorder needs the operator's trace ability:
# so it is started here, from the operator's shell (user_root_t), not by SLM; the SLM block is always taken out.
$R 'for c in /data/vitalloop/*.slm.xml; do sed -i "/<!-- Kernel flight recorder/,/<\/SLM:component>/d" $c; done'
if [ "${VL_FLIGHTREC:-1}" = 0 ] || [ -n "${VL_QTD:-}" ]; then
  $R 'for c in /data/vitalloop/*.slm.xml; do sed -i "/VL_FLIGHTREC=1/d" $c; done'
elif $R 'grep -q VL_FLIGHTREC=1 /data/vitalloop/*.slm.xml'; then
  $R 'on -d /system/bin/tracelogger -r -w -S 8M -f /data/fr.kev > /data/vitalloop/log/flightrec.log 2>&1' || true
fi
BT=$(realpath ..)/vl-bench-token
[ -n "${VL_BENCH_TOKEN:-}" ] || { [ -s "$BT" ] || (umask 077; od -An -N16 -tx1 /dev/urandom | tr -d ' \n' > "$BT"); VL_BENCH_TOKEN=$(cat "$BT"); }
case "$VL_BENCH_TOKEN" in *[!0-9a-zA-Z_-]*) echo "VL_BENCH_TOKEN: letters, digits, - and _ only"; exit 1;; esac
$R "for c in /data/vitalloop/*.slm.xml; do sed -i '/<SLM:component name=\"vl-monitor/a\\        <SLM:envvar>VL_BENCH_TOKEN=$VL_BENCH_TOKEN</SLM:envvar>' \$c; chmod 600 \$c; done"
if [ -n "${VL_PF:-}" ]; then  # (pfctl warns about a missing /etc/pf.os: OS fingerprints are not used here)
  $R 'cat > /data/vitalloop/pf.conf; pfctl -q -f /data/vitalloop/pf.conf 2>/dev/null; pfctl -e 2>/dev/null; pfctl -s info | head -1' < qnx/pf.conf
fi
# slm -R: up to 20 recoveries per component and minute (SLM's default is 2/min, which a burst of faults exceeds: SLM
# then stops restarting the component). The demo runs at 5-10x real time, so faults come in quick succession.
if [ -n "${VL_QTD:-}" ]; then
  QK=$(realpath ..)/qtd-signing-key.pem; W=$(mktemp -d)
  [ -f "$QK" ] || openssl genpkey -algorithm ed448 -out "$QK"
  openssl pkey -in "$QK" -pubout -out $W/pub.pem
  { echo "[blksize=4096]"; echo "[num_sectors=98304]"; echo "[uid=0 gid=0 dperms=755 type=dir] /"; echo "[uid=0 gid=0 dperms=755 type=dir] /bin"
    echo "[uid=0 gid=0 dperms=755 type=dir] /lib"; echo "[uid=0 gid=0 perms=555]"
    for b in $BINS; do echo "bin/$b=$PWD/$BQ/$b"; done
    echo "bin/server-monitor=$QNX_TARGET/$TA/sbin/server-monitor"; echo "bin/plms=$QNX_TARGET/$TA/usr/sbin/plms"
    echo "lib/libc++.so.2=$QNX_TARGET/$TA/usr/lib/libc++.so.2"; echo "lib/libplms.so.1=$QNX_TARGET/$TA/usr/lib/libplms.so.1"
    echo "bin/slm=$QNX_TARGET/$TA/usr/sbin/slm"; echo "lib/libexpat.so.2=$QNX_TARGET/$TA/usr/lib/libexpat.so.2"; } > $W/vl.build
  mkqnx6fsimg $W/vl.build $W/vl.qnx6 >/dev/null
  mkqfs qtd -B 4096 -H sha512-256 -K "$QK" -S eddsa-448 -o $W/vl-signed.qtd $W/vl.qnx6 >/dev/null
  tar -cf - -C $W vl-signed.qtd pub.pem | $R 'mkdir -p /data/qtd && tar -xf - -C /data/qtd'
  tar -cf - -C "$QNX_TARGET/$TA" lib/dll/fs-qtd.so | $R 'tar -xf - -C /data/qtd'
  rm -rf $W
  $R 'umount /data/vlsigned 2>/dev/null; umount /dev/vls0-fs 2>/dev/null; slay -f devb-loopback 2>/dev/null; sleep 1; mkdir -p /data/vlsigned
    LD_LIBRARY_PATH=/data/qtd/lib/dll:/proc/boot:/system/lib:/system/lib/dll nohup on -T vl_signedfs_t devb-loopback loopback ro,fd=/data/qtd/vl-signed.qtd,prefix=vls > /data/qtd/loopback.log 2>&1 < /dev/null &
    sleep 3; mount -t qtd -o key=/data/qtd/pub.pem,trusted /dev/vls0 /dev/vls0-fs && mount -t qnx6 -o ro,trusted /dev/vls0-fs /data/vlsigned && echo "QTD: signed binaries verified and mounted trusted on /data/vlsigned"
    for c in /data/vitalloop/*.slm.xml /data/vitalloop/*.plms; do sed -i "s|/data/vitalloop/bin/|/data/vlsigned/bin/|g; s|/data/vitalloop/lib|/data/vlsigned/lib|g" $c; done'
fi
# Root owns what root runs or reads: tar keeps the host's uid (1000, the image's qnxuser), which could otherwise replace
# the root-run guardian or edit the SLM configs. No group or other write: binaries 0755, data 0644, SLM configs stay 0600.
$R 'chown -R 0:0 /data/vitalloop && chmod -R go-w /data/vitalloop && { [ ! -d /data/qtd ] || { chown -R 0:0 /data/qtd && chmod -R go-w /data/qtd; }; }' ||
  echo "deploy: could not give /data/vitalloop to root:root (continuing)"
# With VL_QTD, SLM itself runs from the signed container as vl_slm_t (no untrusted_exec): on a pathtrust image it can
# then only start binaries from the trusted container.
LIBP=$([ -n "${VL_QTD:-}" ] && echo "LD_LIBRARY_PATH=/data/vlsigned/lib:/proc/boot" || true)
SLMB=$([ -n "${VL_QTD:-}" ] && echo "on -T vl_slm_t /data/vlsigned/bin/slm" || echo slm)
$R "cd /data/vitalloop && $LIBP ${VL_FLAT_PRIO:+VL_FLAT_PRIO=1} ${VL_HRT:+VL_HRT=$VL_HRT} $SLMB -R 20/min ${SLM_CONFIG:-vitalloop.slm.xml} > log/slm.log 2>&1 &"
echo "started ($([ "$PULSE" != - ] && echo Pulse || echo simplified) patient); dashboard on the target's port 8080"
echo "bench channel token in $BT (dashboard: http://localhost:8080/#bench=<token>)"
$R '[ -e /dev/ser2 ] && echo "host link: /dev/ser2 present (log/hostlink.log: forwarding, or idle when refused)" || echo "host link: no /dev/ser2: vl-hostlink idles"' || true
