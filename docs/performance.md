# Closed-loop performance of the recorded QNX runs

IEC 60601-1-10 and the FDA PCLC guidance (§V.B(1)) describe a PCLC's response by its steady-state deviation, overshoot,
response and settling time, and the time within a prespecified range. Closed-loop resuscitation studies also report the
Varvel metrics: MDPE (bias), MDAPE (inaccuracy) and wobble (variability), e.g. the USAISR adaptive resuscitation controller
([Frontiers 2024](https://www.frontiersin.org/journals/bioengineering-and-biotechnology/articles/10.3389/fbioe.2024.1420330/full)).
This table computes them from the frames each QNX run recorded (`python3 tests/perf_metrics.py`; no QNX needed).

Definitions: target 74 mmHg (the primary's setpoint), band 69-79 (±5 mmHg), hypotension MAP < 65. The metrics start
when MAP first reaches the target (the Pulse patient starts at ~97 mmHg and the bleed brings it down; late starts arrive
below it), so the shares differ slightly from the run table in the README, which counts from the start of the bleed.
Performance error PE = (MAP - target) / target. Overshoot = highest MAP above the target. "First dip below 69: back in"
= time from the first MAP below the band to the first return into it. Settling = time after the bleed stops until MAP
stays in the band to the end of the run ("-": it never stays). Steady-state deviation = mean MAP minus target over the
last 10 min.

| run | frames | MAP in 69-79 | MAP < 65 | MDPE | MDAPE | wobble | overshoot | nadir | first dip below 69: back in | settling after bleed | steady-state dev. (last 10 min) |
|---|---|---|---|---|---|---|---|---|---|---|---|
| secure-1cpu-all-faults | 1682 | 42% | 0.0% | -7.2% | 7.6% | 2.4% | 9% | 65.8 | 743 s | 604 s | -3.0 mmHg |
| secure-shock-v1 | 1500 | 57% | 7.4% | -3.5% | 5.0% | 6.1% | 5% | 59.1 | 650 s | 51 s | +2.3 mmHg |
| secure-shock-v2 | 1500 | 48% | 5.2% | +5.8% | 7.0% | 3.6% | 11% | 59.4 | 148 s | - | +6.7 mmHg |
| secure-model-update | 1672 | 100% | 0.0% | -1.2% | 5.0% | 4.3% | 6% | 69.3 | - | 1 s | +2.9 mmHg |
| secure-pneumothorax | 1774 | 93% | 5.3% | -3.8% | 4.6% | 4.2% | 5% | 57.7 | 126 s | 1 s | +2.4 mmHg |
| secure-http-flood | 1671 | 75% | 0.0% | +2.3% | 4.9% | 4.3% | 8% | 69.3 | - | - | +5.3 mmHg |
| secure-sensor-faults | 1685 | 89% | 0.0% | -1.6% | 4.1% | 4.1% | 4% | 66.4 | 176 s | 1 s | +2.1 mmHg |
| secure-qtd-all-faults | 1681 | 50% | 1.7% | -5.5% | 6.8% | 4.2% | 9% | 64.7 | 742 s | 475 s | +0.2 mmHg |
| icu-bed1 | 1672 | 74% | 0.0% | +2.3% | 4.9% | 4.3% | 8% | 69.3 | - | - | +5.4 mmHg |
| twin-cpu-hog-R | 1672 | 62% | 1.1% | -3.8% | 5.6% | 5.9% | 6% | 64.6 | 629 s | 45 s | +3.0 mmHg |

What it shows:
- Without faults MAP stays in or near the ±5 mmHg band: the whole control phase in the model-update run, 75% of it
  in the dashboard-flood run (it runs above the target, not below it: MDPE +2.3%, +5.3 mmHg over the last 10 min), with an inaccuracy (MDAPE) of about 5% and no
  overshoot beyond 8%.
- Faults cost time in the band, not safety: under 14 faults in one run, MAP is in the band 42% of the time and never
  below 65 (nadir 65.8), and comes back into the band 604 s after the bleed stops.
- The patient who arrives in shock is the hardest case (v1: 7.4% below 65, v2: 5.2%). v2 ends 6.7 mmHg above target
  and never settles into the band: it trades a lower nadir for a higher plateau.
- The steady-state deviation is positive in every run but the 14-fault one (-3.0 mmHg; the others +0.2 to +6.7 mmHg):
  the controllers mostly err on the side of a higher pressure.

These are the recorded runs, one Pulse patient each (StandardMale), not a population; see [cohort.md](cohort.md) for
15 patients on the host.
