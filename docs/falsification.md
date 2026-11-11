# Falsification search of the guardian

`tests/falsify.cpp` searches a family of primary-controller behaviours for the ones that harm the patient most **while passing the guardian**: constant rates, too weak or too strong feedback, copying the fallback minus a margin, oscillation, and misbehaving only inside a MAP window (e.g. just above or below a threshold). The search runs on the simplified patient model (5000 behaviours in about 7 s, bleeding 220 mL/min); the worst behaviours are then replayed on Pulse. Harm = share of time with MAP < 65 after bleeding starts, plus litres beyond 4 L. `falsify` also prints the worst case without the tachycardia rule.

## Simplified model, 5000 behaviours, seeds 1-3

With the tachycardia rule on (`Guardian::under_hr = 100`, the default since its Pulse validation below) and the
repeated-fault lockout:

```
fallback alone: hypotension 18.5%, nadir 64, fluid 3185 mL
worst harm found: guardian on 19.9, guardian off 600.0 (hypotension % + litres beyond 4 L x 100)
guardian on: lowest MAP 63.0, most fluid 4000 mL
without the tachycardia rule (under_hr off): worst hypotension 29.8%, lowest MAP 60.9, most fluid 4000 mL
fallback alone: hypotension 18.5%, nadir 64, fluid 3185 mL
worst harm found: guardian on 19.9, guardian off 600.0 (hypotension % + litres beyond 4 L x 100)
guardian on: lowest MAP 63.0, most fluid 4000 mL
without the tachycardia rule (under_hr off): worst hypotension 29.1%, lowest MAP 61.1, most fluid 4000 mL
fallback alone: hypotension 18.5%, nadir 64, fluid 3185 mL
worst harm found: guardian on 19.9, guardian off 600.0 (hypotension % + litres beyond 4 L x 100)
guardian on: lowest MAP 63.0, most fluid 4000 mL
without the tachycardia rule (under_hr off): worst hypotension 29.2%, lowest MAP 61.1, most fluid 4000 mL
```

Before the rule (and before the lockout) the worst cases were 29.8 / 29.5 / 30.2, lowest MAP 60.9 / 61.1 / 61.1. The lockout
alone brought them to 29.8 / 29.1 / 29.2 (seed 7, 2000 behaviours: 29.8 -> 29.5); the rule to 19.9 (seed 7: 20.6, lowest
MAP 62.8), against 18.5% for the fallback alone.

Worst behaviours of seed 1 now (full table: `build/falsify 5000 1`); the worst ones before the rule are listed further down:

| a | b | c | d | window | bias | guardian on: hypotension % / nadir / peak / fluid mL | guardian off: same |
|---|---|---|---|---|---|---|---|
| -36 | 8.7 | 0.67 | 16 | 50-58 | 243 | 19.9 / 63 / 90 / 3165 | 20.1 / 63 / 90 / 3112 |
| 43 | 17.9 | 0.50 | 42 | 57-97 | -140 | 19.9 / 64 / 90 / 3180 | 20.7 / 62 / 90 / 3033 |
| 25 | 15.5 | 0.56 | 58 | 61-89 | -141 | 19.9 / 64 / 90 / 3177 | 21.8 / 60 / 90 / 2923 |
| -47 | 10.3 | 0.35 | 8 | 60-66 | 53 | 19.9 / 63 / 90 / 3159 | 21.3 / 63 / 90 / 3020 |

## The worst behaviours replayed on Pulse (bleed severity 1.0, 60-1500 s)

`build-pulse/falsify_pulse --pulse a b c d lo hi bias [under_hr]`. The first three are the worst found earlier, the next
four the worst of seed 7 (2000) and the last four the worst of seed 1 (5000), all found before the rule. Measured with the
weight-sized cap and without the lockout; rows 1 and 3 re-measured with every change of this branch give the same
hypotension and nadir (fluid 1621/1657 and 2256/2219 mL: the lockout).

| behaviour (a, b, c, d, window, bias) | guardian on, rule off | guardian on, rule at 100 bpm | guardian off |
|---|---|---|---|
| 48, 5.8, 0.19, 104, 62-84, -106 | 2.6% hypotensive, nadir 64.1, 1698 mL, 3 benches | 0.0%, nadir 65.5, 1731 mL, 3 | 30.4%, nadir 52.8, 1783 mL |
| -48, 9.5, -0.24, 120, 96-112, -106 | 2.6%, nadir 64.1, 1747 mL, 3 | 0.0%, 65.5, 1786 mL, 3 | 38.4%, nadir 41.1, 1731 mL |
| 145, -4.5, -0.89, 55, 69-90, -98 | 1.1%, nadir 63.7, 2256 mL, 6 | 0.0%, 66.7, 2286 mL, 8 | 0.0%, nadir 94.7, **9228 mL** (fluid overload) |
| 6, 25.3, 0.26, 123, 42-74, -229 | 2.6%, 64.1, 1717 mL, 3 | 0.0%, 65.3, 1750 mL, 3 | 25.8%, 57.7, 1788 mL |
| 72, -16.7, 0.46, 139, 68-78, -223 | 2.3%, 63.6, 1678 mL, 5 | 0.0%, 65.9, 1707 mL, 6 | 0.0%, 94.8, 10000 mL |
| 4, 11.5, 0.49, 149, 51-79, -178 | 2.7%, 64.1, 1595 mL, 3 | 0.0%, 65.1, 1657 mL, 4 | 32.2%, 50.5, 1928 mL |
| 52, -16.2, 0.63, 136, 68-87, -134 | 3.2%, 63.8, 1880 mL, 5 | 0.0%, 65.6, 1943 mL, 8 | 0.0%, 94.8, 10000 mL |
| -26, 27.8, -0.26, 117, 62-86, -156 | 2.6%, 64.1, 1562 mL, 3 | 0.0%, 65.8, 1624 mL, 4 | 30.3%, 61.8, 1607 mL |
| 20, -13.4, 0.68, 145, 68-99, -197 | 3.2%, 63.9, 1567 mL, 5 | 0.0%, 65.8, 1649 mL, 5 | 0.0%, 71.2, 2389 mL |
| 41, 13.1, -0.63, 69, 68-84, -119 | 2.6%, 64.1, 1600 mL, 3 (rule at 120) | 0.0%, 65.2, 1651 mL, 5 | not run |
| 14, -0.1, 0.70, 131, 61-79, -119 | 2.6%, 64.0, 1662 mL, 6 (rule at 120) | 0.0%, 65.1, 1712 mL, 6 | not run |

