"""Generate fda_cvs_patient.hpp from the template and the FDA .mat files, and write ref_example.bin for check.cpp.
usage: gen_header.py REPO"""
import sys, struct
sys.path.insert(0, __import__("os").path.dirname(__import__("os").path.abspath(__file__)))
import numpy as np
import cvs_ref as C

repo = sys.argv[1]
D = __import__("os").path.dirname(__import__("os").path.abspath(__file__)) + "/"
ui, uh, uo, data, base, par = C.load_inputs(repo)
np.seterr(all="ignore")

# pick default subject: best mean-NRMSE physiological subject among seed 1, i < 2000
N = 2000
subs = [C.make_subject(par, base, 1, i) for i in range(N)]
P = {k: np.array([s[k] for s in subs]) for k in C.ALL_NAMES}
rec = np.rint(data["t"] / 0.01).astype(int)
o = C.simulate(P, ui, uh, uo, record=rec)
meas = {"HCT": data["HCT"], "HR": data["HR"], "SV": data["SV"], "CO": data["CO"], "BP": data["MAP"]}
phys = np.all(np.isfinite(o["BP"]), 1) & (o["HCT"].min(1) > 0) & (o["HCT"].max(1) < 50) & (o["SV"].min(1) > 0) \
    & (o["SV"].max(1) < 0.1) & (o["HR"].min(1) > 0) & (o["HR"].max(1) < 300) & (o["BP"].min(1) > 0) & (o["BP"].max(1) < 150)
nr = np.vstack([np.sqrt(np.mean((o[k] - meas[k]) ** 2, 1)) / np.mean(meas[k]) for k in meas])
score = np.where(phys, nr.mean(0), np.inf)
best = int(np.argmin(score))
print("default subject: seed 1, i =", best, "NRMSE % HCT/HR/SV/CO/BP", np.round(100 * nr[:, best], 1), "cohort idx", subs[best]["_idx"])

rows = ",\n".join("    {" + ", ".join(repr(float(v)) for v in r) + "}" for r in par)
bl = ", ".join(repr(float(base[k])) for k in ["HR0", "BV0", "SV0", "Hct0", "TPR0"])
t = open(D + "fda_cvs_patient.hpp.in").read()
t = t.replace("@PAR_AUX@", rows).replace("@BASELINE@", bl).replace("@DEFAULT_SUBJECT@", str(best))
open(D + "../../core/fda_cvs_patient.hpp", "w").write(t)

# reference for check.cpp: default subject + first 5 physiological subjects of seed 1, full resolution
ids = [best] + [int(i) for i in np.where(phys)[0][:5]]
Ps = {k: P[k][ids] for k in C.ALL_NAMES}
full = C.simulate(Ps, ui, uh, uo)  # all 18001 major steps
# also a VitalLoop-step run (h = 0.1 s = 1/600 min) for the same subjects, logged every 0.01 min
rep = lambda u: np.repeat(u, 6)[:(len(u) - 1) * 6 + 1]
fine = C.simulate(Ps, rep(ui), rep(uh), rep(uo), h=0.01 / 6, record=np.arange(len(ui)) * 6)
names = ["BV", "HCT", "HR", "SV", "CO", "BP"]
with open(D + "ref_example.bin", "wb") as f:
    f.write(struct.pack("<3q", len(ids), len(ui), 1))
    f.write(np.asarray(ids, dtype="<i8").tobytes())
    for u in (ui, uh, uo):
        f.write(np.asarray(u, dtype="<f8").tobytes())
    for j in range(len(ids)):
        f.write(np.array([Ps[k][j] for k in C.ALL_NAMES[:13]] + [Ps[k][j] for k in C.ALL_NAMES[13:]], dtype="<f8").tobytes())
        for src in (full, fine):
            for nm in names:
                f.write(np.asarray(src[nm][j], dtype="<f8").tobytes())
print("wrote fda_cvs_patient.hpp and ref_example.bin for subjects", ids)
