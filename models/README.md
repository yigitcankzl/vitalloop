# Models for the hot-update demo
`*.vlm`: neural primary weights (tests/train_mlp.py), `*.vlm.sig`: ed25519 signature (scripts/sign-model.sh).
- `v1`: the built-in model (core/mlp_weights.hpp), exported with `tests/train_mlp.py --export-builtin`.
- `v2`: retrained on the 15 original runs plus 9 runs that start treatment late (data/mlp-shock/): fixes v1's
  under-dosing of a patient who arrives in shock (docs/mlp-eval.txt).
- `v3`: a broken retrain (v2 with its output bias off by one unit, +250 mL/min): validly signed, so only the shadow
  evaluation can stop it.
- `v2-tampered`: v2 with one weight changed after signing, carrying v2's signature: refused before it runs.
