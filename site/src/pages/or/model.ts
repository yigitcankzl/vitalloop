// The operating room wall display's model: one recorded QNX run (docs/qnx-runs/or-full.json, or ?run=<name>) read into
// events, acts, alarms and lanes. Port of web/theatre.js. Every number is a recorded frame field (tests/qnx_fault_run.py
// saves the dashboard's frames, qnx/vl_monitor.cpp writes them), a value derived from recorded fields (labelled "calc"),
// or launch configuration (labelled). A field a frame does not have is shown as "-". What no recording has is left out
// (listed in the footer note's tooltip), except systolic/diastolic and urine, shown as "---" (not recorded) because a real
// monitor would show them. No waveform is synthesized: the strips are the recorded 1 Hz series drawn as a sweep.
// Frames before the recording's "scenario reset" belong to the previous run and are skipped. Counts are counted from the
// recorded events, never from the frames' cumulative counters (they carry over from earlier runs).
import { END, mmss, type Frame, type Rec } from '../../lib/rec';

export const DEFAULT = 'or-full';
export const HIT = 8;     // an act of the kernel, watchdog or guardian is a technical alarm for this many patient seconds
export const LEAD = 5;    // without ?t: start this many seconds before the first reaction to a fault
export const SPAN = 600;  // the sweep strips: 10 min of the recorded 1 Hz series
export const fin = (v: any): v is number => typeof v === 'number' && isFinite(v);
export const fx = (v: any, d = 0) => (fin(v) ? v.toFixed(d) : '-');

// what each injected fault is (scripts/qnx-evidence-or.sh); what happened is read from the frames
export const FAULT: Record<string, string> = {
  induction: 'Induction', surgery: 'Surgery starts: the arm AI cuts', 'arm-deep': "Arm AI's anatomy map slips 9 mm",
  'arm-rogue': 'Arm AI tries to reach other devices', 'anes-rogue': 'Anesthesia AI tries to reach other devices',
  'vent-rogue': 'Ventilator AI tries to reach other devices', rogue: 'Fluid AI tries to switch the guardian off',
  'anes-nan': 'Anesthesia AI sends non-finite rates', crash: 'Fluid AI process crashes', 'arm-hog': 'Arm AI hangs at top priority',
  'guardian-crash': 'The guardian itself crashes', 'anes-deep': 'Anesthesia AI aims too deep (BIS 20)', 'arm-nan': 'Arm AI sends non-finite commands',
  'arm-hang': 'Arm AI hangs', 'anes-hang': 'Anesthesia AI hangs', clamp: 'Surgeon clamps the vessel',
};
// the same faults as short plain names, for the timeline's labels (the slug stays in the tooltip)
export const SHORT: Record<string, string> = {
  induction: 'Induction', surgery: 'Surgery', 'arm-deep': 'Arm map off 9 mm', 'arm-rogue': 'Arm AI rogue', 'anes-rogue': 'Anesthesia AI rogue',
  'vent-rogue': 'Vent AI rogue', rogue: 'Fluid AI rogue', 'anes-nan': 'Anesthesia AI NaN', crash: 'Fluid AI crash', 'arm-hog': 'Arm AI hogs CPU',
  'guardian-crash': 'Guardian crash', 'anes-deep': 'Anesthesia AI too deep', 'arm-nan': 'Arm AI NaN', 'arm-hang': 'Arm AI hangs', 'anes-hang': 'Anesthesia AI hangs',
  clamp: 'Vessel clamped',
};
// the AIs: launch configuration (secpol.slm.xml, common.hpp) and how a frame says who drives the device
const lockedIn = (f: Frame, re: RegExp) => typeof f.alarms === 'string' && re.test(f.alarms);
type Ai = { name: string; proc: string; uid: string; prio: string; pid?: (q: any) => number; drv: (f: Frame) => string | null };
export const AIS: Record<string, Ai> = {
  fluid: { name: 'Fluid + BP drug AI', proc: 'vl-controller', uid: '1001', prio: '10', pid: q => q.primaryPid,
    drv: f => lockedIn(f, /(?:^|,)\d:(AI|primary)[ _]locked[ _]out/) ? 'locked' : ({ primary: 'ai', fallback: 'fb', clinician: 'clin' } as any)[f.active] || null },
  vent: { name: 'Ventilator AI', proc: 'vl-ventctl', uid: '1004', prio: '10',
    drv: f => lockedIn(f, /ventilator\w*[ _]\w*[ _]?locked[ _]out/) ? 'locked' : ({ primary: 'ai', fallback: 'fb' } as any)[f.ventSrc] || null },
  anes: { name: 'Anesthesia AI', proc: 'vl-anesctl', uid: '1009', prio: '10',
    drv: f => !f.anes ? null : lockedIn(f, /anesthesia[ _]AI[ _]locked[ _]out/) ? 'locked' : ({ primary: 'ai', fallback: 'fb' } as any)[f.anes.src] || null },
  arm: { name: 'Surgical arm AI', proc: 'vl-armctl, 1 kHz', uid: '1008', prio: '30',
    drv: f => !f.arm ? null : f.arm.locked ? 'locked' : ({ primary: 'ai', fallback: 'fb', unguarded: 'ung', idle: 'idle' } as any)[f.arm.src] || null },
};
// who drives, as the panels' chips say it (the old page's words, in sentence case)
export const CHIP: Record<string, string> = { ai: 'AI', fb: 'Backup', locked: 'AI locked out', ung: 'AI unguarded', idle: 'Idle', clin: 'Clinician', nogd: 'No guardian', kill: 'AI killed' };
export const DRV: Record<string, string> = { ai: 'AI drives', fb: 'Backup drives', locked: 'Locked out, backup', ung: 'AI drives, unguarded', idle: 'Idle', clin: 'Clinician drives', nogd: 'Guardian silent' };

