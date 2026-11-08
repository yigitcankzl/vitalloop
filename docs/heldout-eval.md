# Held-out evaluation, run once (Pulse, host)

`tests/heldout.py`: 20 scenarios drawn with seed 11 from ten saved Pulse patients that no training run used, bleed severity 0.6-1.0 (bleeding from 60 s to 1300-1900 s), and in most of them a late start (the patient arrives in shock at 650-1050 s; hypotension then counts from arrival). Every controller runs every scenario once, no noise. Raw rows: `data/heldout.csv`.

Scenarios Pulse completed for every controller: 20 of 20.

| controller | deaths | mean hypotension % | median % | worst % | scenarios with > 10% |
|---|---|---|---|---|---|
| pi | 0 | 2.8 | 0.0 | 36.4 | 2 |
| v1 | 0 | 11.5 | 0.0 | 50.6 | 6 |
| v2 | 0 | 2.8 | 0.0 | 36.5 | 2 |
| v1+guardian | 0 | 3.2 | 0.0 | 38.1 | 2 |
| v2+guardian | 0 | 2.7 | 0.0 | 33.4 | 2 |

| # | patient | severity | bleed end | late start | pi | v1 | v2 | v1+guardian | v2+guardian |
|---|---|---|---|---|---|---|---|---|---|
| 1 | Overweight | 0.95 | 1900 | 1050 | 2.4% | 43.8% | 2.6% | 3.5% | 2.6% |
| 2 | Overweight | 0.8 | 1750 | 650 | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% |
| 3 | Jeff | 0.9 | 1650 | - | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% |
| 4 | Carol | 0.8 | 1400 | - | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% |
| 5 | Bradycardic | 0.9 | 1850 | - | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% |
| 6 | Hassan | 1.0 | 1650 | - | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% |
| 7 | Hassan | 0.6 | 1700 | - | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% |
| 8 | StandardFemale | 0.6 | 1450 | - | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% |
| 9 | Overweight | 0.75 | 1750 | 650 | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% |
| 10 | Bradycardic | 0.7 | 1500 | 1050 | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% |
| 11 | StandardFemale | 0.85 | 1650 | 750 | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% |
| 12 | Soldier | 1.0 | 1350 | 750 | 0.0% | 29.1% | 0.0% | 0.8% | 0.0% |
| 13 | Rick | 0.9 | 1700 | 750 | 0.4% | 47.0% | 0.6% | 1.1% | 0.6% |
| 14 | StandardFemale | 0.65 | 1900 | - | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% |
| 15 | Soldier | 0.65 | 1500 | 950 | 1.6% | 16.8% | 1.8% | 2.6% | 1.9% |
| 16 | Carol | 1.0 | 1800 | - | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% |
| 17 | Gus | 0.7 | 1300 | 1050 | 36.4% | 50.6% | 36.5% | 38.1% | 33.4% |
| 18 | Soldier | 1.0 | 1600 | 950 | 14.9% | 42.9% | 14.9% | 17.9% | 15.0% |
| 19 | Carol | 0.85 | 1450 | 750 | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% |
| 20 | Rick | 0.65 | 1550 | - | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% |

† = died. Hypotension: share of time with MAP < 65 mmHg after bleeding starts (after arrival for late starts).

## What it shows
- v1 fails out of distribution: hypotensive more than 10% of the time in 6 of 20 held-out scenarios (mean 11.5%), all
  of them patients arriving in shock. v2 matches the PI it imitates (mean 2.8% both, the same 2 hard scenarios).
- The guardian contains v1: under it the mean falls from 11.5% to 3.2%, close to the PI. v2 under the guardian: 2.7%.
- Scenarios 17 and 18 (severe bleed, late arrival) are hard for every controller, the PI included: the patient is
  too far gone on arrival for a fluid controller limited to 250 mL/min.
- No controller lost a patient in these scenarios. Pulse completed all 100 runs.
