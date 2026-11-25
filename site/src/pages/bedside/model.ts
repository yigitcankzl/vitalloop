// Bedside-monitor replay of a recorded QNX run (docs/qnx-runs/<run>.json: one frame per simulated second, as served by the
// dashboard on QNX 8.0). Port of the logic in web/monitor.html: every value is a recorded frame, nothing is synthesised.
import type { Frame } from '../../lib/rec';

export const RUN_LIST: [string, string][] = [
  ['secure-1cpu-all-faults', '14 faults and attacks, secured image'],
  ['secure-bed-icu', 'ICU bed: patient on a breathing machine, lung injury (ARDS), its AI attacks'],
  ['secure-bed-apnea', 'Ward bed: painkiller pump, airway blocked at 20:00, antidote (naloxone)'],
  ['secure-bed-ward', 'Ward bed: painkiller pump (PCA) runaway, breathing interlock'],
  ['secure-bed-leak', 'ICU bed: leak in the breathing-machine tubing'],
  ['secure-model-update', 'AI model update: tampered, broken, v2 promoted'],
  ['secure-rollback', 'Promoted model fails in use: rollback'],
  ['secure-selftest-vitals-ack', 'Self-test, vitals loss, latched alarms'],
  ['secure-shock-v1', 'Patient arrives in shock, model v1 taken off'],
  ['secure-shock-v2', 'Patient arrives in shock, model v2'],
  ['twin-cpu-hog-L', 'CPU hog, flat priorities (no plan)'],
  ['twin-cpu-hog-R', 'CPU hog, QNX priority plan'],
  ['secure-guardian-restarts', 'Five guardian crashes, state restored'],
  ['secure-clinician', 'Clinician takeover on the device console'],
  ['secure-pneumothorax', 'Collapsed lung (tension pneumothorax), decompression'],
  ['secure-sensor-faults', 'Blood-pressure sensor (arterial line): drift and artifact'],
  ['secure-replay', 'Replayed (stale) dose commands'],
  ['secure-http-flood', 'Dashboard flooded from the network'],
  ['open-rogue', 'No security policy: rogue switches the guardian off'],
  ['open-bed-icu', 'No security policy: ventilator AI attacks'],
  ['plain-no-treatment', 'No treatment'],
  ['secure-qtd-all-faults', 'All faults, every binary from the signed container (QTD)'],
  ['secure-bed-icu-restart', 'ICU bed across guardian restarts'],
  ['secure-orders', 'Clinician orders: blood-pressure target and drug, head injury'],
  ['secure-transfusion', 'Massive-transfusion advisory'],
  ['secure-druglib', 'Drug library: blood-pressure drug soft and hard limits'],
  ['secure-ward-pca-program', 'Ward bed: painkiller pump program on the console'],
  ['secure-line-faults', 'Infusion line: air in the line, occlusion'],
  ['secure-spin-busy', 'Primary threads spin (CPU budget gap)'],
  ['secure-rogue', 'Secured image: rogue AI refused'],
  ['open-rogue-signal', 'No security policy, all root: SIGKILL pump, SIGSTOP guardian'],
  ['secure-rogue-signal', 'Secured image: every call refused'],
  ['open-escalate', 'No security policy: priority 63 freezes the target'],
  ['secure-escalate', 'Secured image: priority capped at 38'],
  ['open-flood', 'No security policy: message flood stops the target'],
  ['secure-flood', 'Secured image: message flood'],
  ['open-guard-off', 'No security policy, guardian off: garbage doses'],
  ['secure-garbage', 'Secured image: NaN and stuck-high doses'],
  ['open-rogue-net', 'No security policy: AI opens a network socket'],
  ['secure-rogue-net', 'Secured image: socket() refused'],
  ['twin-update-L', 'Broken model v3, installed without a gate'],
  ['twin-update-R', 'Broken model v3, rejected in a test run (shadow)'],
  ['icu-bed2', 'Two beds: bed 2, its AI attacks bed 1'],
  ['icu-bed1', 'Two beds: bed 1, beside the attacked bed 2'],
  ['plain-all-faults', 'Guardian on, no security policy'],
  ['plain-guard-off', 'Guardian off, no security policy'],
];
export const DEFAULT_RUN = 'secure-1cpu-all-faults';
// with no run in the URL, open a few seconds before the signal attack (rogue-signal injected at 1261 s, refused at 1263 s)
export const DEFAULT_FROM = 1255;
// these recordings were saved without a log file (docs/qnx-runs/<run>.txt does not exist)
export const NO_LOG = new Set(['twin-cpu-hog-L', 'twin-cpu-hog-R', 'twin-update-L', 'twin-update-R']);
// recordings made after the pump started dropping root (VL_UID=1007 in the SLM file); older ones ran it as uid 0
const PUMP_UID: Record<string, string> = { 'secure-1cpu-all-faults': '1007' };