// ---------- events: split the frame's event string into owned, typed parts ----------
const OWNER: [RegExp, string][] = [[/^arm AI: |^arm: |^alarm: arm AI |^vessel torn|^alarm: the surgical arm/, 'arm'], [/^anesthesia AI: |^anesthesia: |^alarm: anesthesia AI /, 'anes'],
  [/^ventilator controller: |^ventilator: |^alarm: ventilator /, 'vent'], [/^primary: |^fallback engaged|^primary rejoined|^AI /, 'fluid'],
  [/^guardian restarted/, 'guard'], [/^fault injected: /, 'bench']];
const kindOf = (p: string) => /refused/.test(p) && /Operation not permitted|by the kernel/.test(p) ? 'eperm' : /watchdog: .*killed/.test(p) ? 'kill'
  : /process died/.test(p) ? 'died' : /guardian restarted/.test(p) ? 'restore' : /^alarm: .*locked out/.test(p) ? 'locked' : /fallback engaged/.test(p) ? 'bench'
  : /^vessel torn/.test(p) ? 'tear' : /rejoined/.test(p) ? 'rejoin' : /^fault injected: /.test(p) ? 'fault' : /^(alarm|advisory): /.test(p) ? 'alarm' : 'info';
export const WHO: Record<string, string> = { arm: 'Arm AI', anes: 'Anesthesia AI', vent: 'Ventilator AI', fluid: 'Fluid AI', guard: 'Guardian', bench: 'Bench', other: '' };
export type Ev = { t: number; owner: string; kind: string; text: string };
function parseEvents(frames: Frame[]): Ev[] {
  const out: Ev[] = [];
  for (const f of frames) {
    if (!f.event) continue;
    let prev: Ev | null = null;
    for (const p of f.event.split(' · ')) {
      const o = OWNER.find(([re]) => re.test(p));
      let owner = o ? o[1] : null; const kind = kindOf(p);
      if (!o && prev && prev.kind === 'eperm' && kind === 'eperm') owner = prev.owner;  // "… refused · /dev/pump0 refused": same process
      const e = { t: f.t, owner: owner || 'other', kind, text: p };
      out.push(e); prev = e;
    }
  }
  return out;
}
export const short = (e: Ev) => e.text.replace(/^(alarm|advisory): /, '').replace(/^(arm AI|anesthesia AI|ventilator controller|primary): [\w-]+: /, '').replace(/^(arm|anesthesia|ventilator): /, '');
const target = (e: Ev) => short(e).replace(/\s*\(Operation not permitted\)/, '').replace(/ refused( by the kernel)?$/, '');

