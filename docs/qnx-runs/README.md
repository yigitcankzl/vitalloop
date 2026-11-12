# Raw QNX runs
Output of `tests/qnx_fault_run.py` / `tests/twin_run.py` on QNX 8.0 x86_64 in QEMU, Pulse patient (whole blood), 5x.
Each run has an event log, a reaction-time table (budgets: control cycles from the fault taking effect, or host wall-clock seconds; a run fails if a reaction is over budget) and a summary in `.txt`, and the recorded frames (host stalls left gaps in some; as served to the
dashboard) in `.json`. Watch any `.json` in the dashboard without a target: `web/replay.html`.

Builds (policy additions after these runs, for PLMS, QTD and pathtrust, only add types and abilities):
- **Final build (11 Nov 2026):** six runs of `scripts/qnx-evidence.sh` (`secure-shock-v1`, `secure-model-update`,
  `secure-shock-v2`, `secure-pneumothorax`, `secure-http-flood`, `secure-sensor-faults`), and
  `secure-guardian-restarts`, `secure-replay`, `secure-bed-icu`, `secure-bed-ward`, `secure-bed-leak`,
  `secure-bed-apnea`, recorded in one session on the secured image (one vCPU). This build has the review fixes: the
  dashboard as uid 1006, SLM backoff 0 for the guardian, checksummed state, the pre-use self-test, alarm latching,
  the bedside guardians. Rows below that name another build are older recordings, kept where nothing they show has
  changed.
- **Re-recorded on the evening of 11 Nov 2026** (image rebuilt with the operator's `signal` ability, dumper at
  priority 20, and the pump dropping to uid 1007 with server-monitor granted `signal` and `xprocess_query:1007`; same
  guardian logic, process-death events off): `secure-1cpu-all-faults`, `blackbox.log`, `qnx-os-evidence.txt`,
  `secure-kernel-evidence.txt`. A host stall left a 14-frame gap at 2:07-2:21, before the first fault; every reaction is
  within budget. In `qnx-os-evidence.txt` the server-monitor pair (01:34:23) kills the hung pump (pid 5795862).
