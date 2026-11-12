#!/usr/bin/env python3
"""Time fault reactions on the HOST's clock, over the QEMU guest's second serial port (the host link).
   tests/host_timed_faults.py [--sock /tmp/vl-ser2.sock] [--faults pump-hang,guardian-crash,guardian-hang] [--repeat 3]
                              [--gap 20] [--window 10] [--dashboard http://localhost:8080] [--json out.json]
   tests/host_timed_faults.py --selftest          (offline: a fake guest on a temporary socket)
The guest must run an image from scripts/build-image.sh (COM2 has its own devc-ser8250), booted with
VL_SER2=/tmp/vl-ser2.sock scripts/run-qemu.sh, with VitalLoop deployed (vl-hostlink running) and a scenario in progress
(e.g. VL_FAULTS=none tests/qnx_fault_run.py in another terminal: it does the handover and reset and keeps the run going;
its own table does not know about these injections).
For each injection this script writes "fault NAME\\n" to the socket and stamps it with time.monotonic_ns() just before.
vl-hostlink (qnx/vl_hostlink.cpp, priority 45) forwards it to the bench (/dev/patient); vl-pump writes
"<seq> <rate> <stop> <gen>" on every change of its fluid rate, its own stop (silence alarm, air interlock) or its
commander (gen: a new writer pid, i.e. a restarted guardian), and seq starts at 1 in a new pump process
(qnx/vl_pump.cpp). The reaction is the first actuator line of the fault's kind after the write, minus the write:
an upper bound, both serial transits and QEMU's character device included, and neither the guest's clock, io-sock nor
the dashboard's HTTP server in it.
Kinds: pump-hang  a new pump process commanded again (the guest's "pump answering again");
       guardian-crash, guardian-hang  a new commander on the pump ("guardian restarted"), or the pump's own stop;
       any other fault  the first change of any kind. While the controller titrates, the fluid rate changes every cycle
       anyway: "busy" (lines per second in the 3 s before the write) says when a first change is likely routine
       rather than the reaction, and its time is then not a reaction time.
Wall budgets (pump answering again, guardian restarted, guardian-hang) are read from tests/qnx_fault_run.py and
judged on the host time; cycle budgets are shown, not judged. With --dashboard, the guest-measured reaction in control
cycles (from the "fault injected" frame to the reaction frame of the device's history) is shown next to it.
Output: a table, and with --json a file for a dot plot (one dot per injection: host ms, guest cycles). Stdlib only."""
import argparse, ast, json, os, socket, sys, tempfile, threading, time, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))


def runner_tables():
    """REACT, BUDGET, BUDGET_WALL and HANG_WALL from tests/qnx_fault_run.py (literals; the runner is not imported: it
    runs a scenario when loaded)."""
    tree = ast.parse(open(os.path.join(HERE, "qnx_fault_run.py")).read())
    out = {}
    for node in tree.body:
        if isinstance(node, ast.Assign) and len(node.targets) == 1 and isinstance(node.targets[0], ast.Name):
            if node.targets[0].id in ("REACT", "BUDGET", "BUDGET_WALL", "HANG_WALL"):
                out[node.targets[0].id] = ast.literal_eval(node.value)
    return out


def budget(fault, t):
    """(text, seconds or None): the runner's budget for the fault's reaction; seconds only for a wall budget."""
    wants = t["REACT"].get(fault, [])
    if fault == "guardian-hang": return f"<= {t['HANG_WALL']} s", t["HANG_WALL"]
    for w in wants:
        if w in t["BUDGET_WALL"]: return f"<= {t['BUDGET_WALL'][w]} s", t["BUDGET_WALL"][w]
    for w in wants:
        if w in t["BUDGET"]: return f"<= {t['BUDGET'][w]} cycles (guest)", None
    return "-", None


