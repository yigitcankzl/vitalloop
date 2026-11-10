"""Python reference of the FDA CVS_Model.mdl (cardiovascular response to fluid perturbation).

Derived from the FDA public-domain tool RST24IP02.01 (CVS_Model.mdl + Cohort_Generation.m, Bighamian et al.);
modified: re-implemented by hand from the Simulink block diagram, not produced or endorsed by FDA.

Units follow the .mdl: time in minutes, flows in L/min, volumes in L, SV in L, CO in L/min, HCT in %, HR in bpm,
BP in mmHg, TPR in mmHg/(L/min).

Integration matches the .mdl solver settings: fixed-step ode3 (Bogacki-Shampine), FixedStep 0.01 min, inputs from
"Repeating Sequence Stair" blocks (sample-and-hold, tsamp 0.01), Derivative blocks with Simulink's backward-difference
semantics (0 at t=0; at a major step (u_n-u_{n-1})/h; in a minor stage (u_stage-u_n)/(c*h)). All integrator initial
conditions are 0 (none set in the .mdl), so the BV/RBC/SV/TPR integrators hold deviations from baseline.

Vectorised over subjects: every parameter may be a numpy array of shape (n,).
"""
import math
import numpy as np

PAR_NAMES = ["A1", "A2", "B_Gain", "B_Loss", "Kp",          # 1-5   blood volume
             "Gsv1", "Gsv2", "A3", "SV_Tar", "Kp2",         # 6-10  stroke volume
             "Kp3", "A4", "TPR0", "BP_Tar",                 # 11-14 blood pressure
             "G1", "G2", "pow1", "pow2", "G3", "Kp4", "Ki4", "HR0"]  # 15-22 heart rate
ALL_NAMES = PAR_NAMES + ["BV0", "SV0", "Hct0"]
NX = 11  # 10 Integrator blocks + 1 TransferFcn state


def spow(u, p):
    """Simulink Math Function 'pow' with SignedPower on: sign(u)*|u|^p."""
    return np.sign(u) * np.abs(u) ** p


def outputs(x, P):
    """Algebraic outputs from states. x: (NX, n)."""
    BV = P["BV0"] + x[0]
    HCT = (x[2] + P["Hct0"] * P["BV0"]) / BV           # Divide1: (RBC + Hct0*BV0)/(BV0 + dBV)
    HR = P["HR0"] + x[7] - x[9]                          # Sum15 = (HR_V - H_U) + HR0
    SV = P["SV0"] + x[5]                                 # Sum14
    CO = SV * HR                                         # Divide5
    TPR = np.clip(P["TPR0"] + x[6], 0.0, 4000.0)         # Sum11 -> Saturation
    BP = TPR * CO                                        # Divide8
    return BV, HCT, HR, SV, CO, TPR, BP


def derivs(x, P, ui, uh, uo, HCT, SV, BP, dBV, dHR):
    V = uh + uo
    q = P["Kp"] * (x[0] - x[1] - x[4])                   # Gain9 (fluid shift to interstitium)
    e = x[7] - x[8]                                      # Sum16
    f = np.empty_like(x)
    f[0] = ui - V - q                                    # Integrator1 dBV
    f[1] = P["A1"] * x[1] + ui / P["B_Gain"]             # Integrator2 r_U
    f[2] = -uh * HCT                                     # Integrator3 dRBC (hemorrhage only, not urine)
    f[3] = q                                             # Integrator4 ISFV (logged only)
    f[4] = P["A2"] * x[4] - V / P["B_Loss"]              # Integrator5 r_V
    f[5] = P["A3"] * x[5] + P["Gsv1"] * dBV + P["Gsv2"] * dHR - P["Kp2"] * (SV - P["SV_Tar"])  # Integrator6
    f[6] = P["A4"] * x[6] - P["Kp3"] * (BP - P["BP_Tar"])  # Integrator7 dTPR
    f[7] = -1e-10 * x[7] + 1000 * P["G2"] * V - (P["Kp4"] * e + P["Ki4"] * x[10])  # Integrator8 HR_V
    f[8] = 1000 * P["G3"] * spow(V, P["pow2"])           # Integrator9 r_HV,L
    f[9] = 1000 * P["G1"] * spow(ui, P["pow1"])          # Integrator10 H_U
    f[10] = e                                            # TransferFcn (Kp4 s + Ki4)/s state
    return f