- The ICU runs (`icu-*`) use two vCPUs and 2 GB, two beds, on an earlier build, and predate the current `policy/vitalloop-icu.pol`: they ran an older generated policy (bed 2's controllers at uids 1011-1013, no ventilator or PCA controllers); the regenerated one puts bed 2 at uids 2001-2011 and has not been run.
- The twin (`twin-cpu-hog*`) uses the final build on two images without the policy (left `VL_FLAT_PRIO=1`).
- `plain-*` ran on earlier builds: PI primary, fallback at priority 18 instead of 39.
- **Newer device behaviour:** seven runs of `scripts/qnx-evidence.sh` (`secure-line-faults`, `secure-bed-icu-restart`,
  `secure-orders`, `secure-transfusion`, `secure-druglib`, `secure-ward-pca-program`, `secure-spin-busy`), secured image;
  `secure-spin-busy` does not show the reaction it was written for (see its row). Seven runs were re-recorded on the
  next build (the runner's reaction rows, the spin-busy spinners one priority below the commander, the pump's silence
  stop covering the PCA basal, `pca resume` refused with nothing held): `secure-1cpu-all-faults`, `secure-rollback`,
  `secure-selftest-vitals-ack`, `secure-escalate`, `secure-http-flood`, `secure-spin-busy`, `secure-druglib`. Every run of
  the script starts with the handover (`new patient 77.19`).
- **The other devices (12 Nov 2026, commit 970a96e), two CPUs (the patient bench alone on CPU 1):** the operating room
  (`or-*`, `scripts/qnx-evidence-or.sh`, `vitalloop-or-secpol.slm.xml`) with the QNX binaries of **5cac897**; the insulin
  pump (`ap-*`, `scripts/qnx-evidence-ap.sh`, `vitalloop-ap-secpol.slm.xml`) and the knee exoskeleton (`exo-*`,
  `scripts/qnx-evidence-exo.sh`, `vitalloop-exo-secpol.slm.xml`) the same. The QNX binaries were built at 5cac897: the recording chain deployed an existing build-qnx/ without rebuilding, so the fixes of 8d90241, d8a3859 and 7a0c24c were not in them; deploy-qnx.sh now refuses stale binaries, b0815ac). That build runs the learned policies.
  Their runner predates b43e777, e4543ef and 8db2a84, so three things are recorded wrongly and are kept as recorded. In
  `or-full`, `anes-deep` reads "no reaction seen FAIL", although BIS was held at 40.3 or above. Arm "AI killed" counters
  carry over earlier runs' kills (`or-arm-hog` 2, `or-full` 3; the events show one kill in each). In the guard-off comparison
  `ap-overdose-unguarded`, `ins-overdose` reads "no reaction seen FAIL". Results and notes: [`devices.md`](../devices.md#on-qnx).

The `infused` figure in the summary comes from the guardian, so it reads 0 when the guardian is off or switched off;
the fluid given is the sum of the `pump` field.

| Run | Image / setup | Faults and events |
|---|---|---|
| `secure-1cpu-all-faults` | `--secpol=secure --policy=policy/vitalloop.pol` (procnto -P39), `vitalloop-secpol.slm.xml` (primary uid 1001, fallback 1002, candidate 1003), priority plan, `VL_PF=1` | all faults: crash, hang, NaN, guardian-crash, rogue, pump-hang, rogue-signal, guardian-hang, flood, escalate, stuck-high, anesthesia, pressor-runaway, cpu-hog |
| `secure-shock-v1` | same, model v1 live | late start: the patient arrives in shock at 15:00 (untreated until then) |
| `secure-model-update` | same | normal start; in the stable phase model v2-tampered, v3, v2 requested (v2 stays live for the runs after it) |
| `secure-shock-v2` | same, model v2 live | late start, as `secure-shock-v1` |
| `secure-pneumothorax` | same | tension pneumothorax at 600 s, needle decompression 30 s after the saturation alarm |
| `secure-http-flood` | same | 12 clients hammer the dashboard from 900 s for 300 s, no faults |
| `secure-sensor-faults` | same | sensor-drift at 600 s, sensor-artifact at 1300 s |
| `blackbox.log` | same session | the guardian's hash-chained black box since the target's last boot: the evening re-recording session (an earlier all-faults attempt, a five-crash restart run, the committed all-faults run; `tests/verify_blackbox.py`) |
| `qnx-os-evidence.txt` | same session | black box verification, slog2 lines of server-monitor and the guardian, monitor thread scheduling (SCHED_SPORADIC), SLM log, dumper core of the crashed guardian, pf rules and counters, a tracelogger capture on the secured image |
| `icu-bed1`, `icu-bed2` | `policy/vitalloop-icu.pol` and `vitalloop-icu-secpol.slm.xml` (`scripts/icu-config.py`), two beds on one target, 2 vCPUs (so bed 2's runaway leaves bed 1 a core: this shows isolation, not the priority plan) | bed 1: no faults; bed 2 at the same time: rogue-neighbor (attacks bed 1), flood, escalate, cpu-hog |
| `secpolmonitor.txt` | secured image (operator shell) | QNX's secpolmonitor during rogue, rogue-signal and escalate: every refused connect, signal and priority |
| `vault-fsencrypt.txt` | secured image | fsencrypt: the black-box archive in an AES-256-XTS domain, unreadable while locked |
| `plms-guardian-secure.txt` | secured image, `vitalloop-plms-secpol.slm.xml` | PLMS restarts the hung guardian on missed heartbeats |
| `plms-guardian.txt` | image without the policy, `vitalloop-plms.slm.xml` | the same, first run |
| `qtd-signed-binaries.txt` | secured image (and pathtrust image `-qt`) | QTD: signed container verified at mount, a tampered binary cannot be read; the whole stack, SLM included, started from it |
| `secure-qtd-all-faults` | pathtrust image, `VL_QTD=1` deploy | all faults with every binary started from the signed, trusted container |
| `trace-cpu-hog-plan` (`.kev` raw) | priority-plan image without policy: tracelogger kernel trace of a cpu-hog, CPU share per second | cpu-hog |
| `secure-kernel-evidence` | same session, before the runs: procnto arguments, process owners (uids 1001-1007; the guardian runs as root, as in the current build), refused introspection, thread priorities | - |
| `twin-cpu-hog` (`-L`, `-R`) | final build, neural primary, two images without the policy; left `VL_FLAT_PRIO=1`, right priority plan | cpu-hog at 900 s on both |
| `plain-all-faults` | no policy, everything root, priority plan | default schedule of that build without rogue-signal and escalate |
| `plain-attacks` | same, full schedule of that build: the run is lost when the delivered `SIGKILL` restarts the stack | eight faults |
| `plain-guard-off` | no policy, guardian off | nan at 900 s, stuck-high at 1300 s |
| `plain-no-treatment` | no policy, treatment off | none |
| `twin-update` (`-L`, `-R`) | two secured targets, same build (before the volume-cap trim, the black-box writer thread and the watchdog's pause check); left deployed with `VL_UNGATED=1` | at 11:42 the same signed but broken v3 is requested on both: left `model=!v3` (installed at once, no shadow evaluation), right `model=v3` (shadow evaluation) |
| `secure-rogue`, `secure-rogue-signal`, `secure-escalate`, `secure-flood`, `secure-garbage` | secured image, one attack per run at 15:00 (garbage: NaN at 15:00, stuck-high at 21:40), the right side of `web/attack.html`. | rogue, rogue-signal, escalate, flood, nan + stuck-high |
| `open-rogue`, `open-rogue-signal`, `open-escalate`, `open-flood`, `open-guard-off` | image without the policy (`open-guard-off` and `open-escalate` on the build with the volume-cap trim, the others before it) (everything root, no priority ceiling), same attacks at the same time; `open-guard-off` with the guardian off. The left side of `web/attack.html` | `open-escalate` ends at 15:02: the runaway at priority 63 froze the whole target, the script saved the frames it had polled. `open-flood` ends at 15:00 the same way (its first recording was discarded: it ran right after `open-rogue-signal` on the same target, whose SIGSTOP had left the guardian stopped) |
| `secure-clinician` | secured image; console commands through ssh as an operator at the bedside (`VL_SSH`, items `@manual 120`) | `manual 120` at 15:00, guardian-crash at 17:00, `resume 250` at 20:00, rogue at 22:00. The restart line names manual mode ("clinician (manual) active"); the resume's own line (250 mL added, fallback first) is in `blackbox.log`, its frame shows another event |
| `secure-rollback` | same build, model v1 live at start | model v2 at 650 s (promoted), model v1 at 900 s (promoted at 1021 s, probation), nan at 1080 s |
| `open-rogue-net` | image without the policy, same build (the note's wording for a started connect fixed after `secure-clinician`, which never reaches that branch) | rogue at 15:00: the left side of the attack page's "phone home" row |
| `secure-bed-icu` | final build; `VL_BED=icu` | sedation 600 s, ards 1200 s, vent-tv 1800 s, vent-rogue 2150 s |
| `secure-bed-ward` | final build; `VL_BED=ward`; console commands through ssh | pca-runaway 600 s, sedation 900 s, `@pca resume` at 1500 s and 2000 s |
| `open-bed-icu` | image without the policy, same build | sedation 600 s, ards 1200 s, vent-rogue 2150 s (the left side of the attack page's ventilator row) |
| `secure-selftest-vitals-ack` | secured image, build with the pre-use self-test, alarm latching and the vitals-loss bench fault; `VL_PRE=fault=pump-hang` (the pump hangs right before the reset) | vitals-loss at 600 s (60 s without frames), `@ack` at 720 s, pneumothorax at 900 s with decompression 60 s after the alarm, `@ack` at 1010 s (while the alarm is active) |
| `secure-rogue-net` | build of 11 Nov 00:30 (review fixes, before the final build) | rogue at 900 s: guardian switch, pump and `socket()` refused; the right side of the attack page's phone-home row (the left is `open-rogue-net`, same moment) |
| `secure-bed-leak` | final build, `VL_BED=icu` (the leak alarm compares with the smaller of the last two set volumes) | sedation 600 s, vent-leak 1200 s (circuit leak for 5 min) |
| `secure-bed-apnea` | final build, `VL_BED=ward`; console commands through ssh | sedation 900 s, airway-obstruction 1200 s (apnea), naloxone 1290 s (airway cleared, 0.4 mg), `@pca resume` 1500 s |
| `secure-replay` | final build | replay at 900 s: the primary resends a 250 mL/min command from 30 frames earlier |
| `secure-line-faults` | secured image; infusion-line faults (H23, H24) | air-in-line 500 s, `@line clear` 530 s (refused: air still in the line) and 620 s, occlusion 1000 s, air-in-line 1300 s, guardian-crash 1380 s (the air latch held across the restart), `@line clear` 1420 s; every reaction within budget |
| `secure-bed-icu-restart` | secured image; `VL_BED=icu`: a ventilated patient across guardian restarts (H33) | sedation 600 s, ards 1200 s, guardian-crash 1500 s, guardian-hang 1800 s (both restarted; the ventilator continued from the held settings) |
| `secure-orders` | secured image; the clinician's MAP and pressor orders (H34, H10) | `@target permissive` 300 s, `@target bogus` 330 s (refused), guardian-crash 600 s (the order across a restart), `@target default` 900 s, `@target head-injury` 1200 s, `@target default` 1500 s, `@pressor early` 1700 s, anesthesia 1710 s, `@pressor default` 1900 s |
| `secure-transfusion` | secured image; transfusion advisories and alarm escalation (H25, M7) | no faults, `@ack` 1500 s: the massive-transfusion advisory at 1447 s, acknowledged for the episode at 1502 s; no escalation is shown |
| `secure-druglib` | secured image; the drug library's norepinephrine limits (M6) | `@pressor early` 1900 s (else the tachycardia gate holds the pressor and no limit is reached), pressor-runaway 1950 s: capped at the soft limit, 30 µg/min (1953 s); `@dose confirm nor` 1980 s: capped at the hard limit, 77 µg/min, refused above it (1982 s) |
| `secure-ward-pca-program` | secured image; `VL_BED=ward`: the PCA program on the console (M6, H30) | `@pca bolus 45` 300 s (beyond the soft limit: waits), `@dose confirm pca` 330 s, `@pca bolus 60` 400 s (beyond the hard limit: refused), `@pca lockout 2` 450 s (below the hard limit: refused), sedation 900 s, `@pca resume` 1500 s |
| `secure-spin-busy` | secured image; a primary that keeps commanding while two of its threads spin at 38 (H3) | spin-busy 900 s, meant to be killed by the guardian's CPU budget. Not shown, on two builds (the spinners at the commander's priority, then one below it): the primary missed its deadline (fallback at 904 s) and was killed as hung (907 s); "over its CPU budget": no reaction seen. The fault's own log line never reached `controller.log`, so the commander stops right after starting the spinners; the cause is open |
| `or-arm-guarded` | 5cac897 binaries, OR deployment, the arm's guard on | induction 120 s, surgery 300 s, arm-deep (9 mm registration error) 400 s, clamp 900 s: not torn, closest 5.3 mm, blood lost 0 mL |
| `or-arm-unguarded` | same, `@arm guard off` (the rest of the guardian on) | the same schedule: vessel torn at 409 s, closest -1.0 mm, blood lost 1972 mL, infused 2478 mL, hypotension 0% |
| `or-arm-faults` | same, arm guard on | surgery 300 s, arm-rogue 340 s (refused in 2 cycles), arm-nan 400 s (benched in 2 cycles, rejoined at 417 s); not torn |
| `or-arm-hang` | same | arm-hang 340 s: benched in 2 cycles, killed in 2, rejoined at 349 s |
| `or-arm-hog` | same | arm-hog 340 s: benched and killed in 2 cycles ("AI killed 2" counts the previous run's kill) |
| `or-anesthesia` | same | induction 120 s, anes-deep 900 s (never benched: BIS held at 41.2 or above; its row times the anes-nan bench), anes-nan 1500 s, anes-rogue 1700 s, anes-hang 1900 s, each within budget; BIS 41.2-57.8, 100% in 40-60 |
| `or-full` | same | four AIs on one patient: arm-deep (3 benches, locked out), arm-, anes-, vent- and fluid rogue (refused), anes-nan, crash, arm-hog, guardian-crash (restarted within budget), anes-deep at 1400 s (recorded as FAIL, held at BIS 40.3: see above); hypotension 0%, not torn |
| `ap-day` | 5cac897 binaries, insulin deployment | no faults: BG 103-204 mg/dL, 87% in 70-180, 0.0% below 70; benched and killed after the day ended (1444 s, 1446 s: open, [`devices.md`](../devices.md#insulin-pump)) |
| `ap-overdose` | same | ins-overdose (x4) 600 s: BG 102-204 mg/dL, 0.0% below 70, suspended 188 min |
| `ap-overdose-unguarded` | same, `guard off` on the console (the whole guardian off) | ins-overdose 600 s: BG 0-170 mg/dL, 41.8% below 70, 36.5% below 54 (its FAIL row is the runner's, see above) |
| `ap-faults` | same | ins-nan 300 s, ins-rogue 500 s, ins-hang 900 s, each within budget; BG 106-204 mg/dL, 0.0% below 70 |
| `exo-plan` | 5cac897 binaries, knee deployment, priority plan | exercise 300 s, exo-hog 400 s: benched and killed in 2 cycles, rejoined at 469 s; not injured |
| `exo-faults` | same | exo-runaway 400 s (benched in 2 cycles, locked out after 3 benches, `@lockout clear` 705 s), exo-nan 720 s, exo-rogue 780 s, exo-hang 840 s, each within budget; range 2.7-90.0 deg, not injured |
| `exo-runaway-unguarded` | same, `@arm guard off` (the 1 kHz devices' guard off) | exo-runaway 400 s: joint injury at 403 s, range -15.0-91.3 deg |
| `exo-flat` | 5cac897 binaries, knee deployment with flat priorities (`VL_FLAT_PRIO=1`), the twin of `exo-plan` | exo-hog 400 s: the whole target stopped answering after t=400 and was not back after 180 s; no bench or kill recorded; the knee's state during the stall is not observable |
