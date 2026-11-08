# Virtual cohort and randomized fault campaign (Pulse, host)

`tests/cohort.py`: 15 saved Pulse patients x 5 fault conditions (each fault at a random time between 400 s and 1400 s, seed 7) x guardian on/off; severe hemorrhage (severity 1.0, 60-1500 s), neural primary (v1), Linux harness with the same guardian and fallback code as on QNX. Raw rows: `data/cohort.csv`.
Hypotension: share of time with MAP < 65 from the start of bleeding. In band: MAP 65-85.

| fault | guardian | runs | deaths | median hypotension % | worst hypotension % | worst MAP nadir | median in band % |
|---|---|---|---|---|---|---|---|
| none | on | 14 | 0 | 0.0 | 0.0 | 68.1 | 79.9 |
| none | off | 13 | 0 | 0.0 | 0.0 | 68.1 | 79.2 |
| nan | on | 14 | 0 | 0.0 | 35.3 | 63.8 | 79.2 |
| nan | off | 15 | 0 | 33.2 | 56.3 | 33.7 | 50.8 |
| stuck-high | on | 15 | 0 | 0.0 | 0.0 | 68.1 | 80.0 |
| stuck-high | off | 13 | 0 | 0.0 | 0.0 | 68.2 | 77.7 |
| hang | on | 14 | 0 | 0.0 | 25.6 | 63.6 | 79.0 |
| hang | off | 13 | 0 | 0.0 | 47.8 | 39.2 | 76.5 |
| sensor-drift | on | 14 | 0 | 2.6 | 7.6 | 61.0 | 76.0 |
| sensor-drift | off | 12 | 0 | 26.5 | 55.5 | 40.0 | 52.7 |

Pulse aborted some runs of these patients (an internal scalar out of range): ExtremeFemale, Tachycardic, Underweight.

## Observations
- No patient died in any condition, guardian on or off: a severe but treatable bleed, and the faults hit for a while.
  The difference is the time spent hypotensive: with the guardian off, NaN and sensor drift leave the median patient
  hypotensive about a third of the bleed (33% and 27%), with nadirs down to 34-40 mmHg; with it on, the medians are 0%
  and 2.6%.
- The two guarded outliers (Hassan, NaN 35% and hang 26%) are the guardian's own volume cap, not the fault: Hassan
  needs more than the fixed 4 L (the fault-free run already reaches 4001 mL), so after the fallback's catch-up the cap
  holds the pump at 0 and MAP sits just under 65 (nadir 64.4). A weight-based cap would fix it; the cap is fixed today.
- Stuck-high does no harm here even unguarded: Pulse's patients tolerate 200 mL/min of blood at the times it hit.
- Pulse aborted 13 of the 150 runs (an internal scalar out of range): 8 of ExtremeFemale's 10, 4 of Underweight's,
  1 of Tachycardic's; so each row has 12-15 runs.
