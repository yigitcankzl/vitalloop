# Training-envelope monitor (offline, on the recorded QNX runs)

A learned controller is only as good as the states it was trained on. The FDA's draft guidance on AI-enabled device
software functions (Jan 2025, §XI) asks manufacturers to monitor shifts in input data. VitalLoop's guardian judges the
network's *output*. This monitor judges its *input*: is the state the network sees like anything it was trained on?

[`tests/ood_monitor.py`](../tests/ood_monitor.py) builds each model's training envelope from its training data:
- v1: `data/mlp/`, 15 runs;
- v2: plus `data/mlp-shock/`, 9 late starts.

The network's three inputs (MAP, MAP change per control step, its previous command) are normalised as the network does.

**Threshold.** Each training run is held out in turn, and the nearest-neighbour distance of its samples to the other runs is
measured; the threshold is the 99.9th percentile. That is the distance a new, normal run is expected to keep.

**Replay.** The monitor replays the recorded frames: the a-line MAP the network saw, its change, and the previous rate.
The pump rate actually applied stands in for the network's previous command, which the frames do not record. A frame is
flagged when the network is in charge and its input is beyond the threshold. "Outside its training data" fires after
3 consecutive flagged frames.

| run | live model | frames with the primary in charge | flagged outside the training data | first flag (3 frames) | guardian benched the primary |
|---|---|---|---|---|---|
| secure-shock-v1 | v1 | 851 | 100 (11.8%) | 901 | 914 |
| secure-shock-v2 | v2 | 1500 | 3 (0.2%) | 906 | - |
| secure-model-update | v1/v2 | 2398 | 0 (0.0%) | - | - |
| secure-1cpu-all-faults | v1 | 1434 | 334 (23.3%) | 822 | 303 |
| secure-http-flood | v2 | 2206 | 1 (0.0%) | - | 1880 |
| secure-sensor-faults | v2 | 2382 | 224 (9.4%) | 601 | - |
| secure-pneumothorax | v2 | 2265 | 8 (0.4%) | - | 624 |

v1: 35550 training samples, threshold 0.068 (99.9th percentile of held-out nearest-neighbour distances)
v2: 48950 training samples, threshold 0.202 (99.9th percentile of held-out nearest-neighbour distances)

What it shows:
- **The patient who arrives in shock (v1).** The monitor fires on the first frames after arrival (901 s). That is 13 s before
  the guardian benches v1 for under-dosing (914 s), and before any harm the under-dosing rule has to wait for.
- **The same patient with v2.** v2 was retrained on late starts, and its envelope covers the arrival: 3 frames are flagged, once.
- **No false flags in normal runs.** The model update run has none (0%), and the dashboard flood and pneumothorax runs
  stay at 0.4% or less.
- **Sensor faults** are flagged (9.4%, from the drift at 600 s). That is expected, because the a-line the network reads is
  wrong. The guardian's cuff check is what acts on it.
- **Under the 14 faults**, 23% of the primary's frames are outside its training data. Restarts, floods and a hung pump put
  it in states it never saw.

**Status.** This is an offline analysis, advisory by design. It is not wired into the guardian: that would change the QNX
recordings, and an input-only flag should first raise an alarm, not switch controllers. To run it on the device, the
envelope would ship with the signed model file, so that a model update carries its own training envelope.
