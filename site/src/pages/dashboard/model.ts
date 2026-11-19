// What the dashboard derives from a run's frames. Port of web/index.html's onFrame/onEvent bookkeeping, done once per
// recording so that any replay time is a prefix of these arrays (the first n frames) and seeking costs nothing.
import type { Frame } from '../../lib/rec';

export const DUR = 2400, HYPO = 65, TARGET = 74;
// The clinician's MAP order (core/vitalloop.hpp kMapOrders: target / floor): newer frames carry target and targetMap;
// the hypotension floor follows the order. Frames without an order are the default: floor 65, target 74.
const FLOOR: Record<string, number> = { default: 65, permissive: 50, 'head-injury': 80 };
export const floorOf = (f?: Frame) => (f && f.target && FLOOR[f.target] !== undefined ? FLOOR[f.target] : HYPO);
export const targetOf = (f?: Frame) => (f && f.target && typeof f.targetMap === 'number' ? f.targetMap : TARGET);
// The primary's lockout (benched 3 times in 10 min), from what the guardian recorded only: newer frames carry its alarm
// list, which names the lockout while it lasts; older ones latch on the events.
function lockStep(was: boolean, f: Frame) {
  if (typeof f.alarms === 'string') return /(AI|primary)[ _]locked[ _]out/.test(f.alarms);
  let l = was;
  (f.event || '').split(' · ').forEach((e: string) => { if (/primary locked out/.test(e)) l = true; else if (/lockout cleared|primary rejoined|resumed closed loop/.test(e)) l = false; });
  return l;
}
export const fmt = (t: number) => Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0');
export const fmt2 = (t: number) => String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(Math.floor(t % 60)).padStart(2, '0');
export const mapTxt = (v: number, fl = HYPO) => (v < fl && v >= fl - .5 ? v.toFixed(1) : v.toFixed(0));   // never show a hypotensive MAP as the floor
export type Kind = 'bad' | 'ok' | 'info' | 'warn';
export function kind(e: string): Kind {
  if (/^alarm:|not answering|guardian-crash/.test(e)) return 'bad';
  if (/promoted|restored|answering again|alarm cleared/.test(e)) return 'ok';
  if (/refused|rejected|shadow|requested|pressor held|pressor capped/.test(e)) return 'info';
  if (/agrees with the cuff/.test(e)) return 'ok';
  if (/died|injected|bypass|switched the guardian off|drove|lost for|stopped itself/.test(e)) return 'bad';
  if (/fallback|watchdog|lost|stopped|deadline/.test(e)) return 'warn';
  return 'ok';
}
export type Ev = { i: number; t: number; part: string; k: Kind };
export type Mark = { i: number; t: number; label: string; cls: string };
export type Model = {
  frames: Frame[];
  locked: boolean[];   // the primary's lockout as of frame i
  hypo: number[];      // frames up to and including i (from 1:00) with MAP under the order's floor
  events: Ev[];        // every event part, in the order logged
  marks: Mark[];       // the chart's event markers
  evFrames: number[];  // indices of the frames that carry an event
};
// One frame's event can name several refused opens ("who: fault: /dev/a refused (Operation not permitted) · /dev/b refused (…)").
// The recorder caps an event line's length, so the last one's error text may be cut mid-word ("(Operation not perm"); the
// word "refused" is recorded for each. Shown as one line: "who: fault: 4 opens refused (Operation not permitted): /dev/a,
// /dev/b, …", the error text taken from the ones recorded in full. Anything else is returned as recorded.
const OPEN = /^((?:[^:·]+: [^:·]+: )?)(\/dev\/\S+) refused \(([^)]*)\)?$/;
export function compactRefusals(ev: string): string {
  const parts = ev.split(' · '), out: string[] = [];
  for (let i = 0; i < parts.length;) {
    const m0 = parts[i].match(OPEN); let j = i + 1;
    if (m0) while (j < parts.length) { const m = parts[j].match(OPEN); if (!m || m[1]) break; j++; }
    const run = parts.slice(i, j).map(p => p.match(OPEN)!);
    const full = m0 ? run.filter(m => m[0].endsWith(')')).map(m => m[3]) : [];
    const err = full[0];
    if (m0 && run.length > 1 && err && full.every(e => e === err) && run.every(m => err.startsWith(m[3])))
      out.push(`${m0[1]}${run.length} opens refused (${err}): ${run.map(m => m[2]).join(', ')}`);
    else out.push(...parts.slice(i, j));
    i = j;
  }
  return out.join(' · ');
}
/** a part of an event the recorder cut off mid-text (an unclosed bracket) */
export const isCut = (part: string) => (part.match(/\(/g) || []).length > (part.match(/\)/g) || []).length;

export function buildModel(src: Frame[]): Model {
  const m: Model = { frames: [], locked: [], hypo: [], events: [], marks: [], evFrames: [] };
  let lastT = -1, locked = false, hypo = 0;
  for (const f of src) {
    if (f.t === lastT) continue;
    const i = m.frames.length;
    m.frames.push(f); lastT = f.t;
    if (f.event) {
      m.evFrames.push(i);
      compactRefusals(f.event).split(' · ').forEach((part: string) => {
        const k = kind(part);
        m.events.push({ i, t: f.t, part, k });
        const fm = part.match(/fault injected: (\S+)/);
        if (fm) m.marks.push({ i, t: f.t, label: fm[1], cls: 'fault' });
        else if (/watchdog|died|refused|engaged|distrusted|rejected/.test(part)) m.marks.push({ i, t: f.t, cls: k,
          label: part.includes('refused') ? 'EPERM' : part.includes('watchdog') ? 'SIGKILL' : part.includes('died') ? 'died' : part.includes('distrusted') ? 'cuff mode' : part.includes('rejected') ? 'artifact' : 'fallback' });
      });
    }
    locked = lockStep(locked, f); m.locked.push(locked);
    if (f.t >= 60 && f.map < floorOf(f)) hypo++;
    m.hypo.push(hypo);
  }
  return m;
}
/** how many frames have t <= clock */
export function countAt(frames: Frame[], t: number) {
  let lo = 0, hi = frames.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (frames[mid].t <= t) lo = mid + 1; else hi = mid; }
  return lo;
}
/** how many items (sorted by frame index i) belong to the first n frames */
export function upTo(arr: { i: number }[] | number[], n: number) {
  let lo = 0, hi = arr.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; const v = arr[mid] as any; if ((typeof v === 'number' ? v : v.i) < n) lo = mid + 1; else hi = mid; }
  return lo;
}
