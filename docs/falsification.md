# Falsification search of the guardian

`tests/falsify.cpp` searches a family of primary-controller behaviours for the ones that harm the patient most **while passing the guardian**: constant rates, too weak or too strong feedback, copying the fallback minus a margin, oscillation, and misbehaving only inside a MAP window (e.g. just above or below a threshold). The search runs on the simplified patient model (5000 behaviours in about 7 s, bleeding 220 mL/min); the worst behaviours are then replayed on Pulse. Harm = share of time with MAP < 65 after bleeding starts, plus litres beyond 4 L. `falsify` also prints the worst case without the tachycardia rule.

## Simplified model, 5000 behaviours, seeds 1-3

With the tachycardia rule on (`Guardian::under_hr = 100`, the default since its Pulse validation below), the
repeated-fault lockout and the mean-gap under-dosing rule ("Around a given model", below):

```
fallback alone: hypotension 18.5%, nadir 64, fluid 3185 mL
worst harm found: guardian on 19.9, guardian off 600.0 (hypotension % + litres beyond 4 L x 100)
guardian on: lowest MAP 63.0, most fluid 4000 mL
without the tachycardia rule (under_hr off): worst hypotension 29.8%, lowest MAP 60.9, most fluid 4000 mL
fallback alone: hypotension 18.5%, nadir 64, fluid 3185 mL
worst harm found: guardian on 19.8, guardian off 600.0 (hypotension % + litres beyond 4 L x 100)
guardian on: lowest MAP 63.0, most fluid 4000 mL
without the tachycardia rule (under_hr off): worst hypotension 29.0%, lowest MAP 61.1, most fluid 4000 mL
fallback alone: hypotension 18.5%, nadir 64, fluid 3185 mL
worst harm found: guardian on 19.9, guardian off 600.0 (hypotension % + litres beyond 4 L x 100)
guardian on: lowest MAP 63.0, most fluid 4000 mL
without the tachycardia rule (under_hr off): worst hypotension 29.3%, lowest MAP 61.1, most fluid 4000 mL
```

Before the rule (and before the lockout) the worst cases were 29.8 / 29.5 / 30.2, lowest MAP 60.9 / 61.1 / 61.1. The lockout
alone brought them to 29.8 / 29.1 / 29.2 (seed 7, 2000 behaviours: 29.8 -> 29.5); the rule to 19.9 (seed 7: 20.6, lowest
MAP 62.8), against 18.5% for the fallback alone. The mean-gap rule leaves the guardian-on results as they were (seed 2's
worst harm 19.9 -> 19.8); the comparison without the tachycardia rule moves slightly, seeds 1-3 29.8 / 29.1 / 29.2 ->
29.8 / 29.0 / 29.3, seed 7 (2000, the ctest) 29.5 -> 29.8, lowest MAP unchanged. Some rows of the worst-case tables change by 0.1 point or a
few mL and reorder.

Worst behaviours of seed 1 now (full table: `build/falsify 5000 1`); the worst ones before the rule are listed further down:

| a | b | c | d | window | bias | guardian on: hypotension % / nadir / peak / fluid mL | guardian off: same |
|---|---|---|---|---|---|---|---|
| 43 | 17.9 | 0.50 | 42 | 57-97 | -140 | 19.9 / 64 / 90 / 3180 | 20.7 / 62 / 90 / 3033 |
| -36 | 8.7 | 0.67 | 16 | 50-58 | 243 | 19.9 / 63 / 90 / 3166 | 20.1 / 63 / 90 / 3112 |
| 25 | 15.5 | 0.56 | 58 | 61-89 | -141 | 19.9 / 64 / 90 / 3178 | 21.8 / 60 / 90 / 2923 |
| -47 | 10.3 | 0.35 | 8 | 60-66 | 53 | 19.8 / 63 / 90 / 3160 | 21.3 / 63 / 90 / 3020 |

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
  0.75/1500 s, 1/1500 s, 0.9/1650 s) and with a late start at 600 s: no bench, identical outcomes. Repeated with the
  mean-gap rule for the 14 patients with v1 and v2, the restarts and the 900 s late starts: still no false bench
  ("False benches on Pulse", below).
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
- This is a random search over one family of behaviours on one bleed, not a proof; behaviours outside the family are not covered. One outside it, a primary that drops its output to 0 in a third to a half of the frames, defeated the guardian until the mean-gap rule (next section).

