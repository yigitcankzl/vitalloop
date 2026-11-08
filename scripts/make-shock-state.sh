#!/bin/bash
# Create the Pulse state the QNX bench loads for a late start ("patient arrives in shock"): a StandardMale bleeding
# at severity 1 from 60 s, untreated, saved at 900 s as states/VitalLoopShock@900s.json in Pulse's install/bin.
#   scripts/make-shock-state.sh <pulse install/bin>      (needs build-pulse/pulse_collect)
set -eo pipefail
BIN=$(realpath "$(dirname "$0")/../build-pulse/pulse_collect")
cd "${1:?usage: make-shock-state.sh <pulse install/bin>}"
VL_SAVE=900:./states/VitalLoopShock@900s.json VL_LATE=99999 "$BIN" 1 1500 0 1 pi >/dev/null
ls -la states/VitalLoopShock@900s.json
