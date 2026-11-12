#!/bin/bash
# Record the insulin pump runs (core/insulin.hpp) on a secured target deployed with the insulin pump:
#   VL_PF=1 SLM_CONFIG=vitalloop-ap-secpol.slm.xml scripts/deploy-qnx.sh <ssh key> <pulse data> 2223
#   SSH_PORT=2223 HTTP_PORT=8090 scripts/qnx-evidence-ap.sh <ssh key>       RUNS="..." for a subset
# One frame is one minute of the person's day: a 24-hour day is the first 1440 frames of a run (breakfast 50 g at 7:00,
# lunch 70 g at 12:00, dinner 80 g at 19:00). The trauma patient of the same deployment is not bleeding (bed=or) and
# plays no part. Each run: event log + reaction table + the pump's summary (.txt), every frame (.json).
set -eo pipefail
cd "$(dirname "$0")/.."
KEY=${1:?usage: qnx-evidence-ap.sh <ssh key>}
R="ssh -q -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -p ${SSH_PORT:-2222} -i $KEY root@localhost"
D=docs/qnx-runs
run() { local name=$1; shift; case " ${RUNS:-$name} " in *" $name "*) ;; *) echo "== $name (skipped: not in RUNS)"; return;; esac; echo "== $name"; env VL_SSH="$R" VL_BED=or VL_LATE=0 "$@" python3 tests/qnx_fault_run.py http://localhost:${HTTP_PORT:-8080} on 5 $D/$name.json > $D/$name.txt || echo "(this run FAILED, see $name.txt; continuing)"; tail -4 $D/$name.txt; }
# a day with the AI, no faults
run ap-day VL_SCHEDULE=1:@arm\ guard\ on VL_BG_MIN=70 VL_END=1500
# the AI's output x4 from 10:00 (a units confusion), through lunch: guarded, and the same day with the whole guardian
# switched off for the comparison (guard=off on the device console, through VL_SSH: every therapy unguarded; the trauma
# patient is not bleeding). The day ends at minute 1440 (vl-t1d stops there): each run ends at 1500.
run ap-overdose VL_SCHEDULE=600:ins-overdose VL_BG_MIN=60 VL_END=1500
run ap-overdose-unguarded VL_SCHEDULE=600:ins-overdose VL_GUARD=off VL_END=1500
# its other faults: non-finite, the rogue (the pump directly, the fluid slot), a hang
run ap-faults VL_SCHEDULE=300:ins-nan,500:ins-rogue,900:ins-hang VL_BG_MIN=70 VL_END=1500
