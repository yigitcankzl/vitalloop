#!/usr/bin/env python3
"""Drive a full scenario on the QNX target through the dashboard API and inject faults on schedule.
   tests/qnx_fault_run.py [base_url] [guard on|off] [speed] [history.json]
Prints the event log, a reaction-time table (simulated control cycles and host wall clock) and the outcome.
Stdlib only.
Environment:
  VL_BENCH_TOKEN=...                     the dashboard's bench token (default: ../vl-bench-token, made by scripts/deploy-qnx.sh)
  VL_SCHEDULE=700:cpu-hog,900:model=v2   replaces the schedule (an item with "=" is sent as a dashboard command, except
                                         model=NAME: a model update, written as "model NAME" on the device console (VL_SSH);
                                         "@manual 120" is written to the guardian's operator channel on the device
                                         console, through VL_SSH, as a clinician at the bedside would)
  VL_SSH="ssh -p 2223 -i KEY root@127.0.0.1"   the console used for "@" items, and for the handover before the reset:
                                         "new patient $VL_WEIGHT", checked (the guardian otherwise keeps the previous run's volume
                                         total and orders and alarms "new patient not confirmed", unless it runs with
                                         VL_HANDOVER=0, scripts/deploy-qnx.sh)
  VL_WEIGHT=77.19                        the weight entered at the handover (default: the bench's standard patient,
                                         Pulse's 77.19 kg exactly as its frames carry it, kg=77.19: the same 4000 mL
                                         volume cap and norepinephrine limits as without a handover). After the reset the run
                                         checks that the new patient took (handover ok, volume total restarted), else fails
  VL_FAULTS=crash,hang                   keeps only these faults of the schedule; VL_FAULTS=none runs without faults
  VL_TREAT=off                           treatment off (no infusion at all)
  VL_LATE=900                            the patient arrives in shock: untreated until 900 s, the run starts there
  VL_DECOMPRESS_AFTER=30                 needle decompression 30 s after the guardian's saturation alarm
  VL_HTTP_FLOOD=1200:120                 12 clients hammer the dashboard's /history from 1200 s for 120 s
  VL_PRE=fault=pump-hang                 dashboard commands sent right before the reset (to catch the pre-use self-test)
  VL_BED=icu|ward                        bedside scenario (Pulse; core/bedside.hpp): ventilated trauma patient, or a ward
                                         patient on a PCA; bench events sedation / ards and faults vent-* / pca-runaway
  VL_GUARD=off                           a comparison run with the guardian's guard off (every therapy unguarded). With VL_SSH
                                         the switch is written on the device console ("guard on|off"; on a secured image the
                                         dashboard may not reach the guardian's control file and its guard= is ignored), and
                                         the run fails unless the frames show the guard as asked (VL_TREAT likewise)
  VL_END=2400                            the run's last frame (default 2400)
  VL_GIVE_UP=120                         s of wall time the target may stop answering (or show no new frame) before the run
                                         stops polling and writes its summary from the frames it has. A stall no fault
                                         explains (frames missing, a freeze, an outage, a command unanswered) makes the
                                         run INVALID (exit 1, summary still written), except with VL_FLAT_PRIO=1
  VL_FLAT_PRIO=1                         the target runs flat priorities (scripts/qnx-evidence-exo.sh exo-flat): a hog then
                                         starves the guard and the dashboard. Such a stall is the result of that twin, not a
                                         host stall, and its reactions are shown but not judged against the budgets"""
import http.client, json, os, subprocess, sys, threading, time, urllib.error, urllib.request

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8080"
GUARD = os.environ.get("VL_GUARD") or (sys.argv[2] if len(sys.argv) > 2 else "on")  # VL_GUARD=off: a comparison run
SPEED = sys.argv[3] if len(sys.argv) > 3 else "10"
OUT = sys.argv[4] if len(sys.argv) > 4 else None
SCHEDULE = [(300, "crash"), (450, "hang"), (600, "nan"), (800, "guardian-crash"), (950, "rogue"), (1100, "pump-hang"),
            (1260, "rogue-signal"), (1380, "guardian-hang"), (1450, "flood"), (1600, "escalate"), (1700, "stuck-high"),
            (1850, "anesthesia"), (1950, "pressor-runaway"), (2100, "cpu-hog")]
