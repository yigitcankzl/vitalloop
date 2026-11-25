#!/usr/bin/env python3
"""Fault wall data: every row of the reaction tables in the COMMITTED QNX recordings (`git ls-files docs/qnx-runs/*.txt`,
printed by tests/qnx_fault_run.py) as docs/media/fault-wall.json, read by web/faults.html.
Recordings that are not committed (being re-recorded, scratch) are never read.
   scripts/fault-wall.py            write docs/media/fault-wall.json
   scripts/fault-wall.py --check    exit 1 if the committed JSON differs from what the committed .txt files give (CI)"""
import ast, json, os, re, subprocess, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = "docs/media/fault-wall.json"
RUNNER = "tests/qnx_fault_run.py"

# Failure classes, grouped from the categories of the FDA's "Examples of Reported Infusion Pump Problems" (content current as of 12/13/2017),
# https://www.fda.gov/medical-devices/infusion-pumps/examples-reported-infusion-pump-problems. A fault here is in the
# same failure class as a reported problem; it does not reproduce any reported event.
FDA_URL = "https://www.fda.gov/medical-devices/infusion-pumps/examples-reported-infusion-pump-problems"
CLASSES = [
    ("software", "Software problems", "fda"),
    ("alarm", "Alarm errors", "fda"),
    ("ui", "Inadequate user interface design", "fda"),
    ("hw", "Broken components, battery failures, fire, sparks or shocks", "fda"),
    ("security", "Security and attacks", "ours"),
    ("ai", "AI behaviour", "ours"),
    ("patient", "Patient events (not device faults)", "ours"),
]
CLASS_OF = {  # the injected fault (the runner's fault column) -> class
    "crash": "software", "hang": "software", "cpu-hog": "software", "spin-busy": "software", "pump-hang": "software",
    "guardian-crash": "software", "guardian-hang": "software",
    "air-in-line": "alarm", "occlusion": "alarm",
    "rogue": "security", "rogue-signal": "security", "flood": "security", "escalate": "security",
    "model=v2-tampered": "security",
    "nan": "ai", "stuck-high": "ai", "pressor-runaway": "ai", "model=v1": "ai", "model=v2": "ai", "model=v3": "ai",
    "anesthesia": "patient", "pneumothorax": "patient", "decompress": "patient",  # the patient's lung, not the pump's alarm
}
def klass(fault):
    if fault in CLASS_OF: return CLASS_OF[fault]
    dev, _, kind = fault.partition("-")  # the other devices' bench faults (arm-, anes-, ins-, exo-)
    if dev in ("arm", "anes", "ins", "exo"):
        return {"hang": "software", "hog": "software", "rogue": "security"}.get(kind, "ai")
    return "unclassified"

def therapy(fault):
    if fault.startswith("guardian-"): return "Guardian (every therapy on the bed)"
    if fault in ("pressor-runaway", "anesthesia"): return "Norepinephrine"
    for p, t in (("arm-", "Surgical arm"), ("anes-", "Anesthesia"), ("ins-", "Insulin pump"), ("exo-", "Knee exoskeleton"),
                 ("vent-", "Ventilator"), ("pca-", "PCA opioid")):
        if fault.startswith(p): return t
    return "Fluid resuscitation pump"

# Known gaps tied to a fault or a class: the bold title of the bullet in docs/known-gaps.md it starts with
GAP_OF = {"spin-busy": "The guardian's CPU budget is not shown on QNX", "air-in-line": "Infusion line.",
          "occlusion": "Infusion line.", "model=v1": "Updates.", "model=v2": "Updates.", "model=v3": "Updates.",
          "hw": "No hardware."}