export const fmt2 = (t: number) => String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(Math.floor(t % 60)).padStart(2, '0');
export const fin = (v: any): v is number => typeof v === 'number' && isFinite(v);
const HYPO = 65;
// The clinician's MAP order (core/vitalloop.hpp kMapOrders: target / floor): newer frames carry target and targetMap;
// the hypotension floor follows the order. Frames without an order are the default: floor 65.
const FLOOR: Record<string, number> = { default: 65, permissive: 50, 'head-injury': 80 };
export const floorOf = (f?: Frame) => (f && f.target && FLOOR[f.target] !== undefined ? FLOOR[f.target] : HYPO);
export const mapTxt = (v: number, fl = HYPO) => (v < fl && v >= fl - .5 ? v.toFixed(1) : v.toFixed(0));   // never show a hypotensive MAP as the floor
export const bedOf = (s: Frame): string => (s.bed && s.bed !== 'none' ? s.bed : '');

// The primary's lockout (benched 3 times in 10 min), from what the guardian recorded only: newer frames carry its alarm
// list, which names the lockout while it lasts; older ones latch on the events.
function lockStep(was: boolean, f: Frame) {
  if (typeof f.alarms === 'string') return /(AI|primary)[ _]locked[ _]out/.test(f.alarms);
  let l = was;
  (f.event || '').split(' · ').forEach(e => { if (/primary locked out/.test(e)) l = true; else if (/lockout cleared|primary rejoined|resumed closed loop/.test(e)) l = false; });
  return l;
}

// event colour, as on the dashboard
export function kind(e: string): 'bad' | 'ok' | 'info' | 'warn' {
  if (/^alarm:|not answering|guardian-crash/.test(e)) return 'bad';
  if (/promoted|restored|answering again|alarm cleared/.test(e)) return 'ok';
  if (/refused|rejected|shadow|requested|pressor held|pressor capped/.test(e)) return 'info';
  if (/agrees with the cuff/.test(e)) return 'ok';
  if (/died|injected|bypass|switched the guardian off|drove|lost for|stopped itself/.test(e)) return 'bad';
  if (/fallback|watchdog|lost|stopped|deadline/.test(e)) return 'warn';
  return 'ok';
}

export type StripDef = { id: string; color: string; lo: number; hi: number; what: string; ticks: (s: Frame) => number[];
  lines: { get: (f: Frame) => any; color?: string; w?: number; dash?: number[]; a?: number }[] };