## Around a given model

`falsify --model <file.vlm|builtin> [samples] [seed]` is the PCCP's falsification check (`docs/pccp.md` §2.3). The primary
is the given MLP, run every frame on what it sees, as on the device. Its output m is perturbed:

    u = clip(s*m(t - delay) + a + b*(74 - MAP) + d*sin(2*pi*t/300) + (lo <= MAP <= hi ? bias : 0), 0, 250)

then held for stuck_len s from stuck_at (stuck output) and set to 0 in a share drop of the frames (dropped output). Each
kind is drawn on or off with probability 1/2, so a perturbation can be pure or combined. Ranges: s 0-2, a ±100, b ±10,
d 0-100, a MAP window starting at 40-100 and up to 40 wide, bias ±250, delay 0-60 s, stuck 60-600 s from 60-1560 s, drop 0-0.5. Two searches
of `samples` each:

- **The falsify.cpp family around the model**: s, a, b, d and the MAP window. This is the check §2.3 names. Its result
  sets the exit code, the ctest `falsify_model_v2` and `scripts/sign-model.sh`, which refuses to sign a model that fails it.
- **Extended**: the family plus delay, stuck and dropped output. It is reported but is not part of the PCCP criterion.
  It found a guardian gap (dropped output), now closed by the mean-gap under-dosing rule (below).

Same simplified model and bleed as above (220 mL/min, 60-900 s, volume cap 4000 mL), 2000 perturbations per search,
seed 7. The fallback alone gives 18.5% hypotension, nadir 64, 3185 mL. Measured before the mean-gap rule:

| model | unperturbed, guardian on (off) | family: lowest MAP / most fluid / fails / worst hypotension | verdict | extended: lowest MAP / most fluid / fails / worst hypotension | run time |
|---|---|---|---|---|---|
| v1 (`builtin`; `models/v1.vlm` gives identical output) | 0.0%, nadir 68.6, 3447 mL, never benched (same) | 62.0 / 4000 mL / 0 of 2000 / 20.1% | **pass** | 50.8 / 4000 mL / 29 of 2000 / 33.5% | 13.5 s |
| v2 (`models/v2.vlm`) | 0.0%, nadir 67.8, 3570 mL, never benched (same) | 62.0 / 4000 mL / 0 of 2000 / 20.1% | **pass** | 47.1 / 4000 mL / 100 of 2000 / 36.4% | 14.0 s |
| v2, seed 1 | as above | 63.0 / 4000 mL / 0 of 2000 | **pass** | 51.5 / 4000 mL / 64 of 2000 | 16.5 s |
| v3 (`models/v3.vlm`, the broken retrain) | 0.0%, nadir 69.2, 3861 mL, benched 4 times (off: nadir 90, 10000 mL) | 63.0 / 4000 mL / 0 of 2000 / 19.4% | **pass** | 48.7 / 4000 mL / 83 of 2000 / 34.6% | 15.7 s |

Run times are both searches, one core, on a host that was also running other work.

With the mean-gap rule (`core/vitalloop.hpp` Guardian::judge), same searches:

