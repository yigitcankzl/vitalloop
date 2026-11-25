# Competition scan (2026-11-12, refreshed)

**Sources.** Devpost software search (JSON endpoint) with each project page fetched and kept only if it links to
`qnx.devpost.com`. GitHub repository search for repos created since 2026-10-15 that mention QNX 8.0. The qnx/codelabs pull
requests. Web search for LinkedIn, X and Reddit posts, which found none. The gallery is still unpublished
(https://qnx.devpost.com/project-gallery: "The hackathon managers haven't published this gallery yet"). Devpost lists
**1,320 participants**, up from 467 on 2026-11-05. **50 Devpost projects** already link the hackathon (found by search; the real total is likely higher). Categories are
hidden until the gallery opens, so the tracks below are what each entry says about itself or what we infer from it, and
**none is confirmed**. "Commits" counts the default branch on 2026-11-12.

## Robotics & Medical rivals, strongest first

| Entry | What it does | QNX features shown | Polish | Against VitalLoop |
|---|---|---|---|---|
| **Titra**: preterm oxygen on CPAP. [Devpost](https://devpost.com/software/titra-open-oxygen-control-for-preterm-babies-on-cpap), [repo](https://github.com/Marc-Dvci/Titra), [video 2:55](https://youtu.be/ioU4iw6M2Lk) | One board runs 3 cots: SpO2 → FiO2 closed loop, a probe-off fallback and a nurse station. A 4B LLM (NVIDIA Dory, llama.cpp ported to QNX) runs as a resmgr: it ranks cots and writes handover text under a grammar, with C validating it | resmgrs `/dev/spo2/N`, `/dev/valve/N`, `/dev/llm`; MsgSend priority inheritance; 1 Hz timer pulse; **HAM** restart and heartbeat; per-cot secpol types; runmasks (controllers on CPU 0, model on CPUs 1-3); sealed shm for the weights | **Highest.** MIT, `v1.0.0` tag, a "For judges" table pinned to tag lines, CodeQL and CI, 173 C tests. 23/23 faults in budget timed from the host clock; 89.4% vs 64.8% in target on 60 held-out babies; 0 missed ticks during 10 min of LLM load. Impact cites a Lancet Global Health 2025 RCT (30.1% → 88.1%) and a licensing gap. QEMU x86_64 only. 38 commits, last push 2026-11-06 | **Weaker than us:** its physiology is a home-made baby model (ours is Pulse plus the FDA cohort); one therapy; the AI only advises; no update lifecycle; no with/without-policy A/B. **Stronger than us:** one clear user (the night-shift nurse) and one cited market gap; already public with a video; an on-device LLM headline; HAM shown |
| **Tether**: AI ventilator. [Devpost](https://devpost.com/software/tether-6n5lhp), [repo](https://github.com/ZNLong2203/Tether), [video](https://youtu.be/I0ohGt5k828) | An MLP drives a simulated ventilator; a verified Simplex arbiter (ASTM F3269 roles) checks every proposal with a lung-model lookahead; 9 injectable faults; an on/off switch for A/B | 6 processes; resmgr `/dev/tether/*`; 250 Hz timer pulse at SCHED_FIFO 60; uid with `procmgr_ability` locked and a root-only actuator (**no secpol**); **QEMU aarch64** measurements | High. Apache-2.0, 775 unit checks, on-target pass/fail checks, a 9-image Devpost gallery. Codelab upstream as [qnx/codelabs#73](https://github.com/qnx/codelabs/pull/73). 23 commits, last 2026-11-11 | **Same pattern as ours** (Simplex + kernel gate + ventilator), so judges will compare directly. We go deeper on QNX (secpol, `-P39`, SLM/PLMS, QTD) and cover more therapies. It is ahead on publishing, a codelab PR and an aarch64 run |
| **Split Loop**: lab cassette shuttle. [Devpost](https://devpost.com/software/split-loop), [repo](https://github.com/PravinrajV/split-loop), [video](https://www.youtube.com/watch?v=CMnwOWsutzI) | An advisor proposes moves; a SCHED_FIFO 40 loop never blocks on it; A/B of blocking MsgSend against isolated advice (19 missed periods against 0) | resmgrs `/dev/joint` and `/dev/advice`; an enforcing secpol denies the advisor even with mode 0666; watchdog restart | Medium-high: frozen metrics, named run IDs. 5 commits. Names CortexCage and moco as prior art | Narrower and not clinical. Its blocking-vs-isolated A/B is the same proof style as our twin runs |
| **Phila**: NEWS2 bedside monitor. [Devpost](https://devpost.com/software/phila-health-ecosystem-bedside-monitor-prototype-on-qnx-8-0), [repo](https://github.com/ebenworks-systems/phila-bedside-monitor-qnx), [video](https://youtu.be/4VBClZ0G-6Y) | 4 simulated patients scored by NEWS2; alarm path measured under two spinning threads (median 55.9 µs past deadline); a SHA-256 chained audit log | Pulses and priority inheritance; resmgr `/dev/phila/*`; slogger hash anchoring; **no actuator, no secpol** | Medium-high: latency report, several review rounds in the history, a codelab. 24 commits. Says "Robotics & Medical" on Devpost | Monitor only, no therapy. We already cover the monitor and alarms as one layer of the bed |
| **QNX VitalPulse RT**: ICU monitor and infusion. [Devpost](https://devpost.com/software/qnx-vitalpulse-rt-deterministic-icu-infusion-microkernel), [repo](https://github.com/mannasync-cpu/qnx-vitalpulse-rt), [video](https://youtu.be/JaOoaa5uqzY) | Resmgr `/dev/medical/vitalpulse` with infusion devctls; priority-inheritance demo; Next.js "codelab workbench" | resmgr, MsgSend PI; claims IEC 62304 numbers | Low-medium: 2 commits, mostly TypeScript, inflated claims ("IEC 62304 Class C (< 250 µs)") | The closest *domain* overlap (pressor, propofol, insulin) with little evidence. A judge reading both will see ours is backed by recordings |
| **VitalsGuard-RT**. [Devpost](https://devpost.com/software/vitalsguard-rt), [repo](https://github.com/Pritahi/vitalsguard-rt), [video](https://youtu.be/2y7aooyxrtA) | 100 Hz alarm engine with a QRS detector and a watchdog | resmgr `/dev/vitals`, timer pulses, PI channels, ClockCycles | Low-medium: 6 commits, 59 KB repo | Monitor only |
| **QNX-CortexCage**. [Devpost](https://devpost.com/software/qnx-cortexcage), [repo](https://github.com/fokrulanthro16-eng/qnx-cortex-cage), [video](https://youtu.be/FX6yLcSk84I) | A CBF Simplex gate as a resmgr; TinyML planner under SCHED_SPORADIC; "codelab" | resmgr, `procmgr_ability`, sporadic, watchdog; x86_64 and aarch64 ELF check | Visual (3D cockpit, Vercel) but claims like "<1.5 µs" and "<3.5 µs" are badges; 5 commits | Same idea with less depth. Gives judges a baseline that makes "Simplex + AI cage" look familiar |
| **NeuroGuard-RT**: surgical AI cage. [Devpost](https://devpost.com/software/neuroguard-rt-qnx-8-0-surgical-ai-safety-cage), [repo](https://github.com/mynameisprem-pj/neuroguard-rt) (new since the last scan), [video](https://youtu.be/IvbxKceJXPI) | A supervisor clamps a tremor-filter AI; QNX vs Linux jitter script; CODELAB.md | priorities ("250f"), IPC jitter | Low-medium: 14 commits, HTML-heavy | Overlaps our surgical arm; little evidence |
| **Veille** (French, BaptisteFaisy). [repo](https://github.com/Tradoooo/veille) | Alarm-latency bound "proved" by enumerating fault states; tracelogger check planned | message passing, PI, pulses, kernel trace (planned) | Early: 16 commits, mostly Python; targets the QNX-specific and Codelab bonuses | The same author has 8+ QNX repos, among them [Relais](https://github.com/Tradoooo/relais) (62 commits, Automotive) and [Tamis](https://github.com/Tradoooo/tamis) (secpol proofs). A prolific rival for the bonuses |
| Minor or unverified | [qsentry](https://devpost.com/software/qsentry) (293-parameter NN sensor-fault classifier, vehicle signals); [SafeFactory](https://devpost.com/software/safefactory) and [QNX SafeCross](https://devpost.com/software/qnx-safecross) (no repo; SafeCross only "simulated the QNX microkernel architecture"); [qnx-teleop](https://github.com/ToniAdreal/qnx-teleop) (4 commits); [runtime-safety-guardian](https://github.com/void-sg/runtime-safety-guardian) (empty repo); [coldchain-guardian](https://github.com/husaynocean/coldchain-guardian) and [coldchain-guard-qnx](https://github.com/DesignMaster-Solutions/coldchain-guard-qnx) (vaccine fridges) | | | No threat |

Not rivals: [PINODE-Vaso](https://github.com/Vishal442005/PINODE-Vasoactive-Titration) (vasopressor titration, Python and
PyTorch, no QNX, 1 commit); [QNX Hemodynamic Monitor](https://devpost.com/software/qnx-hemodynamic-monitor) (RPi 5,
submitted to la-ai-hackathon-2026); [moco](https://devpost.com/software/gg-6zqrfd) and
[Patient screening kiosk](https://devpost.com/software/patient-screening-kiosk) (cuHacking 7).

## Bonus-prize threats

- **Best use of QNX-specific technologies.** Titra (HAM, per-cot secpol, runmasks, sealed shm);
  [Blueprint](https://devpost.com/software/blueprint-z0cune) (one contract checked in CI and compiled into a secpol;
  validated on 25 traces and 1,071,509 events against traceprinter; two videos);
  [Last Second](https://devpost.com/software/last-second) (resmgr flight recorder, policy recorded with
  `secpolgenerate`); [PX4 on QNX](https://devpost.com/software/px4-on-qnx-open-source-autopilot-ported-to-qnx-8-0)
  (PX4 flies a mission in QNX, rate loop at priority 253, a new `/dev/px4/state` resmgr); Tamis (secpol proofs, early).
- **Best Codelab.** Three participant PRs are open on qnx/codelabs:
  [#73](https://github.com/qnx/codelabs/pull/73) (Tether, kernel gate),
  [#72](https://github.com/qnx/codelabs/pull/72) (Faultline, TimerTimeout),
  [#71](https://github.com/qnx/codelabs/pull/71) (kevscope, Perfetto). In-repo codelabs: Phila, coldkeep, CortexCage,
  NeuroGuard, VitalPulse, [qnx8-resmgr-codelab](https://github.com/DesignMaster-Solutions/qnx8-resmgr-codelab).
  VitalLoop has `docs/codelab.md`, `docs/codelab-or.md` and `docs/codelab-secpol/`, none of them upstream yet.

## Organiser signal

The only update ([2026-11-09](https://qnx.devpost.com/updates/47443-five-categories-one-os-what-to-build)) describes
Robotics & Medical as "real-time applications where timing, safety, or reliability is critical. For example, a robot
that reacts in microseconds instead of milliseconds". It points no-hardware entrants to QEMU and mentions the Raspberry
Pi 5 guide. Discussions return 404. We found no posts from participants on LinkedIn, X or Reddit.

## Rules recap (https://qnx.devpost.com/rules)

Stage One is pass/fail. In Stage Two the four criteria are equally weighted, and ties go to Technological
Implementation, then Design, Potential Impact, and Innovation & AI Creativity. Judges "may choose to judge based solely
on the text description, images, and video", so the video and the Devpost text carry the score. One Overall, one Bonus
and one Community Choice prize per entry.

## Where VitalLoop leads

- **Physiology.** Pulse, an open validated engine, and the FDA's virtual cohort for fluid controllers. Titra, Tether and
  Split Loop each use a model they wrote themselves.
- **AI governance.** Signed update, shadow run, clinician confirmation, probation and rollback (`secure-model-update`,
  `secure-rollback`). No rival has a model lifecycle; Tether can only hot-swap a model.
- **Paired A/B on QNX.** The same attack with the policy and AI uids and without both (62% vs 0% hypotension), and flat priorities against
  the plan (62% vs 1%). Tether has an on/off switch but records no secpol A/B.
- **QNX breadth.** secpol types per AI, `procnto -P39`, SCHED_SPORADIC, SLM and PLMS, QTD-signed binaries, fsencrypt,
  pinned CPUs. 163/163 claims are checked in CI against the recordings they cite (13 Nov).
- **Coverage.** 75 run logs in `docs/qnx-runs/` (62 with frames the web pages replay), now including the OR (`or-anesthesia`, `or-arm-*`, `or-full`), the
  insulin pump (`ap-*`) and the exoskeleton (`exo-*`).

## Where it is at risk

- **Not public.** STATUS.md lists the repo as private, with no Devpost page and no YouTube video. At least 8
  medical-domain rivals already have a public repo and a video.
- ~~**Stale docs contradict the recordings.**~~ Resolved 13 Nov: the README and `docs/for-judges.md` no longer say
  "pending"; they quote the re-recorded `or-*`, `ap-*` and `exo-*` runs (05bbd57), and `tests/claims_check.py` checks
  those numbers. The submission drafts in `docs/submission/` quote the same runs.
- **Design and focus.** Six therapies plus PCA, against Titra's single user and single story. "Complete, coherent
  product" favours the single story unless one hero scene leads.
- **The impact case is not quantified the way Titra's is.** Titra opens with an RCT effect size, WHO mortality figures
  and a licensing gap. Our README opens with the attack demo.
- **AI headline.** Titra has a 4B LLM with per-token deadline scheduling on QNX. Our AIs are small MLPs (at most 403
  weights), cloned from teachers.
- **Platform.** x86_64 QEMU only. aarch64 "cross-builds (not booted yet)", while Tether measured on QEMU aarch64. The
  guardian's CPU budget on QNX is still open (`known-gaps.md`, `secure-spin-busy`).

## Top 5 changes to beat Titra and Tether

The four criteria are weighted equally, and Technological Implementation breaks ties.

1. **Publish, video first (all four criteria; also Stage One).** Make the repo public with the licence visible in the
   About section, tag `v1.0.0`, and write the Devpost text. Ship a video under 3 minutes that opens on the two-patients
   A/B (the `EPERM` lines and the MAP traces) and then shows the update gate (a tampered update is refused, a broken one
   is benched in shadow, a clinician confirms). Judges may score from the video and text alone, and Titra's video already
   sets the bar.
2. **One hero scene, then "the same guardian everywhere" (Design and Impact).** Lead with hemorrhage resuscitation (the
   fluid and pressor therapy on Pulse) for one named user, as Titra does with its night-shift nurse. Give cited numbers
   for the problem: hemorrhage deaths, the closed-loop resuscitation literature, the FDA virtual-cohort guidance. Move
   the other five therapies into a single "one pattern, six devices" section with one row each. (The stale "pending"
   entries in the README and `for-judges.md` are fixed, 13 Nov.)
3. **Close the two technical gaps a QNX engineer will probe (Technological Implementation, the tie-breaker).** (a) Boot
   on QEMU aarch64 at least, ideally a Raspberry Pi 5, and record one secure fault run there. (b) Fix or re-record the
   guardian CPU-budget case (`secure-spin-busy`). Time the fault reactions from outside the guest, as Titra does, so that
   "in budget" does not rest on the guest clock.
4. **Make the AI criterion about the governed lifecycle (Innovation & AI Creativity).** Do not chase an LLM. Frame the
   signed, shadow, confirm, probation and rollback chain plus the falsification search as an on-device FDA PCCP
   (`docs/pccp.md`). Titra's LLM only writes advice text; ours doses, and QNX gates every model change. Put that contrast
   in one line of the Devpost text and one shot in the video.
5. **Go for the bonuses with what exists (QNX-specific and Codelab).** Open a PR to qnx/codelabs from
   `docs/codelab-secpol/` (a secpol with/without A/B is a different topic from Tether's uid gate in #73). Add a "For
   judges" table pinned to `v1.0.0` line links (Titra's format) with a "QNX feature → code → recording" row each for
   secpol, `-P39`, sporadic, SLM/PLMS, QTD and fsencrypt, which is broader than Titra's list.
