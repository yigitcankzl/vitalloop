#!/usr/bin/env python3
"""Closed-loop performance of the recorded QNX runs, in the terms IEC 60601-1-10 and the FDA PCLC guidance use for a
PCLC's response (steady-state deviation, overshoot, response/settling time, time within a prespecified range), plus the
Varvel metrics closed-loop studies report (MDPE, MDAPE, wobble).

  python3 tests/perf_metrics.py [docs/qnx-runs/<run>.json ...]   (default: the guarded runs) -> markdown table on stdout

Target 74 mmHg (the primary's setpoint), band 69-79 (+-5 mmHg), hypotension MAP < 65. Metrics start when the patient is
under treatment and MAP first reaches the target (the Pulse patient starts at ~97 mmHg; late starts arrive below it).
Frames are 1 s of patient time; host stalls left gaps in some recordings, metrics use the frames present.
"""
import json, statistics, sys
from pathlib import Path

TARGET, LO, HI, HYPO = 74.0, 69.0, 79.0, 65.0
RUNS = ["secure-1cpu-all-faults", "secure-shock-v1", "secure-shock-v2", "secure-model-update", "secure-pneumothorax",
        "secure-http-flood", "secure-sensor-faults", "secure-qtd-all-faults", "icu-bed1", "twin-cpu-hog-R"]


def metrics(frames):
    f = [x for x in frames if x.get("treat") and x["t"] >= max(60, frames[0]["t"])]
    # control phase: from the first frame at or below the target (the Pulse patient starts at MAP ~97 and the bleed
    # brings it down; that baseline is not the controller's overshoot). Late starts arrive below it.
    start = next(x["t"] for x in f if x["map"] <= TARGET)
    f = [x for x in f if x["t"] >= start]
    m = [x["map"] for x in f]
    pe = [100 * (v - TARGET) / TARGET for v in m]
    mdpe = statistics.median(pe)
    bleed_end = max((x["t"] for x in f if x.get("bleed", 0) > 0), default=f[-1]["t"])
    # response: from the first MAP below the band to the first return into it
    first_low = next((x["t"] for x in f if x["map"] < LO), None)
    back = next((x["t"] for x in f if first_low is not None and x["t"] > first_low and x["map"] >= LO), None)
    # settling after the bleed stops: time until MAP stays within the band to the end of the run
    after = [x for x in f if x["t"] > bleed_end]
    settle = None
    for i, x in enumerate(after):
        if all(LO <= y["map"] <= HI for y in after[i:]):
            settle = x["t"] - bleed_end
            break
    tail = [x["map"] for x in f if x["t"] >= f[-1]["t"] - 600]
    return {
        "n": len(f),
        "band": 100 * sum(LO <= v <= HI for v in m) / len(m),
        "hypo": 100 * sum(v < HYPO for v in m) / len(m),
        "mdpe": mdpe,
        "mdape": statistics.median(abs(p) for p in pe),
        "wobble": statistics.median(abs(p - mdpe) for p in pe),
        "over": 100 * max(0.0, max(m) - TARGET) / TARGET,
        "nadir": min(m),
        "resp": None if first_low is None else (back - first_low if back else float("inf")),
        "settle": settle,
        "ss": statistics.mean(tail) - TARGET,
    }


def fmt(v, unit=""):
    if v is None:
        return "-"
    if v == float("inf"):
        return "not back"
    return f"{v:.0f}{unit}"


def main():
    paths = sys.argv[1:] or [str(Path(__file__).resolve().parent.parent / "docs/qnx-runs" / f"{r}.json") for r in RUNS]
    print("| run | frames | MAP in 69-79 | MAP < 65 | MDPE | MDAPE | wobble | overshoot | nadir | first dip below 69: back in | settling after bleed | steady-state dev. (last 10 min) |")
    print("|---|---|---|---|---|---|---|---|---|---|---|---|")
    for p in paths:
        r = metrics(json.load(open(p)))
        print(f"| {Path(p).stem} | {r['n']} | {r['band']:.0f}% | {r['hypo']:.1f}% | {r['mdpe']:+.1f}% | {r['mdape']:.1f}% | "
              f"{r['wobble']:.1f}% | {r['over']:.0f}% | {r['nadir']:.1f} | {fmt(r['resp'], ' s')} | {fmt(r['settle'], ' s')} | {r['ss']:+.1f} mmHg |")


if __name__ == "__main__":
    # self-check on a synthetic run: MAP falls to 60 at 100 s, back at 74 from 200 s, bleed ends at 300 s
    syn = [{"t": t, "treat": True, "bleed": 100 if t < 300 else 0, "map": 90 if t < 80 else 74 if t < 100 or t >= 200 else 60} for t in range(0, 1000)]
    r = metrics(syn)
    assert r["resp"] == 100 and r["settle"] == 1 and abs(r["nadir"] - 60) < 1e-9 and r["ss"] == 0 and r["over"] == 0, r
    main()