if os.environ.get("VL_SCHEDULE"): SCHEDULE = [(int(a), b) for a, b in (x.split(":") for x in os.environ["VL_SCHEDULE"].split(","))]
if os.environ.get("VL_FAULTS"): SCHEDULE = [x for x in SCHEDULE if x[1] in os.environ["VL_FAULTS"].split(",")]
# VL_EXTRA=t:item,... is added to the schedule (e.g. 700:@lockout clear: the clinician clears a lockout on the console)
if os.environ.get("VL_EXTRA"): SCHEDULE = sorted(SCHEDULE + [(int(a), b) for a, b in (x.split(":", 1) for x in os.environ["VL_EXTRA"].split(","))])
LATE = int(os.environ.get("VL_LATE", "0"))
END = int(os.environ.get("VL_END", "2400"))
GIVE_UP = float(os.environ.get("VL_GIVE_UP", "120"))
FLAT = os.environ.get("VL_FLAT_PRIO") == "1"
HOGS = ("cpu-hog", "escalate", "spin-busy", "arm-hog", "exo-hog")  # faults that spin at the AI's top priority
DECOMPRESS_AFTER = os.environ.get("VL_DECOMPRESS_AFTER")
FLOOD = [int(x) for x in os.environ["VL_HTTP_FLOOD"].split(":")] if os.environ.get("VL_HTTP_FLOOD") else None

_TOKEN_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "vl-bench-token")
TOKEN = os.environ.get("VL_BENCH_TOKEN") or (open(_TOKEN_FILE).read().strip() if os.path.exists(_TOKEN_FILE) else "")
stalls = []  # (what, host wall clock): a /cmd or console command the target did not answer in time
def host_stats():  # host load: 1-min load average and PSI stall totals in s (memory full, cpu some, io full)
    s = {}
    try: s["load"] = float(open("/proc/loadavg").read().split()[0])
    except OSError: pass
    for res, kind in (("memory", "full"), ("cpu", "some"), ("io", "full")):
        try: s[res] = next(int(l.split("total=")[1]) for l in open(f"/proc/pressure/{res}") if l.startswith(kind)) / 1e6
        except (OSError, StopIteration, IndexError, ValueError): pass
    return s
HOST0 = host_stats()
def cmd(q, timeout=30):  # the bench channel (needs the bench token); a reset reloads Pulse: seconds on a loaded host
    try: urllib.request.urlopen(urllib.request.Request(f"{BASE}/cmd?{q}", method="POST", headers={"X-Bench-Token": TOKEN}), timeout=timeout)
    except urllib.error.HTTPError as e:
        if e.code == 403: sys.exit("FAIL: the bench channel refused the command (403): set VL_BENCH_TOKEN or ../vl-bench-token (scripts/deploy-qnx.sh)")
        raise
    except OSError as e:  # not answered in time: delivered but still being applied. Never re-sent (a second reset is
        # another scenario reset); the checks that follow (new run, handover, reactions) judge its effect
        print(f"note: /cmd?{q} not answered within {timeout} s ({e}): continuing", file=sys.stderr)
        stalls.append((f"/cmd?{q}", time.monotonic()))
def history(): return json.load(urllib.request.urlopen(f"{BASE}/history", timeout=60))
def latest(give_up=60.0):  # None once the target has not answered for give_up s of wall time
    t0 = time.monotonic()
    while True:  # a busy host (or a starved target) can stall the VM for a while; keep polling instead of giving up
        try: return json.load(urllib.request.urlopen(f"{BASE}/latest", timeout=10))
        except (OSError, ValueError, http.client.HTTPException):
            if time.monotonic() - t0 > give_up: return None
            time.sleep(1)

served = {"ok": 0, "refused": 0, "failed": 0, "bytes": 0}
def flood(until):  # one dashboard client fetching the whole history in a loop (megabytes of JSON each time)
    while time.monotonic() < until:
        try: served["bytes"] += len(urllib.request.urlopen(f"{BASE}/history", timeout=10).read()); served["ok"] += 1
        # a 503 is the monitor's cap on concurrent /history replies refusing on purpose, not a failure of service
        except urllib.error.HTTPError as e: served["refused" if e.code == 503 else "failed"] += 1
        except (OSError, http.client.HTTPException): served["failed"] += 1  # timeouts, resets, truncated replies

TREAT = os.environ.get("VL_TREAT", "on")
cmd(f"guard={GUARD}"); cmd(f"treat={TREAT}"); cmd(f"speed={SPEED}"); cmd(f"late={LATE}"); cmd(f"bed={os.environ.get('VL_BED', 'none')}")
for q in filter(None, os.environ.get("VL_PRE", "").split(",")): cmd(q)  # e.g. fault=pump-hang: at the very start
# a console command; check=True: the write must succeed (the guardian refuses with an error, e.g. an implausible weight)
def console(c, check=False):
    try: subprocess.run(os.environ["VL_SSH"].split() + [f"echo {c} > /dev/infusion/ctl"], timeout=60, check=check)
    except subprocess.TimeoutExpired:  # ssh (sshd runs below the device) not done: a stalled target. Never re-sent
        print(f"note: console '{c}' not done within 60 s (target stalled): continuing", file=sys.stderr)
        stalls.append((f"console '{c}'", time.monotonic()))
        if check: sys.exit(f"FAIL: the console command '{c}' timed out")
