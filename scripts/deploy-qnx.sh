#!/bin/bash
# Copy VitalLoop (binaries, dashboard, SLM configs and, optionally, Pulse data) to a running QNX target and
# start it under SLM.
#   scripts/deploy-qnx.sh <ssh key> [pulse data dir | -] [ssh port]
# Pulse data dir: Pulse's install/bin from a native build (or pulse-data/ from the release tarball).
# Without it ("-" or omitted) the target runs the simplified patient model (vl-patient) instead of Pulse.
# Expects the QEMU port forwarding from run-qemu.sh (ssh on localhost:2222).
# SLM_CONFIG=vitalloop-secpol.slm.xml starts every process as its own security type.
# VL_FLAT_PRIO=1 leaves the device processes at the default priority (to show what the priority plan prevents).
set -euo pipefail
KEY=${1:?usage: deploy-qnx.sh <ssh key> [pulse data dir | -] [ssh port]}
KEY=$(realpath "$KEY"); PULSE=${2:--}; PORT=${3:-2222}
[ "$PULSE" = - ] || PULSE=$(realpath "$PULSE")
cd "$(dirname "$0")/.."
S="-i $KEY -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR"
R="ssh -p $PORT $S root@127.0.0.1"
BINS="vl-pump vl-patient vl-guardian vl-controller vl-monitor"
if [ "$PULSE" != - ]; then
  [ -f "$PULSE/states/StandardMale@0s.json" ] || { echo "no Pulse data in $PULSE (states/StandardMale@0s.json missing)"; exit 1; }
  [ -x build-qnx/vl-patient-pulse ] || { echo "build-qnx/vl-patient-pulse missing: scripts/build-qnx.sh <pulse qnx install>"; exit 1; }
  BINS="$BINS vl-patient-pulse"
fi
for b in $BINS; do [ -x build-qnx/$b ] || { echo "build-qnx/$b missing: run scripts/build-qnx.sh"; exit 1; }; done

$R 'slay -f slm vl-monitor vl-controller vl-guardian vl-patient-pulse vl-patient vl-pump 2>/dev/null; rm -rf /data/vitalloop; mkdir -p /data/vitalloop/bin /data/vitalloop/log /data/vitalloop/pulse/states'
tar -cf - -C build-qnx $BINS | $R 'tar -xf - -C /data/vitalloop/bin'
if [ "$PULSE" != - ]; then
  tar -cf - web -C qnx vitalloop.slm.xml vitalloop-secpol.slm.xml | $R 'tar -xf - -C /data/vitalloop'
  tar -cf - -C "$PULSE" substances environments patients config ecg nutrition PulseConfiguration.json states/StandardMale@0s.json \
    | $R 'tar -xf - -C /data/vitalloop/pulse'
else  # same configs, launching the simplified patient
  tar -cf - web | $R 'tar -xf - -C /data/vitalloop'
  for c in vitalloop.slm.xml vitalloop-secpol.slm.xml; do
    sed 's|bin/vl-patient-pulse|bin/vl-patient|' qnx/$c | $R "cat > /data/vitalloop/$c"
  done
fi
$R "cd /data/vitalloop && ${VL_FLAT_PRIO:+VL_FLAT_PRIO=1} slm ${SLM_CONFIG:-vitalloop.slm.xml} > log/slm.log 2>&1 &"
echo "started ($([ "$PULSE" != - ] && echo Pulse || echo simplified) patient); dashboard on the target's port 8080"
