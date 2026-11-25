// The surgical arm, guard off and guard on: two recorded QNX runs replayed side by side (port of web/or.html).
// ?t=<s> opens it paused at a time.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { animate, useMotionValue, useReducedMotion, type MotionValue } from 'motion/react';
import { REPO, RUNS, endsBefore, ending, mmss, since, useRun, cleanEvent, END, type Frame, type Rec } from '../lib/rec';
import { usePlayback } from '../lib/playback';
import Transport, { type Mark } from '../ui/Transport';
import { drawField, type ArmState } from './arm/field';
import { Swap } from './arm/Swap';
import './arm/arm.css';

// the unprotected side on the left, as on the overview and attack pages
const SIDES = [
  { id: 'u', file: 'or-arm-unguarded.json', enforced: false, name: "Arm's guard off", tag: "Arm's guard off (comparison)" },
  { id: 'g', file: 'or-arm-guarded.json', enforced: true, name: "With the arm's guard", tag: "With the arm's guard, QNX 8.0" },
] as const;
const SRC_NAME: Record<string, string> = { primary: 'AI', fallback: 'backup: hold and withdraw', unguarded: 'AI, unguarded' };
const SRC_SHORT: Record<string, string> = { primary: 'AI', fallback: 'backup: withdraw', unguarded: 'AI, unguarded' };  // fits the readout
const mm = (g: number) => (g * 1000).toFixed(1) + '\u00a0mm';   // a number and its unit never break apart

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
  // the whole recording's outcome, said as of its end, so the live header's "so far" figures under it cannot contradict it
  const by = s.rec.partial ? '' : `by ${mmss(s.frames![s.frames!.length - 1].t)}, `;
  return <><b>{s.def.name}:</b> {by}{s.tornAt != null ? `vessel torn at ${mmss(s.tornAt)}` : `vessel intact, closest ${mm(closest)}`},{' '}
    <b className={'num ' + (lost > 0 ? 'arm-bad' : 'arm-ok')}>{lost}{'\u00a0'}mL</b> of blood lost{until}{benches ? `, AI taken off ${benches}×` : ''}
    {ai ? '' : `; the AI never drove the arm in this recording (the backup controller held it from ${mmss(s.start!)})`}. </>;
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
      <div className="wrap wide">
        <header className="ph ph-stage">
          <h1>The arm's map slips 9 mm: with and without its guard</h1>
          <p className="lede">The same AI cuts 4 mm deep over a blood vessel 12 mm deep until its map of the body slips by
            9 mm{sides ? (slipAt != null ? ` at ${mmss(slipAt)}` : '') : <span className="arm-hold"> at 0:00</span>}; left, the arm's guard is off, right, it is on. Both are recordings of two runs on QNX 8.0.</p>
          {/* while the recordings load the line keeps the room of its sentence, so nothing below moves when it arrives */}
          <p className="facts arm-facts" aria-busy={!sides}>{sides ? sides.map(s => <Facts key={s.def.id} s={s} />)
            : <span className="arm-hold" aria-hidden="true"><b>Arm's guard off:</b> vessel torn at 0:00, <b className="num">0000 mL</b> of blood lost. <b>With the arm's guard:</b> vessel intact, closest 0.0 mm, <b className="num">0 mL</b> of blood lost, AI taken off 0×.</span>}</p>
        </header>

        {!sides ? <Shell />
          : ok.length ? <Player sides={sides} slipAt={slipAt} at={at !== null && at !== '' && isFinite(+at) ? +at : null} />
          : <section className="screen arm-screen" aria-label="The two recorded runs">
              <p className="arm-none">no recording to replay yet</p>
              <div className="arm-sides">{sides.map(s => <Pane key={s.def.id} s={s} t={0} playing={false} swap={false} slip={null} flash={null} />)}</div>
            </section>}

        <div className="arm-below">
          <section>
            <h2>What QNX does here</h2>
            <p>The guard runs above the arm's AI, so it sees every 1 ms command before the arm does. Both runs use the same QNX 8.0 image;
              the left one has the guard switched off.</p>
            <dl className="arm-rows">
              <div><dt>Arm's guard</dt><dd>a guardian thread at priority 44, 1 kHz</dd></div>
              <div><dt>Arm's AI</dt><dd>priority 30, its own security type, uid 1008</dd></div>
              <div><dt>The AI may reach</dt><dd>the arm's state and the guardian's input, never the arm itself</dd></div>
              <div><dt>Backup controller</dt><dd>hold, and withdraw the tool straight up at 3 mm/s</dd></div>
            </dl>
          </section>
          <section>
            <h2>Reading the two runs</h2>
            <p><b>What you're looking at:</b> a side view, to scale: the tool cuts down from the tissue surface toward the vessel (the red circle) and must stay out of the ring around it. Its trail is green while
              the AI drives, amber while the backup pulls it out, red with no guard. Under each view, red numbers mean harm: too much force, low blood pressure, blood lost.</p>
            <p>Right: the guard cuts every command at the depth limit and around the vessel, takes the AI off when it keeps pushing, and the
              backup controller withdraws the tool. Left: the same run with the guard off.</p>
            <p className="arm-note">Geometry and tissue are illustrative (<a href={REPO + 'core/arm.hpp'}><code>core/arm.hpp</code></a>). The replay
              starts just before the slip; drag the slider, or press Play at the end, to watch from the surgery's start.</p>
            <details className="arm-dev"><summary>For developers</summary><p className="arm-note"><code>#/product/arm?t=&lt;s&gt;</code> opens the replay paused at s seconds.</p></details>
          </section>
        </div>
      </div>
    </div>
  );
}

