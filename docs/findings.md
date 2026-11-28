# What our own tests found
- **A falsification search of the guardian** ([`tests/falsify.cpp`](../tests/falsify.cpp), [`docs/falsification.md`](falsification.md)) tries thousands of misbehaving controllers for the ones that pass the guardian yet harm the patient most. Without the guardian the worst drop MAP to 41-53 on Pulse or push 9 L; with it MAP stayed at 60.9 or above on the simplified model (63.7 on Pulse) and fluid never passed 4 L. It found that the last frame before the volume cap could overshoot it by a few millilitres; fixed, and the search now runs in CI. It also shows a gap we did not close: a controller can keep MAP just under 65 for longer than the fallback would. A candidate rule closes most of it on the simplified model but is not enabled yet (it would change the recorded QNX runs).
- **A priority inversion through the disk.** Once, the escalate attack froze the whole secured target. The black box stopped at the line before the fault: the guardian (priority 40) appended to it from its judge loop, and a write that has to wait for the disk driver, whose threads run below the runaway at 38, blocked the guardian, so nothing killed the runaway. The black box is now written by its own thread. Supporting evidence: secpolmonitor shows the policy denying the disk driver inheritance to priority 40 (`devb-eide … lacks ability PRIORITY(40)`, [log](qnx-runs/secpolmonitor.txt)). The fix was verified by repeated escalate runs and the full suite, but because the freeze was intermittent the explanation rests on that evidence, not on a reproduction.
- **Host stalls are not hangs.** On a swapping host QEMU pauses for seconds, and the guardian's own watchdog took the pause for a stuck judge loop and restarted a healthy guardian. That fix, ignoring pauses in which the watchdog's own sleep overran by 1 s, was not enough: a target throttled in sub-second slices never trips it, yet a frame took the judge loop over 1.5 s, and the guardian was aborted every 3-4 s (each restart adding load; seen in the first insulin-pump recordings, on a loaded host). The watchdog now runs one priority below the judge loop, so a starved loop holds it back too, and the time it woke late is not counted (`vl::StallWatch` in [`core/simplex.hpp`](../core/simplex.hpp), checked in `core_checks`). A real deadlock still aborts within 1.75 s on an idle CPU, at most 10 s under load.
- **Restarts waited for SLM's backoff.** Guardian restarts came in two steps, a fixed backoff apart. The step was
  SLM's repair `backoff="1"`: with `backoff="0"` for the guardian each of the five crashes is restarted within its
  budget ([run](qnx-runs/secure-guardian-restarts.txt)).
- **A checksum that refused good state.** Adding a checksum to the guardian's persisted state, we copied the struct
  member-wise into shared memory; padding bytes differed, the checksum failed and two of five restarts started from
  zero (the volume total lost). Found by the restart run; now written byte-exact with `memcpy`.
- **An interlock on the wrong bed.** The PCA interlock ran for every patient, so a pneumothorax with no PCA held an
  "opioid". Found in a QNX run; it now runs only on the bedside beds.
- **Review findings fixed** (an external clinical and QNX review of the code): the clinician's manual rate was still
  capped at 4 L (now unimpeded, with an alarm); the network-facing dashboard ran as root (now drops to uid 1006); a
  dashboard request could inherit priority 49 through the history lock (now copy-on-write); the model file was read in
  the judge loop under its lock (now in a worker thread); one ventilator alarm could hide another (now a set); stopping
  a ventilated patient's sedation on hypotension (now an alert); a single noisy sample could latch the PCA interlock
  (now 15 s persistence, apnea at once).
- **A contaminated recording.** The first unprotected flood recording ran right after the signal attack on the same VM, with the guardian still stopped from it, and seemed to show the flood killing the patient. It was discarded and re-recorded on a fresh stack: the target stops answering, so the outcome is not observable.
- **A crash dump that held the restart.** After an image rebuild, guardian restarts in the all-faults run went over
  their budget. SLM logged the death at once but started the new guardian late. The image template starts `dumper` at priority 10, below the Pulse patient's compute
  thread (12), and a crashed process is not gone until its 11 MB core is written: on a busy CPU the dump, and with it
  the restart, waited. With dumper stopped, five of five crashes were back within budget. The image now runs dumper at
  priority 20 (`scripts/build-image.sh`, a `post_start` line), above the controllers but below the device processes (pump 45, guardian 40, patient bench 50). The operator's root
  shell may not start dumper itself (`EPERM`), so the fix is in the image.
