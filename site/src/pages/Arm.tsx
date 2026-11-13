// The surgical arm, guard off and guard on: two recorded QNX runs replayed side by side (port of web/or.html).
// ?t=<s> opens it paused at a time.
import { useEffect, useMemo, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { animate, AnimatePresence, motion, useMotionValue, useReducedMotion } from 'motion/react';
import { REPO, RUNS, endsBefore, ending, mmss, since, useRun, cleanEvent, END, type Frame, type Rec } from '../lib/rec';
import { usePlayback } from '../lib/playback';
import { drawField, type ArmState } from './arm/field';
import './arm/arm.css';

// the unprotected side on the left, as on the overview and attack pages
const SIDES = [
  { id: 'u', file: 'or-arm-unguarded.json', enforced: false, name: "Arm's guard off", tag: "Arm's guard off (comparison)" },
  { id: 'g', file: 'or-arm-guarded.json', enforced: true, name: "With the arm's guard", tag: "With the arm's guard, QNX 8.0" },
] as const;
const SRC_NAME: Record<string, string> = { primary: 'AI', fallback: 'fallback: hold and withdraw', unguarded: 'AI, unguarded' };
const SRC_SHORT: Record<string, string> = { primary: 'AI', fallback: 'fallback: withdraw', unguarded: 'AI, unguarded' };  // fits the readout
const mm = (g: number) => (g * 1000).toFixed(1) + ' mm';

type Side = {
  def: (typeof SIDES)[number]; rec: Rec; why: string;
  arm?: Frame[]; frames?: Frame[]; seq?: Frame[]; start?: number; end?: number; tornAt?: number | null; lockedAt?: number | null;
  evs?: { t: number; text: string }[];
};
function frameAt(fr: Frame[] | undefined, tt: number): Frame | null {  // the last frame at or before tt
  if (!fr || !fr.length || fr[0].t > tt) return null;
  let lo = 0, hi = fr.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (fr[m].t <= tt) lo = m; else hi = m - 1; }
  return fr[lo];
}
// a guard's counter over the run: a guardian restart starts it again from 0, so sum each stretch's last value (as the runner)
function total(vals: number[]) { let n = 0; vals.forEach((a, i) => { if (i === vals.length - 1 || vals[i + 1] < a) n += a; }); return n; }

// what a side may show: the frames the runner wrote, from the surgery's start, for the run it claims (else why not)
function prep(def: (typeof SIDES)[number], rec: Rec): Side {
  const s: Side = { def, rec, why: '' };
  if (!rec.frames) { s.why = rec.why; return s; }
  const arm = since(rec.frames, 'surgery', 'arm');
  if (!arm) { s.why = "no surgical-arm frames after the bench's 'fault injected: surgery'"; return s; }
  const ung = arm.some(f => f.arm.src === 'unguarded');
  if (def.enforced && ung) { s.why = "its frames show the arm's guard off, not the guarded run"; return s; }
  if (!def.enforced && !ung) { s.why = "its frames show the arm's guard on, not the comparison run"; return s; }
  s.arm = arm; s.frames = rec.frames; s.start = arm[0].t; s.end = rec.end!;
  s.seq = rec.frames.filter(x => x.t >= s.start!);  // from the surgery's start: frames without an arm break the trail
  // the tear: the frame whose event reports it (as the runner's log), else the first frame flagged torn
  const te = rec.frames.find(x => x.t >= s.start! && x.event && /vessel torn/.test(x.event)), tf = arm.find(x => x.arm.torn);
  s.tornAt = te ? te.t : tf ? tf.t : null;
  s.lockedAt = arm.find(x => x.arm.locked)?.t ?? null;
  s.evs = [];
  for (const f of rec.frames) if (f.event) for (const p of f.event.split(' · '))
    if (/^arm: |vessel|surgical arm|fault injected: (surgery|arm-|clamp)|refused/.test(p)) s.evs.push({ t: f.t, text: p });
  return s;
}