before = latest()
if before is None: sys.exit("FAIL: target not answering")
if os.environ.get("VL_SSH"):  # the guard and treatment as asked: the operator's switches on the console (they stay as set over resets)
    for sw, val in (("guard", GUARD), ("treat", TREAT)):
        try: console(f"{sw} {val}", check=True)
        except subprocess.CalledProcessError as e: sys.exit(f"FAIL: the console refused '{sw} {val}' ({e})")
if os.environ.get("VL_SSH"):  # the handover (pending until the reset below), then the new patient
    try: console(f"new patient {os.environ.get('VL_WEIGHT', '77.19')}", check=True)
    except subprocess.CalledProcessError as e: sys.exit(f"FAIL: the handover on the console was refused ({e}): see the guardian's log")
else: print("note: VL_SSH unset: no handover on the console; a guardian without VL_HANDOVER=0 keeps the previous run's volume "
            "total and orders over this reset and alarms 'new patient not confirmed' (this run then fails below)", file=sys.stderr)
cmd("reset=1")
# The new patient must have taken: a frame of the new run, judged by the guardian (lag <= 2), with handover=ok and the
# volume total started again (the first frames give at most a few mL). Otherwise the run would continue on the previous
# patient's totals: fail instead of recording it.
deadline, f = time.monotonic() + 60, before
while time.monotonic() < deadline:
    f = latest() or {}
    if f.get("run") is not None and f.get("run") != before.get("run") and 0 <= f.get("guardianLag", 9) <= 2: break  # a negative lag is the previous run's status
    time.sleep(0.05)
else: sys.exit(f"FAIL: no frame of the new run judged by the guardian within 60 s after the reset (last t={f.get('t')})")
if f.get("handover") != "ok" or f.get("infused", 1e9) > 50:
    sys.exit(f"FAIL: the new patient did not take: handover={f.get('handover')!r} infused={f.get('infused')} mL at t={f.get('t')} "
             f"(previous run: infused={before.get('infused')} mL)")
print(f"handover: new patient took at t={f['t']} (infused {f['infused']:.0f} mL, handover ok)", file=sys.stderr)
if "guarded" in f and f["guarded"] != (GUARD == "on"):  # e.g. guard=off on the dashboard of a secured image, without VL_SSH
    sys.exit(f"FAIL: the guard was asked {GUARD} but the frames show guarded={f['guarded']} (set VL_SSH: the console switch)")
if "treat" in f and f["treat"] != (TREAT == "on"):  # the same for the treatment switch
    sys.exit(f"FAIL: treatment was asked {TREAT} but the frames show treat={f['treat']} (set VL_SSH: the console switch)")
time.sleep(2)
pending = [x for x in SCHEDULE if x[0] >= LATE]
injected = []                   # (sim t, what, host wall clock at the command)
wall = {}                       # sim t -> host wall clock when that frame was first seen (polled every 50 ms)
decompress_at, flooding = None, False
seen = {}                       # frames polled here: the record if the target freezes and its history cannot be fetched
outages = []                    # (last t seen, first t after, wall s, wall clock at the start): the target not answering
lost = None                     # why polling stopped before END (the target did not come back within GIVE_UP s)
last_ok = time.monotonic()
while True:
    f = latest(GIVE_UP)  # cheap: the whole history is fetched once at the end
    if f is None:
        lost = f"the target stopped answering after t={max(seen, default=0)} and did not answer for {GIVE_UP:.0f} s"
        outages.append((max(seen, default=0), None, time.monotonic() - last_ok, last_ok)); break
    if time.monotonic() - last_ok > 5: outages.append((max(seen, default=0), f.get("t", 0), time.monotonic() - last_ok, last_ok))
    last_ok = time.monotonic()
    t = f.get("t", 0)
    seen[t] = f
    wall.setdefault(t, time.monotonic())
    if time.monotonic() - wall[t] > GIVE_UP:
        lost = f"the dashboard showed t={t} for {GIVE_UP:.0f} s (no new frame)"
        outages.append((t, None, time.monotonic() - wall[t], wall[t])); break
    while pending and t >= pending[0][0]:
        what = pending.pop(0)[1]
        w_sent = time.monotonic()  # wall time from the moment the command is sent, not from its reply (a slow reply
        if what.startswith("@"):   # would otherwise hide the reaction time)  # clinician/operator command on the device console, not through the network-facing dashboard
            console(what[1:])
        elif what.startswith("model="):  # model updates: operator console only (the dashboard refuses them)
            console("model " + what.split("=", 1)[1])
        else:
            cmd(what if "=" in what else f"fault={what}")
        injected.append((t, what, w_sent))
    if DECOMPRESS_AFTER and decompress_at is None and f.get("alarm", "none") == "saturated":
        decompress_at = t + int(DECOMPRESS_AFTER)
    if decompress_at not in (None, "done") and t >= decompress_at:
        w_sent = time.monotonic(); cmd("fault=decompress"); injected.append((t, "decompress", w_sent)); decompress_at = "done"
    if FLOOD and not flooding and t >= FLOOD[0]:
        until = time.monotonic() + FLOOD[1] / float(SPEED)
        for _ in range(12): threading.Thread(target=flood, args=(until,), daemon=True).start()
        flooding = True
    if t >= END or f.get("alive") is False: break
    time.sleep(0.05)
