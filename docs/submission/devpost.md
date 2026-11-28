# VitalLoop: Devpost form answers (draft)

Every number below comes from a committed QNX recording (`docs/qnx-runs/`), a host check (`ctest`, tables in
[`docs/devices.md`](../devices.md)) or a configuration file. The operating-room and knee-exoskeleton numbers come from
the `or-*` and `exo-*` recordings committed in 2fa34de (binaries built from 6d8e3a1's sources), the insulin-pump numbers
from the `ap-*` recordings committed in 6d8e3a1 (binaries built from c150289's sources)
([devices: on QNX](../devices.md#on-qnx)).

## Project name (49 characters)
VitalLoop: QNX between medical AI and the patient

## Elevator pitch (194 characters)
AI will keep making mistakes. VitalLoop puts QNX 8.0 between six medical AIs and the patient: each AI is sandboxed by the kernel and checked by a guardian before its command reaches the patient.

## About the project

### Inspiration
On July 31, 2015 the FDA told hospitals to stop using an infusion pump, the Hospira Symbiq: someone on the
hospital network could reach it and change the dose. No patient harm was reported
([FDA cybersecurity page](https://www.fda.gov/MedicalDevices/DigitalHealth/ucm373213.htm)). Now AI is starting to run
pumps, ventilators and surgical arms, and AI is wrong, crashes or is attacked. When it goes wrong, what stops it from
reaching the patient? Not the AI: the thing that failed cannot catch itself. It has to be the operating system.

VitalLoop began as one closed-loop pump. A trauma patient arrives in shock at 15:00, still bleeding, and the pump's
dosing brain is a neural network that never saw a patient this sick. Thirteen seconds in, it has the pump at 99 mL/min
with the pressure at 59, and nothing inside it knows that is too little. Fourteen seconds after arrival a guardian benches it,
and the fallback drives the pump to 220 mL/min
([log](https://github.com/yigitcankzl/vitalloop/blob/main/docs/qnx-runs/secure-shock-v1.txt),
[frames](https://github.com/yigitcankzl/vitalloop/blob/main/docs/qnx-runs/secure-shock-v1.json)).

Then we looked at the rest of the room. Surgical robots, ventilators, anesthesia and insulin pumps are all getting
learned controllers, and in an operating room several of them treat the same patient: if an arm nicks a vessel, the
fluid therapy inherits the bleed. What must a device team prove before any of these AIs touches anyone? That each one
can fail, freeze, run away or be compromised and the patient still gets safe therapy, and that a fixed AI can ship
without opening a hole. Those are operating-system properties, so we built them on the RTOS a device would ship on.

### What it does
VitalLoop stands on three pillars.

**1. The product: an AI-run bedside and operating room.** Six AI-driven therapies run on QNX 8.0 against virtual
patients:
- fluid and pressor (blood and norepinephrine), for a bleeding Pulse patient;
- a ventilator;
- anesthesia (propofol to a BIS of 50);
- a surgical arm cutting 4 mm deep over a vessel, guarded at 1 kHz;
- an insulin pump (UVA/Padova adult#001);
- a knee exoskeleton, guarded at 1 kHz.

A PCA opioid pump completes the ward bed. A bedside monitor, IEC 60601-1-8 alarms and a clinician console sit on top; neither an AI nor the network dashboard
can open the console. In the operating-room deployment four AIs share one ventilated Pulse patient (fluid and
pressor, ventilator, anesthesia, the arm); the insulin pump and the exoskeleton run in their own deployments.
When the unguarded arm tears the vessel at 409 s, the fluid AI, still in charge of the pump, starts it the next second
(60 mL/min at 410 s, 200.6 at 415 s) and infuses 2516 mL against 1980 mL of blood lost, with 0% hypotension
([log](https://github.com/yigitcankzl/vitalloop/blob/main/docs/qnx-runs/or-arm-unguarded.txt),
[frames](https://github.com/yigitcankzl/vitalloop/blob/main/docs/qnx-runs/or-arm-unguarded.json)).
On QNX a 900 mL ventilator request is held at 302 mL (4 mL/kg)
([log](https://github.com/yigitcankzl/vitalloop/blob/main/docs/qnx-runs/secure-bed-icu.txt)), and a runaway PCA basal
is held at the ordered 0.3 µg/min ([bedside](https://github.com/yigitcankzl/vitalloop/blob/main/docs/bedside.md)).

**2. Safety on QNX: no AI is trusted.** Every therapy has a guardian that judges each command and a simple fallback
that takes over on any fault, through one shared Simplex arbiter
([`core/simplex.hpp`](https://github.com/yigitcankzl/vitalloop/blob/main/core/simplex.hpp)); each therapy adds only
its own rules. QNX keeps each AI in its own security type and uid, below the guardian's priority, with `EPERM` on every
path to an actuator, another therapy or the guardian.
- **Try to break it.** Nine attacks, each recorded with and without the protection
  ([attack page](https://yigitcankzl.github.io/vitalloop/web/app/index.html#/attack)). The AI sends SIGKILL to the pump and
  SIGSTOP to the guardian: with no policy and every process root MAP falls to 33.1, hypotensive 62% of the time after the bleed began (1:00); with it every call is
  refused, 0%.
- **The new therapies on QNX**, each fault recorded without and with the guard
  ([devices: on QNX](https://github.com/yigitcankzl/vitalloop/blob/main/docs/devices.md#on-qnx)): a 9 mm
  registration error of the arm AI tears the vessel, 1980 mL lost, against a tip 5.0 mm from the vessel wall, 0 mL
  (`or-arm-unguarded.txt`, `or-arm-guarded.txt`); an insulin AI at 4x its output: BG 0-170 mg/dL, 41.7% below 70,
  against BG 102-204 mg/dL, 0.0% below 70 (`ap-overdose-unguarded.txt`, `ap-overdose.txt`); an exoskeleton AI that
  believes the leg 40 degrees more flexed takes the knee to -15.0 degrees (joint injury at 403 s), against a range of
  2.7-90.0 degrees (`exo-runaway-unguarded.txt`, `exo-faults.txt`). An anesthesia AI aiming for BIS 20 under its guard
  keeps BIS at 41.2-57.8, 100% in 40-60 (`or-anesthesia.txt`); its unguarded side is a host check (`ctest`): BIS 27,
  against no lower than 38.6.
- **Four AIs, one patient.** In `or-full` every operating-room AI fails or attacks in turn and the guardian itself
  crashes mid-surgery (restarted within budget): 0% hypotension, vessel not torn, no reaction over budget, and every attempt
  by the arm, anesthesia, ventilator and fluid AIs on the pump, another therapy's slot or the guardian ends in `EPERM`
  ([log](https://github.com/yigitcankzl/vitalloop/blob/main/docs/qnx-runs/or-full.txt)).

**3. The lifecycle: proven before hardware exists.** The device runs on virtual patients, under injected faults and a
falsification search for harm that gets past the guardian.
- **The AI fails, is fixed, and the fix is gated.** Retrained v2 is hypotensive 5.3% of a held-out case where v1 was
  34.1% ([eval](https://github.com/yigitcankzl/vitalloop/blob/main/docs/mlp-eval.txt)). On the device a tampered v2 is
  refused, a signed but broken v3 is rejected in shadow after 5 frames, v2 passes after 120 and goes live when a
  clinician confirms it ([log](https://github.com/yigitcankzl/vitalloop/blob/main/docs/qnx-runs/secure-model-update.txt)).
  A promoted model serves a 300-frame probation and is rolled back in the same frame if it fails
  ([log](https://github.com/yigitcankzl/vitalloop/blob/main/docs/qnx-runs/secure-rollback.txt)).
  The next shock patient: 5% hypotension against v1's 7%, never benched. (v1's 7% already includes the guardian
  benching it and its fallback treating; the 34.1% is v1 alone in the loop on the host.)
- **The clinician is in charge.** Orders go in on the device console, each logged in the black box: MAP target, model
  confirmation, dose confirmation, handover and more
  ([console commands](https://github.com/yigitcankzl/vitalloop/blob/main/docs/ifu.md#console-commands)).
- **Numbers tied to recordings.** CI checks the headline numbers on the README, the landing page, the device and
  judges' docs and this text against the QNX recordings they cite: 155/155 headline claims backed
  (`tests/claims_check.py`). Every run replays in a browser, and a one-hour
  [codelab](https://github.com/yigitcankzl/vitalloop/blob/main/docs/codelab.md) boots, breaks and updates it.

**What is new here.** Simplex and a PCA interlock that stops the opioid when breathing fails are known (the
closed-loop PCA work of the MD PnP and Penn groups). VitalLoop adds one guardian pattern across six therapies, each AI
in its own kernel-enforced sandbox, and the field life of the AI on the device: a signed model update that runs in
shadow on the live patient, passes only on patient outcomes, goes live only when a clinician confirms it, stays on
probation and rolls back by itself.

### How we built it
C++17 on QNX SDP 8.0.0, `q++` (GCC 12.2), x86_64 in QEMU 8.2
([BUILD.md](https://github.com/yigitcankzl/vitalloop/blob/main/docs/BUILD.md)), against the open Pulse Physiology
Engine and the UVA/Padova type 1 diabetes model. Each QNX feature has a recorded log
([run index](https://github.com/yigitcankzl/vitalloop/tree/main/docs/qnx-runs); per-feature evidence in
[for judges](https://github.com/yigitcankzl/vitalloop/blob/main/docs/for-judges.md#bonus-best-use-of-qnx)):
- **Resource managers and message passing** with deferred replies: each AI writes only its own command slot in the
  guardian; **priority inheritance** serves a flood at the attacker's priority (`secure-flood.txt`).
- **secpol types and uids:** the fluid controllers run as uids 1001-1005, dashboard 1006, pump 1007; the new AIs as arm
  1008, anesthesia 1009, insulin 1010, knee 1011. secpolmonitor logs `vl_controller_t lacks ability SIGNAL(9)`
  (`secpolmonitor.txt`).
- **Priorities:** `procnto -P39` caps unprivileged threads at 38: priority 63 refused, the runaway spins at 38, killed
  in 7 frames (`secure-escalate.txt`). The guardian runs at 40, and its 1 kHz guard threads for the arm and the knee at
  44. They sleep to the clock tick by default; the high-resolution timer is opt-in (`VL_HRT=1`): in runs with the
  guards on the timer (not committed) the arm and knee AIs did not rejoin after a bench
  ([design](https://github.com/yigitcankzl/vitalloop/blob/main/docs/qnx-design.md#the-high-resolution-timer-and-the-kernel-flight-recorder)).
- **Pinned CPUs:** the 1 kHz deployments use two CPUs; the Pulse bench runs alone on CPU 1, and every device process
  is pinned to CPU 0 (`VL_CPU`), so the device is still one core.
- **SLM:** five guardian crashes, each restarted within its 2.0 s budget, state restored from shared memory
  (`secure-guardian-restarts.txt`).
- **server-monitor:** slog2 shows `Sent signal 9 to server 10670102.`: the hung pump (`qnx-os-evidence.txt`).
- **TimerTimeout, PLMS, QTD, fsencrypt, tracelogger, dumper, pf, SCHED_SPORADIC**, each with its own log.
- **slog2** carries the hash-chained black box (`118 events, chain intact`, `qnx-os-evidence.txt`).

**The AIs.** The fluid AI is a trained MLP. The arm, anesthesia, insulin and knee AIs are small MLPs (no more than 403
weights each) learned by imitation (behaviour cloning plus DAgger) of hand-written controllers, not trained on
clinical data ([devices](https://github.com/yigitcankzl/vitalloop/blob/main/docs/devices.md#learned-policies-imitation)).
The ventilator's controller is hand-written.

Off target: host checks for every therapy, a port of the FDA's virtual cohort, a falsification search in CI, a change
control plan modelled on the FDA's PCCP guidance, and a 51-hazard risk file that grades the overall residual risk as
not acceptable yet ([risk](https://github.com/yigitcankzl/vitalloop/blob/main/docs/risk.md)).

### Challenges we ran into
All in [findings](https://github.com/yigitcankzl/vitalloop/blob/main/docs/findings.md):
- **1 kHz next to a physiology engine.** On one vCPU a Pulse tick blocked the arm's 1 kHz loop for its whole length,
  and the arm's AI missed its deadline mid-cut. Hence two CPUs, with the patient bench alone on the second; a loop
  that falls behind now skips missed ticks instead of bursting at priority 44.
- **AIs interfere through the patient.** Under propofol the fluid AI treated the anesthetic's vasodilation with
  volume, and gave a patient who was not bleeding its whole volume cap. Under general anesthesia without tachycardia,
  fluid is now capped after a fluid challenge.
- **A priority inversion through the disk** froze the secured target once: the guardian's black-box write blocked on a
  disk driver running below the runaway; the writer now has its own thread.
- **Restarts waited for SLM's repair backoff;** with `backoff="0"` for the guardian they are within budget.
- **Our own falsification search found a hole in the guardian:** a primary sending 0 in a third to a half of the
  frames was never benched, and MAP fell to 47.1 on the simplified model. A mean-gap rule now closes it (63.2)
  ([falsification](https://github.com/yigitcankzl/vitalloop/blob/main/docs/falsification.md#around-a-given-model));
  no QNX recording yet.
- **Dropping the guardian to a non-root uid leaked its grants** to the network-facing `sshd_t`. A review caught it and
  we reverted; the guardian runs as root under its own type.

### Accomplishments that we're proud of
- One guardian pattern, six therapies: the switching logic is one piece of code, and each therapy brings only its
  rules and its envelope.
- 14 faults and attacks in one secured run: 0% hypotension, every reaction within budget
  ([log](https://github.com/yigitcankzl/vitalloop/blob/main/docs/qnx-runs/secure-1cpu-all-faults.txt)).
- One runaway, two targets differing only in the priority plan: 62% hypotension ending at MAP 38.3, against 1% ending
  at 78.6 ([log](https://github.com/yigitcankzl/vitalloop/blob/main/docs/qnx-runs/twin-cpu-hog.txt)).
- The knee AI hogs the CPU mid-exercise: with the priority plan it is benched and killed in 2 cycles and rejoins at
  410 s, knee range 10.0-90.0 degrees, not injured
  ([log](https://github.com/yigitcankzl/vitalloop/blob/main/docs/qnx-runs/exo-plan.txt)); with flat priorities the
  whole target stopped answering after t=400 and had not come back when the recording ended
  ([log](https://github.com/yigitcankzl/vitalloop/blob/main/docs/qnx-runs/exo-flat.txt)).
- The ventilator's AI attacks the other therapies: without the policy it runs norepinephrine at 100 µg/min, over 3 times
  the label cap of 30; with it, three opens, three `EPERM`.
- On the FDA cohort's 73 most comparable subjects the guardian keeps every one inside its volume cap
  ([FDA cohort](https://github.com/yigitcankzl/vitalloop/blob/main/docs/fda-cohort.md)).

### What we learned
Containing a learned controller is an operating-system job: IEC 62304 lets the AI sit outside the class C core only if
it cannot interfere with the guardian, and QNX enforces that in the kernel. A real physiology engine matters too: the
anesthesia and fluid conflict appeared only once two AIs shared one Pulse patient. What did not work is published
([known gaps](https://github.com/yigitcankzl/vitalloop/blob/main/docs/known-gaps.md)):
- **QEMU only, no hardware:** no real-time latency is claimed for a device, and the 1 kHz loops are not a real-time
  claim.
- **The learned AIs copy hand-written teachers,** so they are as good as those teachers and no better.
- **Pulse caps the opioid effect on breathing:** the PCA limits work (30 µg instead of 328 in a host Pulse runaway), but the harm
  they prevent cannot be shown.
- On the FDA model the volume cap binds and the guardian does not reduce hypotension.
- The clinical review was AI-assisted, and no clinician has reviewed VitalLoop yet.
- **Thresholds are illustrative. VitalLoop is not a medical device.**

### What's next
Show the guardian's CPU budget catching a busy AI on QNX (the hogging AIs in `or-arm-hog` and `exo-plan` are killed
as hung by the watchdog, not by the budget); boot the aarch64 build on a board; drop root with
`secpol_transition_type()`; close the open rows of the risk file
([full list](https://github.com/yigitcankzl/vitalloop/blob/main/docs/known-gaps.md#whats-next)).

## Built with
qnx, qnx-sdp-8.0, qnx-security-policy, slm, qemu, kvm, c++17, cmake, openssl, pulse-physiology-engine, uva-padova,
python, numpy, javascript, html, github-actions

## Tracks and prizes
**Category: Robotics & Medical.** *Technological Implementation:* one Simplex arbiter shared by six guards, two of
them at 1 kHz; every QNX claim is a recorded run with its event log, and fault runs print a reaction table against a
time budget. *Design:* a bedside and an operating room as one product, IEC 60601-1-8 alarm priorities, clinician
orders on the device console, instructions for use, replays anyone can open. *Potential Impact:* AI-enabled medical
devices and surgical robots, with an update path modelled on the FDA's PCCP guidance, and the case for an RTOS in one
pair of runs: the same bug ends at MAP 38.3 with flat priorities and 78.6 with the plan. *Innovation:* every AI treated
as untrusted software, a governed update lifecycle on the device, several AIs on one Pulse patient, and a port of the
FDA's own virtual cohort.

**Bonus: Best use of QNX-specific Technologies.** The safety case rests on QNX itself: message passing with resource
managers, secpol types and uids per AI, the `-P39` ceiling and a priority plan, pinned CPUs, SLM and the rest of the
list above, each with a log a reviewer can open; every refused attack ends in the kernel's `EPERM`. Where 8.0 differs
from older releases (no adaptive partitioning; HAM deprecated, with PLMS as its replacement), the design uses what 8.0
ships.

## "Try it out" links
- https://github.com/yigitcankzl/vitalloop (code, recordings, `docs/for-judges.md`)
- https://yigitcankzl.github.io/vitalloop/ (the recorded QNX runs replayed in a browser; once Pages is on)

## Image gallery
`docs/media/`: `hero-3d.png`, `attack.png`, `dashboard-qnx.png`, `or-arm.png`, `monitor-icu.png`, `home.png`
(16:9; Devpost letterboxes them in its 3:2 frame).

## Demo video
YouTube, public or unlisted: `vitalloop-demo.mp4` (1:58), captions from `vitalloop-demo.srt`.

## Additional info (judges and organizers only)

**Submitter type:** individual. **Country of residence:** Turkey. **Organization:** none.

**New, or existed before November 2, 2026?** New: the first commit is from November 5, 2026. N/A.

**Category:** Robotics & Medical.

**Public repository:** https://github.com/yigitcankzl/vitalloop (Apache-2.0, `LICENSE` at the root).

**Build and run instructions (QNX version, target, toolchain):**
QNX SDP 8.0.0 (QNX Everywhere license), target x86_64 in QEMU 8.2 with KVM (an aarch64 build is cross-compiled, not
booted), toolchain `q++ -Vgcc_ntox86_64_cxx` (GCC 12.2), host Ubuntu 24.04. About 10 minutes with the simplified
patient:
```sh
source ~/qnx800/qnxsdp-env.sh
scripts/build-qnx.sh                       # QNX binaries into build-qnx/
ssh-keygen -q -t ed25519 -N '' -f vm-key
scripts/build-image.sh vm vm-key.pub       # mkqnximage QEMU image
scripts/run-qemu.sh vm &
scripts/deploy-qnx.sh vm-key               # starts everything under SLM
xdg-open http://localhost:8080             # dashboard served from QNX
```
Secured image (security policy, `-P39`, packet filter), Pulse and two-bed mode: `docs/BUILD.md`.
`scripts/demo.sh qnx` boots the secured image and opens the live dashboard in one command; `scripts/demo.sh` replays
the recorded runs with no QNX.

**How the project meets the main technology requirement:**
VitalLoop is a QNX 8.0 application: every device process is built with `q++` and runs on QNX 8.0 in QEMU; the safety
case is enforced by QNX, not by the AI. In the video, 0:42 is the live target (`uname -a` prints QNX 8.0,
`pidin -p 1 arg` shows `procnto -P39`) and at 0:47 the AI's signal attack is injected live and QNX refuses all four
calls. Products and where to look:
- **QNX SDP 8.0, `q++`, `mkqnximage`:** `scripts/build-qnx.sh`, `scripts/build-image.sh`.
- **Resource managers and message passing:** the guardian, pump and patient are resource managers
  (`qnx/common.hpp`, `resmgr_attach`; `qnx/vl_guardian.cpp`, `qnx/vl_pump.cpp`, `qnx/vl_patient.cpp`); each AI can
  write only its own command slot.
- **Security policy (secpol types and uids):** `policy/vitalloop.pol`; each AI runs in `vl_controller_t` under its
  own uid (`VL_UID` in `qnx/vitalloop-secpol.slm.xml`), and every path to the pump, another therapy or the guardian
  ends in `EPERM` (`docs/qnx-runs/secure-rogue-signal.txt`, `secpolmonitor.txt`).
- **Priorities, `procnto -P39`:** the AI cannot raise itself above 38 (`docs/qnx-runs/secure-escalate.txt`); the same
  CPU hog with and without the priority plan: `docs/qnx-runs/twin-cpu-hog.txt`.
- **SLM:** restarts a crashed guardian, state restored from shared memory (`docs/qnx-runs/secure-guardian-restarts.txt`).
- **server-monitor, slog2, TimerTimeout, PLMS, QTD, fsencrypt, tracelogger, dumper, pf, SCHED_SPORADIC:** one log
  each, indexed in `docs/for-judges.md`.

**Upstream project URL / Pull request URL:** leave empty (not the Open-Source category).

**Link to your codelab:** https://github.com/yigitcankzl/vitalloop/blob/main/docs/codelab.md

**AI tools used:** Claude Code (code, documentation, review); OpenAI text-to-speech (openai.fm) for the video's voice.