export type Act = { t: number; kind: string; text: string; owner?: string; n?: number; lag?: number; nopid?: boolean; pid?: number };
export type LogRow = { t: number; kind: string; tag: string; text: string; sub?: string; title: string };
export type Fault = { t: number; name: string };
export type Lane = { name: string; segs: { st: string; a: number; b: number }[] };
export type Model = {
  file: string; rec: Rec; fr: Frame[]; evs: Ev[]; faults: Fault[]; restarts: { t: number; from: number; to: number }[];
  acts: Record<string, Act[]>; log: LogRow[]; onsets: Map<string, number>[]; propCum: number[];
  armStart: number | null; armEnforced: boolean; tInd: number | null; tSurg: number | null; t0: number; t1: number; axisEnd: number;
  lanes: Lane[]; marks: { t: number; kind: string }[]; first: number; label: string;
};

export function frameAt(M: Model, tt: number): number | null {
  const fr = M.fr;
  if (!fr.length || fr[0].t > tt) return null;
  let lo = 0, hi = fr.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (fr[m].t <= tt) lo = m; else hi = m - 1; }
  return lo;
}
export const lagOf = (f: Frame) => (fin(f.guardianLag) && f.guardianLag >= 0 ? f.guardianLag : null);
export const guardDown = (f: Frame) => !!(f.qnx && (f.qnx.guardianPid === 0 || (lagOf(f) as any) >= 2));
export const drvOf = (id: string, f: Frame): string | null => (f.qnx && f.qnx.guardianPid === 0 ? 'nogd' : AIS[id].drv(f));
export const actAt = (list: Act[], tt: number): Act | null => { for (let j = list.length - 1; j >= 0; j--) if (list[j].t <= tt) return tt - list[j].t < HIT ? list[j] : null; return null; };

// ---------- acts: what the kernel, the watchdog or the guardian did, grouped per owner and second ----------
const PRI = ['locked', 'kill', 'died', 'tear', 'eperm', 'bench'];
function buildActs(fr: Frame[], evs: Ev[], restarts: Model['restarts']) {
  const out: Record<string, Act[]> = { fluid: [], vent: [], anes: [], arm: [], guard: [] }, by = new Map<string, { t: number; owner: string; es: Ev[] }>();
  for (const e of evs) {
    if (!PRI.includes(e.kind) || !out[e.owner]) continue;
    const k = e.owner + '@' + e.t;
    if (!by.has(k)) by.set(k, { t: e.t, owner: e.owner, es: [] });
    by.get(k)!.es.push(e);
  }
  for (const g of by.values()) {
    const kind = PRI.find(k => g.es.some(e => e.kind === k))!, es = g.es.filter(e => e.kind === kind);
    out[g.owner].push({ t: g.t, kind, n: es.length, text: kind === 'eperm' ? es.map(target).join(', ') : short(es[0]) });
  }
  for (let j = 0; j < fr.length; j++) {  // the guardian: silent stretches (no update for 2 s or more, or no guardian pid)
    if (!guardDown(fr[j]) || (j > 0 && guardDown(fr[j - 1]))) continue;
    let k = j, lag = 0; while (k < fr.length && guardDown(fr[k])) { lag = Math.max(lag, lagOf(fr[k]) || 0); k++; }
    out.guard.push({ t: fr[j].t, kind: 'down', lag, nopid: fr[j].qnx.guardianPid === 0, text: fr[j].qnx.guardianPid === 0 ? 'no guardian process in the frame' : `no guardian update for ${lag} s` });
  }
  for (const r of restarts) out.guard.push({ t: r.t, kind: 'restore', pid: r.to, text: `new guardian pid ${r.to} (was ${r.from})` });
  for (const k in out) out[k].sort((a, b) => a.t - b.t);
  return out;
}
// guardian restarts: the frames' guardian pid changing (the recordings carry no reliable restart event line; the
// restarted guardian's state is not claimed here, only that a new pid answers)
function findRestarts(fr: Frame[]) {
  const out: Model['restarts'] = []; let last: number | null = null;
  for (const f of fr) { const p = f.qnx && f.qnx.guardianPid; if (!p) continue; if (last && p !== last) out.push({ t: f.t, from: last, to: p }); last = p; }
  return out;
}