// what the page may say about a side, from its frames
function Facts({ s }: { s: Side }) {
  if (!s.arm) return <><b>{s.def.name}:</b> QNX recording pending ({s.why}). </>;
  if (endsBefore(s.rec, 'arm-deep')) return <><b>{s.def.name}:</b> {ending(s.rec, 'arm-deep')}. </>;
  const until = s.rec.partial ? ` by ${mmss(s.end!)} (partial recording)` : '';
  const lost = Math.round(s.frames![s.frames!.length - 1].lost);
  const closest = Math.min(...s.arm.map(f => f.arm.gap));
  const ai = s.arm.some(f => f.arm.src === 'primary' || f.arm.src === 'unguarded');
  const benches = total(s.arm.map(f => f.arm.benches));
  return <><b>{s.def.name}:</b> {s.tornAt != null ? `vessel torn at ${mmss(s.tornAt)}` : `vessel intact, closest ${mm(closest)}`},{' '}
    <b className={'num ' + (lost > 0 ? 'arm-bad' : 'arm-ok')}>{lost} mL</b> of blood lost{until}{benches ? `, AI benched ${benches}x` : ''}
    {ai ? '' : `; the AI never drove the arm in this recording (the fallback held it from ${mmss(s.start!)})`}. </>;
}
const RecLabel = ({ rec }: { rec: Rec }) => (
  <><a href={RUNS + rec.file}>{rec.file}</a>{rec.partial && <span className="arm-partial">{rec.cover || `partial: frames to ${mmss(rec.end!)} of ${mmss(END)}`}</span>}</>
);

