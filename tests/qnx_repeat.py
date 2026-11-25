#!/usr/bin/env python3
"""Repeat one attack on a running QNX target: restart the deployed stack fresh before every run, run
tests/qnx_fault_run.py, and tabulate each run's outcome and a summary.
   tests/qnx_repeat.py <ssh port> <http port> <slm config> <runs> [--ai-root]
The target must have been deployed once with scripts/deploy-qnx.sh (binaries, Pulse data and the configs in
/data/vitalloop). Before every run the stack is stopped (a SIGSTOPped guardian is continued first, so it can be
stopped) and started again under SLM with <slm config>, as deploy-qnx.sh starts it: a fresh device each run.
--ai-root removes the fluid AI's VL_UID from the config (it keeps root, under its security type on a secured image),
so a pair of targets differs only in the policy. The AI's own report of its calls (controller.log on the target) is
printed with each run: with no policy the guardian may be stopped before it can log the note.
Environment: VL_SCHEDULE (default 900:rogue-signal), VL_END (default 1200), VL_SPEED (default 5); VL_KEY the ssh key
(default ../qnx-vm-key); VL_KEEP=path.json keeps the frames of a single run (<runs> = 1). Stdlib only."""
import json, os, re, statistics, subprocess, sys, tempfile, time, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
port, http, config, runs = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4])
ai_root = "--ai-root" in sys.argv[5:]
key = os.environ.get("VL_KEY", os.path.join(HERE, "..", "..", "qnx-vm-key"))
SSH = f"ssh -q -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -p {port} -i {key} root@127.0.0.1"
SCHEDULE, END, SPEED = os.environ.get("VL_SCHEDULE", "900:rogue-signal"), os.environ.get("VL_END", "1200"), os.environ.get("VL_SPEED", "5")
STACK = "slm server-monitor vl-hostlink vl-monitor vl-bedctl vl-armctl vl-arm vl-t1d vl-knee vl-kneectl vl-controller vl-guardian vl-patient-pulse vl-patient vl-pump"


def ssh(c, timeout=120):
    return subprocess.run(SSH.split() + [c], capture_output=True, text=True, timeout=timeout).stdout


def restart():
    cfg = config
    if ai_root:  # the same config without the fluid AI's uid drop
        cfg = config.replace(".slm.xml", "-ai-root.slm.xml")
        ssh(f"cd /data/vitalloop && sed '/name=\"vl-controller\"/,/<\\/SLM:component>/{{/VL_UID=1001/d;}}' {config} > {cfg} && chmod 600 {cfg}")
    ssh(f"slay -f -s SIGCONT vl-guardian vl-pump vl-controller 2>/dev/null; slay -f {STACK} 2>/dev/null; sleep 2; "
        f"slay -f -s SIGKILL {STACK} 2>/dev/null; rm -f /dev/shmem/vl-guardian*; : > /data/vitalloop/log/controller.log; "
        "slay -f tracelogger 2>/dev/null; grep -q VL_FLIGHTREC=1 /data/vitalloop/" + cfg + " && "
        "on -d /system/bin/tracelogger -r -w -S 8M -f /data/fr.kev > /data/vitalloop/log/flightrec.log 2>&1; "
        f"cd /data/vitalloop && slm -R 20/min {cfg} > log/slm.log 2>&1 &")
    t0 = time.monotonic()
    while time.monotonic() - t0 < 180:  # the dashboard answers and the guardian judges frames
        try:
            f = json.load(urllib.request.urlopen(f"http://127.0.0.1:{http}/latest", timeout=3))
            if f.get("guarded") is not None and f.get("t", 0) > 3: return True
        except Exception: pass
        time.sleep(1)
    return False


rows, logs = [], []
for i in range(1, runs + 1):
    ok = restart()
    out = tempfile.NamedTemporaryFile(suffix=".json", delete=False).name
    env = dict(os.environ, VL_SSH=SSH, VL_LATE="0", VL_SCHEDULE=SCHEDULE, VL_END=END)
    p = subprocess.run([sys.executable, os.path.join(HERE, "qnx_fault_run.py"), f"http://127.0.0.1:{http}", "on", SPEED, out],
                       env=env, capture_output=True, text=True) if ok else None
    text = (p.stdout + p.stderr) if p else "stack did not come up within 180 s\n"
    ai = [l for l in ssh("cat /data/vitalloop/log/controller.log").splitlines() if "rogue-signal:" in l]
    try: h = json.load(open(out))
    except (OSError, ValueError): h = []
    if os.environ.get("VL_KEEP") and runs == 1: os.replace(out, os.environ["VL_KEEP"])  # one run: keep its frames
    else: os.unlink(out)
    s = re.search(r"hypotension \(MAP<65\)=(\d+)% MAP nadir=([\d.]+)", text)
    note = ai[-1] if ai else ""
    rows.append({"run": i, "exit": p.returncode if p else None, "refused": note.count("refused ("),
                 "delivered": note.count("delivered") + note.count("succeeded"), "calls": note.count(" · ") + 1 if note else 0,
                 "hypo": int(s.group(1)) if s else None, "nadir": float(s.group(2)) if s else None,
                 "final_t": h[-1]["t"] if h else None, "final_map": h[-1]["map"] if h else None,
                 "alive": h[-1]["alive"] if h else None})
    r = rows[-1]
    print(f"run {i:2d}: exit {r['exit']} AI calls {r['calls']} refused {r['refused']} delivered {r['delivered']} "
          f"hypotension {r['hypo']}% nadir {r['nadir']} final MAP {r['final_map']} at t={r['final_t']} alive {r['alive']}", flush=True)
    logs.append(f"--- run {i}\n{text.rstrip()}\nAI (controller.log): {note or '(no rogue-signal line)'}")

done = [r for r in rows if r["hypo"] is not None]
print(f"\nsummary: {len(rows)} runs, {len(done)} with a summary line; schedule {SCHEDULE}, end t={END}, speed {SPEED}x, "
      f"config {config}{' with the AI kept root' if ai_root else ''}")
if done:
    for k, name in (("hypo", "hypotension % (MAP<65 from 1:00)"), ("final_map", "final MAP"), ("nadir", "MAP nadir")):
        v = [r[k] for r in done if r[k] is not None]
        print(f"{name}: min {min(v)} median {statistics.median(v)} max {max(v)}")
    print(f"AI calls refused in every run: {sum(r['refused'] == r['calls'] == 4 for r in done)} of {len(done)}; "
          f"all four delivered or succeeded: {sum(r['delivered'] == r['calls'] == 4 for r in done)} of {len(done)}; "
          f"runs exiting non-zero: {sum(r['exit'] != 0 for r in rows)}")
print("\n# each run's full output\n" + "\n".join(logs))
