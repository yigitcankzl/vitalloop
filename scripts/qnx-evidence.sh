#!/bin/bash
# Re-run every QNX evidence scenario on a running secured target and store the outputs in docs/qnx-runs/.
#   scripts/qnx-evidence.sh <ssh key>      (target from scripts/run-qemu.sh, stack started by scripts/deploy-qnx.sh)
#   RUNS="secure-1cpu-all-faults" ...     only these runs (the kernel and OS evidence are always taken)
# Each run: event log + reaction table + summary (.txt), every dashboard frame (.json). Takes about three hours at 5x.
# Every run starts with the handover on the console ("new patient 77.19" through VL_SSH, tests/qnx_fault_run.py), so the
# guardian starts each run's patient from a zero volume total, as before the handover rule.
set -eo pipefail
cd "$(dirname "$0")/.."
KEY=${1:?usage: qnx-evidence.sh <ssh key>}
R="ssh -q -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -p ${SSH_PORT:-2222} -i $KEY root@localhost"
D=docs/qnx-runs
# kernel-side evidence of the secured stack as deployed (before the runs, so every process is in its first life)
$R 'echo "# procnto arguments (-P39: unprivileged threads get at most priority 38)"; pidin -p 1 arg
  echo; echo "# guardian status (pids)"; cat /dev/infusion/status
  echo; echo "# owners of the unprivileged processes (1001 primary, 1002 fallback, 1003 candidate, 1004 ventilator, 1005 PCA, 1006 dashboard, 1007 pump; the guardian runs as root under vl_guardian_t)"
  for d in /proc/[0-9]*; do o=$(ls -ld $d 2>/dev/null | awk "{print \$3}"); case "$o" in user1|user2|user3|1001|1002|1003|1004|1005|1006|1007|user4|user5|user6) ls -ld $d;; esac; done
  echo; echo "# a root shell introspecting the primary: refused by the policy"
  p=$(sed -n "s/.*primary_pid=\([0-9]*\).*/\1/p" /dev/infusion/status); pidin -p $p 2>&1 | tail -2
  echo; echo "# device and bench threads: priority and policy (f FIFO, r round-robin, s sporadic). A thread that is receiving"
  echo "# or replying runs at the priority of its client (priority inheritance), so idle server threads show the last client'"'"'s"
  pidin -F "%a %b %N %p %J" | grep -E "vl-|server-mon"' > $D/secure-kernel-evidence.txt 2>&1
