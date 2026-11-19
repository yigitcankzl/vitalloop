// The parts every replay panel shares: the recording's label and its pending / partial wording (port of Rec.pending and
// Rec.label in web/rec.js), the host check shown when there is no recording, the panel's summary row, the site's transport above the chart, the
// event list and the "who drives" handover.
import { memo, useEffect, useRef, type ReactNode, type RefObject } from 'react';
import { LayoutGroup, motion, useInView, useReducedMotion } from 'motion/react';
import Transport, { type Mark } from '../../ui/Transport';
import { END, RUNS, cleanEvent, doc, mmss, type Rec } from '../../lib/rec';
import { usePlayback } from '../../lib/playback';
import { srcName, toneOf, why, type Ev } from './lib';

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
      <Result rows={[{ label: 'Without the guard', cells: [{ n: h.without, tone: 'bad' }] }, { label: 'With the guard', cells: [{ n: h.with, tone: 'ok', text: h.also }] }]} />
      <p className="th-note">From the host build's <code>ctest</code> run (<a href={doc('devices.md') + '#host-checks-ctest'}>docs/devices.md</a>). QNX recording pending: {why(recs)}. This panel replays the QNX recording once it exists.</p>
    </div>
  );
}

/** The run's result, the same ruled strip in every panel: the recorded number first, then what it is. One row; one row per
    run when a run is compared with its twin (label: which run). pending: no recording for that row, and why. */
export type ResRow = { label?: string; cells?: { n?: ReactNode; tone?: 'ok' | 'bad'; text?: ReactNode }[]; pending?: ReactNode };
export function Result({ rows }: { rows: ResRow[] }) {
  return (
    <div className="th-sum">
      {rows.map((r, i) => (
        <p key={i} className="th-sum-row">
          {r.label && <span className="th-sum-lab">{r.label}</span>}
          {r.cells ? r.cells.map((c, j) => <span key={j}>{c.n != null && <b className={'num' + (c.tone ? ' th-' + c.tone : '')}>{c.n}</b>}{c.n != null && c.text ? ' ' : ''}{c.text}</span>)
            : <span><b className="th-pend">QNX recording pending</b>{r.pending}</span>}
        </p>
      ))}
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
  };
}
export type Replay = ReturnType<typeof useReplay>;

const RATES = [4, 16, 64];
/** the chart's marks that carry an event, as ticks on the transport */
export const ticksOf = (marks: { x: number; text?: string }[]): Mark[] => marks.filter(m => m.text).map(m => ({ t: m.x, label: cleanEvent(m.text!), tone: toneOf(m.text!) }));
/** The transport above a panel's chart. axis: the chart's own x (the insulin day runs in minutes of the day, not frame time). */
export function Controls({ r, marks = [], axis }: { r: Replay; marks?: Mark[]; axis?: { t: number; from: number; to: number; fmt: (x: number) => string; seek: (x: number) => void } }) {
  return (
    <div className="th-ctl">
      <Transport tone="paper" t={axis ? axis.t : r.t} from={axis ? axis.from : r.fromTo[0]} to={axis ? axis.to : r.fromTo[1]} playing={r.playing} onToggle={r.toggle}
        onSeek={axis ? axis.seek : r.seek} rate={r.rate} rates={RATES} onRate={r.setRate} rateUnit="recorded frames" marks={marks} fmt={axis?.fmt} />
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
        <b className={'num ' + (src ? 'th-' + tone : '')}>{src ? srcName(src) + (susp ? ', delivery suspended' : '') : none}</b>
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
