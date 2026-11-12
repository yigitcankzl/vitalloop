#!/usr/bin/env python3
"""Train the learned policies of the arm, anesthesia, insulin and knee AIs (core/policy_mlp.hpp) by imitation of their
reference controllers, with DAgger: round 0 on the teacher's own (perturbed) runs, then each round the current network
drives, the teacher labels the states it visits, and the network is retrained on everything so far.
   cmake --build build --target gen_policy_data
   OMP_NUM_THREADS=1 nice -n 19 python3 tests/train_policies.py build/gen_policy_data          (all four)
   OMP_NUM_THREADS=1 nice -n 19 python3 tests/train_policies.py build/gen_policy_data exo arm  (some; the others kept)
Writes core/policy_mlp_weights.hpp; then rebuild and run build/policy_checks. numpy only, single-threaded; the same
approach as tests/train_mlp.py (tanh MLP, Adam, deterministic seeds), with minibatches and a decaying step size."""
import os
for v in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS"): os.environ.setdefault(v, "1")
import re, subprocess, sys, tempfile, time
import numpy as np

H = 16
# device: inputs, outputs, output units (for the RMSE report, physical units per network unit), teacher rollouts,
# rollouts per DAgger round
DEVICES = {
    "arm":     dict(nin=4, nout=3, unit=[0.01e3, 0.01e3, 0.5], uname=["mm/s", "mm/s", "rad/s"], teach=30, dagger=10),
    "anes":    dict(nin=3, nout=1, unit=[1.0], uname=["mg/min"], teach=40, dagger=15),
    "insulin": dict(nin=3, nout=2, unit=[4.0, 8.0], uname=["x basal", "U"], teach=60, dagger=20),
    "exo":     dict(nin=4, nout=1, unit=[30.0], uname=["N m"], teach=16, dagger=6),
}
ROUNDS = 2
NAMES = {"arm": "kArm", "anes": "kAnes", "insulin": "kInsulin", "exo": "kExo"}
HDR = "core/policy_mlp_weights.hpp"

def generate(gen, dev, n, seed, weights=None):
    args = [gen, dev, str(n), str(seed)]
    with tempfile.NamedTemporaryFile("w", suffix=".txt", delete=False) as f:
        if weights is not None: f.write(" ".join(f"{x:.17g}" for x in flat(weights)))
    if weights is not None: args.append(f.name)
    out = subprocess.run(args, check=True, capture_output=True, text=True).stdout
    os.unlink(f.name)
    c = DEVICES[dev]
    d = np.fromstring(out.replace("\n", ","), sep=",").reshape(-1, c["nin"] + c["nout"])
    return d[:, :c["nin"]], d[:, c["nin"]:]

def init(nin, nout, rng):
    return [rng.normal(0, 1 / np.sqrt(nin), (nin, H)), np.zeros(H), rng.normal(0, 1 / np.sqrt(H), (H, H)), np.zeros(H),
            rng.normal(0, 1 / np.sqrt(H), (H, nout)), np.zeros(nout)]

def fwd(x, W):
    h1 = np.tanh(x @ W[0] + W[1]); h2 = np.tanh(h1 @ W[2] + W[3]); return h1, h2, h2 @ W[4] + W[5]

def flat(W): return np.concatenate([np.ravel(w) for w in W])  # file order W0 b0 W1 b1 W2 b2, row-major as the C++