- **A pump without root that nobody could restart.** Dropping the pump to its own uid (1007) after it attaches
  `/dev/pump0`, as the controllers and the dashboard do, first broke the hang supervision: after a `pump-hang` fault
  `server-monitor` never reported the hung server or sent its signal 9, so the pump stayed hung and every bench command
  waiting on it timed out. server-monitor finds a server by name and signals it, and a root type may not look into or
  signal a process of another uid without `xprocess_query` and `signal` (the same reason the root shell cannot see the
  uid-1006 dashboard). With both granted to `vl_srvmon_t`, the hung uid-1007 pump is killed and restarted again.
- **server-monitor cannot see a deadlocked guardian.** We added the guardian to server-monitor's list
  (`vl-guardian SIGKILL`, 100 ms) to catch a hang faster than the guardian's own 1.5 s watchdog. In an all-faults run
  it never fired for the guardian: in the `guardian-hang` deadlock every handler waits for the judge loop's lock, but
  the resource-manager layer still answers a client's unblock pulse, so no unblock times out. The watchdog stays the
  hang detector; server-monitor keeps watching the pump, whose hang does block the unblock path.
- **A guardian without root that could not tell who was talking to it.** Dropping the guardian to uid 1008 after its
  setup first left closed loop off for a whole run: the pre-use self-test never saw the primary, because a non-root
  server may not look up a client of another uid (here the controllers, which open their slot as root before they drop)
  without `xprocess_query` for that uid. With `xprocess_query:0,1001-1008` in a `nonroot` block for `vl_guardian_t` it
  worked. Our first tests of this also ran on a host loaded by Pulse simulations, where QEMU stalls produced timeouts
  that looked like policy failures; the change was judged only on a quiet host.
- **The guardian's drop leaked its non-root grants into sshd, so it was reverted.** `secpolcompile` accepts a
  non-root ability on `vl_guardian_t` only if every type whose non-root process can reach `vl_guardian_t` holds it too
  (the superset rule of `settypeid`). The operator type `user_root_t` holds `setuid:0` as a non-root process (it can
  become root again and then switch types), and `sshd_t`, the network-facing ssh daemon, holds `settypeid:user_root_t`
  as a non-root process. So the compiler demanded the guardian's whole `nonroot` block in both:
  `error: type 'sshd_t' cannot be granted ability 'settypeid:user_root_t' as it would gain abilities: priority, signal,
  xprocess_query, channel_connect, plms/comp_heartbeat` (non-root). With them, a non-root `sshd_t` process could connect
  to the pump, send signal 9 to the guardian (no longer root) and run at priority 40. A review caught it. We reverted:
  the guardian runs as root under its own type again, with no `nonroot` block. The compiled policy is byte-identical to
  the one before the drop. The `nonroot` blocks we had also added to `vl_slm_t` and `vl_plms_t` were never required:
  those types hold nothing as non-root, and the compiler accepts the guardian's block without them. The pump keeps
  uid 1007: `setuid:1007` and server-monitor's `signal` and `xprocess_query:1007` are root-only grants, which the check
  does not cover (a root-only `mem_phys` added to `vl_guardian_t` compiles without any other type holding it). What a
  non-root guardian would take, none of it run on the target yet:
  - a launcher outside sshd and the operator: a type that alone may switch into `vl_guardian_t` and holds nothing
    else, with `vl_guardian_t` taken out of `user_root_t`'s `settypeid` (the operator then cannot start or measure it
    with `on -T vl_guardian_t`);
  - `derive_type` and `secpol_transition_type()`: the guardian starts in a root setup type and moves itself into a
    derived run type that only it can reach;
  - or `setuid:0` taken out of `user_root_t`'s non-root part. The compiler then accepts the guardian's `nonroot` block
    with no change to `sshd_t` or `user_root_t` (checked with `secpolcompile`), but we do not know yet what on the
    target needs a non-root operator process to become root again.
- **setgroups() belongs to the setgid ability.** Clearing the supplementary groups before dropping root
  (`setgroups(0, NULL)`, then setgid/setuid) made every device process refuse to start on the secured image: the secpol
  `setgid` ability, which also governs `setgroups()`, allows only each process's own gid. Granting gid 0 to clear root's
  groups would widen the policy, so the call is best effort and logged ("supplementary groups kept"); setgid and setuid
  stay fail-closed.