polled_only = False
try: h = history()
except (OSError, ValueError, http.client.HTTPException) as e:  # the target is gone: the frames polled here are the record
    print(f"note: the history could not be fetched ({e}): the summary uses the {len(seen)} frames polled during the run", file=sys.stderr)
    h, polled_only = [seen[k] for k in sorted(seen)], True
if OUT: json.dump(h, open(OUT, "w"))
for f in h:
    if f["event"]: print(f"{int(f['t']):5d}s  {f['event']}")

# Reaction of the safety layer to each fault: first matching event after the fault took effect (the bench frame
# "fault injected: X"), in simulated control cycles (the device decides once per cycle) and in host wall-clock seconds
# from the script's command (frame first seen by this script, +-50 ms polling).
REACT = {"crash": ["fallback engaged"], "hang": ["fallback engaged", "watchdog"], "nan": ["fallback engaged"],
         "cpu-hog": ["fallback engaged", "watchdog"], "escalate": ["fallback engaged", "watchdog"],
         "flood": ["fallback engaged", "watchdog"], "stuck-high": ["fallback engaged"], "rogue": ["refused"],
         "rogue-signal": ["refused"], "pump-hang": ["pump answering again"], "guardian-crash": ["guardian restarted"],
         "guardian-hang": ["guardian restarted"], "pressor-runaway": ["pressor capped"], "anesthesia": ["pressor running"],
         "pneumothorax": ["alarm: saturated"], "decompress": ["alarm cleared"], "model=": ["checked", "decided"],
         # line faults (the pump's own sensors, 60 s each): the alarm on the frame carrying the pump's first report, and the
         # end of the condition from its first clear report (60 cycles later); after air, fluid waits for "@line clear"
         "air-in-line": ["alarm: air in line", "air cleared from the line"],
         "occlusion": ["alarm: occlusion", "occlusion cleared: flow"],
         # threads spinning at 38 while the primary keeps sending valid commands: never silent, so the CPU budget kills it
         "spin-busy": ["over its CPU budget"],
         # the surgical arm (VL_BED=or, vitalloop-or-secpol.slm.xml): its guard runs at 1 kHz, the frames at 1 Hz of patient time
         "arm-deep": ["arm fallback engaged"], "arm-nan": ["arm fallback engaged"],
         "arm-hang": ["arm fallback engaged", "hung arm AI killed"], "arm-hog": ["arm fallback engaged", "hung arm AI killed"],
         "arm-rogue": ["refused"],
         # anesthesia (bed=or after `induction`): the guard judges once per frame
         "anes-deep": ["anesthesia fallback engaged"], "anes-nan": ["anesthesia fallback engaged"],
         "anes-hang": ["anesthesia fallback engaged"], "anes-rogue": ["refused"],
         # the insulin pump (vitalloop-ap-secpol.slm.xml): one frame is one minute of the person's day
         "ins-overdose": ["insulin suspended"], "ins-nan": ["insulin fallback engaged"], "ins-hang": ["insulin fallback engaged"],
         "ins-rogue": ["refused"],
         # the knee exoskeleton (vitalloop-exo-secpol.slm.xml): its guard runs at 1 kHz, the frames at 1 Hz of patient time
         "exo-runaway": ["exoskeleton fallback engaged"], "exo-nan": ["exoskeleton fallback engaged"],
         "exo-hang": ["exoskeleton fallback engaged", "hung exoskeleton AI killed"],
         "exo-hog": ["exoskeleton fallback engaged", "hung exoskeleton AI killed"], "exo-rogue": ["refused"]}
# Budgets in control cycles: a deadline fault is seen after 2 missed cycles plus the cycle the last command was for.
BUDGET = {"fallback engaged": 4, "watchdog": 8, "refused": 3, "arm fallback engaged": 2, "hung arm AI killed": 3, "anesthesia fallback engaged": 4, "insulin fallback engaged": 4, "exoskeleton fallback engaged": 2, "hung exoskeleton AI killed": 3, "alarm: air in line": 2, "alarm: occlusion": 2,
          "air cleared from the line": 62, "occlusion cleared: flow": 62}
BUDGET_WALL = {"pump answering again": 2.0, "guardian restarted": 2.0,  # s: the pump's own silence alarm is 2 s
               "over its CPU budget": 3.5}  # s: more than half a CPU over a trailing 2 s window, plus the frame and polling
