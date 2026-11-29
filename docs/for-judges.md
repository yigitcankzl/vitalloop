# For judges: each criterion, its code, its evidence

The four criteria are weighted equally; a tie goes to Technological Implementation, so it comes first. Recordings are QNX 8.0 x86_64 in QEMU ([run index](qnx-runs/README.md)). Not a medical device.

## 1. Technological Implementation

| Claim | Code | Evidence |
|---|---|---|
| One Simplex arbiter, no OS calls, shared by six guards | [`simplex.hpp#L57`](../core/simplex.hpp#L57) | [`core_checks.cpp`](../tests/core_checks.cpp#L10), [`falsify.cpp`](../tests/falsify.cpp#L1) |
| Every AI command judged, then bounded | [`vitalloop.hpp#L284`](../core/vitalloop.hpp#L284), [`#L356`](../core/vitalloop.hpp#L356) | [`secure-1cpu-all-faults.txt`](qnx-runs/secure-1cpu-all-faults.txt): 14 faults, all in budget |
| 1 kHz arm guard at priority 44 | [`vl_guardian.cpp#L1096`](../qnx/vl_guardian.cpp#L1096) | [`arm_checks.cpp#L52`](../tests/arm_checks.cpp#L52); [`or-arm-guarded.txt`](qnx-runs/or-arm-guarded.txt): not torn, 5.0 mm from the vessel wall, against [`or-arm-unguarded.txt`](qnx-runs/or-arm-unguarded.txt): torn, 1980 mL lost |
| Guardian state survives a crash | [`vl_guardian.cpp#L362`](../qnx/vl_guardian.cpp#L362) | [`secure-guardian-restarts.txt`](qnx-runs/secure-guardian-restarts.txt): restarted within budget, state restored |
| Each reaction timed against a budget; claims checked in CI | [`qnx_fault_run.py#L219`](../tests/qnx_fault_run.py#L219) | [`claims_check.py#L36`](../tests/claims_check.py#L36) |
| A hostile random AI never gets an output past any therapy's envelope | [`simplex_fuzz.cpp#L1`](../tests/simplex_fuzz.cpp#L1) | `ctest -R simplex_fuzz`: 6,000,000 ticks (1,000,000 per therapy), seed 20261125 |
| Each hazard traced to its requirement, code line, test and QNX recording line | [`traceability.md`](traceability.md) | [`trace_check.py`](../tests/trace_check.py) (CI): every cited line and quote must still match |

## 2. Design

| Claim | Code | Evidence |
|---|---|---|
| Clinician console that no AI or network process can open | [`vitalloop.pol#L32`](../policy/vitalloop.pol#L32), [`vl_guardian.cpp#L2196`](../qnx/vl_guardian.cpp#L2196) | [`secure-clinician.txt`](qnx-runs/secure-clinician.txt) |
| Alarms carry IEC 60601-1-8 priorities and latch | [`alarms.hpp#L1`](../core/alarms.hpp#L1) | [`alarm_checks.cpp`](../tests/alarm_checks.cpp#L1), [`secure-selftest-vitals-ack.txt`](qnx-runs/secure-selftest-vitals-ack.txt) |
| The pump stops by itself when its commander goes silent | [`vl_pump.cpp#L6`](../qnx/vl_pump.cpp#L6) | [`twin-cpu-hog.txt`](qnx-runs/twin-cpu-hog.txt) (flat image) |
| A whole bed: ventilator and PCA guards | [`bedside.hpp#L85`](../core/bedside.hpp#L85), [`#L252`](../core/bedside.hpp#L252) | [`secure-bed-icu.txt`](qnx-runs/secure-bed-icu.txt), [`secure-bed-ward.txt`](qnx-runs/secure-bed-ward.txt) |

## 3. Potential Impact (why QNX)

| Claim | Code | Evidence |
|---|---|---|
| Same attack, with the policy and AI uids and without both (every process root) | [`vitalloop.pol#L586`](../policy/vitalloop.pol#L586) | [`open-rogue-signal.txt`](qnx-runs/open-rogue-signal.txt) vs [`secure-rogue-signal.txt`](qnx-runs/secure-rogue-signal.txt) |
| Policy-only control: the AI kept root on both images, only the policy differs. The policy refuses 3 of the 4 calls; the guardian's SIGSTOP needs the uid drop too (both patients 62%, nadir 33.1); the uid alone refuses all four now that each slot belongs to its AI's uid | [`vl_controller.cpp#L60`](../qnx/vl_controller.cpp#L60), [`qnx_sigprobe.cpp`](../tests/qnx_sigprobe.cpp#L1) | [`secure-rogue-signal-ai-root.txt`](qnx-runs/secure-rogue-signal-ai-root.txt) vs [`open-rogue-signal-ai-root.txt`](qnx-runs/open-rogue-signal-ai-root.txt) |
| The same attack repeated 20 times per image (runs cut at 18:20): with the policy all four calls refused in 20 of 20, 0%; without it 20 of 20 with the guardian silent, 15% | [`qnx_repeat.py`](../tests/qnx_repeat.py#L1) | [`repeat-rogue-signal-secure.txt`](qnx-runs/repeat-rogue-signal-secure.txt), [`repeat-rogue-signal-open.txt`](qnx-runs/repeat-rogue-signal-open.txt) |
| Same runaway, flat priorities vs the plan | [`common.hpp#L54`](../qnx/common.hpp#L54) | [`twin-cpu-hog.txt`](qnx-runs/twin-cpu-hog.txt): 62% vs 1% hypotension |
| Tested on the FDA's virtual cohort for fluid controllers | [`fda_cohort.cpp#L1`](../tests/fda_cohort.cpp#L1) | `ctest -R fda_cohort` |
| One pattern, six therapies | [`simplex.hpp#L24`](../core/simplex.hpp#L24) | [`insulin_checks.cpp#L55`](../tests/insulin_checks.cpp#L55); [`or-full.txt`](qnx-runs/or-full.txt): four AIs on one patient, 0% hypotension, no reaction over budget ([devices](devices.md#on-qnx)); [`ap-overdose.txt`](qnx-runs/ap-overdose.txt): 0.0% below 70; [`exo-faults.txt`](qnx-runs/exo-faults.txt): every reaction within budget |

## 4. Innovation & AI Creativity

| Claim | Code | Evidence |
|---|---|---|
| Model updates need an ed25519 signature | [`model_sig.hpp#L15`](../qnx/model_sig.hpp#L15) | [`secure-model-update.txt`](qnx-runs/secure-model-update.txt): tampered v2 refused |
| Shadow run, then a clinician confirms | [`vitalloop.hpp#L770`](../core/vitalloop.hpp#L770), [`vl_guardian.cpp#L992`](../qnx/vl_guardian.cpp#L992) | [`secure-model-update.txt`](qnx-runs/secure-model-update.txt): broken v3 rejected, v2 live |
| Probation; rollback in the same frame | [`vitalloop.hpp#L478`](../core/vitalloop.hpp#L478) | [`secure-rollback.txt`](qnx-runs/secure-rollback.txt) |
| An under-dosing AI benched; its retrained fix is not | [`vitalloop.hpp#L235`](../core/vitalloop.hpp#L235) | [`secure-shock-v1.txt`](qnx-runs/secure-shock-v1.txt), [`secure-shock-v2.txt`](qnx-runs/secure-shock-v2.txt) |
| Learned policies drive the devices, under the same guards | [`policy_mlp.hpp#L36`](../core/policy_mlp.hpp#L36) | [`policy_checks.cpp#L1`](../tests/policy_checks.cpp#L1); the learned insulin AI x4 on QNX: 41.7% below 70 unguarded ([`ap-overdose-unguarded.txt`](qnx-runs/ap-overdose-unguarded.txt)) against 0.0% guarded ([`ap-overdose.txt`](qnx-runs/ap-overdose.txt)) |

## Bonus: best use of QNX

| QNX feature | Code | Evidence |
|---|---|---|
| Resource managers, pulses | [`common.hpp#L148`](../qnx/common.hpp#L148), [`vl_guardian.cpp#L2103`](../qnx/vl_guardian.cpp#L2103) | every run |
| `secpol` types and uids | [`vl_controller.cpp#L60`](../qnx/vl_controller.cpp#L60) | [`secure-kernel-evidence.txt`](qnx-runs/secure-kernel-evidence.txt), [`secpolmonitor.txt`](qnx-runs/secpolmonitor.txt) |
| `procnto -P39`, priority inheritance | [`build-image.sh#L33`](../scripts/build-image.sh#L33) | [`secure-escalate.txt`](qnx-runs/secure-escalate.txt), [`secure-flood.txt`](qnx-runs/secure-flood.txt) |
| Fixed-priority channel: the pump keeps 45 after dropping root; each command slot belongs to its AI's uid | [`common.hpp`](../qnx/common.hpp#L1) (`Server`), [`vl_pump.cpp`](../qnx/vl_pump.cpp#L1) | [`pump-priority-check.txt`](qnx-runs/pump-priority-check.txt) (38 while serving before, 45 after), [`secure-escalate.txt`](qnx-runs/secure-escalate.txt) (25 Nov: no pump outage while the AI spins at 38), [`open-rogue-signal-ai-root.txt`](qnx-runs/open-rogue-signal-ai-root.txt) (uid 1001, no policy: the fallback slot refused) |
| SCHED_SPORADIC | [`vl_monitor.cpp#L199`](../qnx/vl_monitor.cpp#L199) | [`secure-http-flood.txt`](qnx-runs/secure-http-flood.txt) |
| Process CPU clocks | [`vl_guardian.cpp#L1286`](../qnx/vl_guardian.cpp#L1286) | host check only: [`core_checks.cpp#L1018`](../tests/core_checks.cpp#L1018) |
| SLM, shared memory | [`vitalloop-secpol.slm.xml#L49`](../qnx/vitalloop-secpol.slm.xml#L49) | [`secure-guardian-restarts.txt`](qnx-runs/secure-guardian-restarts.txt) |
| Sealed shm, per-reader handles | [`vl_guardian.cpp#L343`](../qnx/vl_guardian.cpp#L343) | code only |
| PLMS | [`vl_guardian.cpp#L370`](../qnx/vl_guardian.cpp#L370) | [`plms-guardian-secure.txt`](qnx-runs/plms-guardian-secure.txt) |
| server-monitor, `TimerTimeout` | [`vl_guardian.cpp#L1025`](../qnx/vl_guardian.cpp#L1025) | [`qnx-os-evidence.txt`](qnx-runs/qnx-os-evidence.txt) |
| slog2 hash-chained black box | [`vl_guardian.cpp#L56`](../qnx/vl_guardian.cpp#L56) | [`blackbox.log`](qnx-runs/blackbox.log), [`verify_blackbox.py`](../tests/verify_blackbox.py) |
| tracelogger | | [`trace-cpu-hog-plan.txt`](qnx-runs/trace-cpu-hog-plan.txt) |
| io-sock `pf` | [`pf.conf`](../qnx/pf.conf) | [`qnx-os-evidence.txt`](qnx-runs/qnx-os-evidence.txt) |
| QTD, fsencrypt | | [`qtd-signed-binaries.txt`](qnx-runs/qtd-signed-binaries.txt), [`vault-fsencrypt.txt`](qnx-runs/vault-fsencrypt.txt) |
| Runmask (`VL_CPU`) | [`common.hpp#L84`](../qnx/common.hpp#L84) | the two-CPU runs ([`or-full.txt`](qnx-runs/or-full.txt), [`exo-plan.txt`](qnx-runs/exo-plan.txt)); the runmask itself is not printed in them |

We checked these and did not use them: adaptive partitioning is discontinued in 8.0, and HAM is deprecated, with PLMS as its replacement ([sources](submission/qnx-showcase.md#checked-not-used)).

## How to verify in 2 minutes

```sh
scripts/demo.sh                     # replay the recorded QNX runs in a browser, no QNX needed
cmake -B build -DCMAKE_BUILD_TYPE=Release && cmake --build build -j && ctest --test-dir build
python3 tests/claims_check.py       # every headline number against its recording
```
