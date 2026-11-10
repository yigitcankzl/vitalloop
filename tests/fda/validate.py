"""Cohort validation of cvs_ref against Example_Data (mirrors Cohort_Generation.m).
usage: validate.py REPO N SEED [OUT]   REPO = a clone of the FDA tool; OUT: write the indices of the relevant subjects
(max NRMSE < 25%, the .m method) for tests/fda_cohort.cpp"""
import sys, time
sys.path.insert(0, __import__("os").path.dirname(__import__("os").path.abspath(__file__)))
import numpy as np
import cvs_ref as C

repo, N, seed = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
OUT = sys.argv[4] if len(sys.argv) > 4 else None
ui, uh, uo, data, base, par = C.load_inputs(repo)
subs = [C.make_subject(par, base, seed, i) for i in range(N)]
P = {k: np.array([s[k] for s in subs]) for k in C.ALL_NAMES}
rec = np.rint(data["t"] / 0.01).astype(int)
t0 = time.time()
with np.errstate(all="ignore"):
    out = C.simulate(P, ui, uh, uo, record=rec)
print(f"simulated {N} subjects in {time.time()-t0:.1f} s; mixing subjects {sum(s['_idx']<C.N_MIX for s in subs)}, averages {sum(s['_idx']>=C.N_MIX for s in subs)}")

meas = {"HCT": data["HCT"], "HR": data["HR"], "SV": data["SV"], "CO": data["CO"], "BP": data["MAP"]}
sim = {"HCT": out["HCT"], "HR": out["HR"], "SV": out["SV"], "CO": out["CO"], "BP": out["BP"]}
finite = np.all([np.all(np.isfinite(v), axis=1) for v in sim.values()], axis=0)
phys = finite & (sim["HCT"].min(1) > 0) & (sim["HCT"].max(1) < 50) & (sim["SV"].min(1) > 0) & (sim["SV"].max(1) < 0.1) \
    & (sim["HR"].min(1) > 0) & (sim["HR"].max(1) < 300) & (sim["BP"].min(1) > 0) & (sim["BP"].max(1) < 150)
nrmse = {k: np.sqrt(np.mean((sim[k] - meas[k]) ** 2, axis=1)) / np.mean(meas[k]) for k in sim}
maxn = np.max(np.vstack(list(nrmse.values())), axis=0)
meann = np.mean(np.vstack(list(nrmse.values())), axis=0)
maxn[~phys] = 1000
rel = maxn < 0.25
print(f"finite {finite.sum()}  physiological {phys.sum()} ({100*phys.mean():.1f}%)  relevant(max NRMSE<25%) {rel.sum()} ({100*rel.mean():.2f}%)")
if OUT:
    open(OUT, "w").write(f"# relevant subjects of tests/fda/validate.py {N} {seed}: index, mean NRMSE %\n" +
                         "".join(f"{i} {100 * meann[i]:.1f}\n" for i in np.where(rel)[0]))
ok = np.where(phys)[0]
best = ok[np.argmin(meann[ok])] if ok.size else None
if best is not None:
    print("best subject (min mean NRMSE among physiological):", {k: round(100 * nrmse[k][best], 1) for k in nrmse},
          f"mean {100*meann[best]:.1f}%  max {100*np.max([nrmse[k][best] for k in nrmse]):.1f}%")


def cover(lo, hi, y):
    return 100 * np.mean((y >= lo) & (y <= hi))


def nis(lo, hi, y, alpha=0.05):
    s = np.where(y < lo, 2 / alpha * (lo - y) + hi - lo, np.where(y > hi, 2 / alpha * (y - hi) + hi - lo, hi - lo))
    return np.mean(s / y)


rows = []
for label, mask in [("all finite sims, min-max", finite), ("all finite sims, 5-95 pct", finite),
                    ("physiological, min-max", phys), ("physiological, 5-95 pct", phys),
                    ("relevant (.m method), min-max", rel)]:
    if mask.sum() < 2:
        print(f"{label}: too few subjects ({mask.sum()})"); continue
    cov = {}; ns = {}
    for k in sim:
        s = sim[k][mask]
        lo, hi = (s.min(0), s.max(0)) if "min-max" in label else (np.percentile(s, 5, 0), np.percentile(s, 95, 0))
        cov[k] = cover(lo, hi, meas[k]); ns[k] = nis(lo, hi, meas[k])
    print(f"{label:32s} n={mask.sum():5d} coverage % " + " ".join(f"{k}:{v:5.1f}" for k, v in cov.items())
          + f"  avg {np.mean(list(cov.values())):5.1f}   NIS " + " ".join(f"{k}:{v:.2f}" for k, v in ns.items()))


