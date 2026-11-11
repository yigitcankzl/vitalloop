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
- The two guarded outliers (Hassan, NaN 35% and hang 26%) are not the volume cap, as this page used to say. Re-measured
  with the cap sized to Hassan's 83.95 kg (4350 mL instead of 4000), they do not change: NaN at 580 s 35.3% (fluid 3940
  mL), hang at 790 s 25.6% (3948 mL); neither run reached even the old 4 L (3916 and 3948 mL in the table's runs). The
  fault-free run, which stopped at the 4 L cap (4001 mL), now gives 4329 mL, still 0.0% below 65. The table above was
  recorded with the fixed 4 L cap and was not re-run as a whole: of its rows only Hassan's are re-measured here.
- The fault-free guarded row was re-measured with the current guardian (weight-sized cap, tachycardia rule at 100 bpm
  and the mean-gap under-dosing rule), `pulse_cohort <state> 1 none 0 1` for each of the 14 patients: no bench, 0.0%
  below 65 in every patient, and per patient the same nadir, peak, fluid and time in band as `data/cohort.csv`, except
  Hassan's fluid (4329 mL, the larger cap, above). The same 14 patients with v2 as the primary (`pulse_collect`, severity
  1, 60-1500 s, guardian on): no bench, 0.0% in every patient, nadir 67.9-70.6; Hassan reaches his 4350 mL cap at 1807 s.
  So the mean-gap rule benches no fault-free patient of this cohort ([falsification.md](falsification.md#around-a-given-model),
  "False benches on Pulse"). The faulted rows were not re-run.
- Stuck-high does no harm here even unguarded: Pulse's patients tolerate 200 mL/min of blood at the times it hit.
- Pulse aborted 13 of the 150 runs (an internal scalar out of range): 8 of ExtremeFemale's 10, 4 of Underweight's,
  1 of Tachycardic's; so each row has 12-15 runs.
