// The two recordings behind the 3D hero (docs/qnx-runs/{open,secure}-rogue-signal.{json,txt}) and every moment the scene
// shows, derived from their frames and events. Same reading as ../Duo.tsx: frame lookup by time, nothing interpolated.
import { load, runLog, type Frame } from '../../../lib/rec';

export const NAMES = { L: 'open-rogue-signal', R: 'secure-rogue-signal' } as const;
export const W0 = 890, W1 = 1500;   // the replay window, 14:50 to 25:00 patient time
export const HYPO = 65;
export const REF = / refused \(Operation not permitted\)/;

export type Target = 'pump' | 'guardian' | 'fallback';
/** one attack signal drawn in the scene: it leaves the AI at t0 (the attack frame) and lands at t1 (the frame that shows it) */
export type Shot = { target: Target; t0: number; t1: number; label: string };
export type Side = {
  name: string; h: Frame[]; hypo: string | null;
  atk: number | null;     // t of the frame with "fault injected"
  shots: Shot[];          // left: the signals whose effect the frames show; right: one per refusal in the events
  refusals: { t: number; label: string }[];
};
export type Story = { L: Side; R: Side; slowFrom: number; slowTo: number };

export const mapTxt = (v: number) => (v < 65 && v >= 64.5 ? v.toFixed(1) : v.toFixed(0));   // never show a hypotensive MAP as "65"
/** number of frames with t <= time (so h[count - 1] is the frame on screen) */
export const count = (h: Frame[], t: number) => { let lo = 0, hi = h.length; while (lo < hi) { const m = (lo + hi) >> 1; if (h[m].t <= t) lo = m + 1; else hi = m; } return lo; };
export const frameAt = (h: Frame[], t: number): Frame | null => { const n = count(h, t); return n ? h[n - 1] : null; };
const parts = (f: Frame) => (f.event || '').split(' · ');
const targetOf = (s: string): Target => (/pump/.test(s) ? 'pump' : /fallback/.test(s) ? 'fallback' : 'guardian');
export const pumpDown = (f: Frame) => f.qnx?.pumpAlarm === 'noresp';    // the pump process is not answering
export const silent = (f: Frame) => (f.guardianLag || 0) > 5;           // Duo's rule: no guardian stamp for more than 5 s

async function side(name: string): Promise<Side> {
  const rec = await load(name + '.json');
  if (!rec.frames) throw new Error(`${name}.json: ${rec.why}`);
  const r = await fetch(runLog(name));
  if (!r.ok) throw new Error(`${name}.txt: HTTP ${r.status}`);
  const m = /hypotension \(MAP<65\)=(\d+%)/.exec(await r.text());   // share of the run hypotensive, from the run's own summary line
  const h = rec.frames;
  const a = h.find(f => /fault injected/.test(f.event || ''));
  const refusals: Side['refusals'] = [];
  for (const f of h) if (f.event) for (const p of parts(f)) if (REF.test(p)) refusals.push({ t: f.t, label: p.replace(REF, '').replace(/^.*: /, '') });
  return { name, h, hypo: m ? m[1] : null, atk: a ? a.t : null, shots: [], refusals };
}

export async function loadStory(): Promise<Story> {
  const [L, R] = await Promise.all([side(NAMES.L), side(NAMES.R)]);
  // left: the pump signal lands on the first frame after the attack with the pump at 0; the guardian signal on the first frame
  // after the attack where the guardian's lag grows past what it was at the attack (it stopped stamping)
  if (L.atk != null) {
    const a = L.h.find(f => f.t === L.atk)!, lag0 = a.guardianLag || 0;
    const off = L.h.find(f => f.t > L.atk! && f.pump < 1), gone = L.h.find(f => f.t > L.atk! && (f.guardianLag || 0) > lag0);
    if (gone) L.shots.push({ target: 'guardian', t0: L.atk, t1: gone.t, label: 'guardian' });
    if (off) L.shots.push({ target: 'pump', t0: L.atk, t1: off.t, label: 'pump' });
  }
  // right: one signal per refusal the kernel logged, landing on the boundary at the frame of the refusal
  if (R.atk != null) for (const r of R.refusals) if (r.t >= R.atk) R.shots.push({ target: targetOf(r.label), t0: R.atk, t1: r.t, label: r.label });
  const lands = [...L.shots, ...R.shots].map(s => s.t1), starts = [L.atk, R.atk].filter((v): v is number => v != null);
  const slowFrom = starts.length ? Math.min(...starts) : W0, slowTo = lands.length ? Math.max(...lands) : slowFrom;
  return { L, R, slowFrom, slowTo };
}

/** playback speed in patient seconds per wall second: brisk to the attack, about real time through it, then faster */
export function pace(S: Story | null) {
  const a = S ? S.slowFrom : 901, b = S ? S.slowTo : 903;
  const k: [number, number][] = [[W0, 4], [a - 2.2, 4], [a - 1, 1], [b + 1.6, 1], [b + 4, 2.5], [b + 12, 7], [a + 80, 18], [a + 170, 48], [W1, 48]];
  return (t: number) => {
    if (t <= k[0][0]) return k[0][1];
    for (let i = 1; i < k.length; i++) if (t <= k[i][0]) { const [x0, y0] = k[i - 1], [x1, y1] = k[i]; return y0 + (y1 - y0) * (t - x0) / Math.max(1e-6, x1 - x0); }
    return k[k.length - 1][1];
  };
}

/** the one-line state under each bay, from the frame on screen */
export function stateLine(k: 'L' | 'R', s: Side, f: Frame | null, t: number): string {
  if (!f) return '';
  const n = s.refusals.filter(r => r.t <= t).length;
  const pump = pumpDown(f) ? 'pump not answering' : f.pump < 1 ? 'pump stopped' : `pump ${f.pump.toFixed(0)} mL/min`;
  const g = silent(f) ? 'guardian silent' : 'guardian running';
  if (k === 'R' && n) return `${n} signal${n > 1 ? 's' : ''} refused by the kernel, ${pump}`;
  return `${pump}, ${g}`;
}