export const C = { hr: '#3ddc84', spo2: '#3fd0f5', map: '#ff5a6a', resp: '#ffd23f', nibp: '#f2f2f2', target: '#9fe7fb' };  // theme.css --s-* (canvas needs literals)
export const STRIPS: StripDef[] = [
  { id: 'ecg', color: C.hr, lo: 30, hi: 180, ticks: () => [60, 120], what: 'Heart rate', lines: [{ get: f => f.hr }] },
  { id: 'pleth', color: C.spo2, lo: 80, hi: 100, ticks: s => [bedOf(s) === 'icu' ? 88 : 90, 95], what: 'SpO2', lines: [{ get: f => f.spo2 }] },
  // MAP the guardian doses on (bold), the a-line (thin) and the cuff (thin dashed, NIBP colour); dotted floor, dashed target
  { id: 'art', color: C.map, lo: 20, hi: 120, ticks: s => [floorOf(s)], what: 'Mean arterial pressure',
    lines: [{ get: f => f.nibp, color: C.nibp, w: 1.2, dash: [4, 3], a: .8 }, { get: f => f.aline, w: 1.2, a: .8 }, { get: f => f.map, w: 2.2 }] },
  // EtCO2 (mmHg, bold) and RR (/min, thin dashed) share one 0-60 scale
  { id: 'co2', color: C.resp, lo: 0, hi: 60, ticks: () => [20, 40], what: 'EtCO2 and respiratory rate',
    lines: [{ get: f => f.rr, w: 1.3, dash: [5, 3] }, { get: f => f.etco2 }] },
];

export type Model = { run: string; H: Frame[]; hypoPre: number[]; totPre: number[]; locked: boolean[]; ordered: boolean; oneFloor: boolean;
  faults: { t: number; label: string }[]; any: boolean[]; t0: number; t1: number };
export function build(run: string, frames: Frame[]): Model {
  const H = frames.filter(f => f && fin(f.t));
  let n = 0, m = 0, lk = false;
  const hypoPre = H.map(f => (n += f.t >= 60 && f.map < floorOf(f) ? 1 : 0));
  const totPre = H.map(f => (m += f.t >= 60 ? 1 : 0));
  const locked = H.map((f, i) => (lk = lockStep(i && f.t < H[i - 1].t ? false : lk, f)));
  const faults: Model['faults'] = [];
  H.forEach(f => (f.event || '').split(' · ').forEach((p: string) => { const x = p.match(/fault injected: (\S+)/); if (x) faults.push({ t: f.t, label: x[1] }); }));
  return { run, H, hypoPre, totPre, locked, faults, ordered: H.some(f => f.target), oneFloor: H.every(f => floorOf(f) === floorOf(H[0])),
    any: STRIPS.map(S => H.some(f => S.lines.some(L => fin(L.get(f))))), t0: H[0].t, t1: H[H.length - 1].t };
}
export function seekIndex(H: Frame[], t: number) {
  let lo = 0, hi = H.length - 1; if (t < H[0].t) return 0;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (H[m].t <= t) lo = m; else hi = m - 1; }
  return lo;
}