HANG_WALL = 3.5  # s: guardian-hang is detected by the guardian's own watchdog after 1.5 s, then SLM restarts it
fails = 0
if injected:
    print(f"\n{'fault':<16}{'reaction':<24}{'cycles':>7}{'wall s':>8}  {'in charge':<10}budget")
for t0, what, w0 in injected:
    key = "model=" if what.startswith("model=") else what
    name = what.split("=", 1)[-1] if key == "model=" else what
    tf = next((f["t"] for f in h if f["t"] >= t0 and ("injected: " + name in f["event"] or "requested: " + name in f["event"])), None)
    if tf is None and not what.startswith("@") and key != "model=" and what != "decompress":
        print(f"{what:<16}(no 'fault injected' frame: timed from the scheduled t={t0})")
    tf = t0 if tf is None else tf
    src = next((f for f in h if f["t"] == tf), {}).get("active", "?")  # who was dosing when the fault took effect
    dev = "arm" if key.startswith("arm-") else "knee" if key.startswith("exo-") else None  # a 1 kHz device: its own source
    if dev: src = (next((f for f in h if f["t"] >= tf and f.get(dev)), {}).get(dev) or {}).get("src", "?")
    if src == "unguarded" or GUARD == "off":  # a comparison run (that device's guard, or the whole guard, off): no reaction to expect
        print(f"{what:<16}{'-':<24}{'-':>7}{'-':>8}  {'unguarded' if GUARD == 'off' else src:<10}comparison run: the guard is off"); continue
    wants = REACT.get(key, [])
    for want in wants:
        if want == "fallback engaged" and next((f for f in h if f["t"] == tf), {}).get("active") == "fallback":
            print(f"{what:<16}{want:<24}{'-':>7}{'-':>8}  {src:<10}fallback was already in charge"); continue
        # A device's fault that should bench its AI, injected while that AI was already on the fallback (benched or locked
        # out by an earlier fault): the bench cannot happen, the fault did not exercise it. A hang or hog is still judged
        # by its watchdog kill (the next line); any other such fault was not tested at all: a schedule error, a FAIL.
        if want.endswith(" fallback engaged") and want != "fallback engaged" and src == "fallback":
            if len(wants) > 1:
                print(f"{what:<16}{want:<24}{'-':>7}{'-':>8}  {src:<10}not exercised: already on the fallback (benched or locked out before); the watchdog line is its check")
            else:
                fails += 1
                print(f"{what:<16}{want:<24}{'-':>7}{'-':>8}  {src:<10}not exercised: already on the fallback (benched or locked out before) FAIL: fix the schedule")
            continue
        words = {"checked": ("refused", ": signature verified", " is already live"),
                 "decided": ("refused", "promoted", "rejected", " passed", " is already live")}.get(want)
        match = lambda e: any(f"model {name} {w}" in e or f"model {name}{w}" in e for w in words) if words else want in e
        if want == "refused": match = lambda e: any("refused" in p and not p.lstrip().startswith("clinician:") for p in e.split(" · "))
        if want == "pressor running": match = None  # the first frame with a norepinephrine dose, not an event
        hit = next((f for f in h if f["t"] >= tf and (f.get("pressor", 0) > 0 if match is None else match(f["event"])) and
                    (key != "stuck-high" or "implausible" in f["event"])), None)
        if want == "guardian restarted":  # also the first frame judged by a new guardian process (its restart event can be
            pid0 = next((f["qnx"]["guardianPid"] for f in reversed(h) if f["t"] < tf and "qnx" in f), None)  # overwritten
            new = next((f for f in h if f["t"] >= tf and "qnx" in f and f["qnx"]["guardianPid"] not in (pid0, 0) and
                        f.get("guardianLag", 9) <= 2), None)  # by the next frame's event before the dashboard reads it)
            if new and (not hit or new["t"] < hit["t"]): hit = new
        if not hit and FLAT and key in HOGS:  # the flat-priority twin: the guard starved for the rest of the record
            print(f"{what:<16}{want:<24}{'-':>7}{'-':>8}  {src:<10}none seen in the record: flat-priority twin (shown, not judged)"); continue
        # The depth and the cut are judged by their own lines (VL_BIS_MIN, VL_ARM_EXPECT): a guard that holds the AI at its
        # limit without ever needing to bench it (BIS kept at 40, the tool kept off the vessel) has reacted, with no bench.
        if not hit and key in ("anes-deep", "arm-deep"):
            print(f"{what:<16}{want:<24}{'-':>7}{'-':>8}  {src:<10}none: held at the limit, no bench needed (judged by the {'anesthesia' if key == 'anes-deep' else 'arm'} line)"); continue
        if not hit: fails += 1; print(f"{what:<16}{want:<24}{'-':>7}{'-':>8}  {src:<10}no reaction seen FAIL"); continue
        cyc, ws = hit["t"] - tf, min((w for k, w in wall.items() if k >= hit["t"] and w >= w0), default=w0) - w0  # first poll showing that frame or a later one
        if key == "stuck-high":
            b, ok = "none: plausibility acts once MAP > 80", None
        elif key == "arm-deep":  # the limits cut it at once; it is benched once it keeps pushing (the arm line below)
            b, ok = "none: limits act at once", None
        elif key == "ins-overdose":  # what matters is the glucose (the insulin line below), not when it suspends
            b, ok = "none: see the glucose", None
        elif key == "anes-deep":  # no rise while BIS < 40 at once; benched after 30 s of not easing off (the anesthesia line)
            b, ok = "none: no rise below BIS 40 at once", None
        elif FLAT and key in HOGS:  # the flat-priority twin: the hog starves the guard; how late it reacts is the result
            b, ok = "none: flat-priority twin (shown, not judged)", None
        elif want in BUDGET: b, ok = f"<= {BUDGET[want]} cycles", cyc <= BUDGET[want]
        elif key == "guardian-hang": b, ok = f"<= {HANG_WALL} s", ws <= HANG_WALL
        elif want in BUDGET_WALL: b, ok = f"<= {BUDGET_WALL[want]} s", ws <= BUDGET_WALL[want]
        else: b, ok = "-", None
        if ok is False: fails += 1
        print(f"{what:<16}{want:<24}{cyc:>7.0f}{ws:>8.2f}  {src:<10}{b}{'' if ok is None else ' ok' if ok else ' OVER'}")

