# VitalLoop: demo video script (2:56)

Target length 2:56 with scene CL, 2:45 without it (the rules require under 3:00, public on YouTube). Narration is about
420 words, about 140 words per minute. Every number spoken or captioned comes from the file named in the shot list.

**Scene CL is recorded after the QNX re-record.** It shows a clinician order on the console, which no current recording
has. If `docs/qnx-runs/secure-orders.json` does not exist yet at cut time, drop CL and move every later row 11 s
earlier (the cut is then 2:45).

**Rules for the cut**
- Music: royalty-free only (for example a track from the YouTube Audio Library marked "no attribution required"), or
  none. No copyrighted music.
- No third-party logos or trademarks on screen: hide browser profile icons, bookmarks bar, OS dock and tray; no GitHub,
  Kitware/Pulse or FDA logos. Write the repository URL as text.
- At least one shot must show VitalLoop running live on the QNX target (scene 3). The rules ask for footage of the
  project on the device it was built for; here that is QNX 8.0 in QEMU.
- Captions stay on screen at least 2 s; replay speed-ups are labelled ("2x").

## Scenes

**Cold open (recommended, 0:00-0:06):** `web/home.html`, the "Same signal, two patients"
panel at the moment the traces split and the EPERM stamp lands (`docs/media/two-patients.gif`). Caption only, no
narration: "Same AI attack. Left: no security policy. Right: QNX 8.0." With the cold open, scene A runs 0:06-0:18
(cut its first 3 s, from=904) and scene B 0:18-0:27; the times in the table below are without the cold open.

| Time | On screen | Narration | Caption |
|---|---|---|---|
| 0:00-0:15 | Shot A: dashboard replay of `secure-shock-v1`. The patient arrives in shock; the pump climbs to 99 mL/min under the AI (t=913), the guardian benches it (t=914, "fallback engaged: implausible: under-dosing while hypotensive"), the fallback drives 220 mL/min (t=930). | "A bleeding trauma patient. An AI runs the pump that gives them blood, and right now it is giving far too little. Fourteen seconds after arrival, a guardian benches it, and a simple fallback takes over." | 0:01 "Virtual patient in shock · an AI controls the IV pump" · 0:06 "AI: 99 mL/min" · 0:09 "Guardian: under-dosing while hypotensive" · 0:12 "Fallback: 220 mL/min" |
| 0:15-0:27 | Shot B: `web/home.html`, slow scroll over the four therapies. | "This is VitalLoop: an AI-driven bedside on QNX 8.0, against a virtual patient from the open Pulse engine. Fluid, pressor, ventilator, opioid pump, and every AI treated as untrusted." | "VitalLoop · QNX 8.0 · Pulse virtual patient · not a medical device" |
| 0:27-0:47 | Shot C (live): QEMU booting the secured image (sped up), then an ssh shell on the target: `pidin -p 1 arg` shows `procnto-smp-instr ... -P39`; the `/proc` owners show user1 to user6 and 1007 (the pump); the guardian runs as root under its own type. | "This is the real target: QNX 8.0 in QEMU, one virtual CPU, booted with a security policy. The kernel runs with minus P39, so no unprivileged thread rises above priority 38. The guardian sits at 40. Each AI has its own process, security type and user ID." | 0:29 "Live: QNX 8.0 x86_64 in QEMU, secured image" · 0:36 "procnto -P39: unprivileged threads capped at 38" · 0:42 "uids 1001-1007, one per role" |
| 0:47-1:10 | Shot D (live, 3 s): on the live dashboard, click "rogue: signal guardian"; the event line shows "SIGSTOP guardian refused (Operation not permitted)". Then Shot E: `web/attack.html#1`, left and right side by side, 2x. Then Shot F (terminal): the EPERM lines. | "Now the AI turns hostile. It sends SIGKILL to the pump and SIGSTOP to the guardian. Left, the same design without the policy: the signals land, nothing commands the pump, and blood pressure sinks to 33. Right, on QNX with the policy, the kernel refuses every signal. The patient never notices." | 0:50 "Without the policy" (left) / "QNX 8.0 + policy" (right) · 1:00 "Left: MAP 33, hypotensive 62% of the run" · 1:03 "Right: every signal refused (EPERM), 0%" |
| 1:10-1:32 | Shot G: `web/attack.html#4` (the twin), 2x. Then Shot H (terminal, 5 s): the tracelogger summary. | "What if the AI just hogs the processor? Two identical targets, one difference: the priority plan. Left, flat priorities: the guardian is starved, the pump stops on its own silence alarm, and the patient ends at a pressure of 38. Right, the guardian still gets its turn and kills the runaway in six frames." | 1:11 "Same bug, two QNX targets" · 1:17 "Left: pump stopped itself at 15:12" · 1:22 "Right: runaway killed in 6 frames, 1% hypotension" · 1:27 "Kernel trace: guardian dispatched 22 times while the runaway spins" |
| 1:32-1:45 | Shot I: `web/attack.html#7`, 1x. | "The ventilator's AI goes after the other therapies. Without the policy, it stops the fluid and runs norepinephrine at over three times its label cap. With it: three refusals." | 1:36 "Left: norepinephrine 100 µg/min (label cap 30)" · 1:40 "Right: fluid slot, pump, PCA slot: EPERM" |
| 1:45-2:10 | Shot J: dashboard replay of `secure-model-update`, 1x (header shows the model and the shadow progress). Then Shot K: `secure-shock-v2`, 4 s. | "Back to the AI that under-dosed. It is retrained, and the fix ships as a signed file. A tampered copy is refused. A validly signed but broken model runs in shadow, never touching the pump, and is rejected after five frames. The real fix passes after 120, and goes live when a clinician confirms it. The next patient in shock is never benched." | 1:47 "v2 retrained: 5.3% hypotension on a held-out case (v1: 34.1%)" · 1:51 "Tampered: signature invalid" · 1:55 "v3: rejected in shadow after 5 frames" · 2:02 "v2: passed after 120 frames · live on clinician confirmation" · 2:06 "Next shock patient: 5% (v1: 7%)" |
| 2:10-2:21 | **CL, record after the re-record.** Shot CL: split screen, left the target's console typing `echo "target permissive" > /dev/infusion/ctl`, right the dashboard: the chip changes to `MAP TARGET 60 (permissive)`, the target and alarm lines move, and the event log shows the order; then `target bogus` and its refusal. | "The clinician stays in charge: a permissive target, ordered on the device console, which the AI cannot open. The guardian follows it; a malformed order is refused." | 2:11 "Clinician order on the device console" · 2:14 "MAP TARGET 60 (permissive): the guardian follows it" · 2:18 "Malformed order: refused and logged" |
| 2:42-2:56 | Shot N: README results table or `web/home.html`, then an end card on a plain background. | "Fourteen faults and attacks in one run: never hypotensive. QEMU, not hardware; a simulated patient; illustrative thresholds; not a medical device. The evidence one would need first. VitalLoop." | 2:43 "14 faults and attacks · 0% hypotension · every reaction within budget" · 2:48 "QEMU only · Pulse virtual patient · illustrative thresholds · not a medical device" · 2:52 "github.com/yigitcankzl/vitalloop · Apache-2.0" |

