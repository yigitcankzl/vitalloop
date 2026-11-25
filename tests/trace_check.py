#!/usr/bin/env python3
"""Traceability check of docs/risk.md: every hazard has a risk control and a verification, and every file the table
names exists. A hazard whose verification is still missing must say OPEN; those are listed, not failed.
Then docs/traceability.md (hazard -> requirement -> code -> test -> QNX recording line): every hazard of risk.md has a
row, every row names code and a test (or says why not: "none: ..."), and every reference resolves: [`path:N`](../path#LN) followed by an anchor,
`text` for code and tests or "quote" for a recording, must have that text on line N of that file. A recording cell
without a reference must say why ("none: ...").
  python3 tests/trace_check.py          (exit 1 on a gap)
  python3 tests/trace_check.py --fix    (after code moved: re-point each reference to the first line holding its anchor)"""
import re, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
REF = re.compile(r"\[`([\w./@-]+\.\w+):(\d+)`\]\(\.\./([\w./@-]+)#L(\d+)\) (`[^`]+`|\"[^\"]+\")")


def check(text):
    rows = [l for l in text.splitlines() if re.match(r"\| H\d+ \|", l)]
    errors, open_items = [], []
    for row in rows:
        cells = [c.strip() for c in row.strip("|").split("|")]
        hid, control, verification = cells[0], cells[4], cells[5]
        if not control:
            errors.append(f"{hid}: no risk control")
        if not verification:
            errors.append(f"{hid}: no verification")
        elif verification.startswith("OPEN"):
            open_items.append(f"{hid}: {verification}")
        for path in re.findall(r"`([\w./-]+\.\w+)`", control + " " + verification):
            if "/" in path and not (ROOT / path).exists():
                errors.append(f"{hid}: {path} does not exist")
    return rows, errors, open_items


def check_matrix(text, hazards, root=ROOT, fix=False):
    """Errors in the matrix text (and, with fix, the text with every reference re-pointed to its anchor's first line)."""
    errors, refs = [], 0
    lines = {}

    def src(path):
        if path not in lines:
            p = root / path
            lines[path] = p.read_text(errors="replace").splitlines() if p.is_file() else None
        return lines[path]

    def resolve(m):
        nonlocal refs
        refs += 1
        path, n, link, ln, anchor = m.group(1), int(m.group(2)), m.group(3), int(m.group(4)), m.group(5)[1:-1]
        body = src(path)
        if body is None:
            errors.append(f"{path} does not exist"); return m.group(0)
        if fix:
            n = next((i + 1 for i, l in enumerate(body) if anchor in l), n)
            return f"[`{path}:{n}`](../{path}#L{n}) {m.group(5)}"
        if link != path or ln != n:
            errors.append(f"{path}:{n}: the link points at {link}#L{ln}")
        if not 1 <= n <= len(body) or anchor not in body[n - 1]:
            where = next((i + 1 for i, l in enumerate(body) if anchor in l), None)
            errors.append(f"{path}:{n} does not hold {anchor!r}" + (f" (line {where} does: --fix)" if where else " (not in the file)"))
        return m.group(0)

    out = REF.sub(resolve, text)
    seen = set()
    for row in (l for l in out.splitlines() if re.match(r"\| H\d+ \|", l)):
        cells = [c.strip() for c in row.strip("|").split("|")]
        if len(cells) != 6:
            errors.append(f"{cells[0]}: {len(cells)} cells, 6 expected"); continue
        hid, _, req, code, test, rec = cells
        seen.add(hid)
        if not req: errors.append(f"{hid}: no requirement")
        if not REF.search(code): errors.append(f"{hid}: no code reference")
        if not (REF.search(test) or test.startswith("none: ")): errors.append(f"{hid}: no test reference and no 'none: <why>'")
        if not (re.search(r"\[`docs/qnx-runs/", rec) or rec.startswith("none: ")):
            errors.append(f"{hid}: no QNX recording line and no 'none: <why>'")
    for hid in sorted(set(hazards) - seen, key=lambda h: int(h[1:])):
        errors.append(f"{hid}: in docs/risk.md, not in the matrix")
    return errors, refs, len(seen), out


if __name__ == "__main__":
    # self-check: a missing file and a missing control are caught, OPEN is listed
    _, e, o = check("| H1 | x | s | c |  | `no/such.txt` |\n| H2 | x | s | c | `x` | OPEN: none |")
    assert any("no risk control" in x for x in e) and any("does not exist" in x for x in e) and len(o) == 1
    # self-check of the matrix: a stale line, a missing quote, a missing hazard and a bare recording cell are caught
    t = ("| H1 | x | r | [`tests/trace_check.py:2`](../tests/trace_check.py#L2) `import re` | "
         "[`tests/trace_check.py:1`](../tests/trace_check.py#L1) `#!/usr/bin/env` | [`docs/risk.md:1`](../docs/risk.md#L1) \"no such quote\" |")
    e, n, _, fixed = check_matrix(t, ["H1", "H2"])
    assert n == 3 and any("does not hold 'import re'" in x for x in e) and any("not in the file" in x for x in e)
    assert any("H2: in docs/risk.md" in x for x in e) and any("no QNX recording" in x for x in e)
    n_fixed = int(re.search(r"trace_check\.py:(\d+)`\]\(\.\./tests/trace_check\.py#L\1\) `import re`", check_matrix(t, ["H1"], fix=True)[3]).group(1))
    assert "import re" in Path(__file__).read_text().splitlines()[n_fixed - 1]
    rows, errors, open_items = check((ROOT / "docs/risk.md").read_text())
    print(f"{len(rows)} hazards traced")
    for x in open_items:
        print("open:", x)
    hazards = [re.match(r"\| (H\d+) \|", r).group(1) for r in rows]
    mpath = ROOT / "docs/traceability.md"
    merr, refs, nrows, fixed = check_matrix(mpath.read_text(), hazards, fix="--fix" in sys.argv[1:])
    if "--fix" in sys.argv[1:]:
        mpath.write_text(fixed)
        merr, refs, nrows, _ = check_matrix(fixed, hazards)
    print(f"docs/traceability.md: {nrows} hazards, {refs} file:line references resolved")
    for x in errors + [f"traceability.md: {x}" for x in merr]:
        print("GAP:", x)
    sys.exit(1 if errors or merr or not rows else 0)