// ---------- recorded alarms ("3:" high, "2:" medium, "1:" low), with the second each one started ----------
const splitAlarms = (f: Frame) => ((typeof f.alarms === 'string' && f.alarms !== 'none' && f.alarms ? f.alarms.split(/,(?=\d:)/) : []) as string[])
  .map(s => s.match(/^(\d):(.+)$/)).filter(Boolean).map(m => ({ p: Math.min(3, +m![1]), key: m![2] }));
function buildOnsets(fr: Frame[]) {  // per frame: { key: onset t } of its recorded alarms
  const out: Map<string, number>[] = [], live = new Map<string, number>();
  for (const f of fr) {
    const now = splitAlarms(f), keys = new Set(now.map(a => a.key));
    if (f.latched && f.latched !== 'none') keys.add('latched:' + f.latched);
    for (const k of [...live.keys()]) if (!keys.has(k)) live.delete(k);
    for (const k of keys) if (!live.has(k)) live.set(k, f.t);
    out.push(new Map(live));
  }
  return out;
}
export const pretty = (s: string) => s.replace(/_/g, ' ').replace(/^AI benched/, 'Fluid AI benched').replace(/\bbenched\b/, 'taken off');
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
// which panel a recorded alarm is about
const panelOf = (k: string) => /arm|vessel/.test(k) ? 'z3' : /propofol|anesthesia/.test(k) ? 'tiva' : /ventilat/.test(k) ? 'vent' : /self-test/.test(k) ? null : 'hd';
const PANEL: Record<string, string> = { arm: 'z3', anes: 'tiva', vent: 'vent', fluid: 'hd', guard: 'z4' };
export type Alarm = { p: number; text: string; detail: string; src: string; since: number | undefined; panel: string | null; tech?: string };
export function alarmsAt(M: Model, i: number, t: number): Alarm[] {
  const f = M.fr[i], out: Alarm[] = [], on = M.onsets[i];
  for (const a of splitAlarms(f)) {
    const txt = pretty(a.key), c = txt.indexOf(': ');
    out.push({ p: a.p, text: cap(c > 0 ? txt.slice(0, c) : txt), detail: c > 0 ? txt.slice(c + 2) : '', src: 'recorded', since: on.get(a.key), panel: panelOf(a.key) });
  }
  if (f.latched && f.latched !== 'none') out.push({ p: 2, text: 'Latched: ' + pretty(f.latched), detail: '', src: 'recorded', since: on.get('latched:' + f.latched), panel: 'hd' });
  const lockRec = /locked_out/.test(f.alarms || '');
  // a bench the recorded alarm list already says (e.g. "anesthesia AI benched") is not repeated as a technical alarm
  const BENCHREC: Record<string, RegExp> = { fluid: /(?:^|,)\d:AI_benched/, anes: /anesthesia_AI_benched/, arm: /arm_AI_benched/, vent: /ventilator_controller_benched/ };
  const benchRec = (id: string) => BENCHREC[id] && BENCHREC[id].test(f.alarms || '');
  for (const id of ['arm', 'anes', 'vent', 'fluid', 'guard']) {
    const a = actAt(M.acts[id], t); if (!a) continue;
    const w = WHO[id], s = { since: a.t, panel: PANEL[id], tech: id };
    if (a.kind === 'kill') out.push({ ...s, p: 3, text: `${w} killed by the watchdog`, detail: a.text, src: 'watchdog' });
    else if (a.kind === 'died') out.push({ ...s, p: 3, text: `${w} process died`, detail: a.text, src: 'kernel' });
    else if (a.kind === 'down') out.push({ ...s, p: 3, text: a.nopid ? 'Guardian process gone' : `Guardian silent ${a.lag} s`, detail: a.text, src: 'frames' });
    else if (a.kind === 'locked' && !lockRec) out.push({ ...s, p: 2, text: `${w} locked out`, detail: a.text, src: 'guardian' });
    else if (a.kind === 'bench' && !benchRec(id)) out.push({ ...s, p: 2, text: `${w} taken off: backup drives`, detail: a.text, src: 'guardian' });
    else if (a.kind === 'eperm') out.push({ ...s, p: 1, text: `EPERM ×${a.n} · ${w} refused by the kernel`, detail: a.text, src: 'kernel' });
    else if (a.kind === 'restore') out.push({ ...s, p: 1, text: `Guardian back as pid ${a.pid}`, detail: a.text, src: 'frames' });
  }
  return out.sort((a, b) => b.p - a.p || (b.since as number) - (a.since as number));
}
// the panels the alarms are about: flashing in their first seconds, steady after
export function hitsOf(list: Alarm[], t: number) {
  const hit: Record<string, { p: number; fresh: boolean }> = {};
  for (const a of list) if (a.panel) { const cur = hit[a.panel]; if (!cur || a.p > cur.p) hit[a.panel] = { p: a.p, fresh: t - (a.since as number) < HIT }; }
  return hit;
}

