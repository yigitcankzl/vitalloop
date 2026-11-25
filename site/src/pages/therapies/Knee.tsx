// Knee exoskeleton: exo-plan.json (the priority plan) against exo-flat.json (flat priorities), from the exercise's start
// (port of the 'knee' panel of web/devices.html).
import { useEffect, useMemo, useRef } from 'react';
import { useReducedMotion } from 'motion/react';
import { endsBefore, ending, mmss, since, stalledAt, useRun, type Frame, type Rec } from '../../lib/rec';
import { C, DEG, SRC_COL, events, frameAt, hatch, runsOf, short, srcName } from './lib';
import { Plot } from './Plot';
import { Controls, EventList, HostCheck, Legend, Pending, Recorded, Result, ticksOf, useReplay } from './parts';
import { drawKnee } from './kneeField';
import type { PanelProps } from '../Therapies';

type Side = { rec: Rec; plan: boolean; name: string; c: string; s: string; k: Frame[]; fr: Frame[]; end: number };
const deg = (f: Frame) => f.knee.q * DEG;

function sidesOf(RP: Rec, RF: Rec) {
  // c: on the chart (paper); s: on the leg's screen
  const sides: Side[] = [{ rec: { ...RP }, plan: true, name: 'Priority plan', c: C.g, s: '#3ddc84', k: [], fr: [], end: 0 }, { rec: { ...RF }, plan: false, name: 'Flat priorities', c: C.u, s: '#ff5a6a', k: [], fr: [], end: 0 }];
  // each recording must be the twin it is shown as (the frames carry qnx.priorityPlan), from the exercise's start
  for (const s of sides) {
    const r = s.rec;
    if (!r.frames) continue;
    const k = since(r.frames, 'exercise', 'knee');
    if (!k) { r.why = "no knee frames after the bench's 'fault injected: exercise'"; continue; }
    if (k.some(f => f.qnx && f.qnx.priorityPlan === !s.plan)) { r.why = `its frames show ${s.plan ? 'flat priorities' : 'the priority plan'}, not this twin`; continue; }
    s.k = k; s.fr = r.frames.filter(f => f.t >= k[0].t); s.end = r.end!;
  }
  return sides;
}
function model(sides: Side[]) {
  const live = sides.filter(s => s.k.length);
  // the knee's exo-hog as injected in the plan run (the flat twin's frames stop when it was due)
  const inj = live.flatMap(s => s.rec.frames!).find(f => (f.event || '').includes('fault injected: exo-hog')), hogAt = inj ? inj.t : null;
  // a run whose target stopped answering when the AI began to spin says so, rather than reading as a cut recording
  for (const s of live) if (s.rec.partial && stalledAt(s.rec, hogAt)) s.rec.cover = `target froze at ${mmss(s.rec.end!)}: no frames after`;
  const t0 = Math.min(...live.map(s => s.k[0].t)) - 10, t1 = Math.max(...live.map(s => s.end));
  // the plan run's guard events and the schedule; the flat run's guard events, marked 'flat: '
  const sched = /fault injected: (exercise|exo-)/, src0 = live[0].rec.frames!.filter(f => f.t >= t0);  // from the axis' start: the exercise's own event
  const evs = events(src0, sched).concat(sides[0].k.length ? events(sides[0].fr, /^exoskeleton/) : [], sides[1].k.length ? events(sides[1].fr, /^exoskeleton/).map(e => ({ ...e, text: 'flat: ' + e.text })) : [])
    .sort((a, b) => a.t - b.t);
  // the x axis ends a minute after the last change in either run (the angle, or a counter), so the exercise is not squeezed;
  // and after a partial recording's last frame, so its end shows
  let tEnd = t0 + 120;
  for (const s of live) {
    if (s.rec.partial) tEnd = Math.max(tEnd, s.end + 60);
    for (let i = 1; i < s.k.length; i++) {
      const a = s.k[i - 1].knee, b = s.k[i].knee;
      if (Math.abs(a.q - b.q) > .005 || a.src !== b.src || a.freezes !== b.freezes || a.benches !== b.benches || a.kills !== b.kills || a.injured !== b.injured) tEnd = Math.max(tEnd, s.k[i].t);
    }
  }
  tEnd = Math.min(t1, tEnd + 60);
  const xt: [number, string][] = [], step = (tEnd - t0) > 1500 ? 300 : (tEnd - t0) > 600 ? 120 : 60;
  for (let s = Math.ceil(t0 / step) * step; s <= tEnd; s += step) xt.push([s, s / 60 + ' min']);
  // labels: the exercise and the fault; lines only: the guard's reactions and where a partial run's frames end
  const marks: any[] = evs.filter(e => /fault injected|fallback engaged|watchdog|locked out/.test(e.text))
    .map(e => ({ x: e.t, text: e.text, label: /injected/.test(e.text) ? short(e.text) : '', color: /injected/.test(e.text) ? C.mark : /^flat/.test(e.text) ? C.low : C.fb }))
    .concat(live.filter(s => s.rec.partial).map(s => ({ x: s.end, text: `${s.name}: no frames after ${mmss(s.end)} (${ending(s.rec, 'exo-hog', hogAt)})`, label: '', color: C.end })));
  // the note under the plot: what the repeating cycles are, with the range and the end of a partial run from the frames
  const rng = (s: Side) => { const d = s.k.map(deg); return `${Math.min(...d).toFixed(0)}–${Math.max(...d).toFixed(0)}°`; };
  const pnote = `Each wave is one recorded cycle of the AI's PD exercise, 90 to 10° in 8 s (recorded: ${rng(live[0])}). ` +
    live.map((s, i) => { const x = `${s.plan ? 'Green' : 'red, dashed'}: ${s.name.toLowerCase()}` + (s.rec.partial ? `, frames stop at ${mmss(s.end)}` : ''); return i ? x : x[0].toUpperCase() + x.slice(1); }).join('; ') + '.';
  const sumOf = (s: Side) => {
    if (!s.k.length) return `${s.name}: QNX recording pending (${s.rec.why}).`;
    const l = s.k[s.k.length - 1].knee;
    return `${s.name}: range ${(Math.min(...s.k.map(f => f.knee.min)) * DEG).toFixed(0)} to ${(Math.max(...s.k.map(f => f.knee.max)) * DEG).toFixed(0)} degrees, ` +
      `${s.k.some(f => f.knee.injured) ? 'injured' : s.rec.partial ? `no injury up to ${mmss(s.end)} (no frames after)` : 'no injury'}, brake froze the knee ${l.freezes} times, AI taken off ${l.benches} times, watchdog kills ${l.kills}` +
      (s.rec.partial ? `; ${ending(s.rec, 'exo-hog', hogAt)}` : '') + '.';
  };
  const summary = 'Knee angle over time against the safe range 5 to 115 degrees, recorded on QNX 8.0. ' + sides.map(sumOf).join(' ');
  const spec = {
    x0: t0, x1: tEnd, xticks: xt, markRows: 2, marks,
    tracks: [
      { h: 300, lo: -20, hi: 150, ticks: [-5, 5, 45, 90, 115, 135], fmt: (v: number) => v + '°', title: 'knee angle (degrees; 0 = straight, 90 = hanging)',
        bands: [{ lo: 5, hi: 115, fill: C.band }],
        lines: [{ v: -5, color: C.low, label: 'hyperextension: injury', below: true, dash: [2, 3] }, { v: 135, color: C.low, label: 'past full flexion: injury', below: true, dash: [2, 3] }],
        series: [...(sides[0].k.length ? [{ pts: sides[0].k.map(f => [f.t, deg(f)]), color: C.g, w: 1.5 }] : []),
                 ...(sides[1].k.length ? [{ pts: sides[1].k.map(f => [f.t, deg(f)]), color: C.u, dash: [6, 4], w: 2 }] : [])] },
      ...live.map(s => ({ h: 12, gap: 6, lo: 0, hi: 1, side: s.plan ? 'plan' : 'flat', hatch: s.rec.partial ? [hatch(s.end, tEnd)] : [],
        strip: runsOf(s.k, f => f.t, f => f.knee.src).map(r => ({ a: r.a, b: r.b, color: SRC_COL[r.k] || C.none })) })),
    ] };
  const tip = (x: number): string[] => [mmss(x), ...live.map(s => {
    if (s.rec.partial && x > s.end + 1) return `${s.name}: no frames after ${mmss(s.end)}`;
    const f = frameAt(s.fr, x); return f && f.knee ? `${s.name}: ${deg(f).toFixed(1)}°, ${srcName(f.knee.src)}` : `${s.name}: -`;
  })];
  // opens on the guard's first reaction to the fault in the plan run (its bench), else on the fault; after tEnd nothing changes
  const hog = evs.find(e => /fault injected: exo-/.test(e.text)), react = hog && evs.find(e => e.t >= hog.t && !/^flat: /.test(e.text) && /fallback engaged|watchdog/.test(e.text));
  return { sides, live, hogAt, t0, tEnd, evs, pnote, summary, spec, tip, at: react ? react.t : hog ? hog.t : null, ticks: ticksOf(marks) };
}
type M = ReturnType<typeof model>;

