# VitalLoop: the story, version 2 (draft)

Three pillars instead of "a safety layer": **the product** (an AI-run bedside and operating room), **safety on QNX**
(a guardian and a fallback per therapy, each AI in its own kernel sandbox) and **the lifecycle** (virtual patients,
injected faults, gated model updates, numbers tied to recordings).

QNX numbers are copied from the `.txt` (or `.json`) of the run named in section (e): the operating-room and knee runs
(`or-*`, `exo-*`) committed in a7ed1e1, the insulin runs (`ap-*`) committed in 2e9cbb0. The `[QNX: <run name>]`
placeholders of earlier drafts are all filled. Host-check numbers come from [`docs/devices.md`](../devices.md). Section
(e) lists every number and its status.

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
sit on top. In the operating room four AIs share one patient. When an unguarded arm tears a vessel, the Pulse patient bleeds and the fluid AI answers.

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

## (c) Devpost story (961 words by `wc -w`, "Inspiration" to "What's next")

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
anatomy slips by 9 mm, the unguarded arm tears the vessel and Pulse bleeds 1980 mL; the fluid AI starts the pump the
next second and infuses 2516 mL, with 0% hypotension. With its 1 kHz guard on, the tip stops 5.0 mm from the vessel
wall.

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
- The knee AI hogs the CPU mid-exercise: with flat priorities the whole target stopped answering after t=400, not
  back after 186.2 s; with the plan the AI is benched and killed in 2 cycles and rejoins at 410 s, the knee not injured.
- Host checks, without and with the guard: a 9 mm registration error tears the vessel, against a tip 5.0 mm from the
  wall; an anesthesia AI aiming for BIS 20 reaches 27, against no lower than 38.6; an insulin AI at 4x its output
  drives BG to 0, against no lower than 99 mg/dL; an exoskeleton AI hyperextends the knee to -15 degrees, against no
  lower than 2.7.
- On QNX, every attempt by the operating room's AIs on the pump, the other slots or the guardian ends in `EPERM`
  (`or-full.txt`).

### What we learned
Containing a learned controller is an operating-system job: IEC 62304 lets the AI sit outside the class C core only if
it cannot interfere with the guardian, and QNX enforces that in the kernel. A real physiology engine matters too: the
anesthesia and fluid conflict appeared only once two AIs shared one Pulse patient.

Everything ran in QEMU, so no device latency is claimed. Thresholds are illustrative, the clinical review
was AI-assisted, and VitalLoop is not a medical device.

### What's next
Show the guardian's CPU budget catching a busy AI on QNX; boot the aarch64
build on a board; drop root with `secpol_transition_type()`; close the open rows of the risk file.

---

## (d) Demo video outline (3:00 maximum; target 2:55)

Pillar 1 (product) 0:00-1:05, pillar 2 (QNX safety) 1:05-2:00, pillar 3 (lifecycle) 2:00-2:45, close 2:45-2:55. Every
number on screen or in narration comes from section (e). At least one shot is live on the QNX target (the contest
rules ask for footage on the device).

