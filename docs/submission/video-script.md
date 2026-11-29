# VitalLoop: demo video (rendered cut 2:02, rules: under 3:00, public on YouTube)

Rendered 2026-11-26: 1:58, 1920x1080, TTS voice (OpenAI.fm, Cedar), captions burned in and as .srt. Story: a real pump
warning, the question (what stops a wrong AI from reaching the patient?), the answer (the operating system), the live
refusal, then the recordings. The shot table below is the earlier plan; the rendered cut reuses its shots.

Patched 2026-11-29 to 2:02: the FDA card names no product (no third-party trademark on screen); the live shot was
re-recorded with the pump running (rogue-signal injected from the dashboard's bench call, a zoom on the kernel's refusal,
then 4 silent seconds on the pump still running and "kernel refusals 4"); the ward replays to its outcome card
("Unsecured 62%, Secured 0%"); the checker shot and end card read 144/144 checks; the line over the attack, re-voiced (same TTS voice), says "I inject the attack" (it is the bench's fault injection, not an AI).

One story for engineers who aren't doctors: the AI is never trusted, a small safety checker (the guardian) checks every
command, a backup takes over on any fault, and QNX makes sure the AI can't go around either. Then we break it twice,
show the operating room, and end on "check it yourself".

**Rules for the cut**
- Footage on the device: shot 3 is live QNX 8.0 in QEMU and shows the attack refused live, not only configuration.
- No music (safest). No third-party logos: hide browser profile, bookmarks bar, dock, tray. Repository URL as text.
- Captions burned in (auto-captions mangle "QNX", "secpol", "SIGSTOP"); upload the same text as an .srt.
- Replays carry a corner tag "Recorded on QNX 8.0 (QEMU), replayed" (shots 1, 4-7) so they don't read as mock-ups;
  sped-up parts are labelled ("8x").
- Every number spoken is in a committed recording and has a `tests/claims_check.py` row. No kernel latency, jitter,
  boot-time or reaction-time figures (QDL 4.6(i): no performance evaluation of QNX software): outcomes for the patient only. No numbers over
  the live part of shot 3.
- The repository must be public before submission (it is private today).

## The cut

| # | Time | On screen (record at 1920x1080 from `scripts/demo.sh` or `python3 -m http.server 8000`) | Caption |
|---|---|---|---|
| 1 | 0:00-0:09 | Home hero `web/app/index.html#/`, the 3D ward through the attack: "Kernel refused ×4" on the right, "Pump stopped" on the left. | "Same AI, same attack, both on QNX 8.0" |
| 2 | 0:09-0:36 | Home's "How a command reaches the patient" steps (hold, no long scroll), 3 s of `#/product` (six therapy cards). | "AI proposes → guardian checks → QNX enforces" |
| 3 | 0:36-1:06 | **Live.** `scripts/demo.sh qnx` (secured image, `SLM_CONFIG=vitalloop-secpol.slm.xml`, Pulse patient; ssh 2223, dashboard on 8090). Terminal: `tail -f ../qnx-vm-secure/output/serial.log` for the boot (sped up, labelled), then on the target `uname -a`, `pidin -p 1 arg` (`-P39`), `ls -ld /proc/[0-9]*` (owners user1…, 1007). Then the live dashboard from the target; inject `rogue-signal` on the bench channel (`/cmd?fault=rogue-signal` with deploy's token) and show the target's own "refused (Operation not permitted)" line. | "Live: QNX 8.0 in QEMU, secured image" · "Attack injected live" |
| 4 | 1:06-1:42 | `#/attack?tab=1` (Signals) side by side; 3 s of `grep -h "Operation not permitted" docs/qnx-runs/secure-rogue-signal.txt`. | "No policy, all root: blood pressure too low 62% of the time" · "Policy + a user ID per AI: 4 of 4 refused, 0%" |
| 5 | 1:42-2:03 | `#/attack?tab=4` (CPU hog). | "Flat priorities: 62%" · "Priority plan: 1%" |
| 6 | 2:03-2:19 | Home's live operating room for 3 s, then `#/product/arm` playing (both sides). | "Guard off: vessel torn, 1980 mL lost" · "Guard on: tip 5.0 mm from the wall, 0 mL lost" |
| 7 | 2:19-2:32 | `#/product/bedside?run=secure-model-update&from=640&x=20` (the events run 653-842 s; at x=5 that is about 40 s, so x=20 or cut between the refusal, the rejection and the confirm). | "Signed · test run · clinician confirms" |
| 8 | 2:32-2:55 | Terminal: `ctest --test-dir build`, `python3 tests/claims_check.py \| tail -1`; end card (below). | the claims line as printed on the day |

**End card (2:50-2:55):** "VitalLoop · github.com/yigitcankzl/vitalloop · Apache-2.0" and, under it, "QNX 8.0 in QEMU ·
simulated patients · illustrative thresholds · not a medical device".

**Check before recording.** Shot 3: that `-P39` and the `/proc` owners show as written, and where the AI's refusal line
prints on the live target (the stack log; `pidin` lists root processes only). Shot 1: the moment "Kernel refused ×4"
pops. Shot 5: `tab=4` opens the CPU hog.

## Transcript (rendered cut, 2:02)

Opens on a real event, asks the question the project answers, then proves it live and from the recordings. The opening
is sourced: FDA safety communication of July 31, 2015 on an infusion system's cybersecurity (remote access through the
hospital network could change the dose; no patient harm was reported, and the card says so). Shown on screen as title
cards (no captions burned over them); the .srt carries every line.

> In 2015, the FDA told hospitals to stop using an infusion pump. Someone on the hospital network could change the dose.
>
> Now we're starting to put AI in charge of pumps like that. And AI makes mistakes. It can be wrong. It can crash. It can be attacked.
>
> So the real question is: when the AI goes wrong, what stops it from reaching the patient?
>
> Not the AI. You can't ask the thing that failed to catch itself. It has to be the operating system.
>
> This is VitalLoop. Every AI runs as its own untrusted process on QNX 8.0. A small guardian checks every dose, and QNX decides what each AI is allowed to touch.
>
> Watch. This is QNX, running live. I inject the attack on the pump and the guardian. QNX refuses every call.
>
> Here's that attack, recorded on two targets with a simulated patient. No security policy: the guardian freezes, the pump stops, and blood pressure is too low 62% of the time. With QNX's policy and a user ID per AI: zero.
>
> Next, the AI just burns the CPU. Flat priorities: the guardian never runs again. With QNX's priority plan, the guardian kills the AI, SLM restarts it, and blood pressure is too low just 1% of the time.
>
> And it's not one pump. An operating room: four AIs, one patient. The arm's map slips 9 millimetres. Without its guard, it tears a vessel: 1,980 millilitres lost. With it, it stops 5 millimetres from the wall.
>
> Every number here is from a recorded QNX run, and CI checks each one against its log.
>
> AI will keep making mistakes. What matters is what stands between the AI and the patient. In VitalLoop, that's QNX.

## Where each spoken number comes from

| Said | Recording | claims_check row |
|---|---|---|
| refuses all four calls; 62% / 0% | `secure-rogue-signal.txt`, `open-rogue-signal.txt` | README "with the policy and a uid per AI every call gets `EPERM`, 0%" |
| with the policy but the AI as root, it can still stop the guardian | `secure-rogue-signal-ai-root.txt` (guardian threads STOPPED, 62%) | README "Two layers, each tried alone" rows |
| priority 38 | `secure-escalate.txt` line 6 | Qnx.tsx escalate row |
| kills the AI, SLM restarts it | `twin-cpu-hog.txt` ("watchdog: hung primary killed", "primary rejoined") | Qnx.tsx plan row |
| 62% / 1% (CPU hog) | `twin-cpu-hog.txt` | Home and Qnx rows |
| 9 mm, 1,980 mL, 5 mm | `or-arm-unguarded.txt`, `or-arm-guarded.txt` | README arm row ("torn, 1980 mL lost → intact, 5.0 mm") |
| tampered refused, rejected in test run, clinician confirms | `secure-model-update.txt` | README model-update row |

**Before recording shot 3.** A live run is not a replay: check the `-P39` and the `/proc` owners on screen before
using the take (`pidin` lists root processes only; the AIs' uids come from the `/proc` owners).
