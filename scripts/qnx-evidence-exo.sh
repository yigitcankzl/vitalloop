#!/bin/bash
# Record the knee exoskeleton runs (core/exo.hpp) on a secured target with two CPUs (CPUS=2 scripts/run-qemu.sh). This
# script deploys twice (vitalloop-exo-secpol.slm.xml): with the priority plan, then with flat priorities (VL_FLAT_PRIO=1:
# the device processes keep the default priority, as in the twin-cpu-hog runs), for the twin.
#   SSH_PORT=2223 HTTP_PORT=8090 scripts/qnx-evidence-exo.sh <ssh key> <pulse data dir>      RUNS="..." for a subset
set -eo pipefail
cd "$(dirname "$0")/.."
KEY=${1:?usage: qnx-evidence-exo.sh <ssh key> <pulse data dir>}; PULSE=${2:?pulse data dir}
R="ssh -q -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -p ${SSH_PORT:-2222} -i $KEY root@localhost"
D=docs/qnx-runs
want() { case " ${RUNS:-$*} " in *" $1 "*) return 0;; esac; return 1; }
deploy() { env "$@" VL_PF=1 SLM_CONFIG=vitalloop-exo-secpol.slm.xml scripts/deploy-qnx.sh "$KEY" "$PULSE" ${SSH_PORT:-2222} > /dev/null
           for i in $(seq 60); do curl -sf -m 3 localhost:${HTTP_PORT:-8080}/latest > /dev/null && break; sleep 2; done; }
run() { local name=$1; shift; want $name || { echo "== $name (skipped: not in RUNS)"; return; }; echo "== $name"; env VL_SSH="$R" VL_BED=or VL_LATE=0 "$@" python3 tests/qnx_fault_run.py http://localhost:${HTTP_PORT:-8080} on 5 $D/$name.json > $D/$name.txt || echo "(this run FAILED, see $name.txt; continuing)"; tail -4 $D/$name.txt; }
# Priority plan: the exercise; the runaway (hyperextension) at 400 s; then every other fault of the AI. The runaway lasts
# 300 frames (to 700 s): the AI keeps pushing into the wall after each rejoin and is locked out (3 benches in 10 min),
# so the clinician clears the lockout once it has ended (705 s); the next fault comes 55 s later, each starting with the
# AI in charge.
if want exo-plan || want exo-faults || want exo-runaway-unguarded; then
  deploy
  run exo-plan VL_SCHEDULE=1:@arm\ guard\ on,300:exercise,400:exo-hog VL_KNEE_EXPECT=safe
  run exo-faults VL_SCHEDULE=1:@arm\ guard\ on,300:exercise,400:exo-runaway,705:@lockout\ clear,760:exo-nan,800:exo-rogue,860:exo-hang VL_KNEE_EXPECT=safe VL_END=1000
  run exo-runaway-unguarded VL_SCHEDULE=1:@arm\ guard\ off,300:exercise,400:exo-runaway VL_KNEE_EXPECT=injured
fi
# The twin: the same exo-hog with flat priorities. The guard (a guardian thread) then runs at the default priority, below
# the AI's runaway at 38: it starves, the motor gets no command and its brake locks the knee mid-movement (a freeze: a
# fall risk when standing). With the plan (exo-plan above) the guard at 44 benches the AI and the fallback holds the leg.
if want exo-flat; then
  deploy VL_FLAT_PRIO=1
  # the hog may starve the dashboard and sshd too: the runner waits for the target (VL_GIVE_UP s), records the stall as
  # this twin's result (VL_FLAT_PRIO=1) and summarises from the frames after it
  run exo-flat VL_SCHEDULE=1:@arm\ guard\ on,300:exercise,400:exo-hog VL_FLAT_PRIO=1 VL_GIVE_UP=180
  deploy  # back to the priority plan
fi
