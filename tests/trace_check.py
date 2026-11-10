#!/usr/bin/env python3
"""Traceability check of docs/risk.md: every hazard has a risk control and a verification, and every file the table
names exists. A hazard whose verification is still missing must say OPEN; those are listed, not failed.
  python3 tests/trace_check.py        (exit 1 on a gap)"""
import re, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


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


if __name__ == "__main__":
    # self-check: a missing file and a missing control are caught, OPEN is listed
    _, e, o = check("| H1 | x | s | c |  | `no/such.txt` |\n| H2 | x | s | c | `x` | OPEN: none |")
    assert any("no risk control" in x for x in e) and any("does not exist" in x for x in e) and len(o) == 1
    rows, errors, open_items = check((ROOT / "docs/risk.md").read_text())
    print(f"{len(rows)} hazards traced")
    for x in open_items:
        print("open:", x)
    for x in errors:
        print("GAP:", x)
    sys.exit(1 if errors or not rows else 0)
