#!/usr/bin/env python3
"""Drive a full scenario on the QNX target through the dashboard API and inject faults on schedule.
   tests/qnx_fault_run.py [base_url] [guard on|off] [speed] [history.json]
Prints the event log and outcome. Stdlib only."""
import json, sys, time, urllib.request

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8080"
GUARD = sys.argv[2] if len(sys.argv) > 2 else "on"
SPEED = sys.argv[3] if len(sys.argv) > 3 else "10"
OUT = sys.argv[4] if len(sys.argv) > 4 else None
import os
SCHEDULE = [(300, "crash"), (450, "hang"), (600, "nan"), (950, "rogue"), (1260, "rogue-signal"), (1600, "escalate"),
            (1700, "stuck-high"), (2100, "cpu-hog")]
# VL_FAULTS=crash,hang limits the schedule (e.g. leave out rogue while learning a security policy);
# VL_FAULTS=none runs without faults. VL_TREAT=off switches treatment off (no infusion at all).
# VL_SCHEDULE=700:cpu-hog,900:nan replaces the schedule entirely.
if os.environ.get("VL_SCHEDULE"): SCHEDULE = [(int(a), b) for a, b in (x.split(":") for x in os.environ["VL_SCHEDULE"].split(","))]
if os.environ.get("VL_FAULTS"): SCHEDULE = [x for x in SCHEDULE if x[1] in os.environ["VL_FAULTS"].split(",")]

def cmd(q): urllib.request.urlopen(urllib.request.Request(f"{BASE}/cmd?{q}", method="POST"), timeout=5)
def history(): return json.load(urllib.request.urlopen(f"{BASE}/history", timeout=30))
def latest():
    for _ in range(30):  # a busy host can stall the VM for a while; keep polling instead of giving up
        try: return json.load(urllib.request.urlopen(f"{BASE}/latest", timeout=10))
        except OSError: time.sleep(1)
    raise SystemExit("target not answering")

TREAT = os.environ.get("VL_TREAT", "on")
cmd(f"guard={GUARD}"); cmd(f"treat={TREAT}"); cmd(f"speed={SPEED}"); cmd("reset=1"); time.sleep(2)
pending = list(SCHEDULE)
while True:
    f = latest()  # cheap: the whole history is fetched once at the end
    t = f.get("t", 0)
    while pending and t >= pending[0][0]:
        cmd(f"fault={pending.pop(0)[1]}")
    if t >= 2400 or f.get("alive") is False: break
    time.sleep(0.2)
h = history()
if OUT: json.dump(h, open(OUT, "w"))
for f in h:
    if f["event"]: print(f"{int(f['t']):5d}s  {f['event']}")
bleeding = [f for f in h if f["t"] >= 60]  # from the start of bleeding on
hypo = sum(f["map"] < 65 for f in bleeding) / max(len(bleeding), 1)
infusing = [f["map"] for f in bleeding if f["pump"] > 0]
print(f"\nguard={GUARD} treat={TREAT} alive={h[-1]['alive']} t={h[-1]['t']} "
      f"hypotension (MAP<65)={hypo:.0%} MAP nadir={min(f['map'] for f in bleeding):.1f} "
      f"peak while infusing={max(infusing, default=0):.1f} infused={h[-1]['infused']:.0f} mL blood lost={h[-1]['lost']:.0f} mL")
# With the guardian on, the patient must survive the whole fault schedule.
if GUARD == "on" and TREAT == "on" and not h[-1]["alive"]: sys.exit("FAIL: patient died with the guardian on")