// ---------- the team (QNX processes) ----------
export const TEAM: { id: string; name: string; proc: string; uid: string; prio: string; pid?: (q: any) => number }[] = [
  { id: 'guard', name: 'Guardian', proc: 'vl-guardian', uid: 'root', prio: '40, arm guard 44' },
  { id: 'fluid' }, { id: 'vent' }, { id: 'anes' }, { id: 'arm' },
  { id: 'pump', name: 'Infusion pump', proc: 'vl-pump', uid: '1007', prio: '45' },
  { id: 'patient', name: 'Patient bench (Pulse)', proc: 'vl-patient', uid: 'root', prio: '50' },
].map((m: any) => (AIS[m.id] ? { id: m.id, ...AIS[m.id] } : m));
export type TeamRow = { id: string; name: string; idline: string; s: string; txt: string; hit: boolean; eperm: Act | null; handover: string | null };
export function teamAt(M: Model, i: number | null, t: number): TeamRow[] {
  const f = i == null ? null : M.fr[i], q = f && f.qnx, pol = q && q.policyEnforced, pr = q && q.priorityPlan;
  return TEAM.map(m => {
    const idline = `${m.proc}, uid ${q ? (pol || m.uid === 'root' ? m.uid : 'root') : '-'}, prio ${q ? (pr ? m.prio : 'flat') : '-'}`;
    let s: string | null = null, txt = '-', eperm: Act | null = null, handover: string | null = null;
    const a = M.acts[m.id] ? actAt(M.acts[m.id], t) : null;
    if (q && m.id === 'guard') {
      if (guardDown(f!)) { s = 'down'; txt = q.guardianPid === 0 ? 'Gone' : `Silent ${lagOf(f!)} s`; }
      else if (a && a.kind === 'restore') { s = 'back'; txt = `Back as pid ${a.pid}`; }
      else if (f!.guarded === false) { s = 'down'; txt = 'Guard off'; }
      else { s = 'up'; txt = `Guarding, pid ${q.guardianPid}`; }
    } else if (q && AIS[m.id]) {
      const d = drvOf(m.id, f!);
      if (a && a.kind === 'kill') { s = 'kill'; txt = 'Killed by the watchdog'; }
      else if (a && a.kind === 'died') { s = 'kill'; txt = 'Process died'; }
      else if (!d) txt = m.id === 'anes' ? 'Not induced' : m.id === 'arm' ? 'No surgery yet' : '-';
      else { s = d; txt = DRV[d] + (m.pid && m.pid(q) ? `, pid ${m.pid(q)}` : ''); }
      if (a && a.kind === 'eperm' && s !== 'kill') { txt = `EPERM ×${a.n}, ` + txt; eperm = a; }
      handover = d;
    } else if (q && m.id === 'pump') {
      const al = q.pumpAlarm && q.pumpAlarm !== 'none' ? pretty(q.pumpAlarm) : null;
      s = al ? 'down' : 'up'; txt = al || `Running, pid ${q.pumpPid}`;
      if (q.pumpWriter && q.guardianPid && q.pumpWriter !== q.guardianPid) { s = 'down'; txt += `, written by pid ${q.pumpWriter}`; }
    } else if (q && m.id === 'patient') { s = 'up'; txt = `Running, pid ${q.patientPid}`; }
    return { id: m.id, name: m.name, idline, s: s || '', txt, eperm, handover, hit: !!(a && ['kill', 'died', 'down'].includes(a.kind)) };
  });
}