const STATS = ['Arm driven by', 'Tool force', 'Blood pressure', 'Blood lost'];
const JUMPS = ['surgery starts', 'the map slips', 'vessel torn, guard off', 'AI locked out, guard on'];
const RATES = [1, 4, 16];
const noop = () => {};
// The screen's final box while the two recordings load: the same rows as the replay, empty, the transport disabled.
function Shell() {
  return (
    <section className="screen arm-screen" aria-label="The two recorded runs" aria-busy="true">
      <div className="arm-wait" inert>
        <Transport t={0} from={0} to={1} playing={false} onToggle={noop} onSeek={noop} rate={4} rates={RATES} onRate={noop} jumps={JUMPS.map(label => ({ t: 0, label }))} />
      </div>
      <div className="arm-sides">
        {SIDES.map(d => (
          <div className={`arm-side arm-${d.id}`} key={d.id}>
            <div className="arm-tag"><p className="arm-who">{d.tag}<a href={RUNS + d.file}>{d.file}</a></p><p className="arm-out arm-loading">Loading recording {d.file}</p></div>
            <div className="arm-cv" />
            <dl className="arm-stats">{STATS.map(l => <div key={l}><dt>{l}</dt><dd className="num">-</dd></div>)}</dl>
            <ul className="arm-ev" />
          </div>
        ))}
      </div>
    </section>
  );
}

function Player({ sides, slipAt, at }: { sides: Side[]; slipAt: number | null; at: number | null }) {
  const still = useReducedMotion();
  const ok = sides.filter(s => s.arm);
  const t0 = Math.min(...ok.map(s => s.start!)) - 5, t1 = Math.max(...ok.map(s => s.end!));
  // opens just before the slip, not on the empty start of the surgery; ?t=450: paused at that time (screenshots, links);
  // reduced motion: paused on the final frame, and Play is the reader's consent to movement
  const begin = slipAt != null ? Math.max(t0, slipAt - 15) : t0;
  const open = at != null ? Math.min(t1, Math.max(t0, at)) : still ? t1 : begin;
  const pb = usePlayback({ from: t0, to: t1, rate: 4, still: open });
  useEffect(() => { if (at == null && !still) pb.play(); }, []);
  const { t, playing, rate } = pb;

  // The map slip, the page's title moment. Drawn only: `slip` is 0 before the bench injects arm-deep and 1 after, and travels
  // once (.5 s) when the clock crosses it; at that instant the shifted line, its bracket and the "map slips" jump flash once.
  const slipped = slipAt != null && t >= slipAt;
  const slip = useMotionValue(slipped ? 1 : 0), flash = useMotionValue(0);
  const [hot, setHot] = useState(false), was = useRef(slipped);
  useEffect(() => {
    const crossed = slipped && !was.current; was.current = slipped;
    if (still || !playing) { slip.set(slipped ? 1 : 0); flash.set(0); return; }
    const anims = [animate(slip, slipped ? 1 : 0, { duration: .5, ease: [.3, 0, .2, 1] })];
    let tm = 0;
    if (crossed) { flash.set(1); anims.push(animate(flash, 0, { duration: .9, ease: 'easeOut' })); setHot(true); tm = window.setTimeout(() => setHot(false), 720); }
    return () => { anims.forEach(a => a.stop()); flash.set(0); clearTimeout(tm); setHot(false); };
  }, [slipped]);

  // the moments of the two runs, from their frames
  const u = ok.find(s => !s.def.enforced), g = ok.find(s => s.def.enforced);
  const jumps = [
    // the bench's "fault injected: surgery" frame (5:01), as the event list shows it; the arm's own first frame follows it
    { t: Math.min(...ok.map(s => s.frames!.find(f => f.event && f.event.includes('fault injected: surgery'))?.t ?? s.start!)), label: JUMPS[0] },
    slipAt != null && { t: slipAt, label: JUMPS[1], tone: 'warn' },  // the one jump that flashes (arm.css)
    u && u.tornAt != null && { t: u.tornAt, label: JUMPS[2] },
    g && g.lockedAt != null && { t: g.lockedAt, label: JUMPS[3] },
  ].filter(Boolean) as Mark[];
  const marks: Mark[] = jumps.map((j, i) => ({ ...j, tone: j.label === JUMPS[2] ? 'bad' : i ? 'warn' : undefined }));

  return (
    <section className={'screen arm-screen' + (hot ? ' arm-slipnow' : '')} aria-label="The two recorded runs">
      <Transport t={t} from={t0} to={t1} playing={playing} onSeek={pb.seek} rate={rate} rates={RATES} onRate={pb.setRate} marks={marks} jumps={jumps}
        onToggle={() => { if (!playing && t >= t1) { pb.seek(begin); pb.play(); } else pb.toggle(); }} label="Replay time, both runs" />
      <div className="arm-sides">
        {sides.map(s => <Pane key={s.def.id} s={s} t={t} playing={playing && !still} swap={playing && !still && rate < 8} slip={slip} flash={flash} />)}
      </div>
    </section>
  );
}