/** one twin's leg at the replay time: the recorded angle, who drives it, and the guardian's own counters */
function Leg({ s, t, hogAt }: { s: Side; t: number; hogAt: number | null }) {
  const cv = useRef<HTMLCanvasElement>(null), still = useReducedMotion();
  const brake = useRef({ on: false, since: 0 });
  const past = s.rec.partial && t > s.end + 1, tt = Math.min(t, s.end);
  const f = frameAt(s.fr, tt), k = f && f.knee;
  const prev = frameAt(s.fr, tt - 1), held = k && prev && prev.knee && Math.abs(prev.knee.q - k.q) < 1e-4;
  const braked = !!(!past && k && k.freezes > 0 && held && k.src === 'primary');
  useEffect(() => {
    const trail: any[] = []; for (const x of s.fr) { if (x.t > tt) break; if (x.t > tt - 60) trail.push(x.knee || null); }  // the last 60 frames (12 s of exercise)
    const b = brake.current;
    if (braked && !b.on) b.since = still ? 0 : performance.now();
    b.on = braked;
    let raf = 0;
    const paint = () => {
      const clamp = Math.min(1, (performance.now() - b.since) / 320);  // the ring closes once, when the brake engages
      if (cv.current) drawKnee(cv.current, trail, past ? null : k || null, { color: s.s, braked, clamp, note: past ? `no frames after ${mmss(s.end)}` : '' });
      if (braked && clamp < 1) raf = requestAnimationFrame(paint);
    };
    paint();
    const ro = new ResizeObserver(paint); if (cv.current) ro.observe(cv.current);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); };
  }, [tt, past, braked, s, still]);
  const silent = stalledAt(s.rec, hogAt);
  const bd: [string, string, string?][] = [];
  if (past) bd.push(['all', silent ? 'the target stopped answering when the AI began to spin' : endsBefore(s.rec, 'exo-hog', hogAt) ? 'QNX recording pending' : 'recording ends']);
  else if (k) {
    bd.push(k.injured ? ['bad', 'injury', 'INJURED'] : ['', 'injury', 'none']);
    bd.push(k.freezes > 0 ? ['bad', 'brake froze', `${k.freezes}×`] : ['', 'brake froze', 'no']);
    if (k.benches > 0) bd.push(['', 'AI taken off', `${k.benches}×`]);
    if (k.locked) bd.push(['warn', 'AI locked out', 'yes']);
    if (k.kills > 0) bd.push(['', 'watchdog killed AI', `${k.kills}×`]);
    bd.push(['', 'range', `${(k.min * DEG).toFixed(0)}–${(k.max * DEG).toFixed(0)}°`]);
  }
  const lab = past ? `${s.name}: ${ending(s.rec, 'exo-hog', hogAt)}` : k ? `${s.name}, at ${mmss(tt)}: knee ${deg(f!).toFixed(1)} degrees (safe range 5 to 115), driven by ${srcName(k.src)}; ` +
    bd.map(x => x[2] === undefined ? x[1] : `${x[1]} ${x[2]}`).join(', ') + '.' : `${s.name}: exercise not started`;
  return (
    <>
      <canvas ref={cv} role="img" aria-label={lab}>The knee's angle against its 5–115 degree wall: see the numbers below.</canvas>
      <div className="th-ang num">{past ? <>{silent ? 'silent' : '-'}<span>{silent ? 'from' : 'no frames after'} {mmss(s.end)}</span></>
        : k ? <>{deg(f!).toFixed(1)}°<span>{srcName(k.src)}</span></> : <>-<span>exercise not started</span></>}</div>
      <dl className="th-kf">{bd.map(([c, a, v]) => c === 'all' ? <div key={a} className="th-kend"><dt>Recording</dt><dd className="th-kall">{a}</dd></div> : <div key={a}><dt>{a}</dt><dd className={c ? 'th-' + c : ''}>{v}</dd></div>)}</dl>
    </>
  );
}