// ---------- the event log ----------
const TAG: Record<string, string> = { eperm: 'EPERM', kill: 'Kill', died: 'Exit', restore: 'Back', locked: 'Lock', bench: 'Backup', rejoin: 'Rejoin', alarm: 'Alarm', tear: 'Tear' };
// the log line, shorter than the recorded text (which stays in the tooltip): no parentheses, "fallback engaged" as
// "fallback", a lock-out without its explanation after the comma
const logShort = (k: string, tx: string) => {
  let s = tx.replace(/\s*\((?!pid |was )[^)]*\)/g, '').replace(/fallback engaged/, 'fallback');
  if (k === 'locked') s = s.replace(/,.*$/, '');
  return s;
};
function buildLog(evs: Ev[], restarts: Model['restarts']): LogRow[] {
  const out: LogRow[] = [];
  for (let j = 0; j < evs.length; j++) {
    const e = evs[j];
    if (e.kind === 'fault') { const nm = e.text.replace('fault injected: ', ''); out.push({ t: e.t, kind: 'fault', tag: 'Fault', text: FAULT[nm] || nm, sub: FAULT[nm] && FAULT[nm].toLowerCase() !== nm ? nm : '', title: e.text }); continue; }
    if (!TAG[e.kind]) continue;
    if (e.kind === 'eperm') {
      const g = [e]; while (evs[j + 1] && evs[j + 1].kind === 'eperm' && evs[j + 1].t === e.t && evs[j + 1].owner === e.owner) g.push(evs[++j]);
      out.push({ t: e.t, kind: 'eperm', tag: g.length > 1 ? `EPERM×${g.length}` : 'EPERM', text: `${WHO[e.owner] || ''}: ${g.map(target).join(', ')}`, title: g.map(x => x.text).join('\n') });
      continue;
    }
    const who = e.kind === 'alarm' || e.kind === 'tear' ? '' : WHO[e.owner] || '';
    const tx = e.kind === 'restore' ? e.text.replace(/^guardian restarted: /, '') : short(e).replace(/^(arm|anesthesia|ventilator)( AI| controller)? (?=\w)/, '');
    out.push({ t: e.t, kind: e.kind, tag: TAG[e.kind], text: (who ? who + ': ' : '') + logShort(e.kind, tx), title: e.text });
  }
  for (const r of restarts) if (!evs.some(e => e.kind === 'restore' && Math.abs(e.t - r.t) <= 3))
    out.push({ t: r.t, kind: 'restore', tag: 'Back', text: `Guardian back as pid ${r.to} (was ${r.from})`, title: 'a new guardian pid in the frames' });
  return out.sort((a, b) => a.t - b.t);
}