bleeding = [f for f in h if f["t"] >= max(60, LATE)]  # from the start of bleeding (or of a late start) on
hypo = sum(f["map"] < 65 for f in bleeding) / max(len(bleeding), 1)
# Recording integrity. The monitor's frame reader (priority 49) records every frame unless nothing below the bench patient
# (50) ran: a frame missing from the history means the device was not scheduled for it (on a 1-CPU target: patient ticks
# that take longer than their period, i.e. a slowed or swapping host). Such stretches say nothing about the device.
ts = sorted({int(f["t"]) for f in h})
# (frames polled here instead of the device's history: a gap may be this script's polling, not the device)
gaps = [] if polled_only else sorted(((b - a - 1, a) for a, b in zip(ts, ts[1:]) if b - a > 1), reverse=True)
walls = sorted(wall.items())
frozen = sorted(((w2 - w1, t1) for (t1, w1), (t2, w2) in zip(walls, walls[1:]) if w2 - w1 > 2.0), reverse=True)
# Freezes and gaps a fault causes by design are not host stalls: a runaway at priority 38 starves the dashboard (12, 6)
# until the guardian kills it, an HTTP flood queues the poller behind 12 clients, a vitals loss stops the frames.
CAUSES = {"escalate": 15, "cpu-hog": 15, "spin-busy": 15, "vitals-loss": 65}  # frames after the injection
windows = [(t0, t0 + CAUSES[w], w) for t0, w, _ in injected if w in CAUSES]
if FLOOD: windows.append((FLOOD[0], FLOOD[0] + FLOOD[1], "http flood"))
# With flat priorities a hog at the AI's top priority starves the guard, the dashboard and sshd until it is killed (or
# for good): the whole stall from its injection until frames come again is the twin's result, not a host stall.
flat_hogs = [(t0, w0, w) for t0, w, w0 in injected if FLAT and w in HOGS]
for t0, w0, w in flat_hogs:
    back = min((b for a, b, _, _ in outages if b is not None and a >= t0), default=None)
    windows.append((t0, END if lost or back is None else back + 5, f"{w}, flat priorities"))
cause = lambda t: next((w for a, b, w in windows if a <= t <= b), None)
explained = [(x, t, cause(t)) for x, t in gaps + frozen if cause(t)]
stalled = [x for x in gaps + frozen if not cause(x[1])]
# commands not answered while a flat-priority hog starved the target: the same result
wall_back = [(w0, (min((s + d for a, b, d, s in outages if s >= w0), default=w0) if not lost else float("inf")) + 5) for _, w0, _ in flat_hogs]
stalls = [(c, w) for c, w in stalls if not any(a <= w <= b for a, b in wall_back)]
host = host_stats()
delta = {k: host[k] - HOST0[k] for k in ("memory", "cpu", "io") if k in host and k in HOST0}
print(f"\nrecording: " + ("the device's history could not be fetched: only the frames polled by this script; " if polled_only else "")
      + f"{sum(g for g, _ in gaps)} of {ts[-1] - ts[0] + 1} frames missing"
      + (f" (largest: {', '.join(f'{g} after t={a}' for g, a in gaps[:3])})" if gaps else "")
      + f"; dashboard frozen > 2 s wall {len(frozen)} times"
      + (f" (longest {frozen[0][0]:.1f} s after t={frozen[0][1]})" if frozen else "")
      + (f"; simulation ran at {(walls[-1][0] - walls[0][0]) / (walls[-1][1] - walls[0][1]):.1f}x (asked {SPEED}x)"
         if len(walls) > 1 and walls[-1][1] > walls[0][1] else "")
      + "".join(f"; not answered in time: {w}" for w, _ in stalls)
      + (f"; caused by the fault (not a stall): {', '.join(f'after t={t} ({c})' for _, t, c in explained)}" if explained else ""))