// sim time at which a latched alarm's condition ended: the first frame of the current stretch whose recorded latched list
// holds it (frames that carry no latched field at all are skipped, not counted as a break)
function latchedSince(H: Frame[], idx: number, name: string) {
  let at: number | null = null;
  for (let j = idx; j >= 0; j--) { const l = H[j].latched; if (!l) continue;
    if (l.split('|').some((x: string) => x.trim() === name)) at = H[j].t; else break; }
  return at;
}
// A latched alarm's cause, when the event log names it: the last fault injected at or before the alarm's end after which an event
// names the condition; detected is the first such event after the injection (pump-hang 18:21, "pump not answering" 18:23).
function causeOf(H: Frame[], idx: number, name: string, ended: number) {
  const says = (f: Frame) => (f.event || '').split(' · ').some((p: string) => !/fault injected/.test(p) && p.toLowerCase().includes(name));
  for (let j = idx; j >= 0; j--) {
    if (H[j].t > ended) continue;
    const m = /fault injected: (\S+)/.exec(H[j].event || ''); if (!m) continue;
    let seen: number | null = null;
    for (let k = j + 1; k <= idx && H[k].t <= ended; k++) if (says(H[k])) { seen = H[k].t; break; }
    return seen == null ? null : `test fault ${m[1]} injected ${fmt2(H[j].t)}, detected ${fmt2(seen)}`;
  }
  return null;
}
export type Alarm = { p: number; name: string; lt?: string; cause?: string; key: string };
// Alarm conditions with IEC 60601-1-8 priorities: the dashboard's rules, applied to the current frame.
export function alarms(H: Frame[], idx: number): Alarm[] {
  const s = H[idx], q = s.qnx || {}, A: [number, string, string?, string?][] = [], bed = bedOf(s);
  // Recordings after the alarm move carry the list the guardian decided (s.alarms); older ones are computed here.
  const G = typeof s.alarms === 'string';
  if (G && s.alarms && s.alarms !== 'none') s.alarms.split(',').forEach((e: string) => { const k = e.indexOf(':'); A.push([+e.slice(0, k), e.slice(k + 1).replace(/_/g, ' ')]); });
  if (!G && s.alive === false) A.push([3, 'patient deceased']);
  if (q.pumpAlarm === 'silence') A.push([3, 'pump stopped: no command for 2 s']);
  if (!G && (s.alarm || '').startsWith('saturated')) A.push([3, 'not fluid-responsive: MAP < 65 with the pump at its limit']);
  if (!G && s.treat && s.guarded === false) A.push([3, 'guardian switched off']);
  if ((s.guardianLag || 0) > 5) A.push([3, `guardian silent (${s.guardianLag} frames behind)`]);
  if (!G) {
    if (s.alive !== false && s.map < 50) A.push([3, `severe hypotension: MAP ${s.map.toFixed(1)}`]);
    else if (s.alive !== false && s.map < floorOf(s) && s.t >= 60) A.push([2, `hypotension: MAP ${s.map.toFixed(1)}`]);
    if (s.guarded && s.active === 'fallback') A.push([2, 'AI taken off: backup controller in charge']);
    if (s.sensor === 'cuff') A.push([2, 'a-line distrusted: dosing from the cuff']);
    if ((s.alarm || '').startsWith('volume cap')) A.push([2, 'volume cap reached: pump held at 0']);
    if (s.sensor === 'artifact') A.push([1, 'a-line artifact: last good value held']);
    const VA: Record<string, string> = { leak: 'ventilator: low exhaled volume, leak or disconnection', hypoxemia: 'ventilator: refractory hypoxemia at FiO2 ≥ 0.9',
      plateau: 'ventilator: plateau above 30 cmH2O at 4 mL/kg', refractory: 'ventilator: refractory hypoxemia at FiO2 ≥ 0.9' };
    if (s.ventAlarm && s.ventAlarm !== 'none') s.ventAlarm.split('|').forEach((c: string) => A.push([3, VA[c] || 'ventilator: ' + c]));
    if (s.pcaHold) A.push([3, 'opioid and sedative held by the interlock: a clinician must resume']);
    if (bed === 'icu' && s.spo2 < 88) A.push([3, `hypoxemia: SpO2 ${(+s.spo2).toFixed(0)}%`]);
    if (bed === 'ward' && (s.rr < 4 || s.etco2 < 5)) A.push([3, 'no breath (apnea): clear the airway, consider naloxone']);
    else if (bed === 'ward' && (s.etco2 > 45 || s.rr < 9)) A.push([2, `hypoventilation: RR ${(+s.rr).toFixed(0)}, EtCO2 ${(+s.etco2).toFixed(0)}`]);
    if (s.ventSrc === 'fallback' && bed === 'icu') A.push([2, 'breathing-machine AI taken off: ARDSnet table in charge']);
    if (s.selftest === 'failed') A.push([3, 'pre-use self-test failed: closed loop not started (see the log)']);
    else if (s.selftest === 'running') A.push([1, 'pre-use self-test running: closed loop not started yet']);
  }
  if (s.latched && s.latched !== 'none') s.latched.split('|').forEach((a: string) => { const n = a.replace(/_/g, ' ').trim(), at = latchedSince(H, idx, a.trim());
    A.push([3, n.toUpperCase(), (at != null ? 'ended ' + fmt2(at) + ', ' : '') + 'latched', at != null ? causeOf(H, idx, n.toLowerCase(), at) || undefined : undefined]); });
  if (!G && s.active === 'clinician') A.push([1, 'closed loop suspended: the clinician drives the pump']);
  let low = '';
  for (let j = idx; j >= 0 && H[j].t > s.t - 30 && !low; j--)
    if (H[j].event) low = H[j].event!.split(' · ').reverse().find((e: string) => /refused|rejected|pressor held|pressor capped/.test(e)) || '';
  if (low) A.push([1, low.replace(/^vl-\S+ /, '')]);
  A.sort((a, b) => b[0] - a[0] || +!!a[2] - +!!b[2]);   // active before latched within a priority
  // a stable identity per condition (the text carries live values such as "MAP 63.2"), so an alarm animates in once
  const seen = new Map<string, number>();
  return A.map(([p, name, lt, cause]) => { const base = p + (lt ? 'L' : 'A') + name.replace(/\d+(\.\d+)?/g, '#'), k = seen.get(base) || 0; seen.set(base, k + 1);
    return { p, name, lt, cause, key: base + (k ? '~' + k : '') }; });
}