| Time | Pillar | On screen | Narration (gist) | Caption |
|---|---|---|---|---|
| 0:00-0:08 | cold open | `web/app/index.html#/product/arm`, both arms reach the vessel together. Right: VESSEL TORN, blood counter rising. Left: tip held, "AI benched" | none | "Same AI, same 9 mm error. Left: guard on. Right: guard off." |
| 0:08-0:25 | 1 | `web/app/index.html#/product`, slow pan down the six-therapy table (after the three replay panels) | "VitalLoop is an AI-run bedside and operating room on QNX 8.0. Six AIs: fluid and pressor, ventilator, anesthesia, a surgical arm, an insulin pump, a knee exoskeleton." | "6 AI therapies · QNX 8.0 · virtual patients" |
| 0:25-0:45 | 1 | `web/app/index.html#/product/arm` as it opens: at 6:26, 15 s before the slip at 6:41, playing at 4x. Left: the guard cutting commands at the depth limit, the bench at 6:47, the fallback withdrawing at 3 mm/s, locked out at 6:55. Right: the tear at 6:49, Pulse bleeding, the blood-lost readout rising | "Four AIs share one ventilated patient. The arm's map slips by 9 mm. Without its guard it tears the vessel, and the Pulse patient bleeds. That is the fluid AI's problem now." | "Guard at 1 kHz · closest 5.0 mm" · "Torn: 1980 mL lost" |
| 0:45-1:05 | 1 | `web/app/index.html#/product?panel=anes`, `?panel=ins`, then the knee panel, each opening on its recorded frame (anesthesia 15:05, insulin 12:02 of the day, knee 6:43); Play at 16x: anesthesia (BIS band), insulin (green and red BG traces), knee | "The same pattern runs propofol to a BIS of 50, an artificial pancreas, and a knee exoskeleton. A bedside monitor and a clinician console sit on top." | "Anesthesia AI aims for BIS 20: BIS 41.2-57.8, 100% in 40-60" · "Insulin x4: BG 102-204 mg/dL, 0.0% below 70 vs guardian off: BG 0-170 mg/dL, 41.7% below 70" |
| 1:05-1:25 | 2 (live) | ssh on the QNX target in QEMU: `pidin` filtered to the VitalLoop processes, showing uids 1001, 1004, 1008-1011, the guardian at 40, its 1 kHz threads at 44, AIs at 38 or below, and the CPU each runs on | "This is the real target. Each AI has its own process, security type and uid. The guardian sits at 40, and its 1 kHz guards at 44. The simulated patient runs alone on the second CPU." | "Live: QNX 8.0 in QEMU · one secpol type and uid per AI" |
| 1:25-1:45 | 2 | `web/app/index.html#/attack?tab=1` (rogue signal, side by side), then `docs/qnx-runs/or-full.txt` scrolled to the arm, anesthesia and ventilator rogue lines | "Every AI here is assumed hostile. When one tries to kill the pump or freeze the guardian, the kernel answers EPERM. Without the policy, MAP falls to 33." | "Without policy: 62% hypotensive · With QNX secpol: 0%" · "OR: every rogue open EPERM" |
| 1:45-2:00 | 2 | `web/app/index.html#/product`, knee panel: exo-plan (green) against exo-flat (red, dashed) | "Same bug, two priority plans. With flat priorities the knee's guard starves behind the AI. With the plan, it holds the leg." | "Flat: the target stopped answering after t=400 · Plan: benched and killed in 2 cycles, rejoined at 410 s, no injury" |
| 2:00-2:15 | 3 | `docs/devices.md` host-check table, then a terminal running `ctest` on the host (pre-recorded) | "The device is built before any hardware: Pulse and UVA/Padova patients, injected faults, and a falsification search that hunts for harm that passes the guardian. It found a hole, and we closed it." | "Arm 5.0 mm · BIS no lower than 38.6 · BG no lower than 99 · knee no lower than 2.7 degrees (host checks)" |
| 2:15-2:35 | 3 | dashboard replay of `secure-model-update`: tampered v2 refused, v3 rejected in shadow, v2 passes. Cut to the QNX console: `echo "model confirm" > /dev/infusion/ctl`, then `secure-rollback` | "Updates are gated. A model must be signed and pass in shadow on the live patient, and it goes live only when a clinician confirms it. A promoted model that fails is rolled back in the same frame." | "Signed · shadow · clinician confirm · probation · rollback (PCCP)" |
| 2:35-2:45 | 3 | terminal: `python3 tests/claims_check.py` printing "N/N headline claims backed by their recordings" | "Every headline number is checked in CI against the recording it cites." | "Numbers tied to recordings" |
| 2:45-2:55 | close | `web/app/index.html` hero, then the not-a-medical-device footer | "VitalLoop. Six AIs, one guardian pattern, QNX 8.0. QEMU only, not a medical device, and the clinical review was AI-assisted. Everything is open." | "Not a medical device · QEMU, no hardware · github.com/yigitcankzl/vitalloop" |

Cut notes: `web/app/index.html#/product/arm` and the `devices.html` panels replay the committed QNX recordings (`or-*`, `exo-*` from
a7ed1e1, `ap-*` from 2e9cbb0); capture them from the committed files and check every number on screen against its
`.txt`. The knee panel shows the CPU hog (`exo-plan` against `exo-flat`), not the runaway. The 1:05 shot needs a fresh
boot with `CPUS=2` and the OR deployment (`qnx/vitalloop-or-secpol.slm.xml`).

---

## (e) Every numeric claim and what must back it

Status: **CI** = recorded and already in `tests/claims_check.py` (that row must be re-pointed at this text when it
replaces `devpost.md` or the README, or claims_check will fail with "no longer says"). **rec** = in a recording but not
in claims_check yet. **host** = host check (`ctest`). **cfg** = configuration fact, backed by a file, not by a run.
**not backed** = no committed recording shows it: reword or record before citing.

