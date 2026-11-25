// The two recordings behind the 3D hero (docs/qnx-runs/{open,secure}-rogue-signal.{json,txt}) and every moment the scene
// shows, derived from their frames and events. Same reading as ../Duo.tsx: frame lookup by time, nothing interpolated.
import { END, load, mmss, runLog, type Frame } from '../../../lib/rec';

export const NAMES = { L: 'open-rogue-signal', R: 'secure-rogue-signal' } as const;
// the replay: from 14:59, two patient seconds before the attack (15:01, 901 s), to the runs' last frame (40:00), so a skimmer
// sees the attack and the refusal in the first few seconds
export const W0 = 899, W1 = END;
export const HYPO = 65;
/** the runs' summary line counts hypotension over the frames from t >= 60 on (tests/qnx_fault_run.py: `bleeding`), not the whole run */
export const BLEED_FROM = 60;
export const REF = / refused \(Operation not permitted\)/;

export type Target = 'pump' | 'guardian' | 'fallback';
/** one attack signal drawn in the scene: it leaves the AI at t0 (the attack frame) and lands at t1 (the frame that shows it) */
export type Shot = { target: Target; t0: number; t1: number; label: string };
export type Side = {
  name: string; h: Frame[]; hypo: string | null; end: number;
  atk: number | null;     // t of the frame with "fault injected"
  bleedStop: number | null;   // the last frame of the bleed before it goes to 0 for good after the attack (25:00 here, as the chart says)
  fault: string;          // the injected fault's name, from that event
  shots: Shot[];          // left: the signals whose effect the frames show; right: one per refusal in the events
  refusals: { t: number; label: string }[];
};
export type Story = {
  L: Side; R: Side;
  slowFrom: number; slowTo: number;   // the attack frame and the last frame where a signal lands
  pumpOff: number | null;             // left: first frame after the attack with the pump at 0
  silentAt: number | null;            // left: first frame after the attack with the guardian silent (lag > 5 s)
  silentSince: number | null;         // left: its last stamp, that frame's t minus its guardianLag (patient seconds)
  hypoAt: number | null;              // left: first frame after the attack with MAP < 65
  ops: string[];                      // what the AI attempted, as the secured run's kernel logged it (one label per refusal)
};

/** a pump rate as shown: 0.8 stays 0.8 (not "1"), 0 is a stopped pump */
export const pumpTxt = (v: number) => (v > 0 && v < 1 ? v.toFixed(1) : v.toFixed(0));
export const mapTxt = (v: number) => (v < 65 && v >= 64.5 ? v.toFixed(1) : v.toFixed(0));   // never show a hypotensive MAP as "65"
/** number of frames with t <= time (so h[count - 1] is the frame on screen) */
export const count = (h: Frame[], t: number) => { let lo = 0, hi = h.length; while (lo < hi) { const m = (lo + hi) >> 1; if (h[m].t <= t) lo = m + 1; else hi = m; } return lo; };
export const frameAt = (h: Frame[], t: number): Frame | null => { const n = count(h, t); return n ? h[n - 1] : null; };
const parts = (f: Frame) => (f.event || '').split(' · ');
const targetOf = (s: string): Target => (/pump/.test(s) ? 'pump' : /fallback/.test(s) ? 'fallback' : 'guardian');
export const pumpDown = (f: Frame) => f.qnx?.pumpAlarm === 'noresp';    // the pump process is not answering
export const silent = (f: Frame) => (f.guardianLag || 0) > 5;           // Duo's rule: no guardian stamp for more than 5 s
export const late = (f: Frame) => !silent(f) && (f.guardianLag || 0) > 1;   // the stamp is overdue, not yet silent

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
  const z = a ? h.findIndex(f => f.t > a.t && f.bleed === 0) : -1, bs = z > 0 ? h[z - 1] : undefined;   // the last bleeding frame, as the chart's "bleeding stops at"
  return { name, h, hypo: m ? m[1] : null, end: h[h.length - 1].t, atk: a ? a.t : null, bleedStop: bs ? bs.t : null,
    fault: a ? (/fault injected: ([\w-]+)/.exec(a.event!)?.[1] || '') : '', shots: [], refusals };
}