# Rows the runner of the time judged or timed wrongly: shown as recorded, with what the recording shows beside them
# (run, fault) -> note; a note whose row is no longer in its recording stops the build, so none goes stale
NOTES = {
    ("or-full", "anes-deep"): {
        "text": "recorded before the runner fix b43e777: the depth rule held BIS at 40.3 or above (100% in 40-60), so the "
                "bench never had to fire; the runner now reports this as held at the limit and leaves the verdict to the "
                "BIS line. The same run's 'AI killed 3' counted a value carried over from an earlier run (one kill in the "
                "events), fixed in e4543ef",
        "fixedIn": ["b43e777", "e4543ef"], "link": "docs/findings.md"},
    ("ap-overdose-unguarded", "ins-overdose"): {
        "text": "a comparison run with the whole guard off (guard=off), recorded before the runner fix 8db2a84, which "
                "expects no reaction in such a run; no reaction is the result of the comparison, not a guard failure",
        "fixedIn": ["8db2a84"], "link": "docs/qnx-runs/README.md"},
    ("or-anesthesia", "anes-deep"): {
        "text": "the 602 cycles are to the first anesthesia bench after the fault, anes-nan's at 1503 s: the AI aiming for "
                "BIS 20 from 901 s was never benched; the depth rule held BIS at 41.2 or above (100% in 40-60)",
        "fixedIn": [], "link": "docs/devices.md"},
    ("exo-flat", "exo-hog"): {
        "text": "the flat-priority twin of exo-plan: the hog ran above the guard, the dashboard and sshd, and the whole "
                "target stopped answering after t=400 (not back after 180 s); nothing after 400 s was recorded, so what "
                "the knee did during the stall (the brake's freeze the twin expects, or anything else) is not observable",
        "fixedIn": [], "link": "docs/devices.md"},
}

def react_table():
    """The runner's REACT table: fault (or "model=") -> the reactions it times"""
    tree = ast.parse(open(os.path.join(ROOT, RUNNER)).read())
    for n in ast.walk(tree):
        if isinstance(n, ast.Assign) and any(getattr(t, "id", None) == "REACT" for t in n.targets):
            return ast.literal_eval(n.value)
    sys.exit(f"fault-wall: no REACT table in {RUNNER}")

def reactions(react):
    """The reaction names the runner can print, longest first: the table's columns are padded, not delimited, and a long
    fault name runs into the reaction column (model=v2-tamperedchecked). "-" last: a comparison run's row (that device's
    guard, or the whole guard, off), which expects no reaction."""
    return sorted({r for v in react.values() for r in v}, key=len, reverse=True) + ["-"]

def verdict(run, budget):
    """ok / over / fail / unbudgeted (measured, no budget) / skipped (not exercised) / comparison (protection off)"""
    # control runs with a protection removed on purpose (no policy, or the AI kept root): the runner still expects a refusal
    if "FAIL" in budget and (run.startswith("open-") or run.endswith(("-open", "-ai-root"))): return "comparison"
    if "FAIL" in budget: return "fail"
    if budget.endswith("OVER"): return "over"
    if budget.startswith("<=") and budget.endswith(" ok"): return "ok"
    if budget.startswith("comparison run") or "twin" in budget: return "comparison"
    if budget == "no reaction seen":  # older runner: no FAIL suffix; only the runs without the protection have it
        return "comparison" if run.startswith(("open-", "plain-")) else "fail"
    if budget.startswith(("fallback was already", "not exercised")): return "skipped"
    if budget == "-" or budget.startswith("none"): return "unbudgeted"
    sys.exit(f"fault-wall: {run}: budget column not understood: {budget!r}")

def committed():
    out = subprocess.run(["git", "ls-files", "-z", "docs/qnx-runs/*.txt", "docs/qnx-runs/*.json"], cwd=ROOT, check=True,
                         capture_output=True, text=True).stdout
    files = [f for f in out.split("\0") if f]
    return sorted(f for f in files if f.endswith(".txt")), {os.path.basename(f)[:-5] for f in files if f.endswith(".json")}

