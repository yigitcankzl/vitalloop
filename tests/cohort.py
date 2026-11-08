#!/usr/bin/env python3
"""Virtual cohort and randomized fault campaign on Pulse (host): saved patients x faults at random times x guardian
on/off, neural primary, severe hemorrhage. Writes data/cohort.csv and docs/cohort.md (distributions, not one case).
   tests/cohort.py [parallel jobs]     (needs build-pulse/pulse_cohort; runs from Pulse's install/bin)"""
import csv, os, random, statistics, subprocess, sys
from concurrent.futures import ThreadPoolExecutor

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BIN, PULSE = f"{ROOT}/build-pulse/pulse_cohort", f"{ROOT}/../third_party/pulse-build/install/bin"
STATES = ["StandardMale", "StandardFemale", "Carol", "Jeff", "Gus", "Hassan", "Nathan", "Rick", "Soldier", "Overweight",
          "Tachycardic", "Bradycardic", "Underweight", "ExtremeFemale", "ExtremeMale"]
FAULTS = ["none", "nan", "stuck-high", "hang", "sensor-drift"]
rng = random.Random(7)
jobs = [(st, f, rng.randrange(400, 1400, 10) if f != "none" else 0, g) for st in STATES for f in FAULTS for g in (1, 0)]

def run(j):
    st, f, at, g = j
    out = subprocess.run([BIN, f"./states/{st}@0s.json", "1", f, str(at), str(g)], cwd=PULSE, capture_output=True, text=True)
    print(out.stdout.strip(), flush=True)
    return out.stdout.strip().split(",")

with ThreadPoolExecutor(int(sys.argv[1]) if len(sys.argv) > 1 else 6) as ex:
    rows = list(ex.map(run, jobs))
HDR = ["state", "severity", "fault", "fault_at", "guard", "alive", "hypotension_pct", "MAP_nadir", "MAP_peak_after_bleed",
       "fluid_mL", "time_in_band_pct"]
with open(f"{ROOT}/data/cohort.csv", "w", newline="") as fh:
    w = csv.writer(fh); w.writerow(HDR); w.writerows(rows)

ok = [dict(zip(HDR, r)) for r in rows if len(r) == len(HDR) and r[5] != "error"]
err = sorted({r[0].split("/")[-1].split("@")[0] for r in rows if len(r) > 5 and r[5] == "error"})
med = lambda xs: f"{statistics.median(xs):.1f}" if xs else "-"
with open(f"{ROOT}/docs/cohort.md", "w") as fh:
    fh.write("# Virtual cohort and randomized fault campaign (Pulse, host)\n\n"
             f"`tests/cohort.py`: {len(STATES)} saved Pulse patients x {len(FAULTS)} fault conditions (each fault at a random time "
             "between 400 s and 1400 s, seed 7) x guardian on/off; severe hemorrhage (severity 1.0, 60-1500 s), neural "
             "primary (v1), Linux harness with the same guardian and fallback code as on QNX. Raw rows: `data/cohort.csv`.\n"
             "Hypotension: share of time with MAP < 65 from the start of bleeding. In band: MAP 65-85.\n\n"
             "| fault | guardian | runs | deaths | median hypotension % | worst hypotension % | worst MAP nadir | median in band % |\n"
             "|---|---|---|---|---|---|---|---|\n")
    for f in FAULTS:
        for g in ("1", "0"):
            rs = [r for r in ok if r["fault"] == f and r["guard"] == g]
            hy = [float(r["hypotension_pct"]) for r in rs]
            fh.write(f"| {f} | {'on' if g == '1' else 'off'} | {len(rs)} | {sum(r['alive'] == '0' for r in rs)} | {med(hy)} | "
                     f"{max(hy, default=0):.1f} | {min((float(r['MAP_nadir']) for r in rs), default=0):.1f} | "
                     f"{med([float(r['time_in_band_pct']) for r in rs])} |\n")
    if err: fh.write(f"\nPulse aborted some runs of these patients (an internal scalar out of range): {', '.join(err)}.\n")
print("wrote data/cohort.csv and docs/cohort.md (add observations by hand)")