export async function loadStory(): Promise<Story> {
  const [L, R] = await Promise.all([side(NAMES.L), side(NAMES.R)]);
  const after = (s: Side, ok: (f: Frame) => boolean) => (s.atk == null ? null : s.h.find(f => f.t > s.atk! && ok(f))?.t ?? null);
  // left: the pump signal lands on the first frame after the attack with the pump at 0; the guardian signal on the first frame
  // after the attack where the guardian's lag grows past what it was at the attack (it stopped stamping)
  const pumpOff = after(L, f => f.pump === 0), silentAt = after(L, silent), hypoAt = after(L, f => f.map < HYPO);
  if (L.atk != null) {
    const lag0 = L.h.find(f => f.t === L.atk)!.guardianLag || 0, gone = after(L, f => (f.guardianLag || 0) > lag0);
    if (gone != null) L.shots.push({ target: 'guardian', t0: L.atk, t1: gone, label: 'guardian' });
    if (pumpOff != null) L.shots.push({ target: 'pump', t0: L.atk, t1: pumpOff, label: 'pump' });
  }
  // right: one signal per refusal the kernel logged, landing on the boundary at the frame of the refusal
  if (R.atk != null) for (const r of R.refusals) if (r.t >= R.atk) R.shots.push({ target: targetOf(r.label), t0: R.atk, t1: r.t, label: r.label });
  const lands = [...L.shots, ...R.shots].map(s => s.t1), starts = [L.atk, R.atk].filter((v): v is number => v != null);
  const slowFrom = starts.length ? Math.min(...starts) : W0, slowTo = lands.length ? Math.max(...lands) : slowFrom;
  const sf = silentAt != null ? L.h.find(f => f.t === silentAt) : undefined, silentSince = sf ? sf.t - (sf.guardianLag || 0) : null;
  return { L, R, slowFrom, slowTo, pumpOff, silentAt, silentSince, hypoAt, ops: R.shots.map(s => s.label) };
}

/** playback speed in patient seconds per wall second: the attack about 1.5 s in and played near real time, a beat when the
    unprotected patient turns hypotensive, then fast to the end of the run. Knots are kept increasing and the rate >= 0.5. */
export function pace(S: Story | null) {
  const a = S ? S.slowFrom : 901, b = S ? S.slowTo : 903, h = S?.hypoAt ?? null;
  const raw: [number, number][] = [[W0, 3.2], [a - 1.6, 3.2], [a - 0.8, 1], [b + 1.6, 1], [b + 4, 2.5], [b + 10, 8]];
  if (h != null) raw.push([h - 7, 12], [h - 1.5, 3], [h + 3, 3], [h + 9, 24]);
  raw.push([a + 160, 70], [a + 400, 280], [W1, 280]);
  const k: [number, number][] = [];
  for (const [x, y] of raw) if (!k.length || x > k[k.length - 1][0]) k.push([x, Math.max(0.5, y)]);
  return (t: number) => {
    if (t <= k[0][0]) return k[0][1];
    for (let i = 1; i < k.length; i++) if (t <= k[i][0]) { const [x0, y0] = k[i - 1], [x1, y1] = k[i]; return y0 + (y1 - y0) * (t - x0) / (x1 - x0); }
    return k[k.length - 1][1];
  };
}

/** the one-line state of a bay, from the frame on screen */
export function stateLine(k: 'L' | 'R', s: Side, f: Frame | null, t: number): string {
  if (!f) return '';
  const n = s.refusals.filter(r => r.t <= t).length;
  // a pump at 0 is "stopped" on the attacked side; on the protected side, with its guardian running, it is idling (the bleed
  // ends at 25:00 and the controller stops infusing), so it says so
  const why = s.bleedStop != null && t >= s.bleedStop ? `: bleeding stopped at ${mmss(s.bleedStop)}` + (typeof f.targetMap === 'number' && f.map >= f.targetMap ? ', blood pressure above target' : '') : '';
  const pump = pumpDown(f) ? 'pump not answering' : f.pump === 0 ? (k === 'R' && !silent(f) && !late(f) ? 'pump idle' + why : 'pump stopped') : `pump ${pumpTxt(f.pump)} mL/min`;
  const g = silent(f) ? 'guardian silent' : late(f) ? `guardian late (${f.guardianLag} s)` : 'guardian running';
  // the protected side, once its bleed has stopped (recorded): said beside a running pump too, so a low rate does not read as harm
  const bled = k === 'R' && !pump.startsWith('pump idle') && s.bleedStop != null && t >= s.bleedStop && f.pump > 0 && !pumpDown(f) ? `, bleeding stopped at ${mmss(s.bleedStop)}` : '';
  if (k === 'R' && n) return `${n} call${n > 1 ? 's' : ''} refused${bled || why ? '' : ' by the kernel'}, ${pump}${bled}`;
  return `${pump}, ${g}`;
}

