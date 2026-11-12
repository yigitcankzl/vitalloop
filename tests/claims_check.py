#!/usr/bin/env python3
"""Headline numbers in README.md / web/home.html must match the recorded QNX runs they cite.
Each row: (page, text the page shows, recording, regex the recording must match). Run from the repository root."""
import re, sys

R = "docs/qnx-runs/"
CLAIMS = [
    ("README.md", "**Survives**, 1% hypotension", R + "secure-1cpu-all-faults.txt", r"alive=True .*hypotension \(MAP<65\)=1%"),
    ("README.md", "2.0 s after its hang", R + "secure-1cpu-all-faults.txt", r"guardian-hang\s+guardian restarted\s+\d+\s+(1\.[89]\d|2\.0\d)\s+<= 3\.5 s ok"),
    ("README.md", "Every reaction in this run is within budget", R + "secure-1cpu-all-faults.txt", r"(?s)\A(?!.*(OVER|FAIL|no reaction seen)).*\Z"),
    ("README.md", "v1 benched for under-dosing, 7%; v2 never benched, 5%", R + "secure-shock-v1.txt", r"hypotension \(MAP<65\)=7%"),
    ("README.md", "v1 benched for under-dosing, 7%; v2 never benched, 5%", R + "secure-shock-v2.txt", r"hypotension \(MAP<65\)=5%"),
    ("README.md", "6,413 requests served", R + "secure-http-flood.txt", r"6413 requests served .* 0 failed"),
    ("web/home.html", "survives, 1% hypotension, every reaction within budget", R + "secure-1cpu-all-faults.txt", r"(?s)\A(?!.*(OVER|FAIL|no reaction seen)).*alive=True .*hypotension \(MAP<65\)=1%"),
    ("web/home.html", "0.6 s</span><span class=\"t\">guardian back after its crash", R + "secure-1cpu-all-faults.txt", r"guardian-crash\s+guardian restarted\s+\d+\s+0\.[56]\d\s+<= 2\.0 s ok"),
    ("web/home.html", "flat priorities: 62% hypotensive, ends at MAP 38", R + "twin-cpu-hog.txt", r"L: hypotension \(MAP<65\) 62% .*MAP at the end 38\."),
    ("web/home.html", "6,413</span>", R + "secure-http-flood.txt", r"6413 requests served .* 0 failed"),
    ("web/home.html", "5.3%</span>", "docs/mlp-eval.txt", r"(?m)^1000,v2,mlp,[^\n]*,1,5\.3,"),
    ("web/home.html", "v1: 34.1%", "docs/mlp-eval.txt", r"(?m)^1000,v1,mlp,[^\n]*,1,34\.1,"),
    ("docs/submission/devpost.md", "52 events, chain intact", R + "qnx-os-evidence.txt", r"52 events, chain intact"),
    ("docs/submission/devpost.md", "Sent signal 9 to server 2232344.", R + "qnx-os-evidence.txt", r"Sent signal 9 to server 2232344\."),
    ("web/home.html", "6</span><span class=\"t\">frames to kill a runaway", R + "twin-cpu-hog.txt", r"\nR:[\s\S]*901s  fault injected: cpu-hog[\s\S]*907s  watchdog: hung primary killed"),
]

bad = 0
for page, shown, rec, pattern in CLAIMS:
    if shown not in open(page).read():
        print(f"{page}: no longer says {shown!r}: update or remove this row"); bad += 1
    elif not re.search(pattern, open(rec).read()):
        print(f"{page} says {shown!r} but {rec} does not match /{pattern}/"); bad += 1
print(f"{len(CLAIMS) - bad}/{len(CLAIMS)} headline claims backed by their recordings")
sys.exit(1 if bad else 0)
