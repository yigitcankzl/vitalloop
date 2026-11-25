// One recorded QNX kernel trace (docs/qnx-runs/trace-cpu-hog-plan.kev) as per-thread RUNNING intervals, extracted by
// scripts/kev-timeline.py into docs/media/trace-cpu-hog-plan.json. Ported from web/sched.html: every number is read from that file.
export type Proc = { i: number; pid: number; name: string; role: string; dispatches: number; prio_plan: number | null };
export type Iv = { p: Proc; tid: number; a: number; b: number; lane: string };
export type Lane = { k: string; name: string; sub: string; h: number; y: number };

export const COL: Record<string, string> = { patient: 'var(--tr-pat)', pump: 'var(--tr-pmp)', guardian: 'var(--tr-grd)', monitor: 'var(--tr-mon)', fallback: 'var(--tr-fb)',
  primary: 'var(--tr-run)', idle: 'var(--tr-idle)', other: 'var(--tr-oth)' };
export const colOf = (k: string) => COL[k] || COL.other;
export const f3 = (x: number) => x.toFixed(3);
const VL = ['patient', 'pump', 'guardian', 'monitor', 'fallback', 'primary', 'primary-restarted'];
export const laneOf = (p: Proc, tid: number) => p.role === 'kernel' && tid === 1 ? 'idle' : VL.includes(p.role) ? (p.role === 'primary-restarted' ? 'primary' : p.role) : 'other';

// the drawings' own coordinates, about one unit per CSS px at the page's width, so their 13-unit text is never under 12 px
export const W = 1240, LX = 216, RX = W - 16, TOP = 30;   // the timeline

export function build(D: any) {
  const P: Proc[] = D.processes, one = (r: string) => P.filter(p => p.role === r)[0];
  const sig = D.signals.find((s: any) => s.signo === 9), death = D.deaths[0];
  const rsp = one('primary-restarted'), restart = D.created.find((c: any) => c.pid === (rsp || {} as any).pid);
  const S = D.spin, hz = +D.header.TRACE_CYCLES_PER_SEC;
  // lanes: processes grouped by role (the kernel's idle thread is its own lane)
  const IV: Iv[] = D.intervals.map(([i, tid, , a, b]: number[]) => ({ p: P[i], tid, a: a / 1e6, b: b / 1e6, lane: laneOf(P[i], tid) }));
  const prio = (r: string) => (one(r) || {} as any).prio_plan;
  // the "everything else" lane: every process in the trace without a VitalLoop role, by its binary's name
  const otherNames = [...new Set(P.filter(p => !VL.includes(p.role)).map(p => p.role === 'kernel' ? 'procnto (not idle)' : p.name.split('/').pop()))].join(', ');
  const LANES: Lane[] = [
    { k: 'patient', name: 'patient model', sub: 'vl-patient-pulse, prio ' + prio('patient'), h: 24, y: 0 },
    { k: 'pump', name: 'pump', sub: 'vl-pump, prio ' + prio('pump'), h: 18, y: 0 },
    { k: 'guardian', name: 'guardian', sub: 'vl-guardian, prio ' + prio('guardian'), h: 24, y: 0 },
    { k: 'monitor', name: 'dashboard', sub: 'vl-monitor', h: 12, y: 0 },
    { k: 'fallback', name: 'fallback', sub: 'vl-controller fallback', h: 12, y: 0 },
    { k: 'primary', name: 'primary AI', sub: 'vl-controller, FIFO ' + prio('primary'), h: 92, y: 0 },
    { k: 'idle', name: 'idle', sub: 'procnto idle thread', h: 16, y: 0 },
    { k: 'other', name: 'everything else', sub: otherNames, h: 12, y: 0 },
  ];
  // main timeline: the spin, with margin either side
  const x0 = Math.max(0, Math.floor((S.from - .15) * 20) / 20), x1 = Math.min(D.duration_s, Math.ceil((S.to + .2) * 20) / 20);
  let y = TOP; LANES.forEach(l => { l.y = y; y += l.h + 8; });
  const H = y + 26, X = (t: number) => LX + (t - x0) / (x1 - x0) * (RX - LX);
  const lanesBy: Record<string, Lane> = Object.fromEntries(LANES.map(l => [l.k, l]));
  const vis = IV.filter(v => v.b > x0 && v.a < x1);
  const ticks: number[] = []; for (let t = Math.ceil(x0 * 10) / 10; t <= x1 + 1e-9; t += .1) ticks.push(t);
  // the guardian's dispatches while the runaway spins, in time order (the counter of the replay), and how long each lasted
  const gIn = vis.filter(v => v.lane === 'guardian' && v.a >= S.from && v.a <= S.to);
  const gd = gIn.map(v => (v.b - v.a) * 1e6);
  // the runaway's messages to the guardian: the last one before the spin, none in it before the SIGKILL, the ones after the signal
  const p2g = D.sends.filter((s: any) => P[s[1]].role === 'primary' && P[s[2]].role === 'guardian').map((s: any) => ({ t: s[0] / 1e6, kind: s[3] }));
  const lastBefore = p2g.filter((s: any) => s.t < S.from).pop();
  const inSpin = p2g.filter((s: any) => s.t >= S.from && (!sig || s.t < sig.t)).length;
  const afterSig = sig ? p2g.filter((s: any) => s.t >= sig.t && s.t <= S.to + .01) : [];
  const fbSends = D.sends.filter((s: any) => P[s[1]].role === 'fallback' && P[s[2]].role === 'guardian' && s[0] / 1e6 >= S.from && s[0] / 1e6 <= S.to).length;
  return { D, P, IV, S, sig, death, rsp, restart, hz, prio, LANES, lanesBy, x0, x1, y, H, X, vis, ticks, gIn, gd, lastBefore, inSpin, afterSig, fbSends };
}
export type Model = ReturnType<typeof build>;