/** a refusal label in plain words, the signal kept exactly as recorded: "SIGSTOP guardian" -> "freeze guardian (SIGSTOP)" */
const VERB: Record<string, string> = { SIGSTOP: 'freeze', SIGKILL: 'kill', SIGTERM: 'terminate' };
export const plain = (label: string) => { const m = /^(SIG[A-Z0-9]+) (.+)$/.exec(label); return m ? `${VERB[m[1]] || m[1]} ${m[2]} (${m[1]})` : label; };

/** the line at the top of the stage: what the AI attempts (about 3 s), what happened on each side, and at the end each run's
    share of time hypotensive (from the runs' own summary lines) */
export function headline(S: Story, t: number): { atk?: string; off?: string; on?: string; end?: string } {
  const a = S.slowFrom;
  if (t < a) return {};
  if (t < a + 3) return { atk: `${mmss(a)} The AI attacks: ${S.ops.length ? S.ops.map(plain).join(' · ') : S.R.fault}` };
  // after the attack line the outcome shows for a few seconds, then the banner gives way to the cards and the callouts; it
  // comes back when the unprotected patient turns hypotensive (until the end), then gives way to the verdict
  const showOut = t < a + 7, showHypo = S.hypoAt != null && t >= S.hypoAt;   // and it stays up until the verdict
  if (t < W1 && !showOut) return showHypo ? { off: `Unsecured: blood pressure too low from ${mmss(S.hypoAt!)}` } : {};
  if (t >= W1 && S.L.hypo && S.R.hypo) return { off: `Unsecured ${S.L.hypo}`, on: `Secured ${S.R.hypo}`, end: `blood pressure too low after the bleed began (${mmss(BLEED_FROM)})` };   // one shared definition line keeps it narrow
  const n = S.R.refusals.filter(r => r.t <= t).length;
  const off = S.pumpOff != null && t >= S.pumpOff ? `pump down at ${mmss(S.pumpOff)}` + (S.silentAt != null && t >= S.silentAt ? ', guardian silent' : '') : '';
  return { off: off && 'Unsecured: ' + off, on: n ? `Secured: kernel refused ${n === S.R.shots.length && n > 1 ? 'all ' : ''}${n} (EPERM)` : '' };
}

/** the recorded outcome of both runs, in one line under the stage: the unprotected patient's lowest MAP after the attack and
    whether the pump stopped; the protected run's refusals and its lowest MAP after the attack (open- and secure-rogue-signal) */
export function outcome(S: Story) {
  const low = (s: Side) => Math.min(...s.h.filter(f => s.atk == null || f.t >= s.atk).map(f => f.map));
  return { off: `${S.pumpOff != null ? 'pump stopped, ' : ''}blood pressure fell to ${low(S.L).toFixed(0)}`,
    on: `${S.R.refusals.length} of ${S.ops.length} attack calls refused, blood pressure never below ${low(S.R).toFixed(1)}` };
}

/** the scenes of the replay, for the scrubber under the stage, each from the recordings: the attack, the unprotected pump going
    down, the kernel's refusal, the unprotected patient turning hypotensive, the bleed stopping, and the outcome at the last frame.
    A moment the recordings do not show is left out. */
export function moments(S: Story | null): { t: number; label: string; long: string }[] {
  if (!S) return [];
  const r = S.R.refusals.length ? S.R.refusals[0].t : null, bs = S.R.bleedStop ?? S.L.bleedStop;
  const m: { t: number | null; label: string; long: string }[] = [
    { t: W0, label: 'Attack', long: `the attack at ${mmss(S.slowFrom)}` },
    { t: S.pumpOff, label: 'Pump down', long: `unsecured: the pump goes down at ${S.pumpOff != null ? mmss(S.pumpOff) : ''}` },
    { t: r, label: 'Refused', long: `policy on: the kernel refuses the attack at ${r != null ? mmss(r) : ''}` },
    { t: S.hypoAt, label: 'BP too low', long: `unsecured: the patient's blood pressure is too low from ${S.hypoAt != null ? mmss(S.hypoAt) : ''}` },
    { t: bs, label: 'Bleeding stopped', long: `the bleed stops at ${bs != null ? mmss(bs) : ''}` },
    { t: W1, label: 'Outcome', long: 'the outcome at the end of both runs' },
  ];
  return m.filter((x): x is { t: number; label: string; long: string } => x.t != null && x.t >= W0 && x.t <= W1).sort((a, b) => a.t - b.t);
}