- **A primary that is never silent was never killed.** A security review found that the watchdog acts only on a silent
  primary: a primary whose extra threads spin at 38 (the most `procnto -P39` gives it) while its main thread keeps
  sending valid commands is never benched or killed, and starves everything below 38 (sshd, the console, io-sock, the
  disk driver, slogger). The guardian now reads the primary's process CPU clock every frame and kills it above half a
  CPU over a trailing 2 s window. Reading another uid's CPU clock needs `xprocess_query` for that uid; granted to
  `vl_guardian_t` as a root-only ability (`xprocess_query:1001-1005`), it compiles with no change to the types that may
  switch into the guardian. On the target the `spin-busy` primary has so far stopped commanding once its spinners started and was killed as
  hung within 6 frames, so the CPU-budget kill itself is not yet shown on QNX.
- **The bench channel was open to the network and to any web page.** The same review found that `POST /cmd` (fault
  injection, resets, speed 200, model hot updates) answered anyone who could reach port 8080, and, with
  `Access-Control-Allow-Origin: *` and a simple POST, any page open in the clinician's browser. It now needs a bench
  token made at deploy, sends no CORS header, refuses model updates (console only) and clamps speed to 20x; pf passes the
  dashboard only from the QEMU host. The dashboard history was also copied whole on every frame while a reader held it,
  by the monitor's priority-49 frame reader: it is now appended to immutable chunks.
- **A late alarm in a tension pneumothorax.** Making the low-response alarm count the fluid given since MAP fell (so
  that an ordinary resuscitation, where MAP rises, raises none) delayed it in obstructive shock: on QNX the pneumothorax
  alarm came 130 s after onset, the bench decompresses 30 s after the alarm, and the patient died first. A third branch
  (30 s below the floor at the pump limit with MAP falling by 3 mmHg or more) brings it back to about 85 s; replayed over
  the recorded MAP and pump series it fires in no shock late start (`docs/pneumothorax-eval.txt`).
- **The simulated patient starved the device on a slow host.** The Pulse bench runs at priority 50, above every device
  process. When the host slowed (other jobs, swap), a tick cost more than its period, the bench ran back to back and on
  one vCPU the guardian, the pump, ssh and the dashboard stalled for 100+ frames. The bench now leaves the device at least
  half a period after every tick: the simulation slows down instead of the device stopping, and each run's log records
  its own validity (missing frames, freezes, effective speed, host load).
- **A silent guardian left the ward PCA running.** The pump's silence stop only looked at the fluid and pressor rates.
  On the ward bed the guardian holds both at 0 while the PCA basal runs, so a dead guardian left the opioid basal and an
  unheld sedative flowing, against the pump's own fail-safe rule. The stop now fires on anything still flowing (fluid,
  pressor, PCA basal, a sedative for a patient breathing alone). Found by a documentation-against-code audit; it is not
  covered by a recorded run.
- **`pca resume <reason>` with nothing held switched the interlock off in advance.** The override set itself even when
  no hold was active, so a clinician typing it early disabled the SpO2 and MAP findings before they could trigger. A
  resume with nothing held is now refused (host check in `tests/core_checks.cpp`).
- **The fault matrix's assertions never ran in CI.** `ctest` builds Release, which defines `NDEBUG`, and
  `tests/fault_matrix.cpp` (unlike `core_checks` and `alarm_checks`) did not undefine it, so its 24 safety assertions
  were compiled out and the test passed on its printout alone. Found while adding the surgical arm's checks, which had
  the same gap. Both now undefine `NDEBUG`; the 24 assertions pass and the output is unchanged.
- **The operating room on QNX: five findings from the first recordings.**
  - **Note suppression across runs.** The arm AI's rogue attempts were all refused (`EPERM`, in its log), but the
    guard did not report them. It suppressed a note equal to the last one it had seen, and that was the same attack's
    report from the previous run. Reports are now news again after a reset.
  - **Missed one-shot notes.** The 1 kHz guard could also miss a note carried by a single command, so a note now
    stays in the slot until the guard has read it.
  - **No watchdog for the anesthesia and insulin AIs.** A hung anesthesia AI stayed hung into the next run, so its
    later faults had no effect. Both are now killed after 5 silent frames (SLM restarts them), like the fluid primary.
  - **The anesthesia fallback let the patient lighten.** After a guardian restart its rate was capped at "the AI's
    last accepted rate + 20 %", which was small, and the patient went to BIS 87. The cap no longer applies while BIS
    > 60.
  - **The fluid AI treated the anesthetic's vasodilation with volume.** Propofol held MAP at 65-67, below the fluid
    AI's target of 74, and it gave a patient who was not bleeding its whole 4 L cap. Under general anesthesia without
    tachycardia, fluid is now capped at 10 mL/min after a 1 L challenge, and the pressor may start before the
    fluid-first gate. A bleed brings tachycardia, which lifts the rule.
