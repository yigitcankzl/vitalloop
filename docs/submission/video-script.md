# VitalLoop: demo video (target 2:40, rules: under 3:00, public on YouTube)

One story for engineers who aren't doctors: the AI is never trusted, a small safety checker (the guardian) checks every
command, a backup takes over on any fault, and QNX makes sure the AI can't go around either. Then we break it twice,
show the operating room, and end on "check it yourself".

**Rules for the cut**
- Footage of it running on the target: shot 3 is live QNX 8.0 in QEMU (the rules ask for the device it was built for).
- No copyrighted music (royalty-free or none). No third-party logos: hide browser profile, bookmarks bar, dock, tray.
  Write the repository URL as text.
- Captions stay at least 2 s; sped-up replays are labelled ("8x").
- Every number spoken is in a committed recording and has a `tests/claims_check.py` row. No kernel latency, jitter,
  boot-time or reaction-time figures (QDL 4.6(i) is still with QNX): outcomes for the patient only.
- End card keeps the disclaimer: QEMU only, simulated patients, not a medical device.

## The cut

| # | Time | On screen (record at 1920x1080 from `scripts/demo.sh` or `python3 -m http.server 8000`) | Caption |
|---|---|---|---|
| 1 | 0:00-0:09 | Home hero `web/app/index.html#/`, the 3D ward playing through the attack: "Kernel refused ×4" pops on the right, "Pump stopped" on the left. | "Same AI. Same attack." |
| 2 | 0:09-0:40 | Slow scroll on Home: the "How a command reaches the patient" steps, then `#/product` (six therapy cards). | "AI proposes → guardian checks → QNX enforces" |
| 3 | 0:40-0:58 | **Live**: terminal next to QEMU. `CPUS=2 scripts/run-qemu.sh vm-secure`, `scripts/deploy-qnx.sh vm-key`, then on the target `pidin -p 1 arg` (`-P39`) and `ls -ld /proc/[0-9]*` owners (user1…, 1007). Boot sped up. | "Live: QNX 8.0 in QEMU, secured image" |
| 4 | 0:58-1:32 | `#/attack?tab=1` (Signals), both sides playing; then 3 s of the four `Operation not permitted` lines (`grep -h "Operation not permitted" docs/qnx-runs/secure-rogue-signal.txt`). | "No policy, all root: blood pressure too low 62% of the time" · "Policy + a user ID per AI: 4 of 4 refused, 0%" |
| 5 | 1:32-1:48 | `#/attack?tab=4` (CPU hog). | "Flat priorities: 62%" · "Priority plan: 1%" |
| 6 | 1:48-2:08 | Home's live operating room for 3 s, then `#/product/arm` playing (both sides). | "Map off by 9 mm" · "Guard off: vessel torn, 1980 mL lost" · "Guard on: tip 5.0 mm from the wall, 0 mL lost" |
| 7 | 2:08-2:21 | `#/product/bedside?run=secure-model-update&from=640&x=5`, cut to the refusal, the rejection and the clinician's confirm. | "Signed · test run · clinician confirms" |
| 8 | 2:21-2:40 | Terminal: `ctest --test-dir build`, `python3 tests/claims_check.py \| tail -1`; then the end card. | the claims line as printed on the day · "QEMU only · simulated patients · not a medical device" · repo URL |

## Transcript (about 360 words, read at a normal pace)

> **[1 · 0:00]**
> This AI just tried to kill an infusion pump. Same software on both beds. On the left, it worked. On the right, QNX
> said no.
>
> **[2 · 0:09]**
> I'm Yiğitcan, and this is VitalLoop. AI is moving into devices that actually dose patients. And a model is fine right
> up until it isn't. So I started from one rule: the AI is never trusted.
>
> The AI suggests a dose. A small safety checker, the guardian, holds it against hard limits. If anything looks off, a
> simple backup takes over. And QNX stops the AI from going around all that. Same pattern for six therapies.
>
> **[3 · 0:40]**
> This is it running for real, QNX 8.0 in QEMU. Every AI is its own process, with its own user ID and security type,
> and the kernel caps it at priority 38. The guardian sits above that.
>
> **[4 · 0:58]**
> So let's break it. The AI kills the pump and freezes the guardian with signals. No security policy, everything running
> as root: it works. The pump stops, and blood pressure is too low 62% of the time. Same attack with the policy and a
> user ID per AI: the kernel refuses all four calls. The patient doesn't even notice.
>
> I tried each layer alone too. The policy alone isn't enough, so we keep both.
>
> **[5 · 1:32]**
> Second attack: the AI just eats the CPU. Two targets, only the priorities differ. Flat, the guardian starves. 62%
> again. With the priority plan, the guardian kills the runaway, and the patient's at 1%.
>
> **[6 · 1:48]**
> This is the operating room, four AIs on one patient. The arm's AI thinks the tissue is 9 millimetres higher than it
> is. No guard: it cuts a blood vessel, 1,980 millilitres lost. With the guard, the tip stops 5 millimetres from the
> wall.
>
> **[7 · 2:08]**
> Updates are gated too. A tampered file is refused. A broken model only gets a test run and is thrown out. The fix
> goes live when a clinician says yes.
>
> **[8 · 2:21]**
> Every number you heard comes from a recorded QNX run in the repo, and CI checks them. Simulated patients, not a
> medical device. But you don't have to trust the AI if the OS won't let it misbehave. That's VitalLoop.

## Where each spoken number comes from

| Said | Recording | claims_check row |
|---|---|---|
| refuses all four calls; 62% / 0% | `secure-rogue-signal.txt`, `open-rogue-signal.txt` | README "with the policy and a uid per AI every call gets `EPERM`, 0%" |
| policy alone isn't enough | `secure-rogue-signal-ai-root.txt` (62%, nadir 33.1) | README "Two layers, each tried alone" rows |
| priority 38 | `secure-escalate.txt` line 6 | Qnx.tsx escalate row |
| 62% / 1% (CPU hog) | `twin-cpu-hog.txt` | Home and Qnx rows |
| 9 mm, 1,980 mL, 5 mm | `or-arm-unguarded.txt`, `or-arm-guarded.txt` | README arm row ("torn, 1980 mL lost → intact, 5.0 mm") |
| tampered refused, rejected in test run, clinician confirms | `secure-model-update.txt` | README model-update row |

**Before recording shot 3.** A live run is not a replay: check the `-P39` and the `/proc` owners on screen before
using the take (`pidin` lists root processes only; the AIs' uids come from the `/proc` owners).