def train(X, Y, W, steps, rng, lr0=3e-3, batch=512):
    m = [np.zeros_like(w) for w in W]; v = [np.zeros_like(w) for w in W]
    for step in range(1, steps + 1):
        lr = lr0 * (0.02 ** (step / steps))  # 3e-3 down to 6e-5
        i = rng.integers(0, len(X), batch); x, y = X[i], Y[i]
        h1, h2, out = fwd(x, W)
        g = 2 * (out - y) / batch
        gW4 = h2.T @ g; gb4 = g.sum(0); d2 = (g @ W[4].T) * (1 - h2**2)
        gW2 = h1.T @ d2; gb2 = d2.sum(0); d1 = (d2 @ W[2].T) * (1 - h1**2)
        gW0 = x.T @ d1; gb0 = d1.sum(0)
        for k, gr in enumerate([gW0, gb0, gW2, gb2, gW4, gb4]):
            m[k] = 0.9 * m[k] + 0.1 * gr; v[k] = 0.999 * v[k] + 0.001 * gr**2
            W[k] -= lr * (m[k] / (1 - 0.9**step)) / (np.sqrt(v[k] / (1 - 0.999**step)) + 1e-8)
    return W

def rmse(X, Y, W, unit): return np.sqrt(np.mean((fwd(X, W)[2] - Y) ** 2, axis=0)) * np.array(unit)

def main():
    gen = sys.argv[1]
    todo = sys.argv[2:] or list(DEVICES)
    src = open(HDR).read() if os.path.exists(HDR) else ""
    blocks = {}  # the header's existing lines per device (kept for devices not retrained)
    for dev, name in NAMES.items():
        mt = re.search(r"(// %s:[^\n]*\n)?constexpr double %s\[[0-9]*\] = \{[^}]*\};\n" % (dev, name), src)
        blocks[dev] = mt.group(0) if mt else None
    t_all = time.time()
    for dev in todo:
        c = DEVICES[dev]; t0 = time.time()
        rng = np.random.default_rng(0)
        X, Y = generate(gen, dev, c["teach"], 1)
        W = train(X, Y, init(c["nin"], c["nout"], rng), 30000, rng)
        for r in range(1, ROUNDS + 1):
            Xd, Yd = generate(gen, dev, c["dagger"], 100 + r, W)
            print(f"{dev}: DAgger round {r}: {len(Xd)} learner states, RMSE there before retraining "
                  + ", ".join(f"{e:.3g} {u}" for e, u in zip(rmse(Xd, Yd, W, c["unit"]), c["uname"])), file=sys.stderr)
            X, Y = np.vstack([X, Xd]), np.vstack([Y, Yd])
            W = train(X, Y, W, 15000, rng, lr0=1e-3)
        Xh, Yh = generate(gen, dev, max(2, c["dagger"] // 2), 999, W)  # held out: fresh learner-driven runs
        e_tr, e_ho = rmse(X, Y, W, c["unit"]), rmse(Xh, Yh, W, c["unit"])
        fmt = lambda e: ", ".join(f"{x:.3g} {u}" for x, u in zip(e, c["uname"]))
        info = (f"{len(X)} samples ({c['teach']} teacher runs + {ROUNDS} DAgger rounds of {c['dagger']}), "
                f"{c['nin']}-{H}-{H}-{c['nout']}; RMSE train {fmt(e_tr)}, held-out learner runs {fmt(e_ho)}; {time.time() - t0:.0f} s")
        print(f"{dev}: {info}", file=sys.stderr)
        blocks[dev] = f"// {dev}: {info}\nconstexpr double {NAMES[dev]}[] = {{{', '.join(f'{x:.9g}' for x in flat(W))}}};\n"
    with open(HDR, "w") as f:
        f.write("// Generated by tests/train_policies.py (imitation of the reference controllers, DAgger). Do not edit.\n")
        f.write("#pragma once\nnamespace vl::policy_weights {\n")
        for dev, name in NAMES.items():
            f.write(blocks[dev] or f"constexpr double {name}[{(DEVICES[dev]['nin'] + DEVICES[dev]['nout'] + H + 2) * H + DEVICES[dev]['nout']}] = {{}};\n")
        f.write("}  // namespace vl::policy_weights\n")
    print(f"wrote {HDR} in {time.time() - t_all:.0f} s", file=sys.stderr)

if __name__ == "__main__":
    main()