class Link:
    """The host end of the link: a reader thread stamps each actuator line on arrival."""
    def __init__(self, path, timeout=10.0):
        self.s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        deadline = time.monotonic() + timeout
        while True:
            try: self.s.connect(path); break
            except OSError:
                if time.monotonic() > deadline: raise
                time.sleep(0.1)
        self.lines = []  # (arrival ns, seq, rate, stop, gen, epoch): epoch counts pump processes seen
        self.noise = 0   # lines that are not actuator lines
        self.lock = threading.Lock()
        threading.Thread(target=self._read, daemon=True).start()

    def _read(self):
        buf, last_seq, epoch = b"", None, 0
        while True:
            try: chunk = self.s.recv(4096)
            except OSError: return
            t = time.monotonic_ns()
            if not chunk: return
            buf += chunk
            *done, buf = buf.split(b"\n")
            for raw in done:
                try:
                    seq, rate, stop, gen = raw.decode().strip().split()
                    seq, rate, stop, gen = int(seq), float(rate), int(stop), int(gen)
                except (ValueError, UnicodeDecodeError):
                    with self.lock: self.noise += 1
                    continue
                # a new pump process starts again at seq 1 (a wrap at 99999 is not a restart)
                if last_seq is not None and seq <= last_seq and not (last_seq > 99000 and seq < 1000): epoch += 1
                last_seq = seq
                with self.lock: self.lines.append((t, seq, rate, stop, gen, epoch))

    def snapshot(self):
        with self.lock: return list(self.lines)

    def inject(self, fault):
        t = time.monotonic_ns()
        self.s.sendall(f"fault {fault}\n".encode())
        return t


def kinds(before, line):
    """What changed from the state before the injection to this line."""
    if before is None: return {"first line (no baseline)"}
    if line[5] != before[5]: return {"restart"} | ({"commanded"} if line[4] != 0 else set())
    k = set()
    if line[2] != before[2]: k.add("rate")
    if line[3] != before[3]: k.add("stop")
    if line[4] != before[4]: k.add("commander")
    return k


WANT = {"pump-hang": [{"restart", "commanded"}],      # a new pump process, commanded by the guardian
        "guardian-crash": [{"commander"}, {"stop"}],   # a new guardian on the pump, or the pump's own stop
        "guardian-hang": [{"commander"}, {"stop"}]}


def reaction(lines, t_inj, fault):
    """(first matching line, its kinds, the state before) after t_inj."""
    before = next((l for l in reversed(lines) if l[0] < t_inj), None)
    for l in lines:
        if l[0] < t_inj: continue
        k = kinds(before, l)
        if fault == "pump-hang":  # the new pump's first line (gen 0) comes first, then the one the guardian commanded
            if before is not None and k >= WANT[fault][0]: return l, k, before
            continue
        wants = WANT.get(fault)
        if (wants is None and k) or (wants and any(w <= k for w in wants)): return l, k, before
    return None, set(), before


def guest_cycles(hist, fault, nth, total, t):
    """Control cycles from the "fault injected: FAULT" frame of the nth of this session's total injections of FAULT (the
    last total such frames of the history) to the first reaction frame (None if not found)."""
    hits = [f for f in hist if f"fault injected: {fault}" in f.get("event", "")]
    i = len(hits) - total + nth
    if not 0 <= i < len(hits): return None
    tf = hits[i]["t"]
    wants = t["REACT"].get(fault, [])
    pid0 = next((f["qnx"]["guardianPid"] for f in reversed(hist) if f["t"] < tf and "qnx" in f), None)
    for f in hist:
        if f["t"] < tf: continue
        if any(w in f.get("event", "") for w in wants): return f["t"] - tf
        if "guardian restarted" in wants and "qnx" in f and f["qnx"].get("guardianPid") not in (pid0, 0, None): return f["t"] - tf
    return None