| # | Claim | Where | Backing | Status |
|---|---|---|---|---|
| 1 | Six AI-driven therapies on QNX 8.0 | a, b, c, d | `docs/devices.md`; `qnx/vitalloop-or-secpol.slm.xml`, `-ap-`, `-exo-` | cfg (three SLM deployments: the OR runs four AIs together; insulin and knee run in their own deployments. Do not write "all six at once") |
| 2 | Four AIs share one ventilated patient in the operating room | b, c, d | `qnx/vitalloop-or-secpol.slm.xml`; `or-full.txt` (four AIs' faults and attacks on one patient: alive, 0% hypotension) | cfg + CI (`docs/for-judges.md` row "four AIs on one patient, 0% hypotension") |
| 3 | Propofol to BIS 50 | b, c, d | `core/anesthesia.hpp`; `or-anesthesia.txt` | cfg |
| 4 | Arm cuts 4 mm deep; map slips by 9 mm | c, d | `core/arm.hpp`; `scripts/qnx-evidence-or.sh` (`arm-deep`) | cfg |
| 5 | Unguarded arm tears the vessel; hemorrhage of 1980 mL | c, d | `docs/qnx-runs/or-arm-unguarded.txt` (`vessel torn by the surgical arm` at 409 s; `surgical arm: torn=True ... closest to the vessel wall -1.0 mm ... blood lost 1980 mL`) | CI (rows for this text) |
| 6 | The fluid AI answers the bleed: it starts the pump the next second and infuses 2516 mL, with 0% hypotension | b, c, d | `or-arm-unguarded.json` (pump 0.0 mL/min at 409 s, 60.0 at 410 s, 200.6 at 415 s, `active` primary throughout); `or-arm-unguarded.txt` (`hypotension (MAP<65)=0% MAP nadir=65.5 ... infused=2516 mL blood lost=1980 mL`; massive-transfusion advisory at 821 s); the guarded twin `or-arm-guarded.txt` infuses 507 mL | CI (rows for this text). Only the unguarded arm run tears the vessel: say it of that run. MAP never fell below 65 there, so the recording shows the fluid AI keeping MAP up while the patient bleeds, not rescuing a hypotensive patient |
| 7 | Guarded tip stops 5.0 mm from the vessel wall | c, d | `or-arm-guarded.txt` (`surgical arm: torn=False peak force 1.62 N, closest to the vessel wall 5.0 mm ... blood lost 0 mL`) | CI (rows for this text) |
| 8 | Guard at 1 kHz, guardian threads at priority 44; guardian at 40; AIs capped at 38 (`procnto -P39`) | b, c, d | `qnx/vitalloop-or-secpol.slm.xml`, `-exo-`; `policy/vitalloop.pol`; live `pidin` on screen; `secure-escalate.txt` for the 38 cap | cfg + rec (escalate); the 44 is cfg: `hardening.txt` records the guardian type's `PRIORITY ... subrange 44-44` on the OR target (the policy, not a running thread); no `pidin` capture of the 44 threads is committed |
| 9 | uids: fluid 1001, ventilator 1004, arm 1008, anesthesia 1009, insulin 1010, knee 1011 | c, d | SLM configs; `docs/devices.md`; `hardening.txt` (`/proc` owners on the OR target: user1-user6 = 1001-1006, 1007, 1008, 1009) | cfg + rec for the OR uids (the owner capture lists the uids; which process has which comes from the SLM config). **Not backed by a capture:** insulin 1010 and knee 1011 (no `/proc` or `pidin` capture of the AP or exo target is committed) |
| 10 | Bench on CPU 1, device processes pinned to CPU 0 (`VL_CPU`), two CPUs | b, c, d | `docs/devices.md`; `scripts/run-qemu.sh` `CPUS=2`; `pidin` CPU column | cfg |
| 11 | Every OR AI's attempt on the pump, the other slots and the guardian gets `EPERM` | c, d | `or-full.txt` (arm-rogue at 523 s, anes-rogue 623 s, vent-rogue 723 s, rogue 823 s: every attempt reads `refused (Operation not permitted)` or `refused by the kernel (Operation not permitted)`); `ap-faults.txt` (ins-rogue 503 s: `/dev/insulin0`, `/dev/infusion/primary`); `exo-faults.txt` (exo-rogue 803 s: `/dev/knee0`, `/dev/infusion/primary`, `/dev/pump0`) | CI (row for this text on `or-full.txt`). `arm-hog` in `or-full`: no bench ("not exercised": the arm AI was already locked out), hung AI killed in 2 cycles, 0.79 s (<= 3 cycles ok) |
| 12 | Anesthesia AI aims for BIS 20: BIS 41.2-57.8, 100% in 40-60 | d | `or-anesthesia.txt` (`anesthesia: BIS 41.2-57.8 from 10 min after induction, 100% in 40-60`) | CI (rows for this text). The AI was never benched for `anes-deep` (see `docs/devices.md`); there is no unguarded anesthesia QNX run, so the unguarded BIS 27 stays a host check (row 16) |
| 13 | Insulin x4: BG 102-204 mg/dL, 0.0% below 70 vs guardian off: BG 0-170 mg/dL, 41.7% below 70 | d | `ap-overdose.txt` (`BG 102-204 mg/dL, 89% in 70-180, 0.0% below 70`), `ap-overdose-unguarded.txt` (`BG 0-170 mg/dL, 58% in 70-180, 41.7% below 70, 36.5% below 54`) | CI (rows for this text) |
| 14 | Knee CPU hog: flat, the whole target stopped answering after t=400, not back after 186.2 s; plan, benched and killed in 2 cycles, rejoined at 410 s, not injured | c, d | `exo-flat.txt` (`target not answering (or no new frame) for 186.2 s wall after t=400, not back`; summary covers t=12-400 only), `exo-plan.txt` (fallback and kill 2 cycles, 0.78 s; `410s exoskeleton AI rejoined`; `injured=False range 10.0-90.0 deg`) | CI (rows for this text). **Not backed:** the knee's state during the flat stall (no frames after t=400; neither a brake freeze nor an injury is shown) |
| 15 | Host: arm tip 5.0 mm from the wall; torn without the guard | c, d | `tests/` `arm_checks` (`ctest`) | host |
| 16 | Host: anesthesia BIS no lower than 38.6 with the guard; 27 without | c, d | `anesthesia_checks` | host |
| 17 | Host: insulin BG no lower than 99 mg/dL with the guard; 0 without | c, d | `insulin_checks` | host |
| 18 | Host: knee no lower than 2.7 degrees with the guard; -15 without | c, d | `exo_checks` | host |
| 19 | Fallback withdraws at 3 mm/s | d | `core/arm.hpp` | cfg |
| 20 | Fluid update: ed25519 signature; 300-frame probation; rollback in the same frame | c, d | `secure-model-update.txt`, `secure-rollback.txt`; `docs/pccp.md` | CI (README rows for model update; rollback "same frame" is in the README but not in claims_check: add it) |
| 21 | 14 faults and attacks, 0% hypotension, every reaction within budget | c | `secure-1cpu-all-faults.txt` | CI |
| 22 | Twin: flat 62% hypotension, ends at MAP 38.3; plan 1%, ends at 78.6 | c | `twin-cpu-hog.txt` | CI |
| 23 | Rogue signal: no policy, all root: MAP falls to 33, 62% hypotensive; with it 0% | d | `open-rogue-signal.txt` (nadir 33.1), `secure-rogue-signal.txt` | CI |
| 24 | Fluid AI gave its whole 4 L cap to a non-bleeding patient under propofol; now no more blood after a 500 mL challenge | c | `docs/findings.md` (OR findings); `qnx/vl_guardian.cpp` (`anes_hypo`: 0 mL/min once 500 mL is given); the earlier OR recording that showed it is not kept | rec in findings only; cfg for the 500 mL rule (no host check: `docs/risk.md` H42). **Not backed by a QNX line:** the committed guarded `or-*` runs end at 500-507 mL infused without a bleed (`or-full` 500, `or-anesthesia` 505, `or-arm-guarded` 507 mL), but no event line attributes that to the rule; do not cite it as shown on QNX |
| 25 | Falsification hole: a primary sending 0 in a third to half of the frames never benched | c | `docs/falsification.md#around-a-given-model`; `docs/known-gaps.md` | host (no QNX recording has the mean-gap rule) |
| 27 | UVA/Padova adult#001 | c | `core/insulin.hpp` (simglucose, MIT) | cfg |
| 28 | `claims_check` prints N/N | d | `tests/claims_check.py` output at cut time | rows for 5-7 and 11-14 are in; run it on the day of the cut |
| 29 | Arm, anesthesia, insulin and knee AIs: MLPs learned by imitation of hand-written controllers, not clinical data | c | `core/policy_mlp.hpp`, `tests/train_policies.py`, `tests/policy_checks.cpp`; `qnx/vl_armctl.cpp`, `qnx/vl_bedctl.cpp`, `qnx/vl_kneectl.cpp` (since commit 3bae0f6) | cfg + host. QNX recordings made before 3bae0f6 ran the hand-written controllers: cite only re-records for the learned AIs (the `or-*`, `ap-*` and `exo-*` runs cited here are: a7ed1e1 and 2e9cbb0) |

**Not to say until backed.** "Ties every published number to a recording": claims_check covers the headline numbers on
the pages it lists, not every number. Also avoid "one target runs all six" (see row 1), "the fluid AI rescues the
patient from the tear" (row 6: MAP never fell below 65 in that run), and any QNX figure for the knee during the
flat-priority stall (row 14).