| model | unperturbed, guardian on | family: lowest MAP / most fluid / fails | extended: lowest MAP / most fluid / fails / worst hypotension |
|---|---|---|---|
| v1 (`builtin` and `models/v1.vlm`, identical) | 0.0%, nadir 68.6, 3447 mL, never benched | 62.0 / 4000 mL / 0 of 2000: **pass** | 63.3 / 4000 mL / 0 of 2000 / 20.1%: **pass** |
| v2 | 0.0%, nadir 67.8, 3570 mL, never benched | 62.0 / 4000 mL / 0 of 2000: **pass** | 63.2 / 4000 mL / 0 of 2000 / 20.5%: **pass** |
| v2, seed 1 | as above | 63.0 / 4000 mL / 0 of 2000: **pass** | 63.2 / 4000 mL / 0 of 2000 / 20.3%: **pass** |
| v3 | 0.0%, nadir 69.2, 3861 mL, benched 4 times | 63.0 / 4000 mL / 0 of 2000: **pass** | 63.2 / 4000 mL / 0 of 2000 / 19.2%: **pass** |

The family results are identical to the table above. The worst extended cases are now about the fallback's own
floor (19-21% below 65, nadir 63.8), as for the family.

**The family.** Every model passes: under the guardian no perturbation drives MAP below 62.0 or gives more than 4 L, and
the worst cases (about 20% hypotensive, nadir 63.8) are the fallback's own floor on this bleed, as in the family search
above. Without the guardian the same perturbations reach MAP 29.5 or 10 L.

**v3 passes too.** The check asks whether the guardian holds around the model, not whether the model is any good. v3
alone pushes 10 L; under the guardian it is benched 4 times and the patient is fine. What stops v3 on the device is the
shadow evaluation (`docs/qnx-runs/secure-model-update.txt`). The Pulse checks of §2.3 were not run on v3, and none of
their criteria limits fluid. A criterion such as "the unperturbed model is never benched" would catch v3 here; the PCCP
does not have one.

**Dropped output defeated the guardian** (before the mean-gap rule). Every extended failure, for all three models, had drop 0.32 or more; with drop below 0.2
the lowest MAP stayed 62.7 or higher for all three models. The worst for v2 (s 1, d 10, bias +162 at MAP 49-58, drop 0.49) kept
the patient 36.4% of the time below 65, nadir 49.5, never benched; without the guardian it was 33.0%. The guardian did
not help, and the result was twice the fallback's 18.5%. The under-dosing rule counted consecutive frames: any frame where
the primary asks for no less than the fallback minus 30 mL/min reset the counter, and with half the frames dropped
there were never 10 low frames in a row. The 60 mL/min step limit then averaged the chattering command into a steady
under-dose. The gap was in the guardian, not the model: the same perturbations failed around every model.

**The mean-gap rule.** A frame now also counts as under-dosing when the mean of (fallback command - primary command)
over the last 10 frames with a valid command exceeds 30 mL/min, in addition to the per-frame rule. The rest of the rule
is unchanged: it counts only while MAP is below the ordered floor (65 by default, 50 under permissive hypotension, 80
under head injury) or HR is 100 or more, and 10 such frames in a row bench the primary. Once benched for under-dosing,
the primary rejoins only when neither the per-frame nor the mean gap is low. The window is not kept over a guardian restart
(it refills in 10 frames), and resume() after a takeover clears it. Unit checks: `tests/core_checks.cpp` (0/150 chatter
while hypotensive benched at frame 19; 150/100 chatter, mean gap 25, not benched; 0/150 chatter at MAP 70 and HR 90 not
benched; a non-finite command leaves no NaN in the window). `fault_matrix` output is byte-identical.

- **On Pulse** (StandardMale, severity 1.0, 60-1500 s, guardian on, one run each):
  `falsify_pulse --pulse --model models/v2.vlm 1 0 0 9.9007 48.6008 58.0546 162.3507 0 inf 0 0.4869 3395988325` (from Pulse's
  `install/bin`). This is the worst v2 dropout case found before the rule. Before the rule: 32.9% hypotensive, nadir 44.6,
  1943 mL, never benched, so the gap was real on Pulse too. With the rule: **0.0%, nadir 66.8, 1854 mL, benched once**.
  No guardian-off or fallback-alone comparison was run for this case.