def run(link, faults, repeat, gap, window, busy_s, dashboard, warmup, log=print):
    t = runner_tables()
    deadline = time.monotonic() + warmup
    while not link.snapshot() and time.monotonic() < deadline: time.sleep(0.05)
    if not link.snapshot(): log(f"note: no actuator line within {warmup} s (the pump reports only changes): the first injection has no baseline")
    results, count = [], {}
    for r in range(repeat):
        for fault in faults:
            time.sleep(gap)
            pre = link.snapshot()
            t_inj = link.inject(fault)
            busy = sum(1 for l in pre if t_inj - busy_s * 1e9 <= l[0] < t_inj) / busy_s
            end = time.monotonic() + window
            hit = None
            while time.monotonic() < end:
                time.sleep(0.02)
                hit, k, before = reaction(link.snapshot(), t_inj, fault)
                if hit: break
            hit, k, before = reaction(link.snapshot(), t_inj, fault)
            btxt, bs = budget(fault, t)
            ms = (hit[0] - t_inj) / 1e6 if hit else None
            routine = fault not in WANT and busy >= 0.5
            res = {"fault": fault, "round": r + 1, "t_inject_ns": t_inj, "host_ms": None if routine else ms,
                   "first_change_ms": ms, "kind": "+".join(sorted(k)) if hit else None, "busy_per_s": round(busy, 2),
                   "budget": btxt, "ok": None if bs is None or ms is None or routine else ms / 1000 <= bs,
                   "line": list(hit[1:5]) if hit else None, "before": list(before[1:5]) if before else None,
                   "nth": count.get(fault, 0)}
            count[fault] = count.get(fault, 0) + 1
            results.append(res)
            log(f"injected {fault} (round {r + 1}): " + (f"{res['kind']} after {ms:.1f} ms" if hit else f"no actuator reaction within {window} s"))
    if dashboard:
        try:
            hist = json.load(urllib.request.urlopen(f"{dashboard}/history", timeout=60))
            for res in results: res["guest_cycles"] = guest_cycles(hist, res["fault"], res["nth"], count[res["fault"]], t)
        except (OSError, ValueError) as e:
            log(f"note: the dashboard's history could not be read ({e}): no guest-measured column")
    return results


def table(results, link, log=print):
    log(f"\n{'fault':<16}{'host ms':>9}  {'kind':<20}{'busy/s':>7}{'guest cyc':>10}  budget")
    for r in results:
        ms = "-" if r["first_change_ms"] is None else f"{r['first_change_ms']:.1f}" + ("*" if r["host_ms"] is None else "")
        g = r.get("guest_cycles")
        verdict = "" if r["ok"] is None else " ok" if r["ok"] else " OVER"
        log(f"{r['fault']:<16}{ms:>9}  {r['kind'] or 'none seen':<20}{r['busy_per_s']:>7.1f}{'-' if g is None else g:>10}  {r['budget']}{verdict}")
    if any(r["host_ms"] is None and r["first_change_ms"] is not None for r in results):
        log("* first change while the rate was changing anyway (busy >= 0.5/s): routine titration, not a reaction time")
    lines = link.snapshot()
    gaps = sum(max(0, b[1] - a[1] - 1) for a, b in zip(lines, lines[1:]) if b[5] == a[5])
    log(f"actuator lines {len(lines)}, lost (seq gaps) {gaps}, pump processes seen {lines[-1][5] + 1 if lines else 0}, other lines {link.noise}")
    log("host ms: from the host's write of the injection to the arrival of the first actuator line of that kind (both serial transits included)")