## Shot list

Serve the repository root with `scripts/demo.sh` (or `python3 -m http.server 8000`) and record at 1920x1080.
`web/monitor.html?run=<run>&from=<s>&x=<speed>` plays a recorded run (`from` = first simulated second shown, `x` = frames
per wall second; a frame is one simulated second); the last column's `web/index.html?replay=...` is the plainer
dashboard view of the same frames. `attack.html` always plays from its own start time at x=10.

| Shot | URL to record | Record (wall seconds of the recording) | Simulated time shown | Use in the cut | Source of the figures | Working URL today |
|---|---|---|---|---|---|---|
| A | `http://localhost:8000/web/monitor.html?run=secure-shock-v1&from=901&x=2` | 0-15 s | 901-931 s (fallback at 914, 6.5 s in) | 1x, 15 s | `docs/qnx-runs/secure-shock-v1.txt`, `.json` (pump 99 at t=913, 220 at t=930) | `http://localhost:8000/web/index.html?replay=../docs/qnx-runs/secure-shock-v1.json&from=901&x=2` |
| B | `http://localhost:8000/web/home.html` | 12 s | - | 1x | - | - |
| C | live: commands C below | boot about 20 s (cut to 6 s), shell 14 s | live | boot 3x, shell 1x | `docs/qnx-runs/secure-kernel-evidence.txt` shows the expected output | same |
| D | live: `http://localhost:8090/`, click "rogue: signal guardian" | 5 s after the click | live | 1x, 3 s | expected line as in `docs/qnx-runs/secure-rogue-signal.txt` at 903 s | same |
| E | `http://localhost:8000/web/attack.html#1` | 0-32 s (attack at 6 s; left MAP under 65 at 11 s, under 35 at 30 s) | 840-1160 s | 2x, 16 s | `open-rogue-signal.txt` (62%, nadir 33.1), `secure-rogue-signal.txt` (0%) | same |
| F | terminal: commands F below | 5 s | - | 1x | the two files | same |
| G | `http://localhost:8000/web/attack.html#4` | 0-34 s (attack at 6 s, right kill at 6.7 s, left pump stop at 7.2 s, left MAP under 35 at 31 s) | 840-1180 s | 2x, 17 s | `twin-cpu-hog.txt` (L 62%, ends 38.3; R 1%, ends 78.6) | same |
| H | terminal: command H below | 5 s | - | 1x | `trace-cpu-hog-plan.txt` | same |
| I | `http://localhost:8000/web/attack.html#7` | 0-15 s (attack at 6.1 s) | 2090-2240 s | 1x | `open-bed-icu.txt`, `secure-bed-icu.txt`, `docs/bedside.md` (100 µg/min, cap 30) | same |
| J | `http://localhost:8000/web/monitor.html?run=secure-model-update&from=640&x=10` | 0-21 s (tampered refused 1.3 s, v3 shadow 3.3 s, v3 rejected 3.8 s, v2 shadow 6.4 s, v2 passed 18.3 s, clinician confirms 20.2 s) | 640-845 s | 1x, 19 s, cut 2-3 s of idle | `secure-model-update.txt`, `docs/mlp-eval.txt` (5.3%, 34.1%) | `http://localhost:8000/web/index.html?replay=../docs/qnx-runs/secure-model-update.json&from=640&x=10` |
| K | `http://localhost:8000/web/monitor.html?run=secure-shock-v2&from=901&x=20` | 0-5 s | 901-1001 s (no bench) | 1x, 4 s | `secure-shock-v2.txt` (5%), `secure-shock-v1.txt` (7%) | `http://localhost:8000/web/index.html?replay=../docs/qnx-runs/secure-shock-v2.json&from=901&x=20` |
| CL | after the re-record: `http://localhost:8000/web/monitor.html?run=secure-orders&from=290&x=2` (the order at 300 s, `target bogus` refused at 330 s, per `scripts/qnx-evidence.sh`); or live: `scripts/demo.sh qnx`, the dashboard at `http://localhost:8090/` and the ssh shell side by side | 0-25 s | 290-340 s | 1x, 11 s | `docs/qnx-runs/secure-orders.txt` (order at 303 s, `target bogus` refused at 332 s); the presets in `docs/ifu.md` (MAP target) | `web/index.html?replay=../docs/qnx-runs/secure-orders.json&from=290&x=2` once recorded |
| L | `http://localhost:8000/web/monitor.html?run=secure-1cpu-all-faults&from=795&x=5` | 0-6 s (crash at 1.2 s, restart line at 1.6 s) | 795-825 s | 1x | `secure-1cpu-all-faults.txt` (803 s, state restored), `secure-guardian-restarts.txt` (0.6 s) | `http://localhost:8000/web/index.html?replay=../docs/qnx-runs/secure-1cpu-all-faults.json&from=795&x=5` |
| M | terminal: commands M below | 4 s each | - | 1x | the three files | same |
| N | README results table on GitHub (once public) or `web/home.html`; end card | 10 s + 7 s | - | 1x | `secure-1cpu-all-faults.txt` (14 faults, 0%) | same |

