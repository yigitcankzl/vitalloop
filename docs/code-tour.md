# A 10-minute code tour

## Where to start

Open [`architecture.svg`](architecture.svg) first: every process, its security type, uid and priority, and every
channel it may connect to. Then read the six files below in order.

## The six files that matter most

1. **`core/simplex.hpp`**: `Simplex::step()`. This is the arbitration the six guards share: deadline, bench,
   rejoin, lockout, envelope and takeover. It has no OS calls, so the host tests run the same code.
2. **`core/vitalloop.hpp`**: `Guardian::judge()` and `Guardian::bound()`. This is the fluid therapy's guard. It
   checks the AI's command (finite, in range, plausible, on time), then caps the rate and the volume.
3. **`core/arm.hpp`**: `ArmGuard::limit()`. This is the surgical arm's envelope (speed, depth, and the vessel's
   forbidden region), applied at 1 kHz to whatever drives the arm.
4. **`qnx/vl_guardian.cpp`**: `arm_loop()`. This is the 1 kHz guard thread at priority 44. It shows the whole loop in
   about 90 lines: read the arm's state, judge, bound, write `/dev/arm0`, and SIGKILL an AI that has been silent for
   200 ms. `judge_frames()` is the 1 Hz version for the drug therapies.
5. **`policy/vitalloop.pol`**: the header comment (lines 1-46) and the `vl_*` rule blocks. Each process gets its own
   type, and `channel_connect` lists the only channels it may open. Any other open is refused by the kernel with EPERM.
6. **`tests/qnx_fault_run.py`**: drives a full scenario on the QNX target through the dashboard API. It injects the
   faults on a schedule and times each reaction against a budget.

## The guardian file, mapped

[`qnx/vl_guardian.cpp`](../qnx/vl_guardian.cpp) is over 2,000 lines, but the safety decisions are not in it: they are in
[`core/simplex.hpp`](../core/simplex.hpp) (under 200 lines, no OS calls, host-tested) and in each therapy's guard under
`core/`. The guardian file is the QNX plumbing around them. Its safety path is:

| Function | Line | What it does |
|---|---|---|
| `io_write()` | [L717](../qnx/vl_guardian.cpp#L717) | stores an AI's command from its own slot under `/dev/infusion/`; console orders go to `ctl_command()` ([L439](../qnx/vl_guardian.cpp#L439)) |
| `judge_frames()` | [L1328](../qnx/vl_guardian.cpp#L1328) | the 1 Hz loop for the drug therapies (fluid, pressor, ventilator, PCA, anesthesia, insulin): judge, bound, alarms, then `pump_write()` (and `/dev/insulin0` for the insulin pump) |
| `arm_loop()` | [L1096](../qnx/vl_guardian.cpp#L1096) | the arm's 1 kHz guard thread at priority 44 |
| `knee_loop()` | [L1193](../qnx/vl_guardian.cpp#L1193) | the knee's 1 kHz guard thread at priority 44 |
| `CpuWatch` | [L1288](../qnx/vl_guardian.cpp#L1288) | the CPU budget: kills an AI above half a CPU over 2 s |
| `save_state()` | [L1042](../qnx/vl_guardian.cpp#L1042) | persists each guard's bench, lockout and state to shared memory (`open_persist()`, [L362](../qnx/vl_guardian.cpp#L362)) for a restart |
| `pump_write()` | [L1021](../qnx/vl_guardian.cpp#L1021) | the only writer to `/dev/pump0` |
| `note()`, `box_writer()` | [L958](../qnx/vl_guardian.cpp#L958), [L921](../qnx/vl_guardian.cpp#L921) | the hash-chained black box, written by its own thread |
| `main()` | [L2109](../qnx/vl_guardian.cpp#L2109) | attaches the resource managers, starts the threads and the frame loop |

The rest is model updates (`request_model()`, `decide_model()`), the PCA program, the drug library and the console.

## How a command flows from an AI to an actuator

Take the fluid therapy as the example:

1. `vl-controller primary` (uid 1001, priority 10) reads a frame from `/dev/vitals` and writes `"<t> <rate>"` to
   `/dev/infusion/primary`. That is its only writable channel.
2. The guardian's `io_write()` stores the command. On the next frame, `judge_frames()` calls `g.judge()`, and
   `Simplex::step()` decides whether the primary or the fallback (uid 1002, priority 39) drives.
3. `g.bound()` caps the chosen rate. Then `pump_write()` sends one line to `/dev/pump0`, carrying the fluid,
   pressor, ventilator, PCA and anesthesia channels.
4. `vl-pump` (uid 1007, priority 45) applies the line. It stops by itself after 2 s without a command, and
   server-monitor kills it if it hangs. The bench patient reads the pump's rates.

The arm, the knee and insulin follow the same path. Their actuators are `/dev/arm0`, `/dev/knee0` and
`/dev/insulin0`. Only the guardian's type may connect to them.

## Run the host checks

```sh
cmake -B build && cmake --build build && cd build && ctest
```

These checks cover the guards, the policy, the fault matrix and falsification runs. No QNX target is needed.
QNX builds: [`BUILD.md`](BUILD.md).

## Where the recordings are

The recordings are in [`qnx-runs/`](qnx-runs/), from QNX 8.0 in QEMU. Each run has a `.txt` file (event log,
reaction-time table and summary) and a `.json` file (the recorded frames). [`qnx-runs/README.md`](qnx-runs/README.md)
says which build recorded each run. To replay any `.json` without a target, open `web/app/index.html#/verify/runs`. Kernel evidence
(secpol denials, server-monitor, traces) is in `secure-kernel-evidence.txt`, `secpolmonitor.txt` and
`qnx-os-evidence.txt`.
