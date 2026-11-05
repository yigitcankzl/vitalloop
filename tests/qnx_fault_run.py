#!/usr/bin/env python3
"""Drive a full scenario on the QNX target through the dashboard API and inject faults on schedule.
   tests/qnx_fault_run.py [base_url] [guard on|off] [speed]
Prints the event log and outcome. Stdlib only."""
import json, sys, time, urllib.request

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8080"
GUARD = sys.argv[2] if len(sys.argv) > 2 else "on"
SPEED = sys.argv[3] if len(sys.argv) > 3 else "10"
SCHEDULE = [(400, "crash"), (650, "hang"), (900, "nan"), (1250, "rogue"), (1700, "stuck-high")]

def cmd(q): urllib.request.urlopen(urllib.request.Request(f"{BASE}/cmd?{q}", method="POST"), timeout=5)
def history(): return json.load(urllib.request.urlopen(f"{BASE}/history", timeout=10))

cmd(f"guard={GUARD}"); cmd(f"speed={SPEED}"); cmd("reset=1"); time.sleep(2)
pending = list(SCHEDULE)
while True:
    h = history()
    t = h[-1]["t"] if h else 0
    while pending and t >= pending[0][0]:
        cmd(f"fault={pending.pop(0)[1]}")
    if t >= 2400 or (h and not h[-1]["alive"]): break
    time.sleep(0.5)
h = history()
for f in h:
    if f["event"]: print(f"{int(f['t']):5d}s  {f['event']}")
band = [f for f in h if f["t"] >= 300]
inb = sum(65 <= f["map"] <= 80 for f in band) / max(len(band), 1)
print(f"\nguard={GUARD} alive={h[-1]['alive']} t={h[-1]['t']} MAP nadir={min(f['map'] for f in band):.1f} "
      f"peak={max(f['map'] for f in band):.1f} in-band={inb:.0%} blood lost={h[-1]['lost']:.0f} mL")