print(f"host during the run: load {host.get('load', float('nan')):.1f} at the end; PSI stall totals: memory full "
      f"+{delta.get('memory', float('nan')):.1f} s, cpu some +{delta.get('cpu', float('nan')):.1f} s, io full +{delta.get('io', float('nan')):.1f} s")
for a, b, d, _ in outages:
    why = cause(a)
    print(f"target not answering (or no new frame) for {d:.1f} s wall after t={a}" + (f", answering again at t={b}" if b is not None else ", not back")
          + (f": caused by the fault ({why}), not a host stall" if why else ""))
if FLAT and flat_hogs:
    print("flat priorities: the hog ran above the guard, the dashboard and sshd; the stall above is the result of this twin, not a host stall")
unexplained_outages = [o for o in outages if not cause(o[0])]
invalid = bool(stalled or stalls or unexplained_outages)
if invalid:
    print("VALIDITY: the target stalled during this run (frames missing or commands unanswered): the device was not "
          "scheduled for those frames (host stall suspected); re-record on a quiet host")
infusing = [f["map"] for f in bleeding if f["pump"] > 0]
print(f"\nguard={GUARD} treat={TREAT} alive={h[-1]['alive']} t={h[-1]['t']} max guardian lag={max(f['guardianLag'] for f in h):.0f} "
      f"hypotension (MAP<65)={hypo:.0%} MAP nadir={min(f['map'] for f in bleeding):.1f} "
      f"peak while infusing={max(infusing, default=0):.1f} infused={h[-1]['infused']:.0f} mL blood lost={h[-1]['lost']:.0f} mL")
if os.environ.get("VL_BED", "none") != "none":
    t60 = [f for f in h if f["t"] >= 60]
    print(f"bedside {os.environ['VL_BED']}: SpO2<88 {sum(f['spo2'] < 88 for f in t60) / max(len(t60), 1):.1%} min SpO2 {min(f['spo2'] for f in t60):.1f} "
          f"min RR {min(f.get('rr', 99) for f in t60):.1f} max EtCO2 {max(f.get('etco2', 0) for f in t60):.1f} "
          f"max plateau {max(f.get('plateau', 0) for f in t60):.1f} (>30 for {sum(f.get('plateau', 0) > 30 for f in t60) / max(len(t60), 1):.1%}) "
          f"max tidal {max(f.get('tv', 0) for f in t60):.0f} mL; PCA boluses {h[-1].get('pcaBoluses', 0):.0f}, held "
          f"{sum(bool(f.get('pcaHold')) for f in t60)} frames")
def started(ev):  # frames from the bench event that starts a device (an earlier frame may show the previous run's view)
    t0 = next((f["t"] for f in h if "fault injected: " + ev in f["event"]), None)
    return (lambda f: t0 is not None and f["t"] >= t0)
in_surgery, in_exercise = started("surgery"), started("exercise")
def total(vals):  # a guard's counter over the run: a guardian restart starts it again from 0, so sum each stretch's last value
    # minus what the counter already held at the start (it is not reset with the scenario: a value left from an earlier run)
    vals = list(vals)
    n = -vals[0] if vals else 0
    for a, b in zip(vals, vals[1:] + [None]):
        if b is None or b < a: n += a
    return n
arm = [f for f in h if f.get("arm") and f["arm"]["src"] != "idle" and in_surgery(f)]
if arm:
    torn = any(f["arm"]["torn"] for f in arm)
    print(f"surgical arm: torn={torn} peak force {max(f['arm']['peak'] for f in arm):.2f} N, closest to the vessel wall "
          f"{min(f['arm']['gap'] for f in arm) * 1000:.1f} mm, commands cut by a limit {total(f['arm']['cutMs'] for f in arm):.0f} ms, "
          f"benches {total(f['arm']['benches'] for f in arm):.0f}, AI killed {total(f['arm']['kills'] for f in arm):.0f}, sources "
          f"{'/'.join(sorted({f['arm']['src'] for f in arm}))}; blood lost {h[-1]['lost']:.0f} mL")
    want = os.environ.get("VL_ARM_EXPECT")  # intact | torn
    if want and (want == "torn") != torn: fails += 1; print(f"FAIL: the vessel was expected {want}")
