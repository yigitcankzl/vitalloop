#!/usr/bin/env python3
"""Headline numbers in README.md / web/home.html must match the recorded QNX runs they cite.
Each row: (page, text the page shows, recording, regex the recording must match). Run from the repository root."""
import re, sys

R = "docs/qnx-runs/"
F = r"[^{}]*(?:\{[^{}]*\}[^{}]*)*"  # the rest of one JSON frame (one level of nested objects), so a match stays in its frame
RESTARTS_06 = r"(?s)\A(?!.*OVER)(?:.*guardian-crash\s+guardian restarted\s+\d+\s+0\.(?:5[5-9]|6[0-4])\s+<= 2\.0 s ok){5}"
HTTP_FLOOD = r"5782 requests served \(631 MB\), 1365 refused by the cap of 4 concurrent /history replies \(503, by design\), 0 failed"
TWIN = r"L: hypotension \(MAP<65\) 62% .*MAP at the end 38\.3[^\n]*\nR: hypotension 1%, nadir [\d.]+, MAP at the end 78\.6"
CLAIMS = [
    ("README.md", "**Survives**, 0% hypotension", R + "secure-1cpu-all-faults.txt", r"alive=True .*hypotension \(MAP<65\)=0%"),
    ("README.md", "2.0 s after its hang", R + "secure-1cpu-all-faults.txt", r"guardian-hang\s+guardian restarted\s+\d+\s+(1\.[89]\d|2\.0\d)\s+(?:\w+\s+)?<= 3\.5 s ok"),
    ("README.md", "Every reaction in this run is within budget", R + "secure-1cpu-all-faults.txt", r"(?s)\A(?!.*(OVER|FAIL|no reaction seen)).*\Z"),
    ("README.md", "v1 benched for under-dosing, 7%; v2 never benched, 5%", R + "secure-shock-v1.txt", r"hypotension \(MAP<65\)=7%"),
    ("README.md", "v1 benched for under-dosing, 7%; v2 never benched, 5%", R + "secure-shock-v2.txt", r"hypotension \(MAP<65\)=5%"),
    ("README.md", "5,782 requests served (631 MB), 1,365 refused by the cap of 4 concurrent `/history` replies (503, by design), 0 failed", R + "secure-http-flood.txt", HTTP_FLOOD),
    ("web/home.html", "survives, 0% hypotension, every reaction within budget", R + "secure-1cpu-all-faults.txt", r"(?s)\A(?!.*(OVER|FAIL|no reaction seen)).*alive=True .*hypotension \(MAP<65\)=0%"),
    ("web/home.html", "flat priorities: 62% hypotensive, ends at MAP 38", R + "twin-cpu-hog.txt", r"L: hypotension \(MAP<65\) 62% .*MAP at the end 38\."),
    ("web/home.html", "5,782</span>", R + "secure-http-flood.txt", HTTP_FLOOD),
    ("web/home.html", "none failed (1,365 refused by design), no missed deadline", R + "secure-http-flood.txt", r"(?s)\A(?!.*fallback engaged).*1365 refused by the cap .*, 0 failed"),
    ("web/home.html", "5.3%</span>", "docs/mlp-eval.txt", r"(?m)^1000,v2,mlp,[^\n]*,1,5\.3,"),
    ("web/home.html", "v1: 34.1%", "docs/mlp-eval.txt", r"(?m)^1000,v1,mlp,[^\n]*,1,34\.1,"),
    ("docs/submission/devpost.md", "118 events, chain intact", R + "qnx-os-evidence.txt", r"\Aok: 118 events, chain intact"),
    ("docs/submission/devpost.md", "Sent signal 9 to server 10670102.", R + "qnx-os-evidence.txt", r"Server 10670102 timed out\.[^\n]*\n[^\n]*Sent signal 9 to server 10670102\."),
    ("web/home.html", "6</span><span class=\"t\">frames to kill a runaway", R + "twin-cpu-hog.txt", r"\nR:[\s\S]*901s  fault injected: cpu-hog[\s\S]*907s  watchdog: hung primary killed"),
    # results table rows sourced from the re-recorded runs (not the all-faults, self-test, escalate and rollback runs)
    ("README.md", "no missed deadline and no frame missing in the whole run", R + "secure-http-flood.txt", r"(?s)\A(?!.*fallback engaged).*recording: 0 of \d+ frames missing"),
    ("README.md", "each stale command ignored, fallback after 2 frames; 0% hypotension", R + "secure-replay.txt", r"(?s)  901s  fault injected: replay\n\s+903s  stale command ignored: it is for frame 871, this is 902\n\s+904s  stale command ignored: [^\n]* · fallback engaged: deadline missed.*hypotension \(MAP<65\)=0%"),
    ("README.md", "v1 benched for under-dosing, 7%; v2 never benched, 5%", R + "secure-shock-v1.txt", r"fallback engaged: implausible: under-dosing while hypotensive"),
    ("README.md", "v1 benched for under-dosing, 7%; v2 never benched, 5%", R + "secure-shock-v2.txt", r"(?s)\A(?!.*fallback engaged).*hypotension \(MAP<65\)=5%"),
    ("README.md", "tampered refused, broken rejected, v2 live on clinician confirmation", R + "secure-model-update.txt", r"(?s)model v2-tampered refused: signature invalid.*model v3 rejected.*waiting for clinician confirmation.*clinician: model v2 confirmed: now live"),
    ("README.md", "survives a guardian crash; 11% hypotension", R + "secure-clinician.txt", r"(?s)clinician took over: pump at 120 mL/min.*guardian restarted: [^\n]*clinician \(manual\) active.*alive=True .*hypotension \(MAP<65\)=11%"),
    ("README.md", "a 900 mL request held at 302 mL (4 mL/kg", R + "secure-bed-icu.json", r"\A(?!.*?\"fault\": \"vent-tv\"" + F + r"\"tv\": (?!302,)).*\"fault\": \"vent-tv\"" + F + r"\"tv\": 302, \"pbw\": 75\.4"),
    ("docs/submission/devpost.md", "a 900 mL ventilator request is held at 302 mL (4 mL/kg)", R + "secure-bed-icu.json", r"\A(?!.*?\"fault\": \"vent-tv\"" + F + r"\"tv\": (?!302,)).*\"fault\": \"vent-tv\"" + F + r"\"tv\": 302, \"pbw\": 75\.4"),
    ("docs/bedside.md", "plateau > 30 for 0.6%; SpO2 < 88 for 4.8%", R + "secure-bed-icu.txt", r"bedside icu: SpO2<88 4\.8% .*\(>30 for 0\.6%\)"),
    ("docs/bedside.md", "min SpO2 93.9", R + "secure-bed-ward.txt", r"bedside ward: .*min SpO2 93\.9 "),
    ("docs/bedside.md", "SpO2 falls to 80.1", R + "secure-bed-apnea.txt", r"bedside ward: .*min SpO2 80\.1 "),
    ("docs/bedside.md", "17 s after the obstruction", R + "secure-bed-apnea.txt", r"(?s) 1201s  fault injected: airway-obstruction.* 1218s  alarm: no breath"),
    ("README.md", "plateau above 30 for 0.6%; its attack on the other therapies refused", R + "secure-bed-icu.txt", r"(?s)vent-rogue: /dev/infusion/primary refused \(Operation not permitted\) · /dev/pump0 refused \(Operation not permitted\) · /dev/infusion/pca refused \(Operation not permitted\).*\(>30 for 0\.6%\)"),
    ("README.md", "runaway basal held at the ordered 0.3 µg/min", R + "secure-bed-ward.json", r"\A(?!.*?\"fault\": \"pca-runaway\"" + F + r"\"fentanyl\": (?!0\.3,|0\.0,)).*\"fault\": \"pca-runaway\"" + F + r"\"fentanyl\": 0\.3,"),
    ("README.md", "opioid and sedative held 26 s after midazolam slows breathing", R + "secure-bed-ward.txt", r"  901s  fault injected: sedation\n(?:[^\n]*\n)*?  927s  PCA: interlock: opioid and sedative held"),
    ("README.md", "leak alarm in 30 s", R + "secure-bed-leak.txt", r" 1201s  fault injected: vent-leak\n 1231s  alarm: ventilator: low exhaled volume"),
    ("README.md", "apnea (SpO2 80.1)", R + "secure-bed-apnea.txt", r"bedside ward: SpO2<88 [\d.]+% min SpO2 80\.1 "),
    ("README.md", "\"no breath: open the airway, ventilate; consider naloxone\" in 17 s", R + "secure-bed-apnea.txt", r" 1201s  fault injected: airway-obstruction\n 1218s  alarm: no breath: open the airway, ventilate; consider naloxone"),
    ("README.md", "\"low response to fluid\" alarm after 86 s; recovers after decompression; 4%", R + "secure-pneumothorax.txt", r"(?s)alarm: saturated: low response to fluid.*\npneumothorax    alarm: saturated             86 .*\ndecompress      alarm cleared .*hypotension \(MAP<65\)=4%"),
    ("README.md", "artifact rejected, drift caught by the cuff after 13 frames, 0%", R + "secure-sensor-faults.txt", r"(?s)  601s  fault injected: sensor-drift\n.*  614s  a-line shifted by \d+ mmHg and stayed: distrusted until the cuff confirms.* 1302s  a-line artifact rejected.*hypotension \(MAP<65\)=0%"),
    ("README.md", "dies at 24:00", R + "plain-no-treatment.txt", r" 1440s  patient died"),
    # README lede: three one-line proofs
    ("README.md", "the patient is hypotensive 62% of the run; with it every call gets `EPERM`, 0%", R + "open-rogue-signal.txt", r"hypotension \(MAP<65\)=62% "),
    ("README.md", "the patient is hypotensive 62% of the run; with it every call gets `EPERM`, 0%", R + "secure-rogue-signal.txt", r"(?s)SIGSTOP guardian refused \(Operation not permitted\) · SIGKILL pump refused \(Operation not permitted\).*hypotension \(MAP<65\)=0%"),
    ("README.md", "62% hypotension with flat priorities, 1% with the plan", R + "twin-cpu-hog.txt", r"L: hypotension \(MAP<65\) 62% [^\n]*\nR: hypotension 1%,"),
    ("README.md", "rejected in shadow after 5 frames, and the fix goes live only when a clinician confirms it", R + "secure-model-update.txt", r"(?s)model v2-tampered refused: signature invalid.*  673s  model v3: signature verified, running in shadow[^\n]*\n  678s  model v3 rejected.*clinician: model v2 confirmed: now live"),
    # devpost
    ("docs/submission/devpost.md", "Thirteen seconds in, it has the pump at 99 mL/min", R + "secure-shock-v1.json", r"\{\"t\": 913, \"map\": 59\.[0-4]," + F + r"\"pump\": (?:98\.[5-9]|99\.[0-4]), \"pumpCmd\": [\d.]+, \"active\": \"primary\""),
    ("docs/submission/devpost.md", "pressure at 59, and nothing inside it knows", R + "secure-shock-v1.json", r"\{\"t\": 913, \"map\": 59\.[0-4],"),
    ("docs/submission/devpost.md", "Fourteen seconds after arrival a guardian benches it", R + "secure-shock-v1.txt", r"(?s)  914s  fallback engaged: implausible: under-dosing while hypotensive.*patient's arrival at 900 s"),
    ("docs/submission/devpost.md", "the fallback drives the pump to 220 mL/min", R + "secure-shock-v1.json", r"\"pump\": 220\.0, \"pumpCmd\": 220\.0, \"active\": \"fallback\""),
    ("docs/submission/devpost.md", "v3 is rejected in shadow after 5 frames, v2 passes after 120", R + "secure-model-update.txt", r"(?s)  673s  model v3: signature verified, running in shadow[^\n]*\n  678s  model v3 rejected.*model v2 passed after 120 frames in shadow"),
    ("docs/submission/devpost.md", "refused, a signed but broken v3", R + "secure-model-update.txt", r"model v2-tampered refused: signature invalid"),
    ("docs/submission/devpost.md", "The next shock patient: 5% hypotension against v1's 7%, never benched.", R + "secure-shock-v2.txt", r"(?s)\A(?!.*fallback engaged).*hypotension \(MAP<65\)=5%"),
    ("docs/submission/devpost.md", "The next shock patient: 5% hypotension against v1's 7%, never benched.", R + "secure-shock-v1.txt", r"hypotension \(MAP<65\)=7%"),
    ("docs/submission/devpost.md", "without the policy MAP falls to 33.1, hypotensive 62% of the run", R + "open-rogue-signal.txt", r"hypotension \(MAP<65\)=62% MAP nadir=33\.1 "),
    ("docs/submission/devpost.md", "refused, 0%.", R + "secure-rogue-signal.txt", r"(?s)SIGSTOP guardian refused \(Operation not permitted\) · SIGKILL pump refused \(Operation not permitted\).*hypotension \(MAP<65\)=0%"),
    ("docs/submission/devpost.md", "62% hypotension ending at MAP 38.3, against 1% ending", R + "twin-cpu-hog.txt", TWIN),
    ("docs/submission/devpost.md", "the same bug ends at MAP 38.3 with flat priorities and 78.6 with the plan", R + "twin-cpu-hog.txt", TWIN),
    ("docs/submission/devpost.md", "it runs norepinephrine at 100 µg/min", R + "open-bed-icu.json", r"\"pressor\": 100\.0,"),
    ("docs/submission/devpost.md", "three opens, three `EPERM`", R + "secure-bed-icu.txt", r"vent-rogue: /dev/infusion/primary refused \(Operation not permitted\) · /dev/pump0 refused \(Operation not permitted\) · /dev/infusion/pca refused \(Operation not permitted\)"),
]

bad = 0
for page, shown, rec, pattern in CLAIMS:
    if shown not in open(page).read():
        print(f"{page}: no longer says {shown!r}: update or remove this row"); bad += 1
    elif not re.search(pattern, open(rec).read()):
        print(f"{page} says {shown!r} but {rec} does not match /{pattern}/"); bad += 1
print(f"{len(CLAIMS) - bad}/{len(CLAIMS)} headline claims backed by their recordings")
sys.exit(1 if bad else 0)
