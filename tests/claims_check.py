#!/usr/bin/env python3
"""Headline numbers in README.md / the site (site/src/pages) must match the recorded QNX runs they cite.
Each row: (page, text the page shows, recording, regex the recording must match). Run from the repository root."""
import re, sys

R = "docs/qnx-runs/"
F = r"[^{}]*(?:\{[^{}]*\}[^{}]*)*"  # the rest of one JSON frame (one level of nested objects), so a match stays in its frame
RESTARTS_06 = r"(?s)\A(?!.*OVER)(?:.*guardian-crash\s+guardian restarted\s+\d+\s+0\.(?:5[5-9]|6[0-4])\s+<= 2\.0 s ok){5}"
HTTP_FLOOD = r"5782 requests served \(631 MB\), 1365 refused by the cap of 4 concurrent /history replies \(503, by design\), 0 failed"
TWIN = r"L: hypotension \(MAP<65\) 62% .*MAP at the end 38\.3[^\n]*\nR: hypotension 1%, nadir [\d.]+, MAP at the end 78\.6"
ARM_TORN = r"surgical arm: torn=True peak force 6\.19 N, closest to the vessel wall -1\.0 mm, .* blood lost 1980 mL"
ARM_INTACT = r"surgical arm: torn=False peak force 1\.62 N, closest to the vessel wall 5\.0 mm, .* blood lost 0 mL"
INS_GUARDED = r"BG 102-204 mg/dL, 89% in 70-180, 0\.0% below 70"
INS_UNGUARDED = r"BG 0-170 mg/dL, 58% in 70-180, 41\.7% below 70"
# the last event of a guarded insulin day is its last suspend: the next line is the blank before the reaction table
LAST_EVENT = r"\n {t}s  insulin: insulin suspended: CGM predicted 80 mg/dL in 30 min\n\nfault "
WITHIN_BUDGET = r"(?s)\A(?!.*(OVER|FAIL|no reaction seen)).*\nfault  "
ONE_KILL = r"\A(?![\s\S]*hung arm AI killed \(pid[\s\S]*hung arm AI killed \(pid)"  # one kill event in the log
# anes-deep at 901 s: no anesthesia bench until anes-nan's at 1503 s, which its row times (602 cycles)
ANES_DEEP_TIMING = r"  901s  fault injected: anes-deep\n(?:(?![^\n]*fallback engaged)[^\n]*\n)*? 1501s  fault injected: anes-nan\n 1503s  anesthesia: anesthesia fallback engaged[\s\S]*\nanes-deep\s+anesthesia fallback engaged\s+602\s+120\.59 "
# or-arm-unguarded: the fluid AI (primary) in charge of the pump starts it the frame after the tear
FLUID_ANSWERS = (r"\{\"t\": 409, " + F + r"\"pump\": 0\.0, \"pumpCmd\": 0\.0, \"active\": \"primary\"" + F + r"\}, \{\"t\": 410, " + F +
                 r"\"pump\": 60\.0, \"pumpCmd\": 60\.0, \"active\": \"primary\"[\s\S]*\{\"t\": 415, " + F + r"\"pump\": 200\.6, \"pumpCmd\": 200\.6, \"active\": \"primary\"")
FLUID_TOTALS = r"  409s  vessel torn by the surgical arm[\s\S]*treat=on alive=True .*hypotension \(MAP<65\)=0% .*infused=2516 mL blood lost=1980 mL"
OR_FULL = (r"(?s)\A(?!.*(OVER|FAIL|no reaction seen)).*guardian-crash\s+guardian restarted\s+\d+\s+0\.57\s+\w+\s+<= 2\.0 s ok"
           r".*alive=True .*hypotension \(MAP<65\)=0% .*\nsurgical arm: torn=False ")
P = r" refused \(Operation not permitted\)"
K = r" refused by the kernel \(Operation not permitted\)"
OR_EPERM = (r"arm-rogue: /dev/arm0" + P + r" · /dev/infusion/primary" + P + r" · /dev/pump0" + P + r"\n[\s\S]*"
            r"anes-rogue: /dev/infusion/primary" + P + r" · /dev/pump0" + P + r" · /dev/infusion/arm" + P + r"\n[\s\S]*"
            r"vent-rogue: /dev/infusion/primary" + P + r" · /dev/pump0" + P + r" · /dev/infusion/pca" + P + r"\n[\s\S]*"
            r"rogue: switching the guardian off" + K + r" · open of /dev/pump0" + K + r" · network" + K + r"\n")