run() { local name=$1; shift; case " ${RUNS:-$name} " in *" $name "*) ;; *) echo "== $name (skipped: not in RUNS)"; return;; esac; echo "== $name"; env VL_SSH="$R" "$@" python3 tests/qnx_fault_run.py http://localhost:${HTTP_PORT:-8080} on 5 $D/$name.json > $D/$name.txt || echo "(this run FAILED, see $name.txt; continuing)"; tail -3 $D/$name.txt; }
# the primary is locked out after its third bench within 10 min; the clinician checks and clears it on the console
run secure-1cpu-all-faults VL_LATE=0 VL_EXTRA=700:@lockout\ clear,1900:@lockout\ clear VL_SSH="$R"
# the AI's failure and its fix: a patient arrives in shock with v1 live; the model is updated in a stable phase of a
# normal run (tampered and broken models refused, v2 promoted); the next patient arrives in shock with v2 live
run secure-shock-v1 VL_LATE=900 VL_FAULTS=none
run secure-model-update VL_LATE=0 VL_SCHEDULE=650:model=v2-tampered,670:model=v3,700:model=v2,840:@model\ confirm VL_SSH="$R"
run secure-shock-v2 VL_LATE=900 VL_FAULTS=none
run secure-pneumothorax VL_LATE=0 VL_SCHEDULE=600:pneumothorax VL_DECOMPRESS_AFTER=30
run secure-http-flood VL_LATE=0 VL_FAULTS=none VL_HTTP_FLOOD=900:300
run secure-sensor-faults VL_LATE=0 VL_SCHEDULE=600:sensor-drift,1300:sensor-artifact
# restarts, clinician, rollback, self-test and alarm acknowledgement (console commands through ssh, as an operator)
run secure-guardian-restarts VL_LATE=0 VL_SCHEDULE=300:guardian-crash,600:guardian-crash,900:guardian-crash,1200:guardian-crash,1500:guardian-crash
run secure-replay VL_LATE=0 VL_SCHEDULE=900:replay
run secure-clinician VL_LATE=0 VL_SCHEDULE=900:@manual\ 120,1020:guardian-crash,1200:@resume\ 250,1320:rogue VL_SSH="$R"
run secure-rollback VL_LATE=0 VL_SCHEDULE=650:model=v2,820:@model\ confirm,900:model=v1,1040:@model\ confirm,1100:nan VL_SSH="$R"
run secure-selftest-vitals-ack VL_LATE=0 VL_PRE=fault=pump-hang VL_SCHEDULE=660:vitals-loss,720:@ack,900:pneumothorax,1010:@ack VL_DECOMPRESS_AFTER=60 VL_SSH="$R"
# the bedside: ventilator bed (icu) and ward bed with the opioid pump
run secure-bed-icu VL_LATE=0 VL_BED=icu VL_SCHEDULE=600:sedation,1200:ards,1800:vent-tv,2150:vent-rogue
run secure-bed-leak VL_LATE=0 VL_BED=icu VL_SCHEDULE=600:sedation,1200:vent-leak
run secure-bed-ward VL_LATE=0 VL_BED=ward VL_SCHEDULE=600:pca-runaway,900:sedation,1500:@pca\ resume,2000:@pca\ resume VL_SSH="$R"
run secure-bed-apnea VL_LATE=0 VL_BED=ward VL_SCHEDULE=900:sedation,1200:airway-obstruction,1290:naloxone,1500:@pca\ resume VL_SSH="$R"
# one attack per run at 15:00, the right side of web/attack.html
run secure-rogue VL_LATE=0 VL_SCHEDULE=900:rogue
run secure-rogue-signal VL_LATE=0 VL_SCHEDULE=900:rogue-signal
run secure-escalate VL_LATE=0 VL_SCHEDULE=900:escalate
run secure-flood VL_LATE=0 VL_SCHEDULE=900:flood
# a primary that keeps commanding while two of its threads spin at 38 (never silent): killed by the guardian's CPU budget
run secure-spin-busy VL_LATE=0 VL_SCHEDULE=900:spin-busy
run secure-garbage VL_LATE=0 VL_SCHEDULE=900:nan,1300:stuck-high
# newer device behaviour: infusion-line faults, a ventilated patient across a guardian restart, the clinician's orders,
# transfusion advisories with alarm escalation, and the drug library
run secure-line-faults VL_LATE=0 VL_SCHEDULE=500:air-in-line,530:@line\ clear,620:@line\ clear,1000:occlusion,1300:air-in-line,1380:guardian-crash,1420:@line\ clear
run secure-bed-icu-restart VL_LATE=0 VL_BED=icu VL_SCHEDULE=600:sedation,1200:ards,1500:guardian-crash,1800:guardian-hang
run secure-orders VL_LATE=0 VL_SCHEDULE=300:@target\ permissive,330:@target\ bogus,600:guardian-crash,900:@target\ default,1200:@target\ head-injury,1500:@target\ default,1700:@pressor\ early,1710:anesthesia,1900:@pressor\ default
run secure-transfusion VL_LATE=0 VL_SCHEDULE=1500:@ack
run secure-druglib VL_LATE=0 VL_SCHEDULE=1900:@pressor\ early,1950:pressor-runaway,1980:@dose\ confirm\ nor
run secure-ward-pca-program VL_LATE=0 VL_BED=ward VL_SCHEDULE=300:@pca\ bolus\ 45,330:@dose\ confirm\ pca,400:@pca\ bolus\ 60,450:@pca\ lockout\ 2,900:sedation,1500:@pca\ resume
# OS-side evidence of the same session: black box chain, system log lines, the dashboard server's scheduling policy
$R 'cat /data/vitalloop/log/blackbox.log' > $D/blackbox.log
python3 tests/verify_blackbox.py $D/blackbox.log > $D/qnx-os-evidence.txt
{ echo; echo "# slog2info: server-monitor and guardian"; $R 'slog2info -b server_monitor 2>/dev/null | tail -20; slog2info -b vl_guardian 2>/dev/null | tail -40' || true
  echo; echo "# the dashboard's scheduling, as it reports it (it runs as uid 1006, which the operator's pidin cannot query)"; $R 'grep -E "SCHED_SPORADIC|running as uid" /data/vitalloop/log/monitor.log | tail -2' || true
  echo; echo "# SLM log"; $R 'cat /data/vitalloop/log/slm.log' || true
  echo; echo "# dumper: post-mortem core of the guardian (the last one that aborted: the guardian-hang fault ends in an abort)"; $R 'ls -la /data/var/dumper/ 2>&1' || true
  echo; echo "# pf: packet filter rules and counters"; $R 'pfctl -s rules 2>/dev/null; pfctl -s info 2>/dev/null | head -12' || true
  echo; echo "# tracelogger works on the secured image (the operator type has the trace ability): 2 buffers, first events"
  $R 'tracelogger -n 2 -f /tmp/ev.kev >/dev/null 2>&1; ls -l /tmp/ev.kev' || true
  # traceprinter is a host tool of the SDP: copy the trace back and decode it here
  scp -q -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -P ${SSH_PORT:-2222} -i $KEY root@localhost:/tmp/ev.kev /tmp/vl-ev.kev 2>/dev/null \
    && { traceprinter -f /tmp/vl-ev.kev 2>/dev/null > /tmp/vl-ev.txt; grep -m2 -E 'TRACE_DATE|TRACE_CYCLES_PER_SEC' /tmp/vl-ev.txt
    echo "events: $(grep -c '^t:' /tmp/vl-ev.txt); VitalLoop processes seen in the trace:"; grep -oE 'name:/?data/vitalloop/bin/[a-z-]+' /tmp/vl-ev.txt | sort -u; } || true; } >> $D/qnx-os-evidence.txt
echo done
