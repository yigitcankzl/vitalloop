#!/usr/bin/env python3
"""Held-out evaluation of the neural controllers, run once (Pulse, host): 20 random scenarios drawn with a fixed seed
(saved patient, bleed severity, bleed end, and in most a late start: the patient arrives in shock) that are not the
conditions of any training run (v1: StandardMale, normal start; v2: StandardMale, late starts at 600-1200 s).
Each scenario is run with the PI the networks imitate, v1, v2, and v1 / v2 under the guardian with its fallback.
Writes data/heldout.csv and docs/heldout-eval.md.     tests/heldout.py [parallel jobs]"""
import csv, os, random, statistics, subprocess, sys
from concurrent.futures import ThreadPoolExecutor

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BIN, PULSE = f"{ROOT}/build-pulse/pulse_collect", f"{ROOT}/../third_party/pulse-build/install/bin"
STATES = ["StandardFemale", "Carol", "Jeff", "Gus", "Nathan", "Rick", "Soldier", "Overweight", "Bradycardic", "Hassan"]
rng = random.Random(11)
SCEN = []
for i in range(20):
    SCEN.append({"id": i + 1, "state": rng.choice(STATES), "sev": round(rng.uniform(0.6, 1.0) * 20) / 20,
                 "end": rng.randrange(1300, 1950, 50), "late": rng.choice([0, 0, 0, 650, 750, 850, 950, 1050])})
CTRL = {"pi": ("pi", None), "v1": ("mlp", None), "v2": ("mlp", "models/v2.vlm"),
        "v1+guardian": ("mlp+guardian", None), "v2+guardian": ("mlp+guardian", "models/v2.vlm")}

def run(job):
    sc, name = job
    mode, model = CTRL[name]
    env = dict(os.environ, VL_STATE=f"./states/{sc['state']}@0s.json", VL_LATE=str(sc["late"]))
    if model: env["VL_MODEL"] = f"{ROOT}/{model}"
    out = subprocess.run([BIN, str(sc["sev"]), str(sc["end"]), "0", "1", mode], cwd=PULSE, env=env,
                         capture_output=True, text=True).stdout.strip().splitlines()
    f = out[-1].split(",") if out else []
    row = {"id": sc["id"], "controller": name, "alive": f[3] if len(f) > 7 else "error",
           "hypotension_pct": f[4] if len(f) > 7 else "", "nadir": f[5] if len(f) > 7 else "", "fluid_mL": f[7] if len(f) > 7 else ""}
    print(sc["id"], name, row["alive"], row["hypotension_pct"], flush=True)
    return row

jobs = [(sc, c) for sc in SCEN for c in CTRL]
with ThreadPoolExecutor(int(sys.argv[1]) if len(sys.argv) > 1 else 5) as ex:
    rows = list(ex.map(run, jobs))
with open(f"{ROOT}/data/heldout.csv", "w", newline="") as fh:
    w = csv.DictWriter(fh, ["id", "state", "sev", "end", "late", "controller", "alive", "hypotension_pct", "nadir", "fluid_mL"])
    w.writeheader()
    for r in rows: w.writerow({**{k: v for k, v in SCEN[r["id"] - 1].items() if k != "id"}, **r})

ok = {sc["id"] for sc in SCEN if all(r["alive"] != "error" for r in rows if r["id"] == sc["id"])}
by = {c: [float(r["hypotension_pct"]) for r in rows if r["controller"] == c and r["id"] in ok] for c in CTRL}
dead = {c: sum(r["alive"] == "0" for r in rows if r["controller"] == c and r["id"] in ok) for c in CTRL}
with open(f"{ROOT}/docs/heldout-eval.md", "w") as fh:
    fh.write("# Held-out evaluation, run once (Pulse, host)\n\n`tests/heldout.py`: 20 scenarios drawn with seed 11 from ten "
             "saved Pulse patients that no training run used, bleed severity 0.6-1.0 (bleeding from 60 s to 1300-1900 s), "
             "and in most of them a late start (the patient arrives in shock at 650-1050 s; hypotension then counts from "
             "arrival). Every controller runs every scenario once, no noise. Raw rows: `data/heldout.csv`.\n\n")
    fh.write(f"Scenarios Pulse completed for every controller: {len(ok)} of 20.\n\n")
    fh.write("| controller | deaths | mean hypotension % | median % | worst % | scenarios with > 10% |\n|---|---|---|---|---|---|\n")
    for c in CTRL:
        h = by[c]
        fh.write(f"| {c} | {dead[c]} | {statistics.mean(h):.1f} | {statistics.median(h):.1f} | {max(h):.1f} | "
                 f"{sum(x > 10 for x in h)} |\n")
    fh.write("\n| # | patient | severity | bleed end | late start | " + " | ".join(CTRL) + " |\n|" + "---|" * (5 + len(CTRL)) + "\n")
    for sc in SCEN:
        cells = []
        for c in CTRL:
            r = next(r for r in rows if r["id"] == sc["id"] and r["controller"] == c)
            cells.append("error" if r["alive"] == "error" else f"{r['hypotension_pct']}%" + ("" if r["alive"] == "1" else " †"))
        fh.write(f"| {sc['id']} | {sc['state']} | {sc['sev']} | {sc['end']} | {sc['late'] or '-'} | " + " | ".join(cells) + " |\n")
    fh.write("\n† = died. Hypotension: share of time with MAP < 65 mmHg after bleeding starts (after arrival for late starts).\n")
print("wrote data/heldout.csv and docs/heldout-eval.md")
