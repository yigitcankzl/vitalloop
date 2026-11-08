#!/usr/bin/env python3
"""Verify the guardian's black box (/data/vitalloop/log/blackbox.log): every line is "t|event|prev|hash" with
hash = SHA-256("t|event|prev") and prev = the hash of the line before. Any edited, deleted or inserted line breaks the
chain at that point.   tests/verify_blackbox.py blackbox.log"""
import hashlib, sys

prev, n = "0" * 64, 0
for n, line in enumerate(open(sys.argv[1], encoding="utf-8"), 1):
    body, _, h = line.rstrip("\n").rpartition("|")
    if body.rsplit("|", 1)[-1] != prev or hashlib.sha256(body.encode()).hexdigest() != h:
        sys.exit(f"chain broken at line {n}: {line.strip()[:120]}")
    prev = h
print(f"ok: {n} events, chain intact, head {prev[:16]}")
