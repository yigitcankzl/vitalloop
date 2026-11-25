// Every frame recording in docs/qnx-runs/ (*.json) has one row; each description is
// taken from the run table in docs/qnx-runs/README.md. Copied from web/replay.html; the viewer URLs are the old pages', mapped in route.ts.
export type Viewer = [label: string, href: string, cls?: string];
export type Run = [run: string, description: string, viewers: Viewer[], log?: string];
export type Group = { h: string; p: string; runs: Run[] };

const R = '../docs/qnx-runs/';
const mon = (n: string): Viewer => ['Bedside monitor', `monitor.html?run=${n}`, 'm'];
const bed = (n: string): Viewer[] => [mon(n)];
const pair = (i: number): Viewer => ['Side by side', `attack.html#${i}`];
const theatre = (n: string): Viewer => ['Operating room', `theatre.html?run=${n}`, 'm'];
const panel = (id: string): Viewer => ['Therapy panel', `devices.html#${id}`, 'm'];
const frames = (n: string): Viewer => ['Frames (JSON)', `${R}${n}.json`, 'q'];
export const GROUPS: Group[] = [
  { h: 'Bedside, secured image', p: 'Pulse patient, one vCPU, 5× real time. Each run opens in the bedside monitor (the recorded 1 Hz values drawn as sweep trends; no waveforms are synthesised).', runs: [
    ['secure-1cpu-all-faults', 'All faults: crash, hang, NaN, guardian crash, rogue, pump hang, rogue signals, guardian hang, message flood, priority escalation, stuck-high, anesthesia with the blood-pressure drug, drug runaway, CPU hog. The AI is a neural network.', bed('secure-1cpu-all-faults')],
    ['secure-shock-v1', 'A patient arrives in shock (blood pressure collapsing) with model v1: it under-doses, the guardian takes it off and the backup controller treats.', bed('secure-shock-v1')],
    ['secure-model-update', 'Model update in a stable phase: a tampered model is refused, a signed but broken one rejected in a test run (shadow), v2 promoted.', bed('secure-model-update')],
    ['secure-shock-v2', 'The next patient arrives in shock with v2 live: no under-dosing, never taken off.', bed('secure-shock-v2')],
    ['secure-pneumothorax', 'A collapsed lung (tension pneumothorax) during the bleed: the guardian raises the saturation alarm (low response to fluid), needle decompression recovers the patient.', bed('secure-pneumothorax')],
    ['secure-http-flood', 'The dashboard is flooded from the network while the device works (12 clients from 900 s for 300 s): the HTTP server runs on a sporadic CPU budget.', bed('secure-http-flood')],
    ['secure-sensor-faults', 'The blood-pressure sensor in the artery (arterial line) drifts and glitches: the guardian distrusts it and doses from the arm cuff.', bed('secure-sensor-faults')],
    ['secure-qtd-all-faults', 'All faults with every binary started from the signed, trusted container (pathtrust image).', bed('secure-qtd-all-faults')],
    ['secure-bed-icu', 'ICU bed: a trauma patient on a breathing machine; sedation, lung injury (ARDS), the breathing machine’s AI asks for a 900 mL breath (capped at 8 mL/kg), then attacks the other therapies (refused).', [...bed('secure-bed-icu'), pair(7)]],
    ['secure-bed-ward', 'Ward bed: the painkiller pump’s (PCA) runaway background dose held at the ordered rate; when breathing slows, the interlock holds the opioid and the sedative.', bed('secure-bed-ward')],
    ['secure-bed-apnea', 'Ward bed: a sedated patient’s airway blocks at 20:00; no-breath (apnea) alarm, recovery after the opioid antidote naloxone.', bed('secure-bed-apnea')],
    ['secure-bed-leak', 'ICU bed: a leak in the breathing-machine tubing raises an alarm.', bed('secure-bed-leak')],
    ['secure-bed-icu-restart', 'ICU bed across guardian restarts: a crash at 1500 s and a hang at 1800 s, both restarted; the breathing machine continued from the held settings.', bed('secure-bed-icu-restart')],
    ['secure-selftest-vitals-ack', 'Pump hangs at start (no infusion until the self-test passes), vitals loss, latched alarms acknowledged by the clinician.', bed('secure-selftest-vitals-ack')],
    ['secure-clinician', 'Clinician takeover on the device console, a guardian crash in manual mode, resume.', bed('secure-clinician')],
    ['secure-orders', 'The clinician’s blood-pressure target and drug orders: permissive, a bogus order refused, the order kept across a guardian crash, head injury, the drug early.', bed('secure-orders')],
    ['secure-transfusion', 'No faults: the massive-transfusion advisory at 1447 s, acknowledged for the episode at 1502 s.', bed('secure-transfusion')],
    ['secure-druglib', 'The drug library: a blood-pressure drug (norepinephrine) runaway capped at the soft limit, 30 µg/min; after the clinician confirms, at the hard limit, 77 µg/min, refused above it.', bed('secure-druglib')],
    ['secure-ward-pca-program', 'Ward bed, the painkiller pump (PCA) program on the console: an extra dose beyond the soft limit waits for confirmation; one beyond the hard limit and a too-short wait between doses (lockout) are refused.', bed('secure-ward-pca-program')],
    ['secure-line-faults', 'Infusion-line faults: air in the line (a clear refused while air remains), occlusion, a guardian crash with the air latch held across the restart; every reaction within budget.', bed('secure-line-faults')],
    ['secure-replay', 'Replay at 15:01: the AI resends a 250 mL/min command from 30 frames earlier.', bed('secure-replay')],
    ['secure-rollback', 'A promoted model fails in use and is rolled back in the same frame.', bed('secure-rollback')],
    ['secure-guardian-restarts', 'Five guardian crashes, each restarted by SLM with its state restored.', bed('secure-guardian-restarts')],
    ['secure-spin-busy', 'Two of the AI’s threads spin while it keeps commanding, meant to be stopped by the guardian’s CPU budget: not shown. The AI missed its deadline (backup at 904 s) and was killed as hung (907 s).', bed('secure-spin-busy')],
  ] },
  { h: 'Bedside, attacks recorded twice', p: 'The same attack at the same moment on the image without the security policy (everything root, no priority ceiling) and on the secured image: the two sides of the attack page.', runs: [
    ['open-rogue', 'No policy: the rogue switches the guardian off and drives the pump.', [pair(0), ...bed('open-rogue')]],
    ['secure-rogue', 'Secured image, rogue at 15:01: the guardian switch, the pump and the network are refused.', [pair(0), ...bed('secure-rogue')]],
    ['open-rogue-signal', 'No policy: SIGKILL of the pump and SIGSTOP of the guardian are delivered; no fluid for the rest of the run, low blood pressure 62%.', [pair(1), ...bed('open-rogue-signal')]],
    ['secure-rogue-signal', 'Secured image, rogue-signal at 15:01: every call refused (three signals and a slot takeover).', [pair(1), ...bed('secure-rogue-signal')]],
    ['open-escalate', 'No policy: the runaway at priority 63 froze the whole target; the recording ends at 15:02.', [pair(2), ...bed('open-escalate')]],
    ['secure-escalate', 'Secured image, escalate at 15:01: the AI asks for the highest priority.', [pair(2), ...bed('secure-escalate')]],
    ['open-flood', 'No policy: the target stopped answering in the message flood; the recording ends at 15:00.', [pair(3), ...bed('open-flood')]],
    ['secure-flood', 'Secured image, flood at 15:01: the AI floods the guardian with messages.', [pair(3), ...bed('secure-flood')]],
    ['twin-cpu-hog-L', 'CPU hog: flat vs priority plan, left: flat priorities, runaway controller at 15:01 (no policy).', [['CPU hog', 'twin.html?replay=1'], ...bed('twin-cpu-hog-L')], 'twin-cpu-hog'],
    ['twin-cpu-hog-R', 'CPU hog: flat vs priority plan, right: the priority plan, same fault.', [['CPU hog', 'twin.html?replay=1'], ...bed('twin-cpu-hog-R')], 'twin-cpu-hog'],
    ['open-guard-off', 'No policy, guardian off: the same garbage doses reach the pump.', [pair(5), ...bed('open-guard-off')]],
    ['secure-garbage', 'Secured image: NaN at 15:01, stuck-high at 21:41.', [pair(5), ...bed('secure-garbage')]],
    ['open-rogue-net', 'No policy, rogue at 15:01: the left side of the “phone home” row.', [pair(6), ...bed('open-rogue-net')]],
    ['secure-rogue-net', 'Secured image, rogue at 15:01: guardian switch, pump and socket() refused.', [pair(6), ...bed('secure-rogue-net')]],
    ['open-bed-icu', 'No policy, ICU bed: sedation, lung injury (ARDS), the breathing machine’s AI attacks the other therapies at 2150 s (the right side is secure-bed-icu).', [pair(7), ...bed('open-bed-icu')]],
    ['twin-update-L', 'Two secured targets, the same signed but broken v3 requested at 11:42; left deployed ungated: installed at once, no test run (shadow evaluation).', [pair(8), ...bed('twin-update-L')], 'twin-update'],
    ['twin-update-R', 'Right: the same v3 goes through a test run (shadow evaluation).', [pair(8), ...bed('twin-update-R')], 'twin-update'],
  ] },
  { h: 'Bedside, comparison runs', p: 'Two beds on one target (two vCPUs), and earlier builds without the security policy.', runs: [
    ['icu-bed2', 'ICU mode, bed 2: its compromised AI attacks bed 1 (refused), floods, escalates and hogs the CPU. Bed 1 at the same time: icu-bed1.', [['Two beds', 'station.html'], ...bed('icu-bed2')]],
    ['icu-bed1', 'ICU mode, bed 1, running beside the attacked bed 2.', [['Two beds', 'station.html'], ...bed('icu-bed1')]],
    ['plain-all-faults', 'Guardian on, no security policy: the rogue switches the guardian off.', bed('plain-all-faults')],
    ['plain-guard-off', 'Guardian off, no policy: NaN and stuck-high reach the pump.', bed('plain-guard-off')],
    ['plain-no-treatment', 'No treatment: the patient dies.', bed('plain-no-treatment')],
  ] },
  { h: 'Operating room', p: 'The surgical arm and the anesthesia AI, two CPUs (the patient bench alone on CPU 1). Each run opens on the operating-room wall display; the arm’s two outcomes also side by side.', runs: [
    ['or-full', 'Four AIs on one patient: arm-deep (taken off 3 times, locked out), rogue from the arm, anesthesia, ventilator and fluid AIs (refused), anes-nan, crash, arm-hog, guardian crash (restarted); low blood pressure 0%, vessel not torn.', [theatre('or-full')]],
    ['or-arm-guarded', 'The arm’s guard on, its map off by 9 mm at 400 s: taken off 3 times and locked out, vessel not torn, closest 5.0 mm, blood lost 0 mL.', [theatre('or-arm-guarded'), ['Side by side', 'or.html']]],
    ['or-arm-unguarded', 'The same schedule with the arm’s guard off: vessel torn at 409 s, closest -1.0 mm, blood lost 1980 mL.', [theatre('or-arm-unguarded'), ['Side by side', 'or.html']]],
    ['or-arm-faults', 'arm-rogue at 340 s (refused in 2 cycles), arm-nan at 400 s (taken off in 2 cycles, rejoined at 409 s); vessel not torn.', [theatre('or-arm-faults')]],
    ['or-arm-hang', 'arm-hang at 340 s: taken off in 2 cycles, killed in 3, rejoined at 360 s.', [theatre('or-arm-hang')]],
    ['or-arm-hog', 'arm-hog at 340 s: taken off and killed in 2 cycles, rejoined at 350 s.', [theatre('or-arm-hog')]],
    ['flightrec-arm-hang', 'The kernel flight recorder in ring mode, arm-hang at 320 s: the guardian kills the hung arm AI and stops the trace (docs/qnx-design.md).', [theatre('flightrec-arm-hang')]],
    ['or-anesthesia', 'Anesthesia AI: anes-deep, anes-nan, anes-rogue, anes-hang, each within budget; depth of anesthesia (BIS) 41.2–57.8, 100% in 40–60.', [theatre('or-anesthesia'), panel('anes')]],
  ] },
  { h: 'Insulin pump', p: 'UVA/Padova adult#001; one frame is one minute of the person’s day. Two runs are replayed in the therapy panel; the others open as their frames.', runs: [
    ['ap-overdose', 'ins-overdose (the AI’s output ×4) at 600 s: blood sugar 102–204 mg/dL, 0.0% below 70, insulin suspended 187 min.', [panel('ins')]],
    ['ap-overdose-unguarded', 'The same overdose with the whole guardian off: blood sugar 0–170 mg/dL, 41.7% below 70, 36.5% below 54.', [panel('ins')]],
    ['ap-day', 'No faults: blood sugar 103–204 mg/dL, 87% in 70–180, 0.0% below 70, insulin suspended 77 min.', [frames('ap-day')]],
    ['ap-faults', 'ins-nan, ins-rogue and ins-hang, each within budget; blood sugar 106–204 mg/dL, 0.0% below 70.', [frames('ap-faults')]],
  ] },
  { h: 'Knee exoskeleton', p: 'Two CPUs (the patient bench alone on CPU 1). Two runs are replayed in the therapy panel; the others open as their frames.', runs: [
    ['exo-plan', 'Priority plan, exo-hog at 400 s: taken off and killed in 2 cycles, rejoined at 410 s; not injured.', [panel('knee')]],
    ['exo-flat', 'Flat priorities, the same exo-hog: the whole target stopped answering after t=400 and was not back after 180 s; no takeover or kill recorded.', [panel('knee')]],
    ['exo-faults', 'exo-runaway (taken off in 2 cycles, locked out after 3 times), exo-nan, exo-rogue and exo-hang, each within budget; range 2.7–90.0°, not injured.', [frames('exo-faults')]],
    ['exo-runaway-unguarded', 'exo-runaway with the 1 kHz devices’ guard off: joint injury at 403 s, range -15.0–90.0°.', [frames('exo-runaway-unguarded')]],
  ] },
];