def simulate(P, ui, uh, uo, h=0.01, record=None):
    """Simulate. P: dict of scalars or (n,) arrays. ui/uh/uo: per-step input samples (L/min), len N (N-1 steps).
    record: indices of major steps to log (default: all). Returns dict of arrays (n, len(record))."""
    P = {k: np.atleast_1d(np.asarray(v, dtype=float)) for k, v in P.items()}
    n = max(v.size for v in P.values())
    N = len(ui)
    rec = np.arange(N) if record is None else np.asarray(record)
    recpos = {int(k): j for j, k in enumerate(rec)}
    names = ["BV", "HCT", "HR", "SV", "CO", "TPR", "BP"]
    out = {k: np.empty((n, len(rec))) for k in names}
    x = np.zeros((NX, n))
    prev_bv = prev_hr = None
    for k in range(N):
        o = outputs(x, P)
        BV, HCT, HR, SV, CO, TPR, BP = o
        if prev_bv is None:
            dBV = np.zeros(n); dHR = np.zeros(n)
        else:
            dBV = (x[0] - prev_bv) / h; dHR = (HR - prev_hr) / h
        if k in recpos:
            j = recpos[k]
            for nm, v in zip(names, o):
                out[nm][:, j] = v
        if k == N - 1:
            break
        u = (ui[k], uh[k], uo[k])
        bv_n, hr_n = x[0].copy(), HR.copy()
        f0 = derivs(x, P, *u, HCT, SV, BP, dBV, dHR)
        x1 = x + h * 0.5 * f0
        _, HCT1, HR1, SV1, _, _, BP1 = outputs(x1, P)
        f1 = derivs(x1, P, *u, HCT1, SV1, BP1, (x1[0] - bv_n) / (0.5 * h), (HR1 - hr_n) / (0.5 * h))
        x2 = x + h * 0.75 * f1
        _, HCT2, HR2, SV2, _, _, BP2 = outputs(x2, P)
        f2 = derivs(x2, P, *u, HCT2, SV2, BP2, (x2[0] - bv_n) / (0.75 * h), (HR2 - hr_n) / (0.75 * h))
        x = x + h * (2.0 / 9.0 * f0 + 1.0 / 3.0 * f1 + 4.0 / 9.0 * f2)
        prev_bv, prev_hr = bv_n, hr_n
    return out


# ---------------- cohort (Cohort_Generation.m), deterministic PRNG shared with the C++ port ----------------
M64 = (1 << 64) - 1
N_SUBJ = 26
N_MIX = N_SUBJ ** 4          # 456976 mixing subjects (ndgrid, repeats allowed, as in the .m)
N_AVG = N_SUBJ ** 3          # 17576 three-subject averages
N_COHORT = N_MIX + N_AVG     # 474552
GROUPS = [(0, 5), (5, 10), (10, 14), (14, 22)]   # BV | SV | BP | HR parameter groups (0-based, end exclusive)


class SplitMix64:
    def __init__(self, seed):
        self.s = seed & M64

    def next(self):
        self.s = (self.s + 0x9E3779B97F4A7C15) & M64
        z = self.s
        z = ((z ^ (z >> 30)) * 0xBF58476D1CE4E5B9) & M64
        z = ((z ^ (z >> 27)) * 0x94D049BB133111EB) & M64
        return z ^ (z >> 31)

    def uniform(self):  # [0,1)
        return (self.next() >> 11) * (1.0 / 9007199254740992.0)

    def normal(self):   # Box-Muller, cosine branch only
        u1 = 1.0 - self.uniform()
        u2 = self.uniform()
        return math.sqrt(-2.0 * math.log(u1)) * math.cos(2.0 * math.pi * u2)


def cohort_row(par_aux, idx):
    """Row idx (0-based) of Cohort = [Cohort_1; Cohort_2] exactly as MATLAB ndgrid/reshape builds it."""
    if idx < N_MIX:
        a = [idx % 26, (idx // 26) % 26, (idx // 676) % 26, idx // 17576]
        row = np.empty(22)
        for g, (lo, hi) in enumerate(GROUPS):
            row[lo:hi] = par_aux[a[g], lo:hi]
        return row
    j = idx - N_MIX
    a, b, c = j % 26, (j // 26) % 26, j // 676
    return (par_aux[a] + par_aux[b] + par_aux[c]) / 3.0


def make_subject(par_aux, base, seed, i, rand_ic=0.1):
    """Virtual subject i: random cohort row + baselines ~ N(base, rand_ic*base). base: dict HR0,BV0,SV0,Hct0,TPR0."""
    g = SplitMix64((seed + 0x9E3779B97F4A7C15 * (i + 1)) & M64)
    idx = min(int(g.uniform() * N_COHORT), N_COHORT - 1)
    x = cohort_row(par_aux, idx)
    d = dict(zip(PAR_NAMES, x))
    for k in ["HR0", "BV0", "SV0", "Hct0", "TPR0"]:      # same draw order as the .m
        d[k] = base[k] + rand_ic * base[k] * g.normal()
    d["_idx"] = idx
    return d


def load_inputs(repo):
    import scipy.io as sio
    D = sio.loadmat(repo + "/Example_Data.mat", squeeze_me=True, struct_as_record=False)["DATASET"]
    M = D.Measurements
    data = dict(t=M.HCT.Times.astype(float), HCT=100 * M.HCT.Values, CO=M.CO.Values, HR=M.HR.Values,
                SV=M.SV.Values / 1000, MAP=M.MAP.Values)
    ui, uh, uo = D.Inputs.Infusion.Values, D.Inputs.Hemorrhage.Values, D.Inputs.UO.Values
    base = dict(HR0=data["HR"][0], BV0=float(D.BV0), SV0=data["SV"][0], Hct0=data["HCT"][0],
                TPR0=data["MAP"][0] / data["CO"][0])
    par = sio.loadmat(repo + "/Calibrated_Parameters.mat")["Par_aux"]
    return ui, uh, uo, data, base, par