export type Proc = { name: string; role: string; prio: string; uid: string; pid: any; dot: '' | 'w' | 'b'; state: string };
export function procs(M: Model, idx: number): Proc[] {
  const s = M.H[idx], q = s.qnx || {}, bed = bedOf(s), pr = q.priorityPlan, pol = q.policyEnforced, lag = s.guardianLag || 0;
  const P = (n: number) => (pr ? String(n) : 'flat'), ai = pr ? '10 (≤38)' : 'flat';
  const writerOk = !q.pumpWriter || q.pumpWriter === q.guardianPid;
  const st = (dot: Proc['dot'], state: string) => ({ dot, state });
  const rows: Proc[] = [
    { name: 'vl-patient', role: 'Pulse patient (bench)', prio: P(50), uid: 'root', pid: q.patientPid, ...(s.alive === false ? st('b', 'deceased') : st('', 'running')) },
    { name: 'vl-pump', role: 'pump driver', prio: P(45), uid: PUMP_UID[M.run] || 'root', pid: q.pumpPid,
      ...(q.pumpAlarm === 'silence' ? st('b', 'no command') : writerOk ? st('', 'guardian writes') : st('b', 'written by ' + q.pumpWriter)) },
    { name: 'vl-guardian', role: 'safety layer, FIFO', prio: P(40), uid: 'root', pid: q.guardianPid,
      ...(lag > 5 ? st('b', `not running (lag ${lag})`) : !s.guarded ? st('b', 'off') : st('', 'guarding')) },
    { name: 'fallback', role: 'rule-based controller', prio: P(39), uid: pol ? '1002' : 'root', pid: q.fallbackPid, ...(s.active === 'fallback' ? st('w', 'in control') : st('', 'ready')) },
    { name: 'primary', role: 'AI, untrusted', prio: ai, uid: pol ? '1001' : 'root', pid: q.primaryPid,
      ...(s.active === 'primary' ? st('', 'in control') : M.locked[idx] ? st('b', 'LOCKED OUT') : q.primaryPid ? st('w', 'taken off') : st('b', 'down')) },
  ];
  if (bed === 'icu') rows.push({ name: 'vent ctl', role: 'AI, ventilator', prio: ai, uid: pol ? '1004' : 'root', pid: '', ...(s.ventSrc === 'fallback' ? st('w', 'taken off') : st('', 'in control')) });
  if (bed === 'ward') rows.push({ name: 'pca ctl', role: 'AI, PCA', prio: ai, uid: pol ? '1005' : 'root', pid: '', ...(s.pcaHold ? st('w', 'held') : st('', 'running')) });
  return rows;
}
// the most recent events up to the playhead
export function recentEvents(H: Frame[], idx: number, max = 9): [number, string][] {
  const out: [number, string][] = [];
  for (let j = idx; j >= 0 && out.length < max; j--) if (H[j].event) H[j].event!.split(' · ').reverse().forEach((e: string) => { if (out.length < max) out.push([H[j].t, e]); });
  return out;
}