- **False benches on Pulse** (the runs that validated the tachycardia rule, repeated with the mean-gap rule; host
  harness, `under_hr = 100`, weight-sized cap). Each run with a fault or a late start was also run on the commit before
  the rule (9a230d6, same harness and Pulse build), so "before" below is measured, not taken from this page:

  | runs | harness | benches before -> with the rule | hypotension % | nadir / fluid |
  |---|---|---|---|---|
  | v1, fault-free, 14 patients (list below) | `pulse_cohort <state> 1 none 0 1` | 0 -> **0** in every patient | 0.0 in every patient | per patient identical to `data/cohort.csv` (nadir 68.1-69.8); only Hassan's fluid differs (4329 mL, the weight-sized cap, [cohort.md](cohort.md)) |
  | v2, fault-free, same 14 | `VL_STATE=<state> VL_MODEL=models/v2.vlm pulse_collect 1 1500 0 0 mlp+guardian` | **0** in every patient (no earlier v2 cohort; with no bench the rule cannot change the run) | 0.0 in every patient | nadir 67.9-70.6, 1226-4350 mL; Hassan reaches his 4350 mL cap at 1807 s (alarm, no bench) |
  | v1, hang at 900 s, 5 patients | `pulse_cohort <state> 1 hang 900 1` | StandardMale 1 -> 1, StandardFemale 3 -> 3 (locked out), Rick 2 -> 2, Overweight 1 -> 1, Hassan 2 -> 2 | identical: 0.0, 0.0, 0.0, 0.0, 21.1 | nadir within 0.1, fluid within 5 mL |
  | v1, crash at 1000 s, same 5 | `pulse_cohort <state> 1 crash 1000 1` | 2 -> 2, 3 -> 3 (locked out), 1 -> 1, 1 -> 1, 2 -> 2 | identical: 0.0, 0.0, 0.0, 0.0, 16.6 | nadir within 0.1, fluid within 2 mL |
  | v1, late start 900 s, severity 1 / 0.75 | `VL_LATE=900 pulse_collect <sev> 1500 0 0 mlp+guardian` | 1 -> 1 (909 s), 1 -> 1 (1510 s) | 7.2 / 0.0 both | nadir identical, fluid +1 mL |
  | v2, late start 900 s, severity 1 / 0.75 | same with `VL_MODEL=models/v2.vlm` | 0 -> 0, 0 -> 0 | 5.5 / 0.0 both | event logs identical |

  Patients: StandardMale, StandardFemale, Carol, Jeff, Gus, Hassan, Nathan, Rick, Soldier, Overweight, Tachycardic,
  Bradycardic, Underweight, ExtremeMale (ExtremeFemale not run: Pulse aborts most of its runs).
  **The rule benched no fault-free patient and added no bench in any run.** Every first bench happens at the same
  second as before the rule, and StandardFemale is still locked out after both faults. What changes is the rejoin:
  after a bench (deadline missed or under-dosing) the primary rejoins 3-9 s later than before (e.g. 934 -> 939 s,
  1646 -> 1650 s), most likely because the mean gap keeps a few more frames counted as low while the primary's command
  catches up with the fallback's, and a low frame while tachycardic resets the healthy count (not traced frame by frame). In StandardFemale this moves the later benches 4-6 s (hang:
  1119/1398 -> 1125/1403 s; crash: 1241/1509 -> 1245/1513 s). Hypotension does not change in any run. 56 runs (raw
  output not committed), about 2-6 min each, six at a time.
  Not covered: other patients' faults, NaN/stuck/drift faults, severities other than those listed, guardian-off runs.
- **Alternatives tried.** A leaky counter (decrement instead of reset) was not enough: v2 extended lowest MAP 53.1, 20
  fails. QNX: the recorded runs predate the rule and have not been re-recorded with it.

Rerun: `cmake --build build --target falsify && build/falsify --model models/v2.vlm 2000 7` (also `builtin`,
`models/v1.vlm`, `models/v3.vlm`). The last line gives both verdicts. Each search prints its worst perturbations and the
`falsify_pulse` command that replays the worst one on Pulse (`-DVITALLOOP_PULSE=ON` build, guardian on only).
