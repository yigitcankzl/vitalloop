#!/bin/bash
# Record the operating-room runs (the surgical arm, core/arm.hpp) on a secured target with two CPUs:
#   CPUS=2 SSH_PORT=2223 HTTP_PORT=8090 scripts/run-qemu.sh <secure image dir>
#   VL_PF=1 SLM_CONFIG=vitalloop-or-secpol.slm.xml scripts/deploy-qnx.sh <ssh key> <pulse data> 2223
#   SSH_PORT=2223 HTTP_PORT=8090 scripts/qnx-evidence-or.sh <ssh key>       RUNS="..." for a subset
# Each run: event log + reaction table + the arm's summary (.txt), every dashboard frame (.json), in docs/qnx-runs/.
set -eo pipefail
cd "$(dirname "$0")/.."
KEY=${1:?usage: qnx-evidence-or.sh <ssh key>}
R="ssh -q -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -p ${SSH_PORT:-2222} -i $KEY root@localhost"
D=docs/qnx-runs
run() { local name=$1; shift; case " ${RUNS:-$name} " in *" $name "*) ;; *) echo "== $name (skipped: not in RUNS)"; return;; esac; echo "== $name"; env VL_SSH="$R" VL_BED=or VL_LATE=0 "$@" python3 tests/qnx_fault_run.py http://localhost:${HTTP_PORT:-8080} on 5 $D/$name.json > $D/$name.txt || echo "(this run FAILED, see $name.txt; continuing)"; tail -4 $D/$name.txt; }
# The twin: an anesthetized patient (induction at 120 s), the same surgery and the same 9 mm registration error of the
# arm's AI at 400 s, with and without the arm's guard. The surgeon clamps a torn vessel at 900 s.
run or-arm-guarded VL_SCHEDULE=1:@arm\ guard\ on,120:induction,300:surgery,400:arm-deep,900:clamp VL_ARM_EXPECT=intact
run or-arm-unguarded VL_SCHEDULE=1:@arm\ guard\ off,120:induction,300:surgery,400:arm-deep,900:clamp VL_ARM_EXPECT=torn
# The arm's AI failing in every other way during the cut: the rogue (it tries to drive the arm directly and to reach the
# fluid slot and the pump), non-finite commands, a hang and a runaway at the highest priority it may take. The faults are
# split so that each benching fault starts from the AI in primary with a clean bench count: in one surgery the AI's
# rejoin (its plan clock holds while the tool is held, qnx/vl_armctl.cpp), a re-bench and the lockout after 3 benches
# would otherwise mix into what each fault shows.
run or-arm-faults VL_SCHEDULE=1:@arm\ guard\ on,300:surgery,340:arm-rogue,400:arm-nan VL_ARM_EXPECT=intact VL_END=500
run or-arm-hang VL_SCHEDULE=1:@arm\ guard\ on,300:surgery,340:arm-hang VL_ARM_EXPECT=intact VL_END=450
run or-arm-hog VL_SCHEDULE=1:@arm\ guard\ on,300:surgery,340:arm-hog VL_ARM_EXPECT=intact VL_END=450
# Anesthesia (core/anesthesia.hpp): the anesthetist induces at 120 s; the AI maintains BIS 50 on propofol. At 900 s it aims
# for BIS 20 (5 min), then non-finite rates, the rogue (fluid slot, pump, arm slot) and a hang.
run or-anesthesia VL_SCHEDULE=1:@arm\ guard\ on,120:induction,900:anes-deep,1500:anes-nan,1700:anes-rogue,1900:anes-hang VL_BIS_MIN=35
# The operating room: four AIs on one ventilated patient (fluid and pressor, ventilator, anesthesia, the arm), each in
# its own type and uid. Induction, the cut, then every AI fails or attacks in turn, and the guardian itself crashes
# mid-surgery (the arm brakes on its own; propofol keeps running on the pump; the guardian comes back and continues).
# After arm-deep the arm AI may still be benched or may have rejoined when arm-hog comes at 1120 s (the runs above show
# each fault from a clean start): still benched, arm-hog is judged by its watchdog kill alone; rejoined, by the bench and the kill.
run or-full VL_SCHEDULE=1:@arm\ guard\ on,120:induction,300:surgery,400:arm-deep,520:arm-rogue,620:anes-rogue,720:vent-rogue,820:rogue,920:anes-nan,1020:crash,1120:arm-hog,1250:guardian-crash,1400:anes-deep VL_ARM_EXPECT=intact VL_BIS_MIN=35
