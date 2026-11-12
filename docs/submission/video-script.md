# VitalLoop: demo video script (2:55)

Three pillars: **the product** (an AI-run bedside and operating room), **safety on QNX** (a guardian and a fallback per
therapy, each AI in its own kernel sandbox) and **the lifecycle** (virtual patients, injected faults, gated model
updates, numbers tied to recordings). Target 2:55 (the rules require under 3:00, public on YouTube). Narration is about
390 words, about 140 words per minute.

**Where the numbers come from.** Every number spoken or captioned comes from a committed QNX recording
(`git ls-files docs/qnx-runs`), a host check (`ctest`; the tables in [`docs/devices.md`](../devices.md)) or a
configuration file, named in the shot list. Host-check numbers are captioned "host check". The operating-room, insulin
and exoskeleton QNX recordings (`or-*`, `ap-*`, `exo-*`) are **pending**: `web/or.html` and `web/devices.html` replay
them, so shots C and D wait for those recordings to be committed and added to `tests/claims_check.py`. Until then, no
number from those pages goes on screen or into the narration (crop or blur the pages' own readouts), and the fallback
shots below stand in.

**Rules for the cut**
- Music: royalty-free only (for example a track from the YouTube Audio Library marked "no attribution required"), or
  none. No copyrighted music.
- No third-party logos or trademarks on screen: hide browser profile icons, bookmarks bar, OS dock and tray; no GitHub,
  Kitware/Pulse or FDA logos. Write the repository URL as text.
- At least one shot must show VitalLoop running live on the QNX target (shot E). The rules ask for footage of the
  project on the device it was built for; here that is QNX 8.0 in QEMU.
- Captions stay on screen at least 2 s; replay speed-ups are labelled ("2x").
- The end card keeps the disclaimer: QEMU only, virtual patients, illustrative thresholds, not a medical device.

## Scenes

| Time | Pillar | On screen | Narration | Caption |
|---|---|---|---|---|
| 0:00-0:08 | cold open | Shot A: `web/home.html`, the "two patients" panel at the moment the traces split and the `EPERM` stamp lands. | none | "Same AI attack. Left: no security policy. Right: QNX 8.0." |
| 0:08-0:22 | 1 product | Shot B: `web/home.html#six`, then `web/devices.html`, slow pan down the therapies. | "This is VitalLoop: an AI-run bedside and operating room, built as device software on QNX 8.0. Six AI-driven therapies: fluid and pressor, a ventilator, anesthesia, a surgical arm, an insulin pump and a knee exoskeleton. Every AI is untrusted." | "6 AI-driven therapies · one guardian pattern · QNX 8.0 · virtual patients" |
| 0:22-0:44 | 1 product | Shot C: `web/or.html`, guarded and unguarded side by side, from the registration error to the bench. (Pending; fallback C': terminal, `ctest -R arm_checks` output.) | "In the operating room, four AIs share one ventilated patient. Here the arm's AI believes the tissue is 9 millimetres higher than it is. Without its guard, it tears the vessel, and the patient bleeds. With the guard, judging every command a thousand times a second, the tip stops 5 millimetres from the vessel wall, the AI is benched, and the fallback withdraws." | 0:26 "Arm AI: 9 mm registration error" · 0:33 "Guard off: vessel torn" · 0:38 "Guard on: tip 5.0 mm from the wall (host check)" |
| 0:44-1:02 | 1 product | Shot D: `web/devices.html?panel=anes`, then `?panel=ins`, then `?panel=knee`, 4-6 s each. (Pending; fallback D': terminal, `ctest -R "anesthesia_checks\|insulin_checks\|exo_checks"` output.) | "The same pattern runs anesthesia, an insulin pump and an exoskeleton. Each AI gets a fault: too deep, four times the insulin, a wrong idea of the knee's angle. Each time the guard holds the patient inside safe limits." | "Host checks, guard off → on:" · "Anesthesia: BIS 27 → no lower than 38.6" · "Insulin x4: BG 0 → no lower than 99 mg/dL" · "Knee: -15° → no lower than 2.7°" |
| 1:02-1:22 | 2 QNX | Shot E (live): the secured target booted with two CPUs and the operating-room deployment; ssh shell, commands E below. | "This is the real target: QNX 8.0 in QEMU. Each AI is its own process, with its own security type and user ID. The kernel caps every unprivileged thread at priority 38. The guardian runs at 40, and its thousand-hertz guard threads at 44. The simulated patient runs alone on the second CPU." | 1:03 "Live: QNX 8.0 in QEMU, secured image" · 1:09 "one secpol type and uid per AI" · 1:15 "procnto -P39 · guardian 40 · 1 kHz guards 44" |
| 1:22-1:40 | 2 QNX | Shot F: `web/attack.html#1`, left and right side by side, 2x; 3 s of shot G (the `EPERM` lines). | "Now the AI turns hostile. It sends SIGKILL to the pump and SIGSTOP to the guardian. Without the policy, the signals land and blood pressure sinks to 33. With it, the kernel refuses every call. The patient never notices." | 1:26 "Without the policy" (left) / "QNX 8.0 + policy" (right) · 1:31 "Left: MAP 33.1, hypotensive 62% of the run" · 1:35 "Right: every call refused (EPERM), 0%" |
| 1:40-1:58 | 2 QNX | Shot H: `web/attack.html#4` (the twin), 2x. | "What if the AI just hogs the processor? Two targets, one difference: the priority plan. With flat priorities the guardian is starved, and the patient ends at a pressure of 38. With the plan, the guardian kills the runaway in six frames and SLM restarts it." | 1:42 "Same bug, two QNX targets" · 1:48 "Flat: 62% hypotension, ends at MAP 38.3" · 1:53 "Plan: killed in 6 frames, 1%, ends at 78.6" |
| 1:58-2:10 | 3 lifecycle | Shot I: monitor replay of `secure-shock-v1`. | "None of this needs hardware first. A patient arrives in shock, and the fluid AI under-doses. Fourteen seconds after arrival, the guardian benches it, and the fallback treats." | 2:00 "Virtual patient in shock" · 2:04 "AI: 99 mL/min" · 2:06 "Benched: under-dosing while hypotensive" · 2:08 "Fallback: 220 mL/min" |
| 2:10-2:30 | 3 lifecycle | Shot J: monitor replay of `secure-model-update`; then 3 s of shot K (`secure-shock-v2`). | "The fix ships as a signed file. A tampered copy is refused. A signed but broken model runs in shadow, never touching the pump, and is rejected after five frames. The real fix passes after 120 and goes live only when a clinician confirms it. The next patient in shock is never benched." | 2:12 "Tampered: signature invalid" · 2:16 "v3: rejected in shadow after 5 frames" · 2:21 "v2: passed after 120 frames · live on clinician confirmation" · 2:26 "Next shock patient: 5% (v1: 7%, rescued by the guardian)" |
| 2:30-2:42 | 3 lifecycle | Shot L: terminal, `ctest` passing, then `python3 tests/claims_check.py` printing its last line. | "Every therapy has host checks with and without its guard, and CI checks each headline number against the QNX recording it cites." | 2:33 "Host checks for every therapy" · 2:37 the claims_check line as printed on the day of the cut |
| 2:42-2:55 | close | Shot M: `web/home.html` hero, then an end card on a plain background. | "VitalLoop. Six AI-driven therapies, one guardian pattern, QNX 8.0. QEMU only, virtual patients, illustrative thresholds. Not a medical device." | 2:44 "QEMU only · virtual patients · illustrative thresholds · not a medical device" · 2:50 "github.com/yigitcankzl/vitalloop · Apache-2.0" |

## Shot list

Serve the repository root with `scripts/demo.sh` (or `python3 -m http.server 8000`) and record at 1920x1080.
`web/monitor.html?run=<run>&from=<s>&x=<speed>` plays a recorded run (`from` = first simulated second shown, `x` = frames
per wall second; a frame is one simulated second). `attack.html` always plays from its own start time at x=10.
`web/or.html?t=<s>` opens paused at a time; `web/devices.html?panel=anes|ins|knee` opens one panel.

| Shot | URL to record | Record | Use in the cut | Source of the figures | Status |
|---|---|---|---|---|---|
| A | `http://localhost:8000/web/home.html` (the two-patients panel; or `docs/media/two-patients.gif`) | 10 s | 1x, 8 s | `open-rogue-signal.txt`, `secure-rogue-signal.txt` | ready |
| B | `http://localhost:8000/web/home.html#six`, then `http://localhost:8000/web/devices.html` | 8 s + 8 s | 1x, 14 s | - (no numbers) | ready |
| C | `http://localhost:8000/web/or.html` | the guarded and unguarded arms through the registration error, the bench and the tear | 2-4x, 22 s | host: `arm_checks` (9 mm error; torn without the guard; 5.0 mm with it); `core/arm.hpp` (1 kHz guard) | **pending**: `or-arm-guarded`, `or-arm-unguarded` not committed. If the committed QNX numbers differ from the host check, caption the QNX numbers and add their `claims_check` rows |
| C' | terminal: `ctest --test-dir build -R arm_checks -V \| grep -E "arm-deep\|never torn"` | 5 s | 1x | the same lines | ready (fallback for C) |
| D | `http://localhost:8000/web/devices.html?panel=anes`, `?panel=ins`, `?panel=knee` | 6 s each | 1x-2x, 18 s | host: `anesthesia_checks` (BIS 27 / 38.6), `insulin_checks` (BG 0 / 99), `exo_checks` (-15 / 2.7 degrees) | **pending**: `or-anesthesia`, `ap-overdose`, `ap-overdose-unguarded`, `exo-plan`, `exo-flat` not committed |
| D' | terminal: `ctest --test-dir build -R "anesthesia_checks\|insulin_checks\|exo_checks" -V \| grep -E "too deep\|overdose x4\|runaway"` | 6 s | 1x | the same lines | ready (fallback for D) |
| E | live: commands E below | boot about 20 s (cut to 4 s), shell 16 s | boot 4x, shell 1x | uids and priorities: `qnx/vitalloop-or-secpol.slm.xml`, `policy/vitalloop.pol`, `docs/codelab-or.md` step 13; the `-P39` cap: `secure-escalate.txt` | ready (check the output before using the take) |
| F | `http://localhost:8000/web/attack.html#1` | 0-32 s (attack at 6 s; left MAP under 65 at 11 s, under 35 at 30 s) | 2x, 15 s | `open-rogue-signal.txt` (62%, nadir 33.1), `secure-rogue-signal.txt` (0%) | ready |
| G | terminal: commands G below | 3 s | 1x | the two files | ready |
| H | `http://localhost:8000/web/attack.html#4` | 0-34 s (attack at 6 s, right kill at 6.7 s, left pump stop at 7.2 s, left MAP under 35 at 31 s) | 2x, 18 s | `twin-cpu-hog.txt` (L 62%, ends 38.3; R 1%, ends 78.6; killed at 907 s after the fault at 901 s) | ready |
| I | `http://localhost:8000/web/monitor.html?run=secure-shock-v1&from=901&x=2` | 0-15 s (bench at 914, 6.5 s in) | 1x, 12 s | `secure-shock-v1.txt`, `.json` (pump 99 at t=913, bench at 914, 220 at t=930) | ready |
| J | `http://localhost:8000/web/monitor.html?run=secure-model-update&from=640&x=10` | 0-21 s (tampered refused 1.3 s, v3 shadow 3.3 s, v3 rejected 3.8 s, v2 passed 18.3 s, clinician confirms 20.2 s) | 1x, 17 s, cut idle | `secure-model-update.txt` | ready |
| K | `http://localhost:8000/web/monitor.html?run=secure-shock-v2&from=901&x=20` | 0-5 s | 1x, 3 s | `secure-shock-v2.txt` (5%, never benched), `secure-shock-v1.txt` (7%, benched) | ready |
| L | terminal: commands L below | 12 s | 1x | `ctest` output; `tests/claims_check.py` output on the day of the cut | ready |
| M | `http://localhost:8000/web/home.html`; end card | 6 s + 7 s | 1x | - | ready |

**Terminal commands** (repository root; large monospace font, dark theme):
```sh
# E (live): two CPUs, the operating-room deployment (docs/codelab-or.md, step 13.1)
CPUS=2 scripts/run-qemu.sh vm-secure &
SLM_CONFIG=vitalloop-or-secpol.slm.xml scripts/deploy-qnx.sh vm-key
ssh -p 2223 -i ../qnx-vm-key root@127.0.0.1      # or the codelab's $T
pidin -p 1 arg                                   # procnto-smp-instr ... -P39
ls -ld /proc/[0-9]* 2>/dev/null | grep -E "user[1-6]| 100[7-9] "  # owners user1..user6 (1001-1006), 1007 (pump), 1008 (arm AI), 1009 (anesthesia AI)
pidin -F "%a %b %N %p %J" | grep -E "vl-arm|vl-guardian"           # vl-arm at 48; one guardian thread at 44

# G: the refusals, from the recorded runs
grep -h "Operation not permitted" docs/qnx-runs/secure-rogue-signal.txt

# L: host checks and the claims check
ctest --test-dir build
python3 tests/claims_check.py | tail -1
```

**Before recording the live shot (E).** A live run is not a replay of a recording: check that the uids and priorities
appear as above before using the take. `pidin` lists the root processes only (a root shell may not introspect the
non-root AIs), so the AIs' uids come from the `/proc` owners.

**After the pending recordings land.** Re-capture C and D from `web/or.html` and `web/devices.html`, check each number
the pages show against its committed `.txt`, and add a `tests/claims_check.py` row for every QNX number the narration
or a caption uses. A knee priority shot (`web/devices.html?panel=knee`, the plan against flat priorities) can then
replace 6 s of shot H.