**Terminal commands** (repository root; large monospace font, dark theme):
```sh
# C (live): boot the secured image, deploy, open the live dashboard (ssh port 2223, dashboard port 8090)
scripts/demo.sh qnx
ssh -p 2223 -i ../qnx-vm-key root@127.0.0.1
pidin -p 1 arg                                                      # procnto-smp-instr ... -P39
for d in /proc/[0-9]*; do ls -ld $d; done | grep -E 'user[1-6]| 1007 '   # owners user1..user6, 1007

# F: the refusals, from the recorded runs
grep -h "Operation not permitted" docs/qnx-runs/secure-rogue-signal.txt
grep -E 'SIGNAL\(9\)|CHANNEL_CONNECT\(34\)' docs/qnx-runs/secpolmonitor.txt

# H: the kernel trace summary
sed -n '/runaway primary/,$p' docs/qnx-runs/trace-cpu-hog-plan.txt

# M: restarts, server-monitor, QTD
grep "guardian restarted" docs/qnx-runs/secure-guardian-restarts.txt | tail -5
grep -E "timed out|Sent signal 9" docs/qnx-runs/qnx-os-evidence.txt
grep REFUSED docs/qnx-runs/qtd-signed-binaries.txt
```

**Shot CL, live variant** (after the re-record, on the same image): in the ssh shell from C,
```sh
echo "target permissive" > /dev/infusion/ctl    # the chip: MAP TARGET 60 (permissive)
echo "target bogus" > /dev/infusion/ctl         # refused: use default, permissive or head-injury
echo "target default" > /dev/infusion/ctl       # back to 74
```
Under a non-default order the learned primary is benched and the fallback doses to the order (`docs/ifu.md`); say
nothing on screen about how MAP settles, since no QNX run of an order exists yet.

**Before recording the live shots (C, D).** A live run is
not a replay of a recording: check that the refusal line appears as in `secure-rogue-signal.txt` before using the take.
Optional: also click "guardian crash" live and use it for shot L.
