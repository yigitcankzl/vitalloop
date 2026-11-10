"""Negative controls: deliberately broken variants should lose relevant subjects/coverage. usage: negctl.py REPO N"""
import sys; sys.path.insert(0, __import__("os").path.dirname(__import__("os").path.abspath(__file__)))
import numpy as np, cvs_ref as C
repo, N = sys.argv[1], int(sys.argv[2])
ui, uh, uo, data, base, par = C.load_inputs(repo)
subs = [C.make_subject(par, base, 1, i) for i in range(N)]
P0 = {k: np.array([s[k] for s in subs]) for k in C.ALL_NAMES}
rec = np.rint(data["t"] / 0.01).astype(int)
meas = {"HCT": data["HCT"], "HR": data["HR"], "SV": data["SV"], "CO": data["CO"], "BP": data["MAP"]}
orig = C.derivs
def run(label, P, scale=1.0, deriv=orig):
    C.derivs = deriv
    with np.errstate(all="ignore"):
        o = C.simulate(P, ui*scale, uh*scale, uo*scale, record=rec)
    C.derivs = orig
    sim = {"HCT": o["HCT"], "HR": o["HR"], "SV": o["SV"], "CO": o["CO"], "BP": o["BP"]}
    fin = np.all([np.all(np.isfinite(v), 1) for v in sim.values()], 0)
    phys = fin & (sim["HCT"].min(1)>0)&(sim["HCT"].max(1)<50)&(sim["SV"].min(1)>0)&(sim["SV"].max(1)<0.1)&(sim["HR"].min(1)>0)&(sim["HR"].max(1)<300)&(sim["BP"].min(1)>0)&(sim["BP"].max(1)<150)
    mx = np.max([np.sqrt(np.mean((sim[k]-meas[k])**2,1))/np.mean(meas[k]) for k in sim], 0)
    rel = phys & (mx < 0.25)
    cov = [100*np.mean((meas[k]>=sim[k][rel].min(0))&(meas[k]<=sim[k][rel].max(0))) if rel.sum()>1 else float('nan') for k in sim]
    print(f"{label:45s} phys {100*phys.mean():5.1f}%  relevant {rel.sum():4d}  rel-envelope coverage HCT/HR/SV/CO/BP {np.round(cov,1)}")
run("as reconstructed", P0)
run("inputs x1000 (mL/min fed as L/min)", P0, 1000.0)
run("inputs /1000", P0, 0.001)
def d_noderiv(x,P,ui,uh,uo,HCT,SV,BP,dBV,dHR): return orig(x,P,ui,uh,uo,HCT,SV,BP,0*dBV,0*dHR)
run("Derivative blocks removed", P0, deriv=d_noderiv)
def d_flipsv(x,P,ui,uh,uo,HCT,SV,BP,dBV,dHR): return orig(x,P,ui,uh,uo,HCT,SV,BP,-dBV,-dHR)
run("Derivative terms sign-flipped", P0, deriv=d_flipsv)
P1 = dict(P0); P1["SV0"] = P0["SV0"]*1000
run("SV0 in mL instead of L", P1)
def d_flipbp(x,P,ui,uh,uo,HCT,SV,BP,dBV,dHR):
    f = orig(x,P,ui,uh,uo,HCT,SV,BP,dBV,dHR); f[6] = P["A4"]*x[6] + P["Kp3"]*(BP-P["BP_Tar"]); return f
run("TPR feedback sign flipped", P0, deriv=d_flipbp)