- **The 1 kHz loops and the patient bench.** On one vCPU a Pulse tick (priority 50, tens of ms) blocked the arm's
  1 kHz loop for its whole length, and the arm AI missed its deadline mid-cut. The operating-room deployments
  therefore use two CPUs, with the bench alone on CPU 1 (`VL_CPU`). Two related fixes:
  - **Catch-up bursts.** A 1 kHz loop that fell behind ran its missed ticks back to back at priority 44 and tripped
    the judge loop's 1.5 s watchdog; it now skips them (`next_tick`).
  - **SLM's waitfor.** SLM's waitfor on `/dev/armstate` timed out because SLM's type may not connect to that channel,
    and SLM killed the arm every 30 s; the waitfor was removed.
- **An adversarial review of the four new device AIs.** A review that played each new AI (arm, anesthesia, insulin,
  knee) as an attacker or a broken process confirmed six bugs. All are fixed and checked on the host; none is in a QNX
  recording yet.
  - **The insulin bolus repeated on missed frames.** The bench pump held the last command until 3 frames passed without
    a new one, so a meal bolus was given again on every missed frame: in the reviewer's simulation an 8 U bolus given
    four times took BG to 3 mg/dL. The pump now delivers a command for its own minute only, the scheduled basal when
    no fresh one came, and reports silence after 3 minutes (`vl::PumpCommand`, `qnx/vl_t1d.cpp`;
    `tests/insulin_checks.cpp`: 8 U plus 4 basal minutes, not 32 U).
  - **A NaN sequence number disabled the arm's and knee's deadline and watchdog.** Their 1 kHz loops take
    `seq != last_seq` as a new command, and NaN never equals itself, so an AI writing `nan` as its sequence number was
    "new" on every cycle: never benched for silence, never killed. A non-finite sequence number is now refused with
    `EINVAL` (`vl::valid_seq`; `tests/core_checks.cpp`: the deadline fires on the 10th cycle).
  - **A guardian restart forgot the new guards.** The anesthesia, insulin, arm and knee guards were rebuilt from
    nothing, so a restart cleared a lockout and a bench, and the insulin guard's insulin on board and suspension. They
    are now persisted with the guardian's state (layout `VLSC`) and restored when the guard is created in the same run
    (`vl::Simplex::restore`; `tests/core_checks.cpp`: a restored bench rejoins normally, a restored lockout stays until
    cleared).
  - **`lockout clear` did not reach the anesthesia and insulin AIs,** and their lockout showed only as a bench. It now
    clears them, and each has its own lockout alarm (`core/alarms.hpp`; `tests/alarm_checks.cpp`).
  - **An AI could flood the black box and stall the 1 kHz guards.** The arm's and knee's notes were queued without a
    limit for the judge loop to write out. The loops now queue at most 20 events a second, the AI's notes at most 10
    and cut to 300 characters, and count the ones dropped (`vl::EventBudget`; `tests/arm_checks.cpp`: a 1000-character
    note every millisecond for 2 s, with the bench and the torn vessel still logged).
  - **The new AIs had no CPU budget.** Only the fluid primary was killed above half a CPU over 2 s; a new AI that kept
    commanding from one thread while others spun was never silent, so never killed. The same budget now covers the arm,
    knee, anesthesia and insulin AIs (`vl::CpuBudget`, `CpuWatch`; root-only `xprocess_query:1001-1011` in the policy;
    `tests/core_checks.cpp`). Not yet shown on QNX, like the primary's.

  Also fixed with them: a lost BIS benches the anesthesia AI and its fallback is then not capped at the AI's last rate;
  a lost CGM benches the insulin AI and no suspend or resume is decided on stale readings; the anesthesia fluid rule
  (`anes_hypo`) is off while the arm reports a torn vessel; propofol's limits moved into the drug library
  (`core/druglib.hpp`).