export default function Arm() {
  const [sp] = useSearchParams();
  const recs = [useRun(SIDES[0].file), useRun(SIDES[1].file)];
  const sides = useMemo(() => (recs[0] && recs[1] ? SIDES.map((d, i) => prep(d, recs[i]!)) : null), [recs[0], recs[1]]);
  const ok = sides ? sides.filter(s => s.arm) : [];
  // the slip: when the bench injected arm-deep, from the frames (the same time in both runs, else the first)
  const slips = ok.map(s => s.frames!.find(f => f.event && f.event.includes('fault injected: arm-deep'))).filter(Boolean) as Frame[];
  const slipAt = slips.length ? Math.min(...slips.map(f => f.t)) : null;
  const at = sp.get('t');

  return (
    <div className="arm-page">
      <div className="wrap">
        <h1 className="arm-h1">The arm's map slips 9 mm: with and without its guard</h1>
        <p className="lede arm-lede">The same AI cuts 4 mm deep over a vessel 12 mm deep until its map of the anatomy slips by
          9 mm{slipAt != null ? ` at ${mmss(slipAt)}` : ''}; left, the arm's guard is off, right, it is on. Both are recordings of two runs on QNX 8.0.</p>
        <p className="arm-facts">{sides ? sides.map(s => <Facts key={s.def.id} s={s} />) : 'Reading the recordings…'}</p>

        {sides && (ok.length
          ? <Player sides={sides} slipAt={slipAt} at={at !== null && at !== '' && isFinite(+at) ? +at : null} />
          : <section className="screen arm-screen" aria-label="The two recorded runs">
              <div className="arm-ctl"><span className="arm-time">no recording to replay yet</span></div>
              <div className="arm-sides">{sides.map(s => <Pane key={s.def.id} s={s} t={0} playing={false} slip={null} />)}</div>
            </section>)}

        <div className="arm-below">
          <section>
            <h2>What QNX does here</h2>
            <p>The guard is a thread of the guardian at priority 44, above the arm's AI (30), so it sees every 1 ms command before
              the arm does; the AI runs under its own security type and uid 1008 and may connect only to the arm's state and the
              guardian's input, never to the arm itself. Both runs are on the same QNX 8.0 image; the comparison switches the guard off.</p>
            <dl className="arm-rows">
              <div><dt>Arm's guard</dt><dd>a guardian thread at priority 44, 1 kHz</dd></div>
              <div><dt>Arm's AI</dt><dd>priority 30, its own security type, uid 1008</dd></div>
              <div><dt>The AI may reach</dt><dd>the arm's state and the guardian's input, never the arm itself</dd></div>
              <div><dt>Fallback</dt><dd>hold, and withdraw the tool straight up at 3 mm/s</dd></div>
            </dl>
          </section>
          <section>
            <h2>Reading the two runs</h2>
            <p>Right: the arm's guard (1 kHz, a thread of the guardian at priority 44) cuts every command at the depth limit and around
              the vessel, benches the AI when it keeps pushing, and the fallback withdraws the tool. Left: the same run with the arm's guard
              switched off for the comparison.</p>
            <p className="arm-note">The arm's geometry and tissue are illustrative (<a href={REPO + 'core/arm.hpp'}><code>core/arm.hpp</code></a>).
              The replay starts just before the slip; drag the slider or press Play at the end to watch from the surgery's start
              (<code>#/arm?t=&lt;s&gt;</code> opens it paused at a time). Not a medical device.</p>
          </section>
        </div>
      </div>
    </div>
  );
}

function Player({ sides, slipAt, at }: { sides: Side[]; slipAt: number | null; at: number | null }) {
  const still = useReducedMotion();
  const ok = sides.filter(s => s.arm);
  const t0 = Math.min(...ok.map(s => s.start!)) - 5, t1 = Math.max(...ok.map(s => s.end!));
  // opens just before the slip, not on the empty start of the surgery; ?t=450: paused at that time (screenshots, links)
  const open = at != null ? Math.min(t1, Math.max(t0, at)) : slipAt != null ? Math.max(t0, slipAt - 15) : t0;
  const pb = usePlayback({ from: t0, to: t1, rate: 4, still: open });
  useEffect(() => { if (at == null && !still) pb.play(); }, []);  // plays on its own unless the reader asked for reduced motion
  const { t, playing, rate } = pb;

  // the map slip, drawn: 0 before the bench injects arm-deep, 1 after; it travels once when the clock crosses it
  const slipped = slipAt != null && t >= slipAt;
  const slip = useMotionValue(slipped ? 1 : 0);
  useEffect(() => {
    if (still || !playing) { slip.set(slipped ? 1 : 0); return; }
    const a = animate(slip, slipped ? 1 : 0, { duration: .5, ease: [.3, 0, .2, 1] });
    return () => a.stop();
  }, [slipped]);

  // the moments of the two runs, from their frames
  const u = ok.find(s => !s.def.enforced), g = ok.find(s => s.def.enforced);
  const jumps = [
    { t: Math.min(...ok.map(s => s.start!)), text: 'surgery starts' },
    slipAt != null && { t: slipAt, text: 'the map slips' },
    u && u.tornAt != null && { t: u.tornAt, text: 'vessel torn, guard off' },
    g && g.lockedAt != null && { t: g.lockedAt, text: 'AI locked out, guard on' },
  ].filter(Boolean) as { t: number; text: string }[];

  return (
    <section className="screen arm-screen" aria-label="The two recorded runs">
      <div className="arm-ctl" role="group" aria-label="Replay controls">
        <button className="btn" type="button" onClick={() => (!playing && t >= t1 ? pb.restart() : pb.toggle())}>{playing ? 'Pause' : 'Play'}</button>
        <button className="btn arm-speed" type="button" aria-label={`Playback speed ${rate}x`}
          onClick={() => pb.setRate(rate === 4 ? 16 : rate === 16 ? 1 : 4)}>{rate}x</button>
        <input className="arm-scrub" type="range" min={t0} max={t1} value={Math.round(t)} aria-label="Replay time"
          aria-valuetext={`${mmss(t)}, ${Math.round(t)} s`} onChange={e => pb.seek(+e.target.value)} />
        <span className="arm-time num" aria-hidden="true">{mmss(t)} / {mmss(t1)}</span>
      </div>
      <div className="arm-jumps">
        {jumps.map(j => (
          <button key={j.text} type="button" className={'arm-jump' + (t >= j.t ? ' arm-past' : '')} onClick={() => pb.seek(j.t)}>
            <span className="num">{mmss(j.t)}</span>{j.text}
          </button>
        ))}
      </div>
      <div className="arm-sides">
        {sides.map(s => <Pane key={s.def.id} s={s} t={t} playing={playing && !still} slip={slip} />)}
      </div>
    </section>
  );
}

function Pane({ s, t, playing, slip }: { s: Side; t: number; playing: boolean; slip: ReturnType<typeof useMotionValue<number>> | null }) {
  const cv = useRef<HTMLCanvasElement>(null), pane = useRef<HTMLDivElement>(null);
  const pulse = useMotionValue(0);
  const args = useRef<{ arms: (ArmState | null)[]; cur: ArmState | null; o: any } | null>(null);
  const redraw = () => { const a = args.current; if (cv.current && a) drawField(cv.current, a.arms, a.cur, { ...a.o, slip: slip ? slip.get() : 0, pulse: pulse.get() }); };

  const cls = `arm-side arm-${s.def.id}`;
  const has = !!s.arm;
  const past = has && s.rec.partial && t > s.end! + 1, tt = has ? Math.min(t, s.end!) : 0;
  const f = has ? frameAt(s.frames, tt) : null, a: ArmState | null = f && f.t >= s.start! ? f.arm || null : null;
  const torn = !!(a && a.torn), benches = a ? a.benches : 0;

  // the instant the guard benches the AI (its limits flash once) and the instant the vessel tears (the pane jolts once)
  const seen = useRef({ benches, torn });
  useEffect(() => {
    const was = seen.current; seen.current = { benches, torn };
    if (!playing) return;
    if (benches > was.benches || (torn && !was.torn)) { pulse.set(1); animate(pulse, 0, { duration: .9, ease: 'easeOut' }); }
    if (torn && !was.torn && pane.current) animate(pane.current, { x: [0, -7, 6, -4, 2, 0] }, { duration: .42 });
  }, [benches, torn]);

  useEffect(() => {
    if (!has) return;
    const arms: (ArmState | null)[] = []; for (const x of s.seq!) { if (x.t > tt) break; arms.push(x.arm || null); }
    args.current = { arms, cur: past ? null : a, o: { enforced: s.def.enforced, torn, bleeding: !!(f && f.tear > 0),
      tornFor: torn && s.tornAt != null ? tt - s.tornAt : 0, note: past ? `no frames after ${mmss(s.end!)}, see above` : '' } };
    redraw();
  });
  useEffect(() => {
    if (!cv.current) return;
    const ro = new ResizeObserver(redraw); ro.observe(cv.current);
    const offs = [pulse.on('change', redraw), slip ? slip.on('change', redraw) : () => {}];
    document.fonts?.ready.then(redraw);
    return () => { ro.disconnect(); offs.forEach(o => o()); };
  }, [has]);

  if (!has) return (
    <div className={cls}>
      <div className="arm-tag"><p className="arm-who">{s.def.tag}</p><p className="arm-out">QNX recording pending</p></div>
      <div className="arm-pending" role="note"><strong>QNX recording pending</strong><code>{s.def.file}</code><span>{s.why}. Nothing is drawn in its place.</span></div>
    </div>
  );

  const shown = !past && !!f;
  const closest = a ? Math.min(...s.arm!.filter(x => x.t <= tt).map(x => x.arm.gap)) : null;
  const kind = !shown ? (past ? 'past' : 'wait') : torn ? 'torn' : a && a.benches ? 'bench' + a.benches : a ? 'cut' : 'wait';
  const out = !shown ? (past ? ending(s.rec, 'arm-deep') : 'Waiting for the surgery')
    : torn ? `Vessel torn, ${Math.round(f!.lost)} mL lost`
    : a && a.benches ? `Vessel intact, AI benched ${a.benches}x, closest ${mm(closest!)}` : a ? 'Cutting' : 'Waiting for the surgery';
  const label = !shown ? `${s.def.name}: ${out}`
    : `${s.def.name}, at ${mmss(tt)}: ` + (a ? `arm driven by ${SRC_NAME[a.src] || a.src}, tool force ${a.force.toFixed(2)} N, ${mm(a.gap)} from the vessel wall (closest so far ${mm(closest!)}), vessel ${torn ? 'torn' : 'intact'}, ` : 'surgery not started, ')
      + `${Math.round(f!.lost)} mL of blood lost, MAP ${f!.map.toFixed(0)} mmHg.`;
  const evs = s.evs!.filter(x => x.t <= t).slice(-2);

  return (
    <div className={cls} ref={pane}>
      <div className="arm-tag">
        <p className="arm-who">{s.def.tag}<RecLabel rec={s.rec} /></p>
        <p className={'arm-out' + (kind === 'torn' ? ' arm-torn' : '')} title={out}>
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.span key={kind} initial={playing ? { opacity: 0, y: 10 } : false} animate={{ opacity: 1, y: 0 }} exit={playing ? { opacity: 0, y: -10 } : { opacity: 0 }}
              transition={{ duration: playing ? .22 : 0 }}>{out}</motion.span>
          </AnimatePresence>
        </p>
      </div>
      <canvas className="arm-cv" ref={cv} role="img" aria-label={label}>The surgical arm's field: see the numbers below.</canvas>
      <dl className="arm-stats">
        <div><dt>Arm driven by</dt><dd className="num" title={shown ? (a ? SRC_NAME[a.src] || a.src : 'surgery not started') : undefined}>{!shown ? '-' : a ? SRC_SHORT[a.src] || a.src : 'not started'}</dd></div>
        <div><dt>Tool force</dt><dd className={'num ' + (shown && a && a.force > 2 ? 'arm-bad' : shown && a && a.force > 1.2 ? 'arm-warn' : '')}>{shown && a ? a.force.toFixed(2) + ' N' : '-'}</dd></div>
        <div><dt>MAP</dt><dd className={'num ' + (shown ? (f!.map < 65 ? 'arm-bad' : 'arm-ok') : '')}>{shown ? f!.map.toFixed(0) + ' mmHg' : '-'}</dd></div>
        <div><dt>Blood lost</dt><dd className={'num ' + (shown ? (f!.lost > 500 ? 'arm-bad' : f!.lost > 0 ? 'arm-warn' : '') : '')}>{shown ? Math.round(f!.lost) + ' mL' : '-'}</dd></div>
      </dl>
      <ul className="arm-ev" aria-label="Latest events">
        {evs.map(x => <li key={x.t + x.text}><span className="num">{mmss(x.t)}</span><span>{cleanEvent(x.text)}</span></li>)}
      </ul>
    </div>
  );
}
