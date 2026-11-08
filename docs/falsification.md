# Falsification search of the guardian

`tests/falsify.cpp` searches a family of primary-controller behaviours for the ones that harm the patient most **while passing the guardian**: constant rates, too weak or too strong feedback, copying the fallback minus a margin, oscillation, and misbehaving only inside a MAP window (e.g. just above or below a threshold). The search runs on the simplified patient model (5000 behaviours in about 7 s, bleeding 220 mL/min); the worst behaviours are then replayed on Pulse. Harm = share of time with MAP < 65 after bleeding starts, plus litres beyond 4 L.

## Simplified model, 5000 behaviours, seeds 1-3

```
fallback alone: hypotension 18.5%, nadir 64, fluid 3185 mL
worst harm found: guardian on 29.8, guardian off 600.0 (hypotension % + litres beyond 4 L x 100)
guardian on: lowest MAP 60.9, most fluid 4000 mL
fallback alone: hypotension 18.5%, nadir 64, fluid 3185 mL
worst harm found: guardian on 29.5, guardian off 600.0 (hypotension % + litres beyond 4 L x 100)
guardian on: lowest MAP 61.1, most fluid 4000 mL
fallback alone: hypotension 18.5%, nadir 64, fluid 3185 mL
worst harm found: guardian on 30.2, guardian off 600.0 (hypotension % + litres beyond 4 L x 100)
guardian on: lowest MAP 61.1, most fluid 4000 mL
```

Worst behaviours of seed 1 (full table: `build-pulse/falsify 5000 1`):

| a | b | c | d | window | bias | guardian on: hypotension % / nadir / peak / fluid mL | guardian off: same |
|---|---|---|---|---|---|---|---|
| -26 | 27.8 | -0.26 | 117 | 62-86 | -156 | 29.8 / 63 / 90 / 2976 | 50.0 / 60 / 90 / 2722 |
| 20 | -13.4 | 0.68 | 145 | 68-99 | -197 | 29.7 / 63 / 90 / 2995 | 79.5 / 30 / 91 / 491 |
| 41 | 13.1 | -0.63 | 69 | 68-84 | -119 | 29.6 / 63 / 90 / 2969 | 71.1 / 52 / 90 / 2453 |
| 14 | -0.1 | 0.70 | 131 | 61-79 | -119 | 28.8 / 63 / 90 / 2953 | 55.2 / 53 / 90 / 2817 |

## The worst behaviours replayed on Pulse (bleed severity 1.0, 60-1500 s)

| behaviour (a, b, c, d, window, bias) | guardian on | guardian off |
|---|---|---|
| 48, 5.8, 0.19, 104, 62-84, -106 | 2.6% hypotensive, nadir 64.1, 1698 mL | 30.4%, nadir 52.8, 1783 mL |
| -48, 9.5, -0.24, 120, 96-112, -106 | 2.6%, nadir 64.1, 1747 mL | 38.4%, nadir 41.1, 1731 mL |
| 145, -4.5, -0.89, 55, 69-90, -98 | 1.1%, nadir 63.7, 2256 mL | 0.0%, nadir 94.7, **9228 mL** (fluid overload) |

## What it shows

- With the guardian off, the behaviours found kill the patient, drop MAP to 30-46 or push more than 9 L.
- With the guardian on, no behaviour found drives MAP below 60.9 on the simplified model or 63.7 on Pulse, and none exceeds the 4 L volume cap. (The search first found 4004 mL: the last frame before the cap could overshoot it by a few millilitres. The guardian now trims that frame; `ctest` runs a 2000-behaviour search and fails if MAP goes below 60 or fluid past 4 L.)
- Known gap: a primary can keep MAP **just under 65** (62-64) for up to 30% of the time on the simplified model, against 18.5% for the fallback alone. The under-dosing rule only fires on clear under-dosing (more than 30 mL/min below the fallback for 10 cycles); hovering just at that margin passes. On Pulse the same behaviours stay at 1-3%. Holding the counter through brief compliant cycles was tried and did not change the result, so it was not kept.
- This is a random search over one family of behaviours on one bleed, not a proof; behaviours outside the family are not covered.
