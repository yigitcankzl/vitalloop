#!/bin/bash
# Copy VitalLoop (binaries, dashboard, SLM configs and, optionally, Pulse data) to a running QNX target and
# start it under SLM.
#   scripts/deploy-qnx.sh <ssh key> [pulse data dir | -] [ssh port]
# Pulse data dir: Pulse's install/bin from a native build (or pulse-data/ from the release tarball).
# Without it ("-" or omitted) the target runs the simplified patient model (vl-patient) instead of Pulse.
# Expects the QEMU port forwarding from run-qemu.sh (ssh on localhost:2222).
# SLM_CONFIG=vitalloop-secpol.slm.xml starts every process as its own security type.
# VL_FLAT_PRIO=1 leaves the device processes at the default priority (to show what the priority plan prevents).
# ARCH=aarch64le deploys the 64-bit Arm binaries (build-qnx-aarch64le/).
# VL_PF=1 loads qnx/pf.conf into the packet filter: inbound traffic other than ssh and the dashboard is dropped.
set -euo pipefail
KEY=${1:?usage: deploy-qnx.sh <ssh key> [pulse data dir | -] [ssh port]}
KEY=$(realpath "$KEY"); PULSE=${2:--}; PORT=${3:-2222}
[ "$PULSE" = - ] || PULSE=$(realpath "$PULSE")
cd "$(dirname "$0")/.."
BQ=build-qnx$([ "${ARCH:-x86_64}" = x86_64 ] || echo "-$ARCH"); TA=${ARCH:-x86_64}
S="-i $KEY -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR"
R="ssh -p $PORT $S root@127.0.0.1"
BINS="vl-pump vl-patient vl-guardian vl-controller vl-monitor"
if [ "$PULSE" != - ]; then
  [ -f "$PULSE/states/StandardMale@0s.json" ] || { echo "no Pulse data in $PULSE (states/StandardMale@0s.json missing)"; exit 1; }
  [ -x $BQ/vl-patient-pulse ] || { echo "build-qnx/vl-patient-pulse missing: scripts/build-qnx.sh <pulse qnx install>"; exit 1; }
  BINS="$BINS vl-patient-pulse"
fi
for b in $BINS; do [ -x $BQ/$b ] || { echo "$BQ/$b missing: run scripts/build-qnx.sh"; exit 1; }; done

$R 'slay -f slm server-monitor vl-monitor vl-controller vl-guardian vl-patient-pulse vl-patient vl-pump 2>/dev/null; rm -rf /data/vitalloop; mkdir -p /data/vitalloop/bin /data/vitalloop/log /data/vitalloop/pulse/states'
tar -cf - -C $BQ $BINS | $R 'tar -xf - -C /data/vitalloop/bin'
tar -cf - -C "${QNX_TARGET:?source qnxsdp-env.sh}/$TA/sbin" server-monitor | $R 'tar -xf - -C /data/vitalloop/bin'  # kernel-assisted pump watchdog
tar -cf - -C "$QNX_TARGET/$TA" usr/sbin/plms usr/lib/libplms.so.1 | $R 'mkdir -p /data/vitalloop/lib && tar -xf - -C /data/vitalloop && mv /data/vitalloop/usr/sbin/plms /data/vitalloop/bin/ && mv /data/vitalloop/usr/lib/libplms.so.1 /data/vitalloop/lib/ && rm -rf /data/vitalloop/usr'  # PLMS (optional supervisor of the guardian)
tar -cf - -C qnx guardian.plms guardian-secpol.plms | $R 'tar -xf - -C /data/vitalloop'
tar -cf - models | $R 'tar -xf - -C /data/vitalloop'   # model files for hot updates (with their signatures)
if [ "$PULSE" != - ]; then
  tar -cf - web -C qnx vitalloop.slm.xml vitalloop-secpol.slm.xml vitalloop-icu-secpol.slm.xml vitalloop-plms.slm.xml vitalloop-plms-secpol.slm.xml | $R 'tar -xf - -C /data/vitalloop'
  tar -cf - -C "$PULSE" substances environments patients config ecg nutrition PulseConfiguration.json states/StandardMale@0s.json states/VitalLoopShock@900s.json \
    | $R 'tar -xf - -C /data/vitalloop/pulse'
else  # same configs, launching the simplified patient
  tar -cf - web | $R 'tar -xf - -C /data/vitalloop'
  for c in vitalloop.slm.xml vitalloop-secpol.slm.xml vitalloop-icu-secpol.slm.xml vitalloop-plms.slm.xml vitalloop-plms-secpol.slm.xml; do
    sed 's|bin/vl-patient-pulse|bin/vl-patient|' qnx/$c | $R "cat > /data/vitalloop/$c"
  done
fi
if [ -n "${VL_PF:-}" ]; then  # (pfctl warns about a missing /etc/pf.os: OS fingerprints are not used here)
  $R 'cat > /data/vitalloop/pf.conf; pfctl -q -f /data/vitalloop/pf.conf 2>/dev/null; pfctl -e 2>/dev/null; pfctl -s info | head -1' < qnx/pf.conf
fi
# slm -R: up to 20 recoveries per component and minute (SLM's default is 2/min, which a burst of faults exceeds: SLM
# then stops restarting the component). The demo runs at 5-10x real time, so faults come in quick succession.
$R "cd /data/vitalloop && ${VL_FLAT_PRIO:+VL_FLAT_PRIO=1} slm -R 20/min ${SLM_CONFIG:-vitalloop.slm.xml} > log/slm.log 2>&1 &"
echo "started ($([ "$PULSE" != - ] && echo Pulse || echo simplified) patient); dashboard on the target's port 8080"