- **The AI-assisted clinical review of the new devices: what changed.** An AI assistant reviewed the four new devices'
  numbers in the roles of an anesthesiologist/intensivist and a rehabilitation/biomedical engineer
  ([`clinical-review-devices.md`](clinical-review-devices.md); no clinician has reviewed them). Its top changes:
  - **The hypotension interlock lightened the anesthetic at any depth.** It cut propofol 25 % per minute while MAP was
    below the floor, whatever BIS said: ten minutes left about 8 % of the rate, a risk of awareness. It is now gated by
    depth (Sessler, Anesthesiology 2012; POQI, BJA 2019): cut only while BIS < 45, no rise at 45-60 (or with BIS lost),
    never cut above 60; the vasopressor treats the pressure (`AnesGuard::bound`; `tests/anesthesia_checks.cpp`: BIS 42,
    8 to 6.23 mg/min in a minute; BIS 50, 8 mg/min held for 10 min; BIS 65, not cut).
  - **The fluid rule under anesthesia transfused a patient who was not bleeding.** After 1 L it still allowed
    10 mL/min, and the fluid channel is whole blood. The challenge is now 500 mL (FENICE) and then no more blood
    (`anes_hypo`, `qnx/vl_guardian.cpp`; still no host check, still lifted by tachycardia, MAP below the floor or a torn
    vessel).
  - **Insulin on board was under-counted.** A one-compartment exponential over 240 min left 47 % of a dose after an
    hour (Loop: about 80 %). The guard now keeps each minute's dose for 360 min on Loop's exponential curve (peak
    75 min): 78 % left after an hour, 0 at 360 min, the basal's steady IOB 2.57 U instead of 1.69. A guardian restart
    restores the persisted total as one dose given then (an over-count, towards suspending). Host checks, before and
    after: the normal day 86-177 mg/dL and 100 % in 70-180, now 96-186 mg/dL and 98 %, none below 70 either way; the
    x4 overdose, guarded, no lower than 85 mg/dL, now 99 (benched after 120 min, as before).
  - **ISF 35 was described as adult#001's own.** It is the 1700 rule's estimate for about 50 U a day; simglucose lists
    8.77 for adult#001. Relabelled (`core/insulin.hpp`, [`devices.md`](devices.md), [`ifu.md`](ifu.md)), value kept.
  - **Propofol alarmed in routine use and BIS alarmed late.** The soft limit is now 200 µg/kg/min, the label's
    maintenance maximum (hard limit 250 unchanged), and the awareness alarm is BIS above 60 for 60 s (B-Aware), not
    above 70 at once.
  - **The arm's 2 mm margin was below the registration error it must absorb** (2-6 mm in soft tissue). It is now 5 mm;
    the vessel lies deeper (wall at 12 mm, not 9) so the planned 4 mm cut stays 3 mm clear of it, and the bench fault
    is a 9 mm registration error (8 mm now only grazes the wall). Host checks: the guarded tip stays 5.0 mm from the
    wall (was 2.0), benched after 851 ms as before; no error from 1 to 15 mm at any time of the cut tears it. The
    learned arm AI needed no retraining (benched after 852 ms). The first QNX recordings of the operating room predated these
    changes; those committed in 970a96e (labelled build d8a3859, in fact binaries of 5cac897, which already has them) include them, and so do the re-recordings (`or-*` in a7ed1e1, 2e9cbb0's build).
- **A guard that holds an AI at its limit has reacted, even without a bench.** In the first `or-full` recording the anesthesia AI aimed for BIS 20 at 1401 s; the depth rule kept BIS at 40.3 or above (100% of the run in 40-60), so the "not easing off below 40" bench never fired, and the runner marked `anes-deep` "no reaction seen FAIL". The runner (since b43e777) now reports such a case as "held at the limit, no bench needed" and leaves the verdict to the BIS line (`VL_BIS_MIN`), which still fails the run if BIS falls too low; the same for `arm-deep` and the arm line. The runner also counted guard counters from a value left over from an earlier run (`AI killed 3` where the events show one kill); it now subtracts the counter's value at the start. Re-recorded in a7ed1e1 (2e9cbb0's build): `or-full`'s `anes-deep` row reads "none: held at the limit, no bench needed", and `or-full` and `or-arm-hog` read "AI killed 1", one kill each.