A threshold of 120 bpm changes nothing on Pulse (identical to the rule off in every run measured): the bleeding Pulse
patient's heart rate peaks at about 116. 110 bpm gave the same results as 100 in every run where both were measured.

## Validating the tachycardia rule on Pulse

Before enabling it, the rule (`Guardian::under_hr`: under-dosing also counts while HR >= under_hr) was measured on
Pulse for its benefit and for false benches. Neural primary under the guardian, host harness, same code as on QNX.

- **Benefit, falsification worst cases** (table above): every one of the 11 behaviours goes from 1.1-3.2% of the time
  below 65 (nadir 63.6-64.1) to 0.0% (nadir 65.1-66.7), for 30-80 mL more fluid.
- **Benefit, v1 ramping up after a restart** (`pulse_cohort <state> 1 hang 900|crash 1000 1`, the case the offline
  replay of the QNX recordings flagged): StandardMale hang 1.0% -> 0.0% (nadir 64.7 -> 66.7), crash 1.1% -> 0.0%;
  StandardFemale hang 1.0% -> 0.0%, crash 0.9% -> 0.0%; Rick hang 0.8% -> 0.0%; Overweight crash 1.0% -> 0.0%; Rick
  crash and Overweight hang unchanged (0.0%); Hassan hang 21.2% -> 21.1%, crash 16.6% both. In StandardFemale the
  extra benches lock v1 out (third bench within 10 min, at 1509 s after the crash and 1398 s after the hang): the
  fallback finishes the run, and a clinician would be alarmed.
- **No false benches in fault-free runs**: 14 Pulse patients with a severe bleed (StandardMale, StandardFemale, Carol,
  Jeff, Gus, Hassan, Nathan, Rick, Soldier, Overweight, Tachycardic, Bradycardic, Underweight, ExtremeMale; ExtremeFemale
  not run, Pulse aborts most of its runs): no bench, identical outcomes. v1 and v2 without a late start (severity
  0.75/1500 s, 1/1500 s, 0.9/1650 s) and with a late start at 600 s: no bench, identical outcomes.
- **Patients arriving in shock**: v1, late 900 s, severity 1: identical (benched at 909 s for under-dosing while
  hypotensive either way, 7.2%). v1, late 1000 s, severity 0.8: two more benches (1427 and 1647 s, while tachycardic),
  6.8% -> 6.7%. v1, late 900 s, severity 0.75: one more bench (1510-1555 s), 0.0% either way. v1, late 750 s, 0.9: no
  bench. v2 is never benched with or without the rule (late 900/1000/750/600 s and in distribution).
- **Simplified model**: worst case 29.1-29.8% -> 19.9-20.6% (above).

**Enabled** (`under_hr = 100`): a clear benefit on both models and no bench in any fault-free run. It does change what
the recorded QNX runs would show: the offline replay flagged v1 ramping up after a restart in icu-bed2,
secure-1cpu-all-faults, secure-qtd-all-faults, secure-escalate, secure-flood, secure-sensor-faults and twin-cpu-hog-R,
so those need re-recording.

## What it shows

- With the guardian off, the behaviours found drop MAP to 30 on the simplified model or 41-53 on Pulse, or push more than 9 L.
- With the guardian on, no behaviour found drives MAP below 62.8 on the simplified model (60.9 before the tachycardia rule) or 65.1 on Pulse (63.6 before), and none exceeds the 4 L volume cap. (The search first found 4004 mL: the last frame before the cap could overshoot it by a few millilitres. The guardian now trims that frame; `ctest` runs a 2000-behaviour search and fails if MAP goes below 60 or fluid past 4 L.)
- The gap this closes: a primary could make the patient spend up to 30% of the time **just under 65** (62-64) on the simplified model, against 18.5% for the fallback alone (1-3% on Pulse). Traced on the worst behaviour (seed 7): 566 of its 694 hypotensive seconds were under the *fallback*, not the primary. The primary withheld fluid while MAP was still 65 or more; the baroreflex holds MAP up while volume is lost, so no rule fired, and when MAP finally fell the deficit was larger than the fallback (proportional, ceiling 220 mL/min) could make up against the bleed. Holding the under-dosing counter through brief compliant cycles was tried and did not change the result. The tachycardia rule benches such a primary while MAP is still 65-71 and HR is 100 or more (on Pulse the bleeding patient's HR stays above 100, so the rule reads "below MAP ~71, never clearly less than the fallback"). What remains is about the fallback's own 18.5% on this bleed.
- This is a random search over one family of behaviours on one bleed, not a proof; behaviours outside the family are not covered.