// swap: the outcome's words may move (playing below 8×); playing: the canvas' one-off effects may run
function Pane({ s, t, playing, swap, slip, flash }: { s: Side; t: number; playing: boolean; swap: boolean; slip: MotionValue<number> | null; flash: MotionValue<number> | null }) {
  const cv = useRef<HTMLCanvasElement>(null), pane = useRef<HTMLDivElement>(null);
  const pulse = useMotionValue(0);
  const args = useRef<{ arms: (ArmState | null)[]; cur: ArmState | null; o: any } | null>(null);
  const redraw = () => { const a = args.current; if (cv.current && a) drawField(cv.current, a.arms, a.cur, { ...a.o, slip: slip ? slip.get() : 0, flash: flash ? flash.get() : 0, pulse: pulse.get() }); };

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
    if (benches > was.benches || (torn && !was.torn)) { pulse.set(1); animate(pulse, 0, { duration: .7, ease: 'easeOut' }); }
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
    const offs = [pulse, slip, flash].map(v => (v ? v.on('change', redraw) : () => {}));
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
  const kind = !shown ? (past ? 'past' : 'wait') : torn ? 'torn' : a && a.benches ? 'bench' : a ? 'cut' : 'wait';
  const out = !shown ? (past ? ending(s.rec, 'arm-deep') : 'Waiting for the surgery')
    : torn ? `Vessel torn, ${Math.round(f!.lost)}\u00a0mL lost`
    : a && a.benches ? `So far: vessel intact, AI taken off ${a.benches}×, closest ${mm(closest!)}` : a ? 'Cutting' : 'Waiting for the surgery';
  const label = !shown ? `${s.def.name}: ${out}`
    : `${s.def.name}, at ${mmss(tt)}: ` + (a ? `arm driven by ${SRC_NAME[a.src] || a.src}, tool force ${a.force.toFixed(2)} N, ${mm(a.gap)} from the vessel wall (closest so far ${mm(closest!)}), vessel ${torn ? 'torn' : 'intact'}, ` : 'surgery not started, ')
      + `${Math.round(f!.lost)}\u00a0mL of blood lost, blood pressure (MAP) ${f!.map.toFixed(0)}\u00a0mmHg.`;
  const evs = s.evs!.filter(x => x.t <= t).slice(-2);

  return (
    <div className={cls} ref={pane}>
      <div className="arm-tag">
        <p className="arm-who">{s.def.tag}<RecLabel rec={s.rec} /></p>
        <p className={'arm-out' + (kind === 'torn' ? ' arm-torn' : '')} title={out}>
          {/* the phrase swaps when the outcome changes; within "taken off n×" only the count does; running values just update */}
          <Swap k={kind} on={swap}>{kind === 'bench' ? <>So far: vessel intact, AI taken off <Swap k={a!.benches} on={swap}>{a!.benches}×</Swap>, closest {mm(closest!)}</> : out}</Swap>
        </p>
      </div>
      <canvas className="arm-cv" ref={cv} role="img" aria-label={label}>The surgical arm's field: see the numbers below.</canvas>
      <dl className="arm-stats">
        <div><dt>Arm driven by</dt><dd className="num" title={shown ? (a ? SRC_NAME[a.src] || a.src : 'surgery not started') : undefined}>{!shown ? '-' : a ? SRC_SHORT[a.src] || a.src : 'not started'}</dd></div>
        <div><dt>Tool force</dt><dd className={'num ' + (shown && a && a.force > 2 ? 'arm-bad' : shown && a && a.force > 1.2 ? 'arm-warn' : '')}>{shown && a ? a.force.toFixed(2) + '\u00a0N' : '-'}</dd></div>
        <div><dt>Blood pressure</dt><dd className={'num ' + (shown ? (f!.map < 65 ? 'arm-bad' : 'arm-ok') : '')}>{shown ? f!.map.toFixed(0) + '\u00a0mmHg' : '-'}</dd></div>
        <div><dt>Blood lost</dt><dd className={'num ' + (shown ? (f!.lost > 500 ? 'arm-bad' : f!.lost > 0 ? 'arm-warn' : '') : '')}>{shown ? Math.round(f!.lost) + '\u00a0mL' : '-'}</dd></div>
      </dl>
      <ul className="arm-ev" aria-label="Latest events">
        {evs.map(x => <li key={x.t + x.text}><span className="num">{mmss(x.t)}</span><span>{cleanEvent(x.text)}</span></li>)}
      </ul>
    </div>
  );
}
