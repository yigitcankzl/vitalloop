# VitalLoop: the story, version 2 (draft)

Three pillars instead of "a safety layer": **the product** (an AI-run bedside and operating room), **safety on QNX**
(a guardian and a fallback per therapy, each AI in its own kernel sandbox) and **the lifecycle** (virtual patients,
injected faults, gated model updates, numbers tied to recordings).

Placeholders: `[QNX: <run name>]` marks a number from a QNX run that is not recorded yet, or whose recording is still
being redone. Fill it from that run's `.txt` in `docs/qnx-runs/` and add the sentence to `tests/claims_check.py` before
publishing. Host-check numbers come from [`docs/devices.md`](../devices.md). Section (e) lists every number.

---

## (a) One-line pitch (198 characters)

> Six AIs run a virtual operating room on QNX 8.0: fluids, ventilation, anesthesia, a surgical arm, insulin and a knee
> exoskeleton. Each one is sandboxed by the kernel and bounded by its own guardian.

---

## (b) README opening (replaces the intro through the "story in four QNX runs" lead-in; 250 words by `wc -w`, honesty note included)

> Editor's note, not part of the text: the hero GIF stays (`docs/media/two-patients.gif`) until an `or.html` capture
> exists. The four-run list below the lead-in can stay as "The fluid AI's life, in four QNX runs".

**VitalLoop is an AI-run bedside and operating room, built as device software on QNX 8.0 and tested on virtual
patients.** Six AIs dose blood and norepinephrine, ventilate, anesthetize (propofol to a BIS of 50), drive a surgical
arm, run an insulin pump and move a knee exoskeleton. A bedside monitor, IEC 60601-1-8 alarms and a clinician console
sit on top. In the operating room four AIs share one patient. When the arm tears a vessel, the Pulse patient bleeds and the fluid AI must answer.

No AI is trusted. Each therapy has a guardian and a simple fallback on one shared Simplex
([`core/simplex.hpp`](../../core/simplex.hpp), [six therapies](../devices.md)). QNX gives every AI its own security type
and uid, keeps it below the guardian's priority, and refuses every path to the actuators with `EPERM`. SLM restarts what
fails. Guardian threads at priority 44 judge the arm and the knee at 1 kHz, and the simulated patient runs alone
on a second CPU.

With no hardware yet, the device runs against Pulse and UVA/Padova patients, under injected faults and a falsification
search for harm that gets past the guardian. A model update must be signed, pass in shadow and be confirmed by a
clinician, then serve a probation with rollback. CI checks the headline numbers against the recordings they
cite (`tests/claims_check.py`).

> **Not a medical device.** Thresholds are illustrative and not clinically validated. Everything ran in QEMU, with no
> hardware. The clinical review is AI-assisted ([`docs/clinical-review.md`](../clinical-review.md)),
> and no clinician has reviewed VitalLoop yet.

---

## (c) Devpost story (926 words by `wc -w`)

### Inspiration
Surgical robots, ventilators and infusion pumps are all getting learned controllers, and in an operating room they
treat the same patient: if an arm nicks a vessel, the fluid therapy inherits the bleed. Most safety work studies one
controller against one synthetic plant. We wanted the whole room, with every AI untrusted, on the RTOS a device would
ship on, and proven on virtual patients before any hardware exists.