def selftest():
    """A fake guest on a temporary socket: a pump that titrates (or not), restarts, and changes commander on cue."""
    d = tempfile.mkdtemp()
    path = os.path.join(d, "ser2.sock")
    srv = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    srv.bind(path); srv.listen(1)
    DELAY = {"crash": 0.12, "guardian-crash": 0.30, "pump-hang": 0.40}

    def guest():
        c, _ = srv.accept()
        st = {"seq": 0, "rate": 50.0, "stop": 0, "gen": 1}
        lock = threading.Lock()
        def emit(**kw):
            with lock:
                st.update(kw); st["seq"] += 1
                c.sendall(f"{st['seq']} {st['rate']:.1f} {st['stop']} {st['gen']}\r\n".encode())
        emit(); c.sendall(b"garbage\n")
        buf = b""
        while True:
            chunk = c.recv(256)
            if not chunk: return
            buf += chunk
            *done, buf = buf.split(b"\n")
            for raw in done:
                f = raw.decode().split()[1]
                time.sleep(DELAY.get(f, 0))
                if f == "crash": emit(rate=st["rate"] + 7)
                elif f == "guardian-crash": emit(gen=(st["gen"] + 1) % 10)
                elif f == "pump-hang":
                    with lock: st.update(seq=0, rate=0.0, gen=0)
                    emit(); time.sleep(0.05); emit(rate=50.0, gen=1)
                elif f == "titrate":  # from now on the controller changes the rate every 100 ms: busy
                    def titrate():
                        for i in range(100): emit(rate=50.0 + i % 3); time.sleep(0.1)
                    threading.Thread(target=titrate, daemon=True).start()
                # "nan": no reaction of its own; the first change after it is routine titration
    threading.Thread(target=guest, daemon=True).start()
    link = Link(path)
    out = []
    res = run(link, ["crash", "guardian-crash", "pump-hang", "titrate", "nan"], 1, 0.3, 2.0, 3.0, None, 2.0, log=out.append)
    table(res, link, log=out.append)
    print("\n".join(out))
    r = {x["fault"]: x for x in res}
    tol = (0, 80)  # ms over the fake delay: thread and socket scheduling on the host
    for f, kind in (("crash", "rate"), ("guardian-crash", "commander"), ("pump-hang", "commanded+restart")):
        lo, hi = DELAY[f] * 1000 + tol[0], DELAY[f] * 1000 + (tol[1] if f != "pump-hang" else tol[1] + 50)
        assert r[f]["kind"] == kind, (f, r[f]["kind"])
        assert lo <= r[f]["host_ms"] <= hi, (f, r[f]["host_ms"], lo, hi)
    assert r["pump-hang"]["ok"] is True and r["guardian-crash"]["ok"] is True  # 0.4 s, 0.3 s against 2.0 s
    n = r["nan"]
    assert n["busy_per_s"] >= 0.5 and n["host_ms"] is None and n["ok"] is None and n["first_change_ms"] is not None, n
    assert link.noise == 1, link.noise
    lines = link.snapshot()
    assert lines[-1][5] == 1, "the pump restart is one new epoch"
    assert kinds(None, lines[0]) == {"first line (no baseline)"}
    # the guest-measured column from a device history: an older injection of the same fault is skipped (the last ones
    # are this session's), a restart is seen by its event or by a new guardian pid
    tabs = runner_tables()
    q = lambda pid: {"guardianPid": pid}
    hist = [{"t": 5, "event": "fault injected: crash", "qnx": q(5)}, {"t": 6, "event": "fallback engaged: deadline", "qnx": q(5)},
            {"t": 10, "event": "", "qnx": q(5)}, {"t": 11, "event": "fault injected: guardian-crash", "qnx": q(5)},
            {"t": 12, "event": "", "qnx": q(0)}, {"t": 13, "event": "", "qnx": q(9)},
            {"t": 20, "event": "fault injected: crash", "qnx": q(9)}, {"t": 21, "event": "", "qnx": q(9)},
            {"t": 23, "event": "fallback engaged: deadline missed", "qnx": q(9)}]
    assert guest_cycles(hist, "guardian-crash", 0, 1, tabs) == 2
    assert guest_cycles(hist, "crash", 0, 1, tabs) == 3
    assert guest_cycles(hist, "pump-hang", 0, 1, tabs) is None
    srv.close(); os.unlink(path); os.rmdir(d)
    print("selftest: ok")


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--sock", default="/tmp/vl-ser2.sock", help="QEMU's COM2 socket (scripts/run-qemu.sh VL_SER2)")
    ap.add_argument("--faults", default="pump-hang,guardian-crash,guardian-hang")
    ap.add_argument("--repeat", type=int, default=1)
    ap.add_argument("--gap", type=float, default=20.0, help="s of wall time before each injection")
    ap.add_argument("--window", type=float, default=10.0, help="s to wait for the reaction")
    ap.add_argument("--busy", type=float, default=3.0, help="s before the injection over which busy is counted")
    ap.add_argument("--warmup", type=float, default=10.0, help="s to wait for a first actuator line (the baseline)")
    ap.add_argument("--dashboard", help="e.g. http://localhost:8080: the guest-measured reaction from its history")
    ap.add_argument("--json", help="write the results (and every actuator line) for a dot plot")
    ap.add_argument("--selftest", action="store_true")
    a = ap.parse_args()
    if a.selftest: return selftest()
    try: link = Link(a.sock)
    except OSError as e: sys.exit(f"FAIL: no host link at {a.sock} ({e}): boot the VM with VL_SER2={a.sock} scripts/run-qemu.sh")
    res = run(link, [f for f in a.faults.split(",") if f], a.repeat, a.gap, a.window, a.busy, a.dashboard, a.warmup)
    table(res, link)
    if a.json:
        json.dump({"clock": "host time.monotonic_ns", "socket": a.sock, "results": res,
                   "lines": [list(l) for l in link.snapshot()]}, open(a.json, "w"), indent=1)
        print(f"wrote {a.json}")
    if any(r["ok"] is False for r in res): sys.exit("FAIL: a reaction over its wall budget (host-timed)")


if __name__ == "__main__":
    main()
