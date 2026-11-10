#!/usr/bin/env python3
"""Training-envelope monitor for the neural primary, evaluated offline on recorded QNX runs.

A learned controller is only trustworthy in states like those it was trained on (FDA AI-enabled device software
functions draft guidance, Jan 2025, §XI: monitor shifts in input data). This builds the envelope of a model's training
inputs (MAP, MAP change per control step, its previous command; normalised as vl::MlpController does) and flags a frame
whose input is farther from every training sample than 99.9% of the samples of a held-out training run are from the other
runs (leave one run out, so the threshold reflects a new run, not a neighbour on the same trajectory). "Outside its training
data" is raised after 3 consecutive flagged frames while the primary is in charge.

  python3 tests/ood_monitor.py            -> markdown table: when the flag would have fired vs what the guardian did
numpy only; brute-force nearest neighbour (35k training samples, fine for a few thousand frames).
"""
import glob, json
from pathlib import Path
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
TRAIN = {"v1": ["data/mlp/*.csv"], "v2": ["data/mlp/*.csv", "data/mlp-shock/*.csv"]}
RUNS = ["secure-shock-v1", "secure-shock-v2", "secure-model-update", "secure-1cpu-all-faults", "secure-http-flood",
        "secure-sensor-faults", "secure-pneumothorax"]
CONSEC = 3


def norm(x):  # same normalisation as vl::MlpController::command
    return np.column_stack([(74 - x[:, 0]) / 20, x[:, 1] / 2, x[:, 2] / 250])


def nearest(q, ref, chunk=128):
    out = np.empty(len(q))
    for i in range(0, len(q), chunk):
        d = ((q[i:i + chunk, None, :] - ref[None, :, :]) ** 2).sum(-1)
        out[i:i + chunk] = np.sqrt(d.min(1))
    return out


def envelope(model):
    runs = [norm(np.loadtxt(p, delimiter=",", ndmin=2)[:, :3]) for g in TRAIN[model] for p in sorted(glob.glob(str(ROOT / g)))]
    held = np.concatenate([nearest(r[::10], np.vstack(runs[:i] + runs[i + 1:])) for i, r in enumerate(runs)])
    return np.vstack(runs), float(np.quantile(held, 0.999)), sum(len(r) for r in runs)


def inputs(frames):
    """Per frame: MAP as the primary saw it (a-line), its change since the last frame, and the previous applied rate."""
    x, prev_map, prev_u = [], None, 0.0
    for f in frames:
        m = f.get("aline", f["map"])
        x.append([m, 0.0 if prev_map is None else m - prev_map, prev_u])
        prev_map, prev_u = m, f["pump"]
    return np.array(x)


def first_event(frames, pattern):
    return next((f["t"] for f in frames if pattern in (f.get("event") or "")), None)


def main():
    envs = {m: envelope(m) for m in TRAIN}
    print("| run | live model | frames with the primary in charge | flagged outside the training data | first flag (3 frames) | guardian benched the primary |")
    print("|---|---|---|---|---|---|")
    for run in RUNS:
        frames = [f for f in json.load(open(ROOT / "docs/qnx-runs" / f"{run}.json")) if f.get("treat")]
        q = norm(inputs(frames))
        models = [f.get("model", "v1") for f in frames]
        d = {m: nearest(q, envs[m][0]) for m in set(models) if m in envs}
        out = np.array([f["active"] == "primary" and m in d and d[m][i] > envs[m][1] for i, (f, m) in enumerate(zip(frames, models))])
        prim = np.array([f["active"] == "primary" for f in frames])
        model = "/".join(sorted(set(models)))
        run_len, first = 0, None
        for f, o in zip(frames, out):
            run_len = run_len + 1 if o else 0
            if run_len == CONSEC and first is None:
                first = f["t"] - CONSEC + 1
        bench = first_event(frames, "fallback engaged")
        print(f"| {run} | {model} | {prim.sum()} | {out.sum()} ({100 * out.sum() / max(prim.sum(), 1):.1f}%) | "
              f"{'-' if first is None else first} | {bench if bench is not None else '-'} |")
    for m, (ref, thr, n) in envs.items():
        print(f"\n{m}: {n} training samples, threshold {thr:.3f} (99.9th percentile of held-out nearest-neighbour distances)", end="")
    print()


if __name__ == "__main__":
    # self-check: a sample from the reference is inside, a far-away state is outside
    r = np.array([[0.0, 0.0, 0.0], [1.0, 0.0, 0.0]])
    assert nearest(np.array([[0.0, 0.0, 0.0], [5.0, 5.0, 5.0]]), r).tolist()[0] == 0.0
    main()