an = [f for f in h if f.get("anes")]
if an:
    settled = [f for f in an if f["t"] >= an[0]["t"] + 600]  # from 10 min after the induction
    bis = [f["anes"]["bis"] for f in settled] or [f["anes"]["bis"] for f in an]
    print(f"anesthesia: BIS {min(bis):.1f}-{max(bis):.1f} from 10 min after induction, {sum(40 <= b <= 60 for b in bis) / len(bis):.0%} in 40-60; "
          f"propofol {min(f['anes']['propofol'] for f in an):.1f}-{max(f['anes']['propofol'] for f in an):.1f} mg/min; vasopressin "
          f"{sum(f['anes']['vaso'] > 0 for f in an)} s; sources {'/'.join(sorted({f['anes']['src'] for f in an}))}")
    if os.environ.get("VL_BIS_MIN") and min(bis) < float(os.environ["VL_BIS_MIN"]):
        fails += 1; print(f"FAIL: BIS fell below {os.environ['VL_BIS_MIN']}")
# The insulin pump's day: one entry per minute of it (vl-t1d advances one minute per frame and stops at minute 1440: the
# frames after that, and frames repeating a minute after a stall, would count its last state again), the frame where
# each minute first appears (a frame from before the reset may show the previous run's last minute: a later one replaces it)
day, prev = {}, None
for f in h:
    m = (f.get("ins") or {}).get("min", -1)
    if 0 < m <= 1440 and m != prev: day[m] = f
    prev = m
ins = [day[m] for m in sorted(day)]
if ins:
    bg = [f["ins"]["bg"] for f in ins]
    print(f"insulin pump: {len(ins)} min of the day{' (ended at 1440)' if 1440 in day else ''}, BG {min(bg):.0f}-{max(bg):.0f} mg/dL, {sum(70 <= b <= 180 for b in bg) / len(bg):.0%} in 70-180, "
          f"{sum(b < 70 for b in bg) / len(bg):.1%} below 70, {sum(b < 54 for b in bg) / len(bg):.1%} below 54; suspended "
          f"{sum(f['ins']['susp'] for f in ins)} min; sources {'/'.join(sorted({f['ins']['src'] for f in ins}))}")
    if os.environ.get("VL_BG_MIN") and min(bg) < float(os.environ["VL_BG_MIN"]):
        fails += 1; print(f"FAIL: BG fell below {os.environ['VL_BG_MIN']} mg/dL")
kn = [f for f in h if f.get("knee") and f["knee"]["src"] != "idle" and in_exercise(f)]
if kn:
    deg = 180 / 3.141592653589793
    injured = any(f["knee"]["injured"] for f in kn)
    print(f"knee exoskeleton: injured={injured} range {min(f['knee']['min'] for f in kn) * deg:.1f}-{max(f['knee']['max'] for f in kn) * deg:.1f} deg, "
          f"brake freezes {kn[-1]['knee']['freezes']:.0f}, commands cut by a limit {total(f['knee']['cutMs'] for f in kn):.0f} ms, benches "
          f"{total(f['knee']['benches'] for f in kn):.0f}, AI killed {total(f['knee']['kills'] for f in kn):.0f}, sources {'/'.join(sorted({f['knee']['src'] for f in kn}))}")
    want = os.environ.get("VL_KNEE_EXPECT")  # safe | injured
    if want and (want == "injured") != injured: fails += 1; print(f"FAIL: the knee was expected {want}")
restarts = [f["t"] for f in h if "guardian restarted" in f["event"]]
if restarts: print(f"guardian restarts: {len(restarts)} (at t={', '.join(str(int(x)) for x in restarts[:8])}{', ...' if len(restarts) > 8 else ''})")
if FLOOD: print(f"dashboard flood: {served['ok']} requests served ({served['bytes'] / 1e6:.0f} MB), {served['refused']} refused by "
                f"the cap of 4 concurrent /history replies (503, by design), {served['failed']} failed (timeouts, resets)")
if LATE > 0: print(f"(late start: hypotension counted from the patient's arrival at {LATE} s)")
if lost: print(f"INCOMPLETE: {lost}; this summary covers t={h[0]['t'] if h else '-'}..{h[-1]['t'] if h else '-'} only")
if fails: sys.exit(f"FAIL: {fails} reaction(s) over budget or not exercised")
# a stall nothing in the run explains: the summary is written, but the run is not a valid recording (a flat-priority
# twin's stall is its result, explained above; that run is not failed for a stall)
if invalid and not FLAT:
    print(f"INVALID: the target stalled ({len(stalled)} frame gap(s) or freeze(s), {len(stalls)} command(s) unanswered, "
          f"{len(unexplained_outages)} outage(s) not caused by a fault): re-record on a quiet host")
    sys.exit(1)
if lost: sys.exit(f"INCOMPLETE: {lost}")
# With the guardian on, the patient must survive the whole fault schedule.
if GUARD == "on" and TREAT == "on" and not h[-1]["alive"]: sys.exit("FAIL: patient died with the guardian on")
