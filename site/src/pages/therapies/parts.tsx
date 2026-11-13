// The parts every replay panel shares: the recording's label and its pending / partial wording (port of Rec.pending and
// Rec.label in web/rec.js), the host check shown when there is no recording, the controls with the spring scrubber, the
// event list and the "who drives" handover.
import { memo, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { LayoutGroup, motion, useInView, useMotionValue, useReducedMotion, useSpring, useTransform } from 'motion/react';
import { END, RUNS, cleanEvent, doc, mmss, type Rec } from '../../lib/rec';
import { usePlayback } from '../../lib/playback';
import { srcName, why, type Ev } from './lib';

/** a placeholder in place of a panel or a side: no recording, and why */
export function Pending({ file, why, extra = '' }: { file: string; why: string; extra?: string }) {
  return (
    <div className="th-pending" role="note">
      <strong>QNX recording pending</strong>
      <code>{file}</code>
      <span>{why}{extra ? ', ' + extra : ''}. Nothing is drawn in its place.</span>
    </div>
  );
}
/** the label of a recording with its coverage (cover: the panel's own words for a partial one) */
export function RecLabel({ rec }: { rec: Rec }) {
  return <><a className="th-file" href={RUNS + rec.file}>{rec.file}</a>{rec.partial && <em className="th-partial"> ({rec.cover || `partial: frames to ${mmss(rec.end!)} of ${mmss(END)}`})</em>}</>;
}
/** "Recorded on QNX 8.0: a.json, b.json" */
export function Recorded({ recs }: { recs: Rec[] }) {
  return <>Recorded on QNX 8.0: {recs.map((r, i) => <span key={r.file}>{i ? ', ' : ''}<RecLabel rec={r} /></span>)}</>;
}
/** no QNX recording yet: the host check (numbers from docs/devices.md, "Host checks"), never QNX numbers */
export function HostCheck({ h, recs }: { h: { check: string; without: string; with: string; also?: string }; recs: Rec[] }) {
  return (
    <div className="th-hc">
      <p className="th-hc-sc">{h.check}</p>
      <dl className="th-heads">
        <div><dt>Without the guard</dt><dd><b className="num th-bad">{h.without}</b></dd></div>
        <div><dt>With the guard</dt><dd><b className="num th-ok">{h.with}</b>{h.also && <span>{h.also}</span>}</dd></div>
      </dl>
      <p className="th-note">From the host build's <code>ctest</code> run (<a href={doc('devices.md') + '#host-checks-ctest'}>docs/devices.md</a>). QNX recording pending: {why(recs)}. This panel replays the QNX recording once it exists.</p>
    </div>
  );
}

/** One panel's replay clock. Opens paused on `at` (or ?t=), and starts playing the first time the panel is on screen. */
export function useReplay(o: { t0: number; t1: number; at?: number | null; qt: number | null; auto: boolean; ref: RefObject<HTMLElement | null> }) {
  const clamp = (x: number) => Math.max(o.t0, Math.min(o.t1, x));
  const init = o.qt != null ? clamp(o.qt) : o.at != null && isFinite(o.at) ? clamp(o.at) : o.t0;
  const pb = usePlayback({ from: o.t0, to: o.t1, rate: 16, autoplay: false, still: init });
  const started = useRef(false), seen = useInView(o.ref, { amount: .3, once: true });
  useEffect(() => { if (o.auto && seen && !started.current) { started.current = true; pb.play(); } }, [seen, o.auto]);
  return { ...pb, fromTo: [o.t0, o.t1] as [number, number],
    toggle: () => { started.current = true; if (!pb.playing && pb.t >= o.t1) pb.restart(); else pb.toggle(); },
    jump: (x: number) => { started.current = true; pb.pause(); pb.seek(x); },  // a click on the plot
    cycle: () => pb.setRate(pb.rate === 16 ? 64 : pb.rate === 64 ? 4 : 16) };
}
export type Replay = ReturnType<typeof useReplay>;

/** A range input whose handle follows the value on a spring; ticks: the recorded events along the track. */
function Scrubber({ min, max, value, onChange, text, ticks }: { min: number; max: number; value: number; onChange: (v: number) => void; text: string; ticks: number[] }) {
  const still = useReducedMotion(), frac = max > min ? (value - min) / (max - min) : 0;
  const mv = useMotionValue(frac), sp = useSpring(mv, { stiffness: 520, damping: 34, mass: .5 });
  useEffect(() => { if (still) sp.jump(frac); else mv.set(frac); }, [frac, still]);
  const x = useTransform(sp, v => `${v * 100}%`);
  const [held, setHeld] = useState(false);
  return (
    <div className="th-scrub">
      <div className="th-rail">
        <motion.i className="th-fill" style={{ scaleX: sp }} />
        {ticks.map((t, i) => <i key={i} className="th-tick" style={{ left: `${(t - min) / (max - min) * 100}%` }} />)}
        <motion.div className="th-slide" style={{ x }}><motion.i className="th-knob" animate={{ scale: held ? 1.35 : 1 }} transition={still ? { duration: 0 } : { type: 'spring', stiffness: 500, damping: 18 }} /></motion.div>
      </div>
      <input type="range" min={min} max={max} step={1} value={value} aria-label="Replay time" aria-valuetext={text}
        onChange={e => onChange(+e.target.value)} onPointerDown={() => setHeld(true)} onPointerUp={() => setHeld(false)} onPointerCancel={() => setHeld(false)} onBlur={() => setHeld(false)} />
    </div>
  );
}
export function Controls({ r, text, ticks = [] }: { r: Replay; text: string; ticks?: number[] }) {
  const [from, to] = [r.fromTo[0], r.fromTo[1]];
  return (
    <div className="th-ctl" role="group" aria-label="Replay controls">
      <button className="btn th-play" type="button" onClick={r.toggle}>{r.playing ? 'Pause' : 'Play'}</button>
      <button className="btn ghost th-speed" type="button" onClick={r.cycle} aria-label={`Playback speed ${r.rate}x`}>{r.rate}x</button>
      <Scrubber min={from} max={to} value={r.t} onChange={r.seek} text={text} ticks={ticks.filter(t => t >= from && t <= to)} />
      <span className="th-t num" aria-hidden="true">{text}</span>
    </div>
  );
}

/** the recording's events; those the clock has passed are ink, the last of them is marked and scrolled into view */
export function EventList({ evs, t, fmt }: { evs: Ev[]; t: number; fmt: (e: Ev) => string }) {
  const box = useRef<HTMLDivElement>(null);
  let now = -1; evs.forEach((e, i) => { if (e.t <= t) now = i; });
  useEffect(() => {
    const b = box.current, row = b && now >= 0 ? b.children[now] as HTMLElement : null;
    if (b && row) b.scrollTop = row.offsetTop - b.offsetTop - b.clientHeight + row.offsetHeight + 8;
  }, [now]);
  return (
    <div className="th-ev" ref={box} tabIndex={0} role="log" aria-label="Events of the recording">
      {evs.length ? evs.map((e, i) => <div key={i} className={i === now ? 'th-past th-now' : e.t <= t ? 'th-past' : ''}><span className="num">{fmt(e)}</span>{cleanEvent(e.text)}</div>) : <div>no events</div>}
    </div>
  );
}

/** Who drives the actuator: the AI or the fallback. The marker moves between the two seats when the guard hands over. */
export const Driver = memo(function Driver({ id, src, susp, none, ai, fb, what }: { id: string; src: string | null; susp?: boolean; none: string; ai: ReactNode; fb: ReactNode; what: string }) {
  const still = useReducedMotion();
  const seat = src === 'fallback' ? 'fb' : src ? 'ai' : null;
  const tone = susp ? 'warn' : src === 'fallback' ? 'warn' : src === 'unguarded' ? 'bad' : 'ai';
  const mark = <motion.i className={'th-drv-on th-' + tone} layoutId={'th-drv-' + id} transition={still ? { duration: 0 } : { type: 'spring', stiffness: 380, damping: 30 }} />;
  return (
    <LayoutGroup id={id}>
      <div className="th-drv">
        <small>{what}</small>
        <b className={'num ' + (src ? 'th-' + tone : '')}>{src ? (susp ? 'suspended, ' : '') + srcName(src) : none}</b>
        <div className="th-seats">
          <div className={seat === 'ai' ? 'th-on' : ''}>{seat === 'ai' && mark}<span>{ai}</span></div>
          <div className={seat === 'fb' ? 'th-on' : ''}>{seat === 'fb' && mark}<span>{fb}</span></div>
        </div>
      </div>
    </LayoutGroup>
  );
});

/** label, value and class of one readout on a device screen */
export function Readouts({ rows }: { rows: [string, string, string?, boolean?][] }) {
  return <div className="th-stats">{rows.map(([lab, v, cls, wide]) => <div key={lab} className={wide ? 'th-wide' : ''}><small>{lab}</small><b className={'num ' + (cls ? 'th-' + cls : '')} title={wide ? v : undefined}>{v}</b></div>)}</div>;
}
export function Legend({ items }: { items: [string, string, string][] }) {  // [kind, colour, label]
  return <div className="th-legend">{items.map(([k, c, l]) => <span key={l}><i className={'th-k-' + k} style={{ ['--c' as any]: c }} />{l}</span>)}</div>;
}
