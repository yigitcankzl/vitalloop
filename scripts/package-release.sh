#!/bin/bash
# Package prebuilt QNX 8.0 x86_64 binaries (and Pulse runtime data) so a judge can skip the hour-long Pulse build.
#   scripts/package-release.sh [pulse data dir]   ->  dist/vitalloop-qnx8-x86_64.tar.gz
# Unpack in the repo root: it fills build-qnx/ and pulse-data/, then
#   scripts/deploy-qnx.sh <ssh key> pulse-data
# The QNX image itself is not included (build it with scripts/build-image.sh and your own SDP).
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p dist
STAGE=$(mktemp -d)
mkdir -p "$STAGE/build-qnx"
cp build-qnx/vl-pump build-qnx/vl-patient build-qnx/vl-guardian build-qnx/vl-controller build-qnx/vl-monitor build-qnx/vl-bedctl "$STAGE/build-qnx/"
if [ -n "${1:-}" ]; then
  cp build-qnx/vl-patient-pulse "$STAGE/build-qnx/"
  mkdir -p "$STAGE/pulse-data/states"
  (cd "$1" && cp -r substances environments patients config ecg nutrition PulseConfiguration.json "$STAGE/pulse-data/" && cp states/StandardMale@0s.json states/VitalLoopShock@900s.json "$STAGE/pulse-data/states/")
fi
git rev-parse --short HEAD > "$STAGE/build-qnx/VERSION"
tar -czf dist/vitalloop-qnx8-x86_64.tar.gz -C "$STAGE" .
rm -rf "$STAGE"
ls -la dist/vitalloop-qnx8-x86_64.tar.gz
