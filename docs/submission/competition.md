# Competition scan (2026-11-12)

The gallery is not public yet (https://qnx.devpost.com/project-gallery). Rivals come from Devpost search and GitHub; project
pages returned 403, so "video" means Devpost's `has_video` flag or a README YouTube link. Entry and track are inferred,
**not confirmed**.

## Rivals

| Entry | What it shows |
|---|---|
| **Titra** (preterm oxygen) [repo](https://github.com/Marc-Dvci/Titra) | **Strongest.** QEMU x86_64; per-cot secpol, **HAM** (`libham`), `procnto -P`, startup CPU clusters, sealed shm. A 4B LLM (llama.cpp) as a resmgr, no path to valves. 23/23 faults in budget; 89.4% vs 64.8% in target (own baby model). [YouTube 2:55](https://youtu.be/ioU4iw6M2Lk), CI, "for judges" table |
| **Tether** (AI ventilator) [repo](https://github.com/ZNLong2203/Tether) | Simplex arbiter, 250 Hz, QEMU **aarch64**; uid and `procmgr_ability` (no secpol), disconnect pulse, TimerTimeout; 29-check self-test; own lung model. Codelab upstream: [qnx/codelabs#73](https://github.com/qnx/codelabs/pull/73). Video |
| **Split Loop** (lab cassette arm) [repo](https://github.com/PravinrajV/split-loop) | secpol denial; blocking vs isolated advice A/B. [YouTube](https://www.youtube.com/watch?v=CMnwOWsutzI) |
| **Phila** (NEWS2 bedside monitor) [repo](https://github.com/ebenworks-systems/phila-bedside-monitor-qnx) | 55.9 µs median alarm under load; no actuator, no secpol |
| **VitalsGuard-RT** [repo](https://github.com/Pritahi/vitalsguard-rt) | 100 Hz alarm engine, resmgr. [YouTube](https://youtu.be/2y7aooyxrtA), codelab |
| **QNX VitalPulse RT** [repo](https://github.com/mannasync-cpu/qnx-vitalpulse-rt) | Monitor plus infusion resmgr; claims APS (gone in 8.0; unverified) and HAM. [YouTube](https://youtu.be/JaOoaa5uqzY) |
| **QNX-CortexCage** [repo](https://github.com/fokrulanthro16-eng/qnx-cortex-cage) | Simplex and TinyML, codelab, "<3.5 µs" badges |
| **NeuroGuard-RT** [Devpost](https://devpost.com/software/neuroguard-rt-qnx-8-0-surgical-ai-safety-cage) | Surgical cage, "<2 µs" claim; **no repo found** |
| **Veille** (new, French) [repo](https://github.com/BaptisteFaisy/veille) | Alarm latency over 4,800 enumerated states; QNX part a skeleton |
| Minor | [qnx-teleop](https://github.com/ToniAdreal/qnx-teleop) (early), SafeFactory, qsentry |

QNX-specific bonus threats: Titra, [Blueprint](https://devpost.com/software/blueprint-z0cune) (generated secpol), Last Second.

## Rules (https://qnx.devpost.com/rules, re-read today)

- **Stage One**, pass/fail: does the entry fit the theme and use QNX?
- **Stage Two**, "equally weighted" (25% each). Ties go to the first criterion, then the next:
  1. Technological Implementation
  2. Design ("complete, coherent product experience")
  3. Potential Impact (why QNX)
  4. Innovation & AI Creativity
- **Robotics & Medical** $4,000, runner-up $2,000. Grand $10,000; 3 × $1,000 mentions; Codelab and QNX-specific $3,500 each.
- **QNX-specific bonus**: "most creative, impactful, or sophisticated use" of message passing, resource managers, microkernel, startup/boot customization, real-time services, security policies.
- **Stacking**: one Overall, one Bonus and one Community Choice prize per entry.
- No FAQ; the forum says nothing on judging.

## Past winners

None: this is QNX's first global hackathon. At student events QNX rewarded end-to-end builds (QNXtainer, QNXFighter: https://devblog.qnx.com/qnx-at-cuhacking-6) and real use of priorities (Beats by Air: https://devblog.qnx.com/hack-the-6ix-2025-recap).

## Where VitalLoop leads

- **Validated physiology.** VitalLoop runs Pulse, an open validated engine. Rivals use their own models.
- **A governed AI lifecycle.** Signed update, shadow run, clinician confirmation, probation and rollback. Nobody else has this.
- **Depth of QNX.** secpol, `-P39`, SCHED_SPORADIC, SLM, PLMS, QTD and fsencrypt.
- **Paired evidence.** Attacks recorded with and without the policy; claims checked in CI.

## Where it is at risk

- **Nothing submitted yet.** The repo is private, there is no Devpost page and no video. Four rivals already have YouTube videos.
- **HAM.** The README says HAM "is not in the SDP packages we installed". Titra ships HAM on QNX 8.0, so a judge may read this as a mistake.
- **AI headline.** Titra runs a 4B LLM on the device. VitalLoop's MLPs have at most 403 weights and are cloned from a teacher.
- **Design.** Seven therapies risk reading as sprawl next to Titra's single story.
- **Overlap.** Tether's ventilator covers the same ground. Insulin and exo have no QNX recordings yet.

## Five actions to beat Titra

1. **Publish, video first.** Public repo with licence, Devpost draft, a sub-3-minute video built on the two-patients A/B with `EPERM` on screen.
2. **"For judges" table.** Each criterion mapped to code lines at a `v1.0.0` tag, as Titra does; claims check as a CI badge.
3. **Fix HAM.** Install the HAM package (package name unverified) and record one HAM restart, or reword to "SLM/PLMS chosen; HAM available".
4. **Record insulin and exo on QNX, or cut them.** Either way, keep the extra devices to a single "one guardian pattern" section.
5. **Lead the AI criterion with the update lifecycle.** Titra's LLM only advises, while ours doses under governance. Also send `docs/codelab.md` upstream to qnx/codelabs, as Tether did.