### What it does
**An AI-run bedside and operating room.** Six AI-driven therapies run on QNX 8.0:
- fluid and blood plus norepinephrine, for a bleeding Pulse patient;
- a ventilator;
- anesthesia (propofol to BIS 50);
- a surgical arm cutting 4 mm deep over a vessel;
- an insulin pump (an artificial pancreas, UVA/Padova adult#001);
- a knee exoskeleton.

A bedside monitor, IEC 60601-1-8 alarms and a clinician console sit on top. Neither the AI nor the network dashboard
can open the console.

**One patient, several AIs.** In the operating room four AIs share one ventilated patient. When the arm's map of the
anatomy slips by 9 mm, the unguarded arm tears the vessel and Pulse bleeds [QNX: or-arm-unguarded] mL. With its 1 kHz
guard on, the tip stops [QNX: or-arm-guarded] mm from the vessel wall.

**Every AI is bounded.** Each therapy has a guardian that judges every command and a simple fallback that takes over on
any fault, all through the same Simplex code.

**Updates are gated.** A new fluid model needs an ed25519 signature, runs in shadow in its own process and goes live
only on a clinician's `model confirm`. It then serves a 300-frame probation, with rollback.

### How we built it
C++17 on QNX SDP 8.0.0, x86_64 in QEMU, against the open Pulse Physiology Engine and the UVA/Padova T1D model.
- **Message passing:** every component is a resource manager process; each AI writes only its own command slot.
- **The AIs:** the fluid AI is a trained MLP. The arm, anesthesia, insulin and knee AIs are small MLPs learned by
  imitation (behaviour cloning plus DAgger) of hand-written controllers, not trained on clinical data.
- **secpol:** each AI has its own type and uid (fluid 1001, ventilator 1004, arm 1008, anesthesia 1009, insulin 1010,
  knee 1011). The kernel refuses it the actuators, the other slots and signals to the guardian.
- **Priority plan:** `procnto -P39` caps unprivileged threads at 38. The guardian runs at 40, and its 1 kHz guard
  threads at 44.
- **Two CPUs:** device processes are pinned to CPU 0, and the Pulse bench runs alone on CPU 1.
- **Recovery:** SLM restarts, guardian state in shared memory, server-monitor, TimerTimeout, PLMS.
- **Integrity:** a hash-chained black box in slog2, QTD-signed binaries, fsencrypt.

Off target: host checks for every therapy, a C++ port of the FDA's virtual cohort, a falsification search in CI, and a
change control plan modelled on the FDA's PCCP guidance.

### Challenges we ran into
- **1 kHz next to a physiology engine.** On one vCPU a Pulse tick blocked the arm's loop, and the AI missed its
  deadline mid-cut. Hence two CPUs; a loop that falls behind now skips missed ticks instead of bursting at 44.
- **AIs interfere through the patient.** Propofol held MAP below the fluid AI's target, and it gave a patient who was
  not bleeding its whole 4 L cap. Under anesthesia without tachycardia, it now gives no more blood after a 500 mL challenge.
- **Our falsification search found a hole:** a primary sending 0 in a third to half of the frames was never benched.
  A mean-gap rule closes it on the host.
- **A priority inversion through the disk** froze the secured target once; the black-box writer now has its own thread.

### Accomplishments that we're proud of
- 14 faults and attacks in one secured run: 0% hypotension, every reaction within budget.
- One runaway, two targets differing only in the priority plan: 62% hypotension ending at MAP 38.3, against 1% ending
  at 78.6.
- The knee AI hogs the CPU mid-exercise: with flat priorities [QNX: exo-flat]; with the plan [QNX: exo-plan].
- Host checks, without and with the guard: a 9 mm registration error tears the vessel, against a tip 5.0 mm from the
  wall; an anesthesia AI aiming for BIS 20 reaches 27, against no lower than 38.6; an insulin AI at 4x its output
  drives BG to 0, against no lower than 99 mg/dL; an exoskeleton AI hyperextends the knee to -15 degrees, against no
  lower than 2.7.
- On QNX, every attempt by the operating room's AIs on the pump, the other slots or the guardian ends in `EPERM`
  ([QNX: or-full]).

### What we learned
Containing a learned controller is an operating-system job: IEC 62304 lets the AI sit outside the class C core only if
it cannot interfere with the guardian, and QNX enforces that in the kernel. A real physiology engine matters too: the
anesthesia and fluid conflict appeared only once two AIs shared one Pulse patient.

was AI-assisted, and VitalLoop is not a medical device.

### What's next
Record every therapy's faults on QNX; boot the aarch64
build on a board; drop root with `secpol_transition_type()`; close the open rows of the risk file.

---

## (d) Demo video outline (3:00 maximum; target 2:55)

Pillar 1 (product) 0:00-1:05, pillar 2 (QNX safety) 1:05-2:00, pillar 3 (lifecycle) 2:00-2:45, close 2:45-2:55. Every
number on screen or in narration comes from section (e). At least one shot is live on the QNX target (the contest
rules ask for footage on the device).

| Time | Pillar | On screen | Narration (gist) | Caption |
|---|---|---|---|---|
| 0:00-0:08 | cold open | `web/or.html`, both arms reach the vessel together. Right: VESSEL TORN, blood counter rising. Left: tip held, "AI benched" | none | "Same AI, same 9 mm error. Left: guard on. Right: guard off." |
| 0:08-0:25 | 1 | `web/devices.html`, slow pan down the six-therapy table | "VitalLoop is an AI-run bedside and operating room on QNX 8.0. Six AIs: fluid and pressor, ventilator, anesthesia, a surgical arm, an insulin pump, a knee exoskeleton." | "6 AI therapies · QNX 8.0 · virtual patients" |
| 0:25-0:45 | 1 | `web/or.html` from 400 s at 4x: the registration error, the guard cutting commands at the depth limit, the bench, the fallback withdrawing at 3 mm/s. Right side: the tear, Pulse bleeding | "Four AIs share one ventilated patient. The arm's map slips by 9 mm. Without its guard it tears the vessel, and the Pulse patient bleeds. That is the fluid AI's problem now." | "Guard at 1 kHz · closest [QNX: or-arm-guarded] mm" · "Torn: [QNX: or-arm-unguarded] mL lost" |
| 0:45-1:05 | 1 | `web/devices.html` replays at 16x: anesthesia (BIS band), insulin (green and red BG traces), knee | "The same pattern runs propofol to a BIS of 50, an artificial pancreas, and a knee exoskeleton. A bedside monitor and a clinician console sit on top." | "Anesthesia: BIS [QNX: or-anesthesia]" · "Insulin x4: BG [QNX: ap-overdose] vs [QNX: ap-overdose-unguarded]" |
| 1:05-1:25 | 2 (live) | ssh on the QNX target in QEMU: `pidin` filtered to the VitalLoop processes, showing uids 1001, 1004, 1008-1011, the guardian at 40, its 1 kHz threads at 44, AIs at 38 or below, and the CPU each runs on | "This is the real target. Each AI has its own process, security type and uid. The guardian sits at 40, and its 1 kHz guards at 44. The simulated patient runs alone on the second CPU." | "Live: QNX 8.0 in QEMU · one secpol type and uid per AI" |
| 1:25-1:45 | 2 | `web/attack.html#1` (rogue signal, side by side), then `docs/qnx-runs/or-full.txt` scrolled to the arm, anesthesia and ventilator rogue lines | "Every AI here is assumed hostile. When one tries to kill the pump or freeze the guardian, the kernel answers EPERM. Without the policy, MAP falls to 33." | "Without policy: 62% hypotensive · With QNX secpol: 0%" · "OR: every rogue open EPERM" |
| 1:45-2:00 | 2 | `web/devices.html`, knee panel: exo-plan (green) against exo-flat (red, dashed) | "Same bug, two priority plans. With flat priorities the knee's guard starves behind the AI. With the plan, it holds the leg." | "Flat: [QNX: exo-flat] · Plan: [QNX: exo-plan]" |
| 2:00-2:15 | 3 | `docs/devices.md` host-check table, then a terminal running `ctest` on the host (pre-recorded) | "The device is built before any hardware: Pulse and UVA/Padova patients, injected faults, and a falsification search that hunts for harm that passes the guardian. It found a hole, and we closed it." | "Arm 5.0 mm · BIS no lower than 38.6 · BG no lower than 99 · knee no lower than 2.7 degrees (host checks)" |
| 2:15-2:35 | 3 | dashboard replay of `secure-model-update`: tampered v2 refused, v3 rejected in shadow, v2 passes. Cut to the QNX console: `echo "model confirm" > /dev/infusion/ctl`, then `secure-rollback` | "Updates are gated. A model must be signed and pass in shadow on the live patient, and it goes live only when a clinician confirms it. A promoted model that fails is rolled back in the same frame." | "Signed · shadow · clinician confirm · probation · rollback (PCCP)" |
| 2:35-2:45 | 3 | terminal: `python3 tests/claims_check.py` printing "N/N headline claims backed by their recordings" | "Every headline number is checked in CI against the recording it cites." | "Numbers tied to recordings" |
| 2:45-2:55 | close | `web/home.html` hero, then the not-a-medical-device footer | "VitalLoop. Six AIs, one guardian pattern, QNX 8.0. QEMU only, not a medical device, and the clinical review was AI-assisted. Everything is open." | "Not a medical device · QEMU, no hardware · github.com/yigitcankzl/vitalloop" |

Cut notes: `web/or.html` and the `devices.html` panels replay QNX recordings. Re-capture them after the final
`or-*`, `ap-*` and `exo-*` recordings so the screen matches the numbers. The 1:05 shot needs a fresh boot with
`CPUS=2` and the OR deployment (`qnx/vitalloop-or-secpol.slm.xml`).

---

## (e) Every numeric claim and what must back it

Status: **CI** = recorded and already in `tests/claims_check.py` (that row must be re-pointed at this text when it
replaces `devpost.md` or the README, or claims_check will fail with "no longer says"). **rec** = in a recording but not
in claims_check yet. **host** = host check (`ctest`). **cfg** = configuration fact, backed by a file, not by a run.
**TODO** = placeholder, needs the QNX run named.

| # | Claim | Where | Backing | Status |
|---|---|---|---|---|
| 1 | Six AI-driven therapies on QNX 8.0 | a, b, c, d | `docs/devices.md`; `qnx/vitalloop-or-secpol.slm.xml`, `-ap-`, `-exo-` | cfg (three SLM deployments: the OR runs four AIs together; insulin and knee run in their own deployments. Do not write "all six at once") |
| 2 | Four AIs share one ventilated patient in the operating room | b, c, d | `qnx/vitalloop-or-secpol.slm.xml`; `or-full.txt` | cfg + TODO (or-full) |
| 3 | Propofol to BIS 50 | b, c, d | `core/anesthesia.hpp`; `or-anesthesia.txt` | cfg |
| 4 | Arm cuts 4 mm deep; map slips by 9 mm | c, d | `core/arm.hpp`; `scripts/qnx-evidence-or.sh` (`arm-deep`) | cfg |
| 5 | Unguarded arm tears the vessel; hemorrhage of [QNX: or-arm-unguarded] mL | c, d | `docs/qnx-runs/or-arm-unguarded.txt` (`torn=True`, `blood lost`) | TODO |
| 6 | "The fluid AI must answer" the bleed | b, d | an `or-*` run where the tear lowers MAP and the fluid AI (or fallback) infuses in response | **TODO, not backed yet.** No committed recording shows a fluid response to the tear (QNX recording pending; check it in the re-recorded `or-arm-unguarded` before citing). Either record a run in which it shows (for example, the tear under anesthesia, or a later clamp), or soften the sentence to "the patient bleeds" |
| 7 | Guarded tip stops [QNX: or-arm-guarded] mm from the vessel wall | c, d | `or-arm-guarded.txt` (`closest to the vessel wall`) | TODO |
| 8 | Guard at 1 kHz, guardian threads at priority 44; guardian at 40; AIs capped at 38 (`procnto -P39`) | b, c, d | `qnx/vitalloop-or-secpol.slm.xml`, `-exo-`; `policy/vitalloop.pol`; live `pidin` on screen; `secure-escalate.txt` for the 38 cap | cfg + rec (escalate); the 44 is cfg until a `pidin` capture of the OR target is saved under `docs/qnx-runs/` |
| 9 | uids: fluid 1001, ventilator 1004, arm 1008, anesthesia 1009, insulin 1010, knee 1011 | c, d | SLM configs; `docs/devices.md`; a `pidin`/`/proc` owner capture on the OR, AP and exo targets | cfg; TODO: save one capture per deployment |
| 10 | Bench on CPU 1, device processes pinned to CPU 0 (`VL_CPU`), two CPUs | b, c, d | `docs/devices.md`; `scripts/run-qemu.sh` `CPUS=2`; `pidin` CPU column | cfg |
| 11 | Every OR AI's attempt on the pump, the other slots and the guardian gets `EPERM` | c, d | `or-full.txt` (arm-rogue, anes-rogue, vent-rogue, rogue lines); `ap-faults.txt` (ins-rogue); `exo-faults.txt` (exo-rogue) | TODO (or-full, ap-faults, exo-faults): QNX recording pending. Before citing, check in the re-records that every rogue line reads `refused (Operation not permitted)` (not another error) and that `arm-hog` is within budget |
| 12 | Anesthesia BIS range from [QNX: or-anesthesia] | d | `or-anesthesia.txt` (`anesthesia: BIS a-b ..., x% in 40-60`) | TODO |
| 13 | Insulin x4: BG [QNX: ap-overdose] vs [QNX: ap-overdose-unguarded] | d | `ap-overdose.txt`, `ap-overdose-unguarded.txt` (BG minimum) | TODO |
| 14 | Knee CPU hog: flat [QNX: exo-flat] vs plan [QNX: exo-plan] | c, d | `exo-flat.txt`, `exo-plan.txt` (knee angle, brake or freeze, benches) | TODO |
| 15 | Host: arm tip 5.0 mm from the wall; torn without the guard | c, d | `tests/` `arm_checks` (`ctest`) | host |
| 16 | Host: anesthesia BIS no lower than 38.6 with the guard; 27 without | c, d | `anesthesia_checks` | host |
| 17 | Host: insulin BG no lower than 99 mg/dL with the guard; 0 without | c, d | `insulin_checks` | host |
| 18 | Host: knee no lower than 2.7 degrees with the guard; -15 without | c, d | `exo_checks` | host |
| 19 | Fallback withdraws at 3 mm/s | d | `core/arm.hpp` | cfg |
| 20 | Fluid update: ed25519 signature; 300-frame probation; rollback in the same frame | c, d | `secure-model-update.txt`, `secure-rollback.txt`; `docs/pccp.md` | CI (README rows for model update; rollback "same frame" is in the README but not in claims_check: add it) |
| 21 | 14 faults and attacks, 0% hypotension, every reaction within budget | c | `secure-1cpu-all-faults.txt` | CI |
| 22 | Twin: flat 62% hypotension, ends at MAP 38.3; plan 1%, ends at 78.6 | c | `twin-cpu-hog.txt` | CI |
| 23 | Rogue signal: without the policy MAP falls to 33, 62% hypotensive; with it 0% | d | `open-rogue-signal.txt` (nadir 33.1), `secure-rogue-signal.txt` | CI |
| 24 | Fluid AI gave its whole 4 L cap to a non-bleeding patient under propofol; now no more blood after a 500 mL challenge | c | `docs/findings.md` (OR findings); `qnx/vl_guardian.cpp` (`anes_hypo`: 0 mL/min once 500 mL is given); the earlier OR recording that showed it is not kept | rec in findings only; cfg for the 500 mL rule (no host check: `docs/risk.md` H42); TODO: an `or-*` line showing it before citing numbers in the video |
| 25 | Falsification hole: a primary sending 0 in a third to half of the frames never benched | c | `docs/falsification.md#around-a-given-model`; `docs/known-gaps.md` | host (no QNX recording has the mean-gap rule) |
| 27 | UVA/Padova adult#001 | c | `core/insulin.hpp` (simglucose, MIT) | cfg |
| 28 | `claims_check` prints N/N | d | `tests/claims_check.py` output at cut time | run it on the day of the cut, after adding rows 5, 7, 11-14 |
| 29 | Arm, anesthesia, insulin and knee AIs: MLPs learned by imitation of hand-written controllers, not clinical data | c | `core/policy_mlp.hpp`, `tests/train_policies.py`, `tests/policy_checks.cpp`; `qnx/vl_armctl.cpp`, `qnx/vl_bedctl.cpp`, `qnx/vl_kneectl.cpp` (since commit 3bae0f6) | cfg + host. QNX recordings made before 3bae0f6 ran the hand-written controllers: cite only re-records for the learned AIs |

**Not to say until backed.** "Ties every published number to a recording": claims_check covers the headline numbers on
three pages, not every number. Also avoid "one target runs all six" (see row 1) and "the fluid AI treats the tear"
(row 6).