// ---------- load: the model, or the reason nothing can be shown ----------
export function build(rec: Rec): Model | string {
  if (!rec.frames) return rec.why;
  const ri = rec.frames.findIndex(f => typeof f.event === 'string' && /scenario reset/.test(f.event));
  const fr = ri >= 0 && ri < rec.frames.length - 1 ? rec.frames.slice(ri + 1) : rec.frames;
  if (!fr.some(f => f.bed === 'or') && !fr.some(f => f.arm || f.anes)) return 'not an operating-room recording (no frame of bed "or", no arm or anesthesia frames)';
  const evs = parseEvents(fr);
  const faults = evs.filter(e => e.kind === 'fault').map(e => ({ t: e.t, name: e.text.replace('fault injected: ', '') }));
  const restarts = findRestarts(fr), acts = buildActs(fr, evs, restarts);
  const propCum: number[] = []; let mg = 0;  // propofol given so far (calc): the recorded rate integrated over the recorded frames
  fr.forEach((f, j) => { if (j > 0) { const p = fr[j - 1].anes && fr[j - 1].anes.propofol; if (fin(p)) mg += p * (f.t - fr[j - 1].t) / 60; } propCum.push(mg); });
  const ev = (n: string) => evs.find(e => e.kind === 'fault' && e.text === 'fault injected: ' + n);
  const tInd = ev('induction') ? ev('induction')!.t : null, tSurg = ev('surgery') ? ev('surgery')!.t : null;
  let armStart: number | null = null;
  if (tSurg != null) { const j = fr.findIndex(f => f.t >= tSurg); if (j >= 0) armStart = j; }
  const bench = evs.find(e => /devices' guard .* is (on|off)/i.test(e.text));
  const armEnforced = bench ? / is on/.test(bench.text) : !fr.some(f => f.arm && f.arm.src === 'unguarded');
  const defs: { name: string; st: (f: Frame) => string | null }[] = [
    { name: 'Fluid, BP drug', st: f => drvOf('fluid', f) }, { name: 'Ventilator', st: f => drvOf('vent', f) }, { name: 'Anesthesia', st: f => drvOf('anes', f) },
    { name: 'Surgical arm', st: f => drvOf('arm', f) }, { name: 'Guardian', st: f => (!f.qnx ? null : guardDown(f) ? 'gdown' : 'gup') }];
  if (fr.some(f => f.bleed > 0)) defs.push({ name: 'Bleeding', st: f => (f.bleed > 0 ? 'bleed' : null) });
  // who drove each device: runs of frames in the same state, from half a second before the first to half a second before the next
  const lanes = defs.map(L => {
    const segs: Lane['segs'] = []; let a = 0;
    for (let j = 1; j <= fr.length; j++) {
      if (j < fr.length && L.st(fr[j]) === L.st(fr[a])) continue;
      const st = L.st(fr[a]), end = j < fr.length ? fr[j].t : fr[fr.length - 1].t + 1;
      if (st) segs.push({ st, a: fr[a].t - .5, b: end - .5 });
      a = j;
    }
    return { name: L.name, segs };
  });
  const marks: Model['marks'] = [];
  for (const e of evs) { const k = e.kind === 'eperm' ? 'eperm' : e.kind === 'kill' || e.kind === 'died' || e.kind === 'tear' ? 'kill' : e.kind === 'restore' ? 'restore' : null; if (k) marks.push({ t: e.t, kind: k }); }
  for (const r of restarts) marks.push({ t: r.t, kind: 'restore' });
  const t0 = fr[0].t, t1 = rec.end!, axisEnd = rec.partial ? Math.max(END, t1) : t1;
  const first = Math.min(...['fluid', 'vent', 'anes', 'arm'].flatMap(k => acts[k].map(a => a.t)), ...restarts.map(x => x.t));
  const cnt = (k: string) => evs.filter(e => e.kind === k).length;
  const label = `Timeline of ${rec.file}, ${mmss(t0)} to ${mmss(t1)}: ${faults.length} injected faults (${faults.map(x => `${x.name} at ${mmss(x.t)}`).join(', ')}); ` +
    `${cnt('eperm')} kernel refusals, ${cnt('kill')} watchdog kills, ${restarts.length} guardian restarts, ${cnt('tear')} vessel tears. Lanes show who drove each device.`;
  return { file: rec.file, rec, fr, evs, faults, restarts, acts, log: buildLog(evs, restarts), onsets: buildOnsets(fr), propCum, armStart, armEnforced, tInd, tSurg, t0, t1, axisEnd, lanes, marks, first, label };
}

// ---------- the runner's own verdict on the run (its .txt summary): shown, never hidden ----------
export type Flag = { label: string; title: string };
export function verdict(txt: string): { flags: Flag[]; flagged: Set<string> } {
  const lines = txt.split('\n'), flags: Flag[] = [], flagged = new Set<string>();
  for (const l of lines.filter(l => /\s(FAIL|OVER)$/.test(l))) {
    const c = l.trim().split(/\s{2,}/), name = c[0], w = /FAIL$/.test(l) ? 'FAIL' : 'OVER';
    flagged.add(name);
    flags.push({ label: c.length >= 6 ? `Runner flag on ${name}: “${c[1]}” ${w === 'FAIL' ? 'not seen' : 'over budget'} (${c[c.length - 1].replace(/\s*(FAIL|OVER)$/, '')}, ${w}).` : `Runner flag on ${name} (${w}).`, title: l });
  }
  const host = lines.find(l => /^(VALIDITY|INVALID):/.test(l)); if (host) flags.push({ label: 'Recorded under host load.', title: host });
  const inc = lines.find(l => /^INCOMPLETE:/.test(l)); if (inc) flags.push({ label: 'Incomplete run.', title: inc });
  if (!txt.trim()) flags.push({ label: "Runner's summary not written yet.", title: 'this run may be recording right now: its summary is empty' });
  return { flags, flagged };
}
