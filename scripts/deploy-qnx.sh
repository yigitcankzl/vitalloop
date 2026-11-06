#!/bin/sh
# Copy VitalLoop (binaries, dashboard, SLM config, Pulse data) to a running QNX target and start it under SLM.
#   scripts/deploy-qnx.sh <ssh key> <pulse native install bin dir> [port]
# Expects the QEMU port forwarding from run-qemu.sh (ssh on localhost:2222).
# SLM_CONFIG=vitalloop-secpol.slm.xml starts every process as its own security type.
# VL_FLAT_PRIO=1 leaves the device processes at the default priority (to show what the priority plan prevents).
set -e
KEY=${1:?ssh key}; PULSE_BIN=${2:?pulse install/bin with generated data}; PORT=${3:-2222}
cd "$(dirname "$0")/.."
S="-i $KEY -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR"
R="ssh -p $PORT $S root@127.0.0.1"
$R 'slay -f slm vl-monitor vl-controller vl-guardian vl-patient-pulse vl-patient vl-pump 2>/dev/null; rm -rf /data/vitalloop; mkdir -p /data/vitalloop/bin /data/vitalloop/log /data/vitalloop/pulse/states'
tar -cf - -C build-qnx vl-pump vl-patient vl-patient-pulse vl-guardian vl-controller vl-monitor | $R 'tar -xf - -C /data/vitalloop/bin'
tar -cf - web -C qnx vitalloop.slm.xml vitalloop-secpol.slm.xml | $R 'tar -xf - -C /data/vitalloop'
tar -cf - -C "$PULSE_BIN" substances environments patients config ecg nutrition PulseConfiguration.json states/StandardMale@0s.json \
  | $R 'tar -xf - -C /data/vitalloop/pulse'
$R "cd /data/vitalloop && ${VL_FLAT_PRIO:+VL_FLAT_PRIO=1} slm ${SLM_CONFIG:-vitalloop.slm.xml} > log/slm.log 2>&1 &"
echo "started; dashboard: http://localhost:8080"