def side_by_side():
    """web/attack.html: run -> index of the attack that shows it beside its unprotected twin (attack.html#N)"""
    src = open(os.path.join(ROOT, "web/attack.html")).read()
    body = src[src.index("const ATTACKS = ["):]
    body = body[:body.index("\n];")]
    out = {}
    for i, line in enumerate(l for l in body.splitlines() if l.lstrip().startswith("{ name:")):
        for side in ("l", "r"):
            m = re.search(rf"\b{side}: \['([\w-]+)'", line)
            if m: out.setdefault(m.group(1), i)
    return out

def build():
    txts, jsons = committed()
    react = react_table()
    names = reactions(react)
    row_re = re.compile(r"^(?P<fault>\S+?)\s*(?P<reaction>" + "|".join(map(re.escape, names)) +
                        r")\s+(?P<cyc>-|\d+)\s+(?P<wall>-|\d+\.\d+)  (?P<rest>.*)$")
    attack = side_by_side()
    rows, untimed, lost, empty, excluded = [], {}, [], [], []
    for path in txts:
        run = os.path.basename(path)[:-4]
        text = open(os.path.join(ROOT, path)).read()
        lines = text.splitlines()
        events = [(int(m.group(1)), m.group(2)) for m in (re.match(r"^\s*(\d+)s  (.*)$", l) for l in lines) if m]
        injected = [(t, m.group(1)) for t, e in events for m in re.finditer(r"fault injected: ([\w.=-]+)", e)]
        heads = [i for i, l in enumerate(lines) if re.match(r"^fault\s+reaction\s+cycles\s+wall s\s+", l)]
        m = re.search(r"target stopped answering after t=\d+[^\n]*", text)
        if m: lost.append({"run": run, "note": m.group(0)})
        if not heads:
            for t, f in injected: untimed.setdefault(f, set()).add(run)
            # reaction rows in a log without the runner's table header (hand-collected series): not on the wall, but
            # every one is counted here, by the '== ...' section it sits under, so a red in them is never hidden
            series = []
            for l in lines:
                if l.startswith("== "): series.append({"title": l[3:].strip(), "rows": 0, "verdicts": {}}); continue
                r = row_re.match(l)
                if not r: continue
                if not series: series.append({"title": None, "rows": 0, "verdicts": {}})
                v = verdict(run, r["rest"]); cur = series[-1]
                cur["rows"] += 1; cur["verdicts"][v] = cur["verdicts"].get(v, 0) + 1
                cur.setdefault("faults", set()).add(r["fault"])
                if v in ("over", "fail") and r["wall"] != "-":
                    w = float(r["wall"]); lo, hi = cur.get("overWall_s", [w, w]); cur["overWall_s"] = [min(lo, w), max(hi, w)]
            series = [dict(s, faults=sorted(s["faults"])) for s in series if s["rows"]]
            n = lambda v: sum(s["verdicts"].get(v, 0) for s in series)
            excluded.append({"run": run, "rows": sum(s["rows"] for s in series), "over": n("over"), "fail": n("fail"),
                             "faults": sorted({f for s in series for f in s["faults"]}), "series": series,
                             "why": "no reaction table from tests/qnx_fault_run.py" if series else "no reaction rows"})
            continue
        charge = "in charge" in lines[heads[0]]
        timed = set()
        for l in lines[heads[0] + 1:]:
            if not l.strip(): break
            if l.lstrip().startswith("(") or "(no 'fault injected' frame" in l: continue
            r = row_re.match(l)
            if not r: sys.exit(f"fault-wall: {path}: reaction row not understood: {l!r}")
            rest = r["rest"]
            src = None
            if charge: src, rest = rest[:10].strip() or None, rest[10:].strip()
            fault = r["fault"]
            timed.add(fault)
            # a comparison row prints no reaction: it stands for the one the guarded run times (shown beside it)
            reaction = r["reaction"]
            if reaction == "-": reaction = react.get("model=" if fault.startswith("model=") else fault, ["-"])[0]
            name = fault.split("=", 1)[1] if fault.startswith("model=") else fault
            # the k-th injection of this fault in the run for its k-th row of this reaction (five guardian crashes)
            k = sum(1 for x in rows if x["run"] == run and x["fault"] == fault and x["reaction"] == reaction)
            ats = [t for t, e in events if (f"injected: {name}" in e if not fault.startswith("model=")
                                            else re.search(rf"model {re.escape(name)}\b(?!-)", e))]
            at = ats[k] if k < len(ats) else (ats[-1] if ats else None)
            links = {"log": f"docs/qnx-runs/{run}.txt"}
            if run in jsons:
                frm = max(0, (at or 0) - 20)
                links["dashboard"] = f"web/index.html?replay=../docs/qnx-runs/{run}.json&from={frm}"
                links["monitor"] = f"web/monitor.html?run={run}&from={frm}"
            if run in attack: links["sideBySide"] = f"web/attack.html#{attack[run]}"
            rows.append({"fault": fault, "run": run, "reaction": reaction,
                         "measured": {"cycles": None if r["cyc"] == "-" else int(r["cyc"]),
                                      "wall_s": None if r["wall"] == "-" else float(r["wall"])},
                         "budget": rest, "verdict": verdict(run, rest), "inCharge": src, "injectedAt": at,
                         "therapy": therapy(fault), "class": klass(fault), "links": links})
            if (run, fault) in NOTES: rows[-1]["note"] = NOTES[run, fault]
        if not any(r["run"] == run for r in rows): empty.append(run)
        for t, f in injected:
            if f not in timed: untimed.setdefault(f, set()).add(run)
    stale = [k for k in NOTES if not any((r["run"], r["fault"]) == k for r in rows)]
    if stale: sys.exit(f"fault-wall: NOTES for rows no longer in their recording: {stale}")
    seen = {r["fault"] for r in rows}
    gaps = re.findall(r"(?m)^- \*\*(.+?)\*\*", open(os.path.join(ROOT, "docs/known-gaps.md")).read())
    gap = lambda k: next((g for g in gaps if g.startswith(GAP_OF[k])), None) if k in GAP_OF else None
    return {
        "source": "committed docs/qnx-runs/*.txt (git ls-files), reaction tables printed by tests/qnx_fault_run.py; "
                  "regenerate with scripts/fault-wall.py",
        "fda": {"title": "Examples of Reported Infusion Pump Problems", "url": FDA_URL, "asOf": "2017-12-13",
                "note": "same failure class as a reported problem, not a reproduction of a reported event"},
        "classes": [{"id": i, "title": t, "source": s, "gap": gap(i)} for i, t, s in CLASSES] +
                   ([{"id": "unclassified", "title": "Not classified yet", "source": "ours", "gap": None}]
                    if any(r["class"] == "unclassified" for r in rows) else []),
        "rows": rows,
        "faultGaps": {f: gap(f) for f in sorted(seen) if gap(f)},
        # injected (bench event or patient event) in a committed run, but no row of any reaction table times it
        "untimed": [{"fault": f, "runs": sorted(r)} for f, r in sorted(untimed.items()) if f not in seen],
        "emptyTables": empty,
        # committed logs read but not on the wall (no runner table header); rows/over/fail count any reaction rows in them
        "excluded": excluded,
        "lost": lost,
        "runsRead": [os.path.basename(t)[:-4] for t in txts],
    }

def dump(d): return json.dumps(d, indent=1, ensure_ascii=False) + "\n"

if __name__ == "__main__":
    data = dump(build())
    path = os.path.join(ROOT, OUT)
    if "--check" in sys.argv[1:]:
        old = open(path).read() if os.path.exists(path) else ""
        if old != data:
            sys.exit(f"fault-wall: {OUT} is stale against the committed recordings: run scripts/fault-wall.py and commit it")
        print(f"fault-wall: {OUT} matches the committed recordings")
    else:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        open(path, "w").write(data)
        print(f"fault-wall: wrote {OUT} ({len(json.loads(data)['rows'])} rows)")
