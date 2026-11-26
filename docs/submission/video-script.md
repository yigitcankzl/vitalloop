# VitalLoop: demo video (rendered cut 2:10, rules: under 3:00, public on YouTube)

Rendered 2026-11-26: 2:10, 1920x1080, TTS voice (OpenAI.fm, Cedar), captions burned in and as .srt. The shots below run
in the same order; the cut follows the voice, so the times are about 25% shorter than the table.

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
  boot-time or reaction-time figures (QDL 4.6(i) is still with QNX): outcomes for the patient only. No numbers over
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

## Transcript (about 340 words; a careful pace, about 130 words a minute)

> **[1 · 0:00]**
> Same AI, same attack, both on QNX. Left, no security policy: the pump stops. Right: QNX refuses every call.
>
> **[2 · 0:09]**
> This is VitalLoop. AI is starting to dose patients, and AI makes mistakes. So the AI is never
> trusted. It suggests a dose, a small checker called the guardian checks it, and if anything looks wrong, a simple
> backup takes over. On QNX every AI is its own process, so the OS decides what it can touch.
>
> **[3 · 0:36]**
> This is the real target, QNX 8.0 in QEMU. Each AI runs with its own user ID and security type, and it can't go above
> priority 38. Now I tell the AI to attack, live. QNX says no.
>
> **[4 · 1:06]**
> Recorded on two targets. Left: no security policy, everything root. The guardian freezes, the pump stops, and blood
> pressure is too low 62% of the time. Right: the policy and a user ID per AI. QNX refuses all four calls, and blood
> pressure never drops too low.
>
> I tried each layer alone, too. With the policy but the AI as root, it can still stop the guardian, because
> signalling your own user ID needs no permission. So we use both.
>
> **[5 · 1:42]**
> Second attack: the AI just burns the CPU. Flat priorities: the guardian never runs again. 62%, the same number,
> because the fluid stops the same way. With the priority plan, the guardian still runs, kills the AI, and SLM restarts
> it. 1% of the time.
>
> **[6 · 2:03]**
> Operating room: four AIs, one patient. The arm's AI is off by 9 millimetres. No guard: it tears a blood vessel, 1,980
> millilitres lost. With the guard, it stops 5 millimetres from the wall.
>
> **[7 · 2:19]**
> A tampered model is refused. A signed but broken one gets a test run, its doses never used, and is rejected. The fix
> goes live only when a clinician confirms.
>
> **[8 · 2:32]**
> Every number here is from a recorded QNX run, and a script in CI checks each one against its log. Simulated patients,
> not a medical device. The AI can still make mistakes. QNX makes sure it can't get around the guardian.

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
