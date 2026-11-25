// Shared by the three replay panels: the helpers of web/devices.html, unchanged in what they compute.
import { REPO, type Frame, type Rec } from '../../lib/rec';

export const repo = (p: string) => REPO + p;  // a repository file outside docs/ (core/…, tests/…)
export const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(Math.floor(m % 60)).padStart(2, '0')}`;
export const DEG = 180 / Math.PI;
// chart colours on paper (the charts are evidence plots, light with ink axes); the device views are dark screens with the clinical colours
// who drives: the AI green (--ok), the fallback amber (--warn); blue is the site's link colour and means nothing else (BIS is ink)
export const C = { ai: '#0f766e', fb: '#a15c00', ung: '#b8321f', g: '#0f766e', u: '#b8321f', bis: '#0e1a1b', prop: '#6a4c9c', map: '#b8321f',
  grid: '#dde6e4', axis: '#5f6d6c', txt: '#5f6d6c', band: 'rgba(74,122,12,.10)', low: '#b8321f', warn: '#a15c00', mark: '#50605f', end: '#a15c00', none: '#b9c1c8' };
export const SRC_NAME: Record<string, string> = { primary: 'AI', fallback: 'backup', unguarded: 'AI, unguarded' };
export const SRC_COL: Record<string, string> = { primary: C.ai, fallback: C.fb, unguarded: C.ung };
export const srcName = (s: string) => SRC_NAME[s] || s;

export type Ev = { t: number; text: string };
/** the tone of an event's tick on the transport: a fault, the AI back in control, or the guard's reaction */
export const toneOf = (e: string): 'bad' | 'ok' | 'warn' | undefined => /fault injected/.test(e) ? 'bad' : /rejoined/.test(e) ? 'ok' : /fallback engaged|locked out|watchdog/.test(e) ? 'warn' : undefined;
// recordings that cannot be used, with the reason
export const why = (recs: Rec[]) => recs.filter(r => r.why).map(r => `${r.file} (${r.why})`).join('; ');
/** the last frame at or before tt (null before the first) */
export function frameAt(fr: Frame[] | null | undefined, tt: number): Frame | null {
  if (!fr || !fr.length || fr[0].t > tt) return null;
  let lo = 0, hi = fr.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (fr[m].t <= tt) lo = m; else hi = m - 1; }
  return fr[lo];
}
/** the parts of each frame's event that match re, with their time */
export function events(fr: Frame[] | null | undefined, re: RegExp): Ev[] {
  const out: Ev[] = [];
  for (const f of fr || []) if (f.event) for (const p of f.event.split(' · ')) if (re.test(p)) out.push({ t: f.t, text: p });
  return out;
}
export function short(e: string): string {
  const m = e.match(/fault injected: (\S+)/); if (m) return m[1];
  if (/locked out/.test(e)) return 'lockout';
  if (/fallback engaged/.test(e)) return 'AI taken off';
  if (/rejoined/.test(e)) return 'rejoined';
  if (/refused/.test(e)) return 'refused';
  if (/watchdog/.test(e)) return 'watchdog';
  if (/vasopressin started/.test(e)) return 'vasopressin on';
  if (/vasopressin stopped/.test(e)) return 'vasopressin off';
  return e.replace(/^[a-z ]+: /, '').slice(0, 16);
}
/** runs of equal keys along the frames: [{a, b, k}] */
export function runsOf(fr: Frame[], xOf: (f: Frame) => number | null, keyOf: (f: Frame) => any) {
  const out: { a: number; b: number; k: any }[] = [];
  for (const f of fr) {
    const x = xOf(f), k = keyOf(f);
    if (x == null) continue;
    const last = out[out.length - 1];
    if (last && last.k === k && x - last.b <= 3) last.b = x + 1; else out.push({ a: x, b: x + 1, k });
  }
  return out.filter(r => r.k != null);
}
/** a hatched stretch of a track: where a partial recording has no frames */
export const hatch = (a: number, b: number, label?: string) => ({ a, b, label });
