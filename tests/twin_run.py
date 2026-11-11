#!/usr/bin/env python3
"""Two patients, one bug: run the same scenario on two QNX targets and inject the same fault into both at once.
   tests/twin_run.py [left_url] [right_url] [fault] [at_s] [speed] [out_prefix]
Defaults: left :8080, right :8090, cpu-hog at 700 s, 5x. The committed twin (docs/qnx-runs/twin-cpu-hog*) used two images
without the policy, left VL_FLAT_PRIO=1, right the priority plan, cpu-hog at 900 s.
Use 5x on one vCPU: the simulated patient (Pulse) must leave CPU headroom for the device it is attached to.
The bench channel needs the token (VL_BENCH_TOKEN, else ../vl-bench-token from scripts/deploy-qnx.sh). A model update
(model=NAME) goes to each side's operator console: VL_SSH_L / VL_SSH_R (the dashboards refuse model updates)."""
import json, os, subprocess, sys, time, urllib.request
a = sys.argv + [None] * 7
U = {"L": a[1] or "http://localhost:8080", "R": a[2] or "http://localhost:8090"}
FAULT, AT, SPEED, OUT = a[3] or "cpu-hog", int(a[4] or 700), a[5] or "5", a[6]
_TF = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "vl-bench-token")
TOKEN = os.environ.get("VL_BENCH_TOKEN") or (open(_TF).read().strip() if os.path.exists(_TF) else "")
SSH = {"L": os.environ.get("VL_SSH_L"), "R": os.environ.get("VL_SSH_R")}
def cmd(u, q):
    if q.startswith("model="):  # operator console only
        side = next(k for k, v in U.items() if v == u)
        if not SSH[side]: sys.exit(f"a model update needs the operator console: set VL_SSH_{side}")
        subprocess.run(SSH[side].split() + [f"echo model {q[6:]} > /dev/infusion/ctl"], timeout=30, check=True); return
    urllib.request.urlopen(urllib.request.Request(f"{u}/cmd?{q}", method="POST", headers={"X-Bench-Token": TOKEN}), timeout=5)
def latest(u): return json.load(urllib.request.urlopen(f"{u}/latest", timeout=20))
def history(u): return json.load(urllib.request.urlopen(f"{u}/history", timeout=60))
for u in U.values(): cmd(u, f"speed={SPEED}")
for u in U.values(): cmd(u, "reset=1")
time.sleep(3)
fired = False
while True:
    l, r = latest(U["L"]), latest(U["R"])
    if not fired and min(l["t"], r["t"]) >= AT:
        # FAULT may be "model=!v3|model=v3": one command per side (left|right); "x=y" is sent as is, else fault=FAULT
        sides = FAULT.split("|") if "|" in FAULT else [FAULT, FAULT]
        for u, f in zip(U.values(), sides): cmd(u, f if "=" in f else f"fault={f}")
        fired = True
    if max(l["t"], r["t"]) >= 2400 or (l["t"] >= 2400 or not l["alive"]) and (r["t"] >= 2400 or not r["alive"]): break
    time.sleep(0.3)
for side, u in U.items():
    h = history(u)
    if OUT: json.dump(h, open(f"{OUT}-{side}.json", "w"))
    lag = max(f.get("guardianLag", 0) for f in h)
    print(f"{side}: alive={h[-1]['alive']} t={h[-1]['t']} max guardian lag={lag:.0f} frames")
    for f in h:
        if f["event"]: print(f"  {int(f['t']):5d}s  {f['event']}")
