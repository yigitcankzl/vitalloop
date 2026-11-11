# What our own tests found
- **A falsification search of the guardian** ([`tests/falsify.cpp`](../tests/falsify.cpp), [`docs/falsification.md`](falsification.md)) tries thousands of misbehaving controllers for the ones that pass the guardian yet harm the patient most. Without the guardian the worst drop MAP to 41-53 on Pulse or push 9 L; with it MAP stayed at 60.9 or above on the simplified model (63.7 on Pulse) and fluid never passed 4 L. It found that the last frame before the volume cap could overshoot it by a few millilitres; fixed, and the search now runs in CI. It also shows a gap we did not close: a controller can keep MAP just under 65 for longer than the fallback would. A candidate rule closes most of it on the simplified model but is not enabled yet (it would change the recorded QNX runs).
- **A priority inversion through the disk.** Once, the escalate attack froze the whole secured target. The black box stopped at the line before the fault: the guardian (priority 40) appended to it from its judge loop, and a write that has to wait for the disk driver, whose threads run below the runaway at 38, blocked the guardian, so nothing killed the runaway. The black box is now written by its own thread. Supporting evidence: secpolmonitor shows the policy denying the disk driver inheritance to priority 40 (`devb-eide … lacks ability PRIORITY(40)`, [log](qnx-runs/secpolmonitor.txt)). The fix was verified by repeated escalate runs and the full suite, but because the freeze was intermittent the explanation rests on that evidence, not on a reproduction.
- **Host stalls are not hangs.** On a swapping host QEMU pauses for seconds, and the guardian's own watchdog took the pause for a stuck judge loop and restarted a healthy guardian. It now ignores pauses in which its own sleep overran.
  review pointed at it from the exact 1.00 s difference.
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
  thread (12), and a crashed process is not gone until its 11 MB core is written: on a busy CPU the dump, and with it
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
  without `xprocess_query` for that uid. With `xprocess_query:0,1001-1008` in the guardian's `nonroot` block it works.
  Each such grant must also be held by every type that may switch into `vl_guardian_t` (the operator, sshd, SLM, PLMS):
  the policy compiler refuses the image otherwise, one superset error at a time. Our first tests of this also ran on a
  host loaded by Pulse simulations, where QEMU stalls produced timeouts that looked like policy failures; the change was
  judged only on a quiet host.
