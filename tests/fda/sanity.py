"""Sanity checks on cohort subjects. usage: sanity.py REPO N"""
import sys; sys.path.insert(0, __import__("os").path.dirname(__import__("os").path.abspath(__file__)))
import numpy as np, cvs_ref as C
repo, N = sys.argv[1], int(sys.argv[2])
ui, uh, uo, data, base, par = C.load_inputs(repo)
subs = [C.make_subject(par, base, 1, i) for i in range(N)]
P = {k: np.array([s[k] for s in subs]) for k in C.ALL_NAMES}
T = 18001; z = np.zeros(T); rec = np.arange(0, T, 100)  # log every 1 min
np.seterr(all="ignore")
def sim(P, a, b, c): return C.simulate(P, a, b, c, record=rec)

# (1) zero inputs
o = sim(P, z, z, z)
dev = lambda k, ref: np.nanmax(np.abs(o[k] - ref[:, None]), axis=1)
print("(1) zero inputs, 180 min, N =", N)
for k, ref in [("BV", P["BV0"]), ("HCT", P["Hct0"]), ("HR", P["HR0"])]:
    print(f"    max |{k} - baseline| over cohort: {np.nanmax(dev(k, ref)):.3e}")
bp0 = P["TPR0"] * P["SV0"] * P["HR0"]
for k, ref in [("SV", P["SV0"]), ("BP", bp0)]:
    d = (o[k][:, -1] - ref) / ref * 100
    print(f"    {k} drift at 180 min (% of baseline): median {np.nanmedian(np.abs(d)):.1f}, 90th pct {np.nanpercentile(np.abs(d),90):.1f}, max {np.nanmax(np.abs(d)):.0f}")
Pq = dict(P); Pq["SV_Tar"] = P["SV0"]; Pq["BP_Tar"] = bp0
oq = sim(Pq, z, z, z)
print("    with SV_Tar:=SV0 and BP_Tar:=MAP0 -> max |dSV| %.2e L, max |dBP| %.2e mmHg" %
      (np.nanmax(np.abs(oq["SV"] - P["SV0"][:, None])), np.nanmax(np.abs(oq["BP"] - bp0[:, None]))))

# (2) hemorrhage only: Example's first bleed (61.67 mL/min x 15 min), (3) infusion only: 50 mL/min x 15 min
hem = z.copy(); hem[:1500] = uh[0]
inf = z.copy(); inf[:1500] = 0.050
oh = sim(P, z, hem, z); oi = sim(P, inf, z, z)
j = 15  # t = 15 min
good = np.all(np.isfinite(o["BP"]), 1) & np.all(np.isfinite(oh["BP"]), 1)
print(f"(2) hemorrhage 61.7 mL/min for 15 min (925 mL, ~40% of BV0); values at 15 min, vs the same subject's zero-input run")
for k, sgn in [("BV", -1), ("BP", -1), ("HR", +1), ("HCT", -1), ("SV", -1), ("CO", -1)]:
    d = (oh[k][good, j] - o[k][good, j])
    frac = np.mean(np.sign(d) == sgn) * 100
    print(f"    {k:3s}: median change {np.median(d):+.4g}  (expected {'down' if sgn<0 else 'up'}: {frac:.1f}% of {good.sum()} subjects)")
print(f"    MAP absolute: baseline median {np.median(bp0):.1f} -> {np.median(oh['BP'][good, j]):.1f} mmHg at 15 min; HR {np.median(P['HR0']):.0f} -> {np.median(oh['HR'][good, j]):.0f}")
print(f"(3) infusion 50 mL/min for 15 min (750 mL); at 15 min vs zero-input run")
for k in ["BV", "HCT", "BP", "HR", "SV"]:
    d = oi[k][good, j] - o[k][good, j]
    print(f"    {k:3s}: median change {np.median(d):+.4g}, up in {np.mean(d>0)*100:.1f}%")
print(f"    BV retained at 15 min: median {np.median((oi['BV'][good,j]-P['BV0'][good]))*1000:.0f} mL of 750 mL infused;"
      f" at 60 min {np.median((oi['BV'][good,60]-P['BV0'][good]))*1000:.0f} mL")

# (4) step-size sensitivity: ode3 at 0.01 min (Simulink) vs ode3 at 0.1 s = 1/600 min (VitalLoop kDt), Example inputs
M = min(N, 50)
Ps = {k: v[:M] for k, v in P.items()}
r1 = np.arange(0, T, 100)
a = C.simulate(Ps, ui, uh, uo, h=0.01, record=r1)
rep = lambda u: np.repeat(u, 6)[:(T - 1) * 6 + 1]
b = C.simulate(Ps, rep(ui), rep(uh), rep(uo), h=0.01 / 6, record=r1 * 6)
ok = np.all(np.isfinite(a["BP"]), 1) & (a["BP"].max(1) < 300)
print(f"(4) step size: ode3 h=0.01 min vs h=0.1 s on Example inputs, {ok.sum()} finite subjects, max abs diff (median over subjects):")
for k in ["BV", "HCT", "HR", "SV", "CO", "BP"]:
    d = np.max(np.abs(a[k][ok] - b[k][ok]), 1)
    print(f"    {k:3s}: median {np.median(d):.3g}  max {np.max(d):.3g}")