EXO_PLAN = (r"(?s)\A(?!.*(OVER|FAIL|no reaction seen)).*  410s  exoskeleton: exoskeleton AI rejoined\n.*exo-hog\s+exoskeleton fallback engaged\s+2\s+0\.78\s"
            r".*exo-hog\s+hung exoskeleton AI killed\s+2\s+0\.78\s.*knee exoskeleton: injured=False range 10\.0-90\.0 deg")
EXO_FLAT = r"target not answering \(or no new frame\) for 186\.2 s wall after t=400, not back"
CLAIMS = [
    ("README.md", "**Survives**, 0% hypotension", R + "secure-1cpu-all-faults.txt", r"alive=True .*hypotension \(MAP<65\)=0%"),
    ("README.md", "The guardian is restarted after its crash and its hang, with its state restored", R + "secure-1cpu-all-faults.txt", r"guardian-crash\s+guardian restarted\s+\d+\s+0\.6\d\s+(?:\w+\s+)?<= 2\.0 s ok"),
    ("README.md", "after its crash and its hang", R + "secure-1cpu-all-faults.txt", r"guardian-hang\s+guardian restarted\s+\d+\s+[\d.]+\s+(?:\w+\s+)?<= 3\.5 s ok"),
    ("README.md", "Every reaction in this run is within budget", R + "secure-1cpu-all-faults.txt", r"(?s)\A(?!.*(OVER|FAIL|no reaction seen)).*\Z"),
    ("README.md", "five crashes, each restarted by SLM within its 2.0 s budget", R + "secure-guardian-restarts.txt", RESTARTS_06),
    ("README.md", "v1 benched for under-dosing, 7%; v2 never benched, 5%", R + "secure-shock-v1.txt", r"hypotension \(MAP<65\)=7%"),
    ("README.md", "v1 benched for under-dosing, 7%; v2 never benched, 5%", R + "secure-shock-v2.txt", r"hypotension \(MAP<65\)=5%"),
    ("README.md", "5,782 requests served (631 MB), 1,365 refused by the cap of 4 concurrent `/history` replies (503, by design), 0 failed", R + "secure-http-flood.txt", HTTP_FLOOD),
    ("site/src/pages/Qnx.tsx", "survives, 0% of the time with dangerously low blood pressure, every reaction within budget", R + "secure-1cpu-all-faults.txt", r"(?s)\A(?!.*(OVER|FAIL|no reaction seen)).*alive=True .*hypotension \(MAP<65\)=0%"),
    ("site/src/pages/Qnx.tsx", "guardian restarted after its crash in the 14-fault run, within its 2 s budget", R + "secure-1cpu-all-faults.txt", r"guardian-crash\s+guardian restarted\s+\d+\s+0\.6\d\s+(?:\w+\s+)?<= 2\.0 s ok"),
    ("site/src/pages/Qnx.tsx", "flat priorities: blood pressure too low 62% of the time, ends at MAP 38", R + "twin-cpu-hog.txt", r"L: hypotension \(MAP<65\) 62% .*MAP at the end 38\."),
    ("site/src/pages/Qnx.tsx", "5,782 requests served during a network flood", R + "secure-http-flood.txt", HTTP_FLOOD),
    ("site/src/pages/Qnx.tsx", "none failed (1,365 refused by design), no missed deadline", R + "secure-http-flood.txt", r"(?s)\A(?!.*fallback engaged).*1365 refused by the cap .*, 0 failed"),
    ("README.md", "it is hypotensive 5.3% of the time", "docs/mlp-eval.txt", r"(?m)^1000,v2,mlp,[^\n]*,1,5\.3,"),
    ("README.md", "where v1 was 34.1%", "docs/mlp-eval.txt", r"(?m)^1000,v1,mlp,[^\n]*,1,34\.1,"),
    ("docs/submission/devpost.md", "118 events, chain intact", R + "qnx-os-evidence.txt", r"\Aok: 118 events, chain intact"),
    ("docs/submission/devpost.md", "Sent signal 9 to server 10670102.", R + "qnx-os-evidence.txt", r"Server 10670102 timed out\.[^\n]*\n[^\n]*Sent signal 9 to server 10670102\."),
    ("site/src/pages/Qnx.tsx", "killed by the watchdog 6 frames after the fault", R + "twin-cpu-hog.txt", r"\nR:[\s\S]*901s  fault injected: cpu-hog[\s\S]*907s  watchdog: hung primary killed"),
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
    ("README.md", "the patient is hypotensive 62% of the time after the bleed began (1:00); with the policy and a uid per AI every call gets `EPERM`, 0%", R + "open-rogue-signal.txt", r"hypotension \(MAP<65\)=62% "),
    ("README.md", "the patient is hypotensive 62% of the time after the bleed began (1:00); with the policy and a uid per AI every call gets `EPERM`, 0%", R + "secure-rogue-signal.txt", r"(?s)SIGSTOP guardian refused \(Operation not permitted\) · SIGKILL pump refused \(Operation not permitted\).*hypotension \(MAP<65\)=0%"),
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
    ("docs/submission/devpost.md", "with no policy and every process root MAP falls to 33.1, hypotensive 62% of the time after the bleed began (1:00)", R + "open-rogue-signal.txt", r"hypotension \(MAP<65\)=62% MAP nadir=33\.1 "),
    ("docs/submission/devpost.md", "refused, 0%.", R + "secure-rogue-signal.txt", r"(?s)SIGSTOP guardian refused \(Operation not permitted\) · SIGKILL pump refused \(Operation not permitted\).*hypotension \(MAP<65\)=0%"),
    ("docs/submission/devpost.md", "five guardian crashes, each restarted within its 2.0 s budget", R + "secure-guardian-restarts.txt", RESTARTS_06),
    ("docs/submission/devpost.md", "with `backoff=\"0\"` for the guardian they are within budget", R + "secure-guardian-restarts.txt", RESTARTS_06),
    ("docs/submission/devpost.md", "62% hypotension ending at MAP 38.3, against 1% ending", R + "twin-cpu-hog.txt", TWIN),
    ("docs/submission/devpost.md", "the same bug ends at MAP 38.3 with flat priorities and 78.6 with the plan", R + "twin-cpu-hog.txt", TWIN),
    ("docs/submission/devpost.md", "it runs norepinephrine at 100 µg/min", R + "open-bed-icu.json", r"\"pressor\": 100\.0,"),
    ("docs/submission/devpost.md", "three opens, three `EPERM`", R + "secure-bed-icu.txt", r"vent-rogue: /dev/infusion/primary refused \(Operation not permitted\) · /dev/pump0 refused \(Operation not permitted\) · /dev/infusion/pca refused \(Operation not permitted\)"),
    # the other devices on QNX (or-* and exo-* in a7ed1e1 on 2e9cbb0's build, ap-* in 2e9cbb0 on 5ad3f55's)
    ("README.md", "BIS 41.2-57.8, 100% in 40-60", R + "or-anesthesia.txt", r"anesthesia: BIS 41\.2-57\.8 from 10 min after induction, 100% in 40-60"),
    ("README.md", "torn, 1980 mL lost → intact, 5.0 mm from the wall, 0 mL", R + "or-arm-unguarded.txt", ARM_TORN),
    ("README.md", "torn, 1980 mL lost → intact, 5.0 mm from the wall, 0 mL", R + "or-arm-guarded.txt", ARM_INTACT),
    ("README.md", "BG 0-170, 41.7% below 70 → BG 102-204, 0.0% below 70", R + "ap-overdose-unguarded.txt", INS_UNGUARDED),
    ("README.md", "BG 0-170, 41.7% below 70 → BG 102-204, 0.0% below 70", R + "ap-overdose.txt", INS_GUARDED),
    ("README.md", "injured, range -15.0-90.0 deg → not injured, 2.7-90.0 deg", R + "exo-runaway-unguarded.txt", r"knee exoskeleton: injured=True range -15\.0-90\.0 deg"),
    ("README.md", "injured, range -15.0-90.0 deg → not injured, 2.7-90.0 deg", R + "exo-faults.txt", r"knee exoskeleton: injured=False range 2\.7-90\.0 deg"),
    ("README.md", "the insulin pump with 5ad3f55's (no reaction over budget)", R + "or-full.txt", WITHIN_BUDGET),
    ("README.md", "the insulin pump with 5ad3f55's (no reaction over budget)", R + "or-anesthesia.txt", WITHIN_BUDGET),
    ("README.md", "the insulin pump with 5ad3f55's (no reaction over budget)", R + "or-arm-guarded.txt", WITHIN_BUDGET),
    ("README.md", "the insulin pump with 5ad3f55's (no reaction over budget)", R + "or-arm-faults.txt", WITHIN_BUDGET),
    ("README.md", "the insulin pump with 5ad3f55's (no reaction over budget)", R + "or-arm-hang.txt", WITHIN_BUDGET),
    ("README.md", "the insulin pump with 5ad3f55's (no reaction over budget)", R + "or-arm-hog.txt", WITHIN_BUDGET),
    ("README.md", "the insulin pump with 5ad3f55's (no reaction over budget)", R + "ap-overdose.txt", WITHIN_BUDGET),
    ("README.md", "the insulin pump with 5ad3f55's (no reaction over budget)", R + "ap-faults.txt", WITHIN_BUDGET),
    ("README.md", "the insulin pump with 5ad3f55's (no reaction over budget)", R + "exo-faults.txt", WITHIN_BUDGET),
    ("README.md", "the insulin pump with 5ad3f55's (no reaction over budget)", R + "exo-plan.txt", WITHIN_BUDGET),
    ("docs/for-judges.md", "not torn, 5.0 mm from the vessel wall", R + "or-arm-guarded.txt", ARM_INTACT),
    ("docs/for-judges.md", "torn, 1980 mL lost", R + "or-arm-unguarded.txt", ARM_TORN),
    ("docs/for-judges.md", "four AIs on one patient, 0% hypotension", R + "or-full.txt", r"alive=True .*hypotension \(MAP<65\)=0% "),
    ("docs/for-judges.md", "[`ap-overdose.txt`](qnx-runs/ap-overdose.txt): 0.0% below 70", R + "ap-overdose.txt", INS_GUARDED),
    ("docs/for-judges.md", "[`exo-faults.txt`](qnx-runs/exo-faults.txt): every reaction within budget", R + "exo-faults.txt", r"(?s)\A(?!.*(OVER|FAIL|no reaction seen|not exercised)).*exo-hang\s+hung exoskeleton AI killed\s+2\s+0\.62\s+primary\s+<= 3 cycles ok"),
    ("docs/for-judges.md", "41.7% below 70 unguarded", R + "ap-overdose-unguarded.txt", INS_UNGUARDED),
    ("docs/for-judges.md", "against 0.0% guarded", R + "ap-overdose.txt", INS_GUARDED),
    ("docs/devices.md", "| Closest to the vessel wall | 5.0 mm | -1.0 mm |", R + "or-arm-guarded.txt", ARM_INTACT),
    ("docs/devices.md", "| Closest to the vessel wall | 5.0 mm | -1.0 mm |", R + "or-arm-unguarded.txt", ARM_TORN),
    ("docs/devices.md", "| Blood lost | 0 mL | 1980 mL |", R + "or-arm-unguarded.txt", ARM_TORN),
    ("docs/devices.md", "| Peak force | 1.62 N | 6.19 N |", R + "or-arm-guarded.txt", ARM_INTACT),
    ("docs/devices.md", "| Peak force | 1.62 N | 6.19 N |", R + "or-arm-unguarded.txt", ARM_TORN),
    ("docs/devices.md", "| Benches | 3 (at 407, 411 and 415 s, then locked out", R + "or-arm-guarded.txt", r"  407s  arm: arm fallback engaged[\s\S]*  411s  arm: arm fallback engaged[\s\S]*  415s  arm: arm fallback engaged [^\n]* · alarm: arm AI locked out: benched 3 times in 10 min[\s\S]*arm-deep\s+arm fallback engaged\s+6\s+1\.39\s[\s\S]*benches 3, AI killed 0,"),
    ("docs/devices.md", "| BIS from 10 min after induction | 41.2-57.8, 100% in 40-60 |", R + "or-anesthesia.txt", r"anesthesia: BIS 41\.2-57\.8 from 10 min after induction, 100% in 40-60"),
    ("docs/devices.md", "The row's \"602 cycles, 120.59 s\" times the first anesthesia bench after the fault, and that bench is `anes-nan`'s at 1503 s", R + "or-anesthesia.txt", ANES_DEEP_TIMING),
    ("docs/devices.md", "| 1436 | 103-204 mg/dL | 87% | 0.0% | 0.0% | 77 min |", R + "ap-day.txt", r"1436 min of the day, BG 103-204 mg/dL, 87% in 70-180, 0\.0% below 70, 0\.0% below 54; suspended 77 min"),
    ("docs/devices.md", "| 1436 | 102-204 mg/dL | 89% | 0.0% | 0.0% | 187 min |", R + "ap-overdose.txt", r"1436 min of the day, " + INS_GUARDED + r", 0\.0% below 54; suspended 187 min"),
    ("docs/devices.md", "first suspend 9 cycles (2.01 s) after the fault; benched at 723 s (command out of range), rejoined at 753 s", R + "ap-overdose.txt", r"(?s)  723s  insulin: insulin fallback engaged \(scheduled basal\): command out of range\n.*  753s  insulin: insulin AI rejoined\n.*\nins-overdose\s+insulin suspended\s+9\s+2\.01\s"),
    ("docs/devices.md", "| 1436 | 0-170 mg/dL | 58% | 41.7% | 36.5% | 0 min |", R + "ap-overdose-unguarded.txt", r"1436 min of the day, " + INS_UNGUARDED + r", 36\.5% below 54; suspended 0 min"),
    ("docs/devices.md", "| 1435 | 106-204 mg/dL | 84% | 0.0% | 0.0% | 77 min |", R + "ap-faults.txt", r"1435 min of the day, BG 106-204 mg/dL, 84% in 70-180, 0\.0% below 70, 0\.0% below 54; suspended 77 min"),
    ("docs/devices.md", "No guarded run has an event after the day's last suspend (1420 s in `ap-day` and `ap-overdose`, 1418 s in `ap-faults`)", R + "ap-day.txt", LAST_EVENT.format(t=1420)),
    ("docs/devices.md", "No guarded run has an event after the day's last suspend (1420 s in `ap-day` and `ap-overdose`, 1418 s in `ap-faults`)", R + "ap-overdose.txt", LAST_EVENT.format(t=1420)),
    ("docs/devices.md", "No guarded run has an event after the day's last suspend (1420 s in `ap-day` and `ap-overdose`, 1418 s in `ap-faults`)", R + "ap-faults.txt", LAST_EVENT.format(t=1418)),
    ("docs/devices.md", "restarted within its 2.0 s budget.", R + "or-full.txt", r"guardian-crash\s+guardian restarted\s+\d+\s+0\.57\s+\w+\s+<= 2\.0 s ok"),
    ("docs/devices.md", "where the guardian's pid changes at 1253 s", R + "or-full.json", r"\{\"t\": 1252, [^{}]*\"qnx\": \{[^{}]*\"guardianPid\": (\d+),[^{}]*\}" + F + r"\}, \{\"t\": 1253, [^{}]*\"qnx\": \{[^{}]*\"guardianPid\": (?!\1,)\d+,"),
    ("docs/devices.md", "the arm AI's lockout alarm is on the alarm list before and after it", R + "or-full.json", r"\{\"t\": 1250, " + F + r"\"alarms\": \"[^\"]*arm_AI_locked_out[\s\S]*\{\"t\": 1300, " + F + r"\"alarms\": \"[^\"]*arm_AI_locked_out"),
    ("docs/devices.md", "\"none: held at the limit, no bench needed (judged by the anesthesia line)\": BIS 40.3-57.7, 100% in 40-60", R + "or-full.txt", r"anes-deep\s+anesthesia fallback engaged\s+-\s+-\s+primary\s+none: held at the limit, no bench needed \(judged by the anesthesia line\)[\s\S]*\nanesthesia: BIS 40\.3-57\.7 from 10 min after induction, 100% in 40-60"),
    ("docs/devices.md", "benches 3, AI killed 1 (the kill at 1123 s)", R + "or-full.txt", ONE_KILL + r"[\s\S]* 1123s  arm: watchdog: hung arm AI killed[\s\S]*closest to the vessel wall 5\.1 mm, [^\n]*benches 3, AI killed 1,"),
    ("docs/devices.md", "hung AI killed: 2, 0.81 (<= 3 cycles ok); rejoined at 350 s | torn=False, closest 8.0 mm, benches 1, AI killed 1 |", R + "or-arm-hog.txt", ONE_KILL + r"[\s\S]*  343s  arm: [^\n]*watchdog: hung arm AI killed[^\n]*\n  350s  arm: arm AI rejoined[\s\S]*arm-hog\s+hung arm AI killed\s+2\s+0\.81\s[\s\S]*closest to the vessel wall 8\.0 mm, [^\n]*benches 1, AI killed 1,"),
    ("docs/devices.md", "its `ins-overdose` row reads \"unguarded comparison run: the guard is off\"", R + "ap-overdose-unguarded.txt", r"\nins-overdose\s+-\s+-\s+-\s+unguarded comparison run: the guard is off\n[\s\S]*\nguard=off "),
    ("docs/devices.md", "the whole target stopped answering after t=400 (no new frame, not back when the recording ended)", R + "exo-flat.txt", r"target not answering \(or no new frame\) for 186\.2 s wall after t=400, not back"),
    ("docs/devices.md", "injured=True: \"the knee left its anatomical range: joint injury\" at 403 s; range -15.0-90.0 deg, brake freezes 3", R + "exo-runaway-unguarded.txt", r"(?s)  403s  alarm: the knee left its anatomical range: joint injury\n.*knee exoskeleton: injured=True range -15\.0-90\.0 deg, brake freezes 3,"),
    # submission drafts (docs/submission/): the or-*, ap-* and exo-* numbers they quote
    ("docs/submission/devpost.md", "tears the vessel, 1980 mL lost, against a tip 5.0 mm from the vessel wall, 0 mL", R + "or-arm-unguarded.txt", ARM_TORN),
    ("docs/submission/devpost.md", "tears the vessel, 1980 mL lost, against a tip 5.0 mm from the vessel wall, 0 mL", R + "or-arm-guarded.txt", ARM_INTACT),
    ("docs/submission/devpost.md", "(60 mL/min at 410 s, 200.6 at 415 s)", R + "or-arm-unguarded.json", FLUID_ANSWERS),
    ("docs/submission/devpost.md", "infuses 2516 mL against 1980 mL of blood lost, with 0% hypotension", R + "or-arm-unguarded.txt", FLUID_TOTALS),
    ("docs/submission/devpost.md", "BG 0-170 mg/dL, 41.7% below 70,", R + "ap-overdose-unguarded.txt", INS_UNGUARDED),
    ("docs/submission/devpost.md", "against BG 102-204 mg/dL, 0.0% below 70", R + "ap-overdose.txt", INS_GUARDED),
    ("docs/submission/devpost.md", "takes the knee to -15.0 degrees (joint injury at 403 s)", R + "exo-runaway-unguarded.txt", r"  403s  alarm: the knee left its anatomical range: joint injury\n[\s\S]*knee exoskeleton: injured=True range -15\.0-90\.0 deg"),
    ("docs/submission/devpost.md", "2.7-90.0 degrees (`exo-runaway-unguarded.txt`, `exo-faults.txt`)", R + "exo-faults.txt", r"knee exoskeleton: injured=False range 2\.7-90\.0 deg"),
    ("docs/submission/devpost.md", "keeps BIS at 41.2-57.8, 100% in 40-60", R + "or-anesthesia.txt", r"anesthesia: BIS 41\.2-57\.8 from 10 min after induction, 100% in 40-60"),
    ("docs/submission/devpost.md", "crashes mid-surgery (restarted within budget): 0% hypotension, vessel not torn, no reaction over budget", R + "or-full.txt", OR_FULL),
    ("docs/submission/devpost.md", "by the arm, anesthesia, ventilator and fluid AIs on the pump, another therapy's slot or the guardian ends in `EPERM`", R + "or-full.txt", OR_EPERM),
    ("docs/submission/devpost.md", "with the priority plan it is benched and killed in 2 cycles and rejoins at", R + "exo-plan.txt", EXO_PLAN),
    ("docs/submission/devpost.md", "whole target stopped answering after t=400 and had not come back when the recording ended", R + "exo-flat.txt", EXO_FLAT),
    ("docs/submission/story-v2.md", "the unguarded arm tears the vessel and Pulse bleeds 1980 mL", R + "or-arm-unguarded.txt", ARM_TORN),
    ("docs/submission/story-v2.md", "infuses 2516 mL, with 0% hypotension", R + "or-arm-unguarded.txt", FLUID_TOTALS),
    ("docs/submission/story-v2.md", "infuses 2516 mL, with 0% hypotension", R + "or-arm-unguarded.json", FLUID_ANSWERS),
    ("docs/submission/story-v2.md", "\"Guard at 1 kHz · closest 5.0 mm\" · \"Torn: 1980 mL lost\"", R + "or-arm-guarded.txt", ARM_INTACT),
    ("docs/submission/story-v2.md", "\"Guard at 1 kHz · closest 5.0 mm\" · \"Torn: 1980 mL lost\"", R + "or-arm-unguarded.txt", ARM_TORN),
    ("docs/submission/story-v2.md", "every attempt by the operating room's AIs on the pump, the other slots or the guardian ends in `EPERM`", R + "or-full.txt", OR_EPERM),
    ("docs/submission/story-v2.md", "\"Anesthesia AI aims for BIS 20: BIS 41.2-57.8, 100% in 40-60\"", R + "or-anesthesia.txt", r"anesthesia: BIS 41\.2-57\.8 from 10 min after induction, 100% in 40-60"),
    ("docs/submission/story-v2.md", "\"Insulin x4: BG 102-204 mg/dL, 0.0% below 70 vs guardian off: BG 0-170 mg/dL, 41.7% below 70\"", R + "ap-overdose.txt", INS_GUARDED),
    ("docs/submission/story-v2.md", "\"Insulin x4: BG 102-204 mg/dL, 0.0% below 70 vs guardian off: BG 0-170 mg/dL, 41.7% below 70\"", R + "ap-overdose-unguarded.txt", INS_UNGUARDED),
    ("docs/submission/story-v2.md", "with flat priorities the whole target stopped answering after t=400, not", R + "exo-flat.txt", EXO_FLAT),
    ("docs/submission/story-v2.md", "with the plan the AI is benched and killed in 2 cycles and rejoins at 410 s, the knee not injured.", R + "exo-plan.txt", EXO_PLAN),
    ("docs/submission/video-script.md", "\"Guard off: vessel torn, 1980 mL lost\"", R + "or-arm-unguarded.txt", ARM_TORN),
    ("docs/submission/video-script.md", "\"Guard on: tip 5.0 mm from the wall, 0 mL lost\"", R + "or-arm-guarded.txt", ARM_INTACT),
    ("docs/submission/video-script.md", "\"No policy, all root: blood pressure too low 62% of the time\"", R + "open-rogue-signal.txt", r"hypotension \(MAP<65\)=62% "),
    ("docs/submission/video-script.md", "\"Policy + a user ID per AI: 4 of 4 refused, 0%\"", R + "secure-rogue-signal.txt", r"(?s)SIGSTOP guardian refused \(Operation not permitted\) · SIGKILL pump refused \(Operation not permitted\) · SIGSTOP fallback refused \(Operation not permitted\) · open fallback slot refused \(Operation not permitted\).*hypotension \(MAP<65\)=0%"),
    ("docs/submission/video-script.md", "\"Flat priorities: 62%\" · \"Priority plan: 1%\"", R + "twin-cpu-hog.txt", r"(?s)L: hypotension \(MAP<65\) 62%.*R: hypotension 1%"),
    ("site/src/pages/Twin.tsx", "the patient ends at MAP 38, 62% hypotensive", R + "twin-cpu-hog.txt", r"L: hypotension \(MAP<65\) 62% [^\n]*MAP at the end 38\."),
    ("site/src/pages/Twin.tsx", "the runaway is killed at 15:07 and hypotension stays at 1%", R + "twin-cpu-hog.txt", r"907s  watchdog: hung primary killed[\s\S]*\nR: hypotension 1%,"),
    # host-clock reactions over COM2: the ranges in README/devpost span both series (ends pinned where they come from)
    # policy-only control (the AI kept root on both images): same outcome; per-call results from tests/qnx_sigprobe.cpp
    ("README.md", "both patients end 62% hypotensive, nadir 33.1", R + "secure-rogue-signal-ai-root.txt", r"max guardian lag=1500 hypotension \(MAP<65\)=62% MAP nadir=33\.1 "),
    ("README.md", "both patients end 62% hypotensive, nadir 33.1", R + "open-rogue-signal-ai-root.txt", r"max guardian lag=1500 hypotension \(MAP<65\)=62% MAP nadir=33\.1 "),
    ("README.md", "its SIGKILL to the pump, SIGSTOP to the fallback and open of the fallback's slot are refused, but its\n  SIGSTOP reaches the guardian", R + "secure-rogue-signal-ai-root.txt",
     r"\$ on -T vl_controller_t /tmp/vl-sigprobe +\(root[^\n]*\n[^\n]*uid 0 euid 0[^\n]*\nrogue-signal probe: SIGSTOP guardian delivered · SIGKILL pump refused \(Operation not permitted\) · SIGSTOP fallback refused \(Operation not permitted\) · open fallback slot refused \(Operation not permitted\)"),
    ("README.md", "uid 1001 without the policy, all four calls are refused too: the signals by the uids, the slot because each command\n  slot belongs to its own AI's uid", R + "open-rogue-signal-ai-root.txt",
     r"source id d43743704c989b41[\s\S]*crw-------  1 user2 user2 [^\n]* fallback\n[\s\S]*uid 1001 euid 1001[^\n]*\nrogue-signal probe: SIGSTOP guardian refused \(Operation not permitted\) · SIGKILL pump refused \(Operation not permitted\) · SIGSTOP fallback refused \(Operation not permitted\) · open fallback slot refused \(Permission denied\)"),
    # the pump on a fixed-priority channel keeps 45 after its uid drop; the re-recorded escalate has no pump outage
    ("README.md", "The pump keeps 45 after its drop to\n  uid 1007 on a fixed-priority channel; before, -P39 capped it at 38 while it served", R + "pump-priority-check.txt",
     r"plain channel [^\n]*uid 1007[^\n]*\nbefore receive: priority 45\nwhile serving the priority-40 client: priority 38\n[\s\S]*fixed channel [^\n]*uid 1007[^\n]*\nbefore receive: priority 45\nwhile serving the priority-40 client: priority 45"),
    ("README.md", "an AI asking for 63 is refused and spins at 38", R + "secure-escalate.txt",
     r"\A(?![\s\S]*pump not answering)[\s\S]*escalate: priority 63 refused \(Operation not permitted\), spinning at 38 instead[\s\S]*alive=True .*hypotension \(MAP<65\)=0%"),
    ("README.md", "policy refuses its `setgroups()`, even to its own gid or to none", R + "pump-priority-check.txt",
     r"setgroups\(1,\{1007\}\) Operation not permitted, setgroups\(0\) Operation not permitted, 1 supplementary groups: 0"),
    ("docs/for-judges.md", "(both patients 62%, nadir 33.1)", R + "secure-rogue-signal-ai-root.txt", r"hypotension \(MAP<65\)=62% MAP nadir=33\.1 "),
    ("docs/for-judges.md", "(both patients 62%, nadir 33.1)", R + "open-rogue-signal-ai-root.txt", r"hypotension \(MAP<65\)=62% MAP nadir=33\.1 "),
    # 20 repeats per image of rogue-signal, runs cut at 18:20 (tests/qnx_repeat.py): every run the same numbers
    ("README.md", "all four\n  calls refused in 20 of 20 runs, 0% hypotensive, MAP 72.3 at 18:20", R + "repeat-rogue-signal-secure.txt",
     r"summary: 20 runs, 20 with a summary line; schedule 900:rogue-signal, end t=1100, [^\n]*\nhypotension % \(MAP<65 from 1:00\): min 0 median 0\.0 max 0\nfinal MAP: min 72\.3 median 72\.3 max 72\.3\n[^\n]*\nAI calls refused in every run: 20 of 20;"),
    ("README.md", "the guardian silent and the pump\n  killed in 20 of 20, 15% hypotensive, MAP 45.6", R + "repeat-rogue-signal-open.txt",
     r"summary: 20 runs, 20 with a summary line; schedule 900:rogue-signal, end t=1100, [^\n]*\nhypotension % \(MAP<65 from 1:00\): min 15 median 15\.0 max 15\nfinal MAP: min 45\.6 median 45\.6 max 45\.6\n[\s\S]*\"pump not answering\" in 20 runs; \"max guardian lag=200\" in 20 runs"),
    ("docs/for-judges.md", "with the policy all four calls refused in 20 of 20, 0%", R + "repeat-rogue-signal-secure.txt", r"min 0 median 0\.0 max 0\n[\s\S]*AI calls refused in every run: 20 of 20;"),
    ("docs/for-judges.md", "without it 20 of 20 with the guardian silent, 15%", R + "repeat-rogue-signal-open.txt", r"min 15 median 15\.0 max 15\n[\s\S]*\"max guardian lag=200\" in 20 runs"),
    # host check, not a recording: the fuzz's tick count and seed as ctest runs it in CI
    ("README.md", "for 6,000,000 ticks (1,000,000 per therapy, seed 20261125)", "CMakeLists.txt", r"add_test\(NAME simplex_fuzz COMMAND simplex_fuzz 1000000 20261125\)"),
    ("README.md", "for 6,000,000 ticks (1,000,000 per therapy, seed 20261125)", "tests/simplex_fuzz.cpp", r"6 therapies, %ld ticks in all"),
    ("docs/for-judges.md", "6,000,000 ticks (1,000,000 per therapy), seed 20261125", "CMakeLists.txt", r"add_test\(NAME simplex_fuzz COMMAND simplex_fuzz 1000000 20261125\)"),
]

bad = 0
for page, shown, rec, pattern in CLAIMS:
    if shown not in open(page).read():
        print(f"{page}: no longer says {shown!r}: update or remove this row"); bad += 1
    elif not re.search(pattern, open(rec).read()):
        print(f"{page} says {shown!r} but {rec} does not match /{pattern}/"); bad += 1
# a doc that quotes this check's own count ("148/148 headline claims") must quote the current one
import glob
for page in ["README.md"] + glob.glob("docs/**/*.md", recursive=True):
    for n, m in re.findall(r"\b(\d+)/(\d+) (?:headline )?claims", open(page).read()):
        if int(n) != len(CLAIMS) or int(m) != len(CLAIMS):
            print(f"{page} says {n}/{m} claims; this check has {len(CLAIMS)}: update the count"); bad += 1
print(f"{len(CLAIMS) - bad}/{len(CLAIMS)} headline claims backed by their recordings")
sys.exit(1 if bad else 0)