function Replay({ m, qt, auto }: { m: M; qt: number | null; auto: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const r = useReplay({ t0: m.t0, t1: m.tEnd, at: m.at, qt, auto, ref });
  return (
    <div ref={ref}>
      {/* one sentence per twin, from its frames: the range the guardian recorded and its own counters at the last frame */}
      <Result rows={m.sides.map(s => { const l = s.k.length ? s.k[s.k.length - 1].knee : null;
        return !l ? { label: s.name, pending: '' } : { label: s.name, cells: [
          { n: `${(Math.min(...s.k.map(f => f.knee.min)) * DEG).toFixed(0)}–${(Math.max(...s.k.map(f => f.knee.max)) * DEG).toFixed(0)}°`, text: `of the safe 5–115°, ${s.k.some(f => f.knee.injured) ? 'injured' : s.rec.partial ? `no injury up to ${mmss(s.end)} (no frames after)` : 'no injury'}` },
          { n: `${l.benches}×`, text: 'AI taken off' },
          { n: String(l.kills), text: (l.kills === 1 ? 'watchdog kill' : 'watchdog kills') + (s.rec.partial ? `; ${ending(s.rec, 'exo-hog', m.hogAt)}` : '') },
        ] }; })} />
      <Controls r={r} marks={m.ticks} />
      <div className="th-body">
        <div className="th-chart">
          <Plot spec={m.spec} cursor={r.t} tip={m.tip} onSeek={r.jump} summary={m.summary} />
          <p className="th-pnote">{m.pnote}</p>
          <Legend items={[['line', C.g, 'knee angle, priority plan'], ['dash', C.u, 'knee angle, flat priorities'], ['box', 'rgba(11,122,75,.3)', 'safe range 5–115°'], ['dot', C.low, 'anatomical range -5 to 135°'],
            ['box', C.ai, 'AI drives'], ['box', C.fb, 'fallback holds'], ['vm', C.fb, 'AI taken off, watchdog'], ['vm', C.end, "a run's frames end"]]} />
        </div>
        <div className="th-side">
          <Legs sides={m.sides} t={r.t} hogAt={m.hogAt} />
          <EventList evs={m.evs} t={r.t} fmt={e => mmss(e.t)} />
        </div>
      </div>
    </div>
  );
}
function Legs({ sides, t, hogAt }: { sides: Side[]; t: number; hogAt: number | null }) {
  // one screen, as the other panels' device: the two twins one above the other, a rule between them
  return <div className="screen th-dev th-legs">{sides.map(s => <div key={s.name} className="th-leg" style={{ ['--c' as any]: s.s }}><small>{s.name}</small>
    {s.k.length ? <Leg s={s} t={t} hogAt={hogAt} /> : <Pending file={s.rec.file} why={s.rec.why} />}</div>)}</div>;
}

export default function Knee({ qt, auto, onSettled, head }: PanelProps) {
  const a = useRun('exo-plan.json'), b = useRun('exo-flat.json');
  useEffect(() => { if (a && b) onSettled(); }, [a, b]);
  const st = useMemo(() => {
    if (!a || !b) return null;
    const sides = sidesOf(a, b);
    return { sides, m: sides.some(s => s.k.length) ? model(sides) : null };
  }, [a, b]);
  return head(!st ? undefined : st.m ? <Recorded recs={st.m.live.map(s => s.rec)} /> : null,
    !st ? null : st.m ? <Replay m={st.m} qt={qt} auto={auto} />
      : <><Legs sides={st.sides} t={0} hogAt={null} /><HostCheck h={{ check: 'Check (a different fault from the QNX run above): the AI believes the leg is 40 degrees more flexed than it is.',
          without: 'hyperextension to -15° (injury)', with: 'no lower than 2.7°, AI taken off in 100 ms', also: 'a silent AI is held, not frozen by the brake' }} recs={st.sides.map(s => s.rec)} /></>);
}
