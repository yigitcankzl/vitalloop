// Kernel trace: the scheduler timeline around the kill of a runaway AI. Port of web/sched.html; a section of #/qnx.
// Data: docs/media/trace-cpu-hog-plan.json (scripts/kev-timeline.py from docs/qnx-runs/trace-cpu-hog-plan.kev).
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useInView, useReducedMotion } from 'motion/react';
import { RUNS, doc } from '../lib/rec';
import { usePlayback } from '../lib/playback';
import { Link } from 'react-router-dom';
import Transport, { type Mark } from '../ui/Transport';
import { ATTACKS } from './attack/data';
import { LX, RX, TOP, W, build, f3, colOf, type Model } from './trace/model';
import './trace/trace.css';

const SRC = 'media/trace-cpu-hog-plan.json';
const us = (x: number) => Math.round(x) + ' µs';
// the shared transport counts in whole units and steps by 5: it is given milliseconds and shows seconds of the trace
const sec = (ms: number) => f3(ms / 1e3);
const noop = () => {};
const JUMPS = ['spin starts', 'SIGKILL'];
const HOG = ATTACKS.findIndex(a => a.l[0] === 'twin-cpu-hog-L');   // the runaway on two targets, on the attacks page

// every RUNNING interval in the window. Drawn once; the replay only moves the clip in front of it.
const Bars = memo(function Bars({ m, min }: { m: Model; min: number }) {
  const { vis, lanesBy, X, x0, x1, S } = m, pl = lanesBy.primary;
  // the guardian's dispatches last microseconds: each is drawn at least 3 CSS px wide (said in the caption), centred on its start
  const wide = (x: number, w: number) => w >= min ? { x, width: w } : { x: x - (min - w) / 2, width: min };
  return (
    <g>
      {vis.map((v, i) => {
        const l = lanesBy[v.lane], a = Math.max(v.a, x0), b = Math.min(v.b, x1), w = Math.max(1, X(b) - X(a));
        const box = v.lane === 'guardian' ? wide(X(a), w) : { x: X(a), width: w };
        return <rect key={i} {...box} y={l.y} height={l.h} fill={v.lane === 'idle' ? 'url(#tr-hatch)' : colOf(v.lane)} opacity={v.lane === 'other' ? .7 : 1} />;
      })}
      {/* the thin threads that run while the primary spins pierce its band: a hairline from their lane down through it */}
      {vis.filter(v => (v.lane === 'guardian' || v.lane === 'patient') && v.a >= S.from && v.a <= S.to).map((v, i) => {
        const l = lanesBy[v.lane], w = Math.max(1, X(v.b) - X(v.a));
        const box = v.lane === 'guardian' ? wide(X(v.a), w) : { x: X(v.a), width: w };
        return <rect key={'p' + i} {...box} y={l.y + l.h} height={pl.y + pl.h - (l.y + l.h)} fill={colOf(v.lane)} opacity={v.lane === 'guardian' ? 1 : .32} />;
      })}
    </g>
  );
});

function Timeline({ m, still }: { m: Model; still: boolean }) {
  const { LANES, lanesBy, X, x0, x1, y, H, S, sig, restart, ticks, gIn } = m, pl = lanesBy.primary, gl = lanesBy.guardian;
  const svg = useRef<SVGSVGElement>(null), plot = useRef<HTMLDivElement>(null), tip = useRef<HTMLDivElement>(null);
  const [min, setMin] = useState(3);             // 3 CSS px in the drawing's own units
  const seen = useInView(plot, { once: true, amount: .4 });
  const started = useRef(false);

  useEffect(() => {
    const el = svg.current!; const fit = () => setMin(Math.round(3 / (el.getBoundingClientRect().width / W || 1) * 100) / 100);
    fit(); const ro = new ResizeObserver(fit); ro.observe(el); return () => ro.disconnect();
  }, []);

  // The replay: time runs left to right through the window, in the trace's own seconds (1×: as fast as it happened). Nothing is
  // drawn before its time, and the count is the trace's own dispatches so far. At the window's end (where the page opens, and
  // where it stays with reduced motion until Play) the whole window is shown.
  const pb = usePlayback({ from: x0, to: x1, rate: still ? .25 : 1, still: x1 });
  const { t, playing } = pb, live = t < x1;
  // once, when the chart is first on screen, the window is swept at 1×; after that Play is the slow replay
  const sweep = useRef(false);
  useEffect(() => { if (!still && seen && !started.current) { started.current = sweep.current = true; pb.seek(x0); pb.play(); } }, [seen, still]);
  useEffect(() => { if (sweep.current && !playing && t >= x1) { sweep.current = false; pb.setRate(.25); } }, [playing, t]);
  const n = live ? gIn.filter(v => v.a <= t).length : S.dispatches_in_window.guardian;
  const killed = !sig || !live || t >= sig.t - 1e-6;   // the kill marker shows once the replay has passed the signal
  const jumps = [{ t: S.from * 1e3, label: JUMPS[0] }, sig && { t: sig.t * 1e3, label: JUMPS[1] }].filter(Boolean) as Mark[];

  const tAt = (ev: React.MouseEvent) => { const r = svg.current!.getBoundingClientRect(); return x0 + ((ev.clientX - r.left) / r.width * W - LX) / (RX - LX) * (x1 - x0); };
  // hover: what ran at that instant
  const hover = (ev: React.MouseEvent) => {
    const t = tAt(ev), v = m.IV.find(v => v.a <= t && t < v.b), r = plot.current!.getBoundingClientRect(), el = tip.current!;
    el.style.display = 'block'; el.style.left = Math.max(0, Math.min(ev.clientX - r.left + 14, r.width - 260)) + 'px'; el.style.top = ev.clientY - r.top + 14 + 'px';
    el.replaceChildren(...[`${f3(t)} s`, ...(v ? [(v.p.name.split('/').pop() || 'procnto') + ' tid ' + v.tid + (v.lane === 'idle' ? ' (idle)' : ''), `ran ${((v.b - v.a) * 1e3).toFixed(3)} ms`] : ['between events'])]
      .map(s => Object.assign(document.createElement('div'), { textContent: s })));
  };
  // a phone scrolls the chart sideways: it opens at the spin's start, not at the lane names, so the action is in view
  useLayoutEffect(() => {
    const el = plot.current, sv = svg.current; if (!el || !sv || el.scrollWidth <= el.clientWidth) return;
    el.scrollLeft = Math.max(0, X(S.from) / W * sv.clientWidth - 24);
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <figure className="tr-fig">
      <Transport tone="paper" t={t * 1e3} from={x0 * 1e3} to={x1 * 1e3} playing={playing} onSeek={v => { sweep.current = false; pb.seek(v / 1e3); }}
        onToggle={() => { sweep.current = false; if (!playing && t >= x1) pb.seek(x0); pb.toggle(); }} rate={pb.rate} rates={[.25, 1]} rateUnit="seconds of the trace" onRate={r => { sweep.current = false; pb.setRate(r); }}
        fmt={sec} marks={jumps} jumps={jumps} label="Replay time, seconds of the trace" right={<span className="tr-unit">seconds of the trace</span>} />
      <div className="tr-plot" ref={plot} tabIndex={0} role="region" aria-label="Kernel trace timeline">
        <svg ref={svg} className="tr-svg tr-main" role="img" aria-labelledby="tr-main-t" viewBox={`0 0 ${W} ${H}`}>
          <title id="tr-main-t">Running threads, one lane per process</title>
          <defs>
            <pattern id="tr-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="6" height="6" className="tr-h0" /><line x1="0" y1="0" x2="0" y2="6" className="tr-h1" />
            </pattern>
            <clipPath id="tr-clip"><rect x={LX} y={0} width={live ? Math.max(0, X(t) - LX) : RX - LX} height={H} /></clipPath>
          </defs>
          {LANES.map(l => {
            const big = l.h >= 24;
            return (
              <g key={l.k}>
                <rect x={LX} y={l.y} width={RX - LX} height={l.h} className="tr-lane" />
                <text x={LX - 12} y={l.y + (big ? l.h / 2 - 2 : l.h / 2 + 4)} textAnchor="end" className={big ? 'tr-lab' : 'tr-sub'}>{l.name}{!big && l.k === 'other' && <title>{l.sub}</title>}</text>
                {big && <text x={LX - 12} y={l.y + l.h / 2 + 13} textAnchor="end" className="tr-sub tr-file">{l.sub}</text>}
              </g>
            );
          })}
          {ticks.map(t => (
            <g key={t}><line x1={X(t)} x2={X(t)} y1={TOP - 4} y2={y - 4} className="tr-grid" />
              <text x={X(t)} y={y + 12} textAnchor="middle" className="tr-tick">{t.toFixed(1)} s</text></g>
          ))}
          <line x1={LX} x2={RX} y1={y - 4} y2={y - 4} className="tr-axis" />
          <g clipPath="url(#tr-clip)">
            <Bars m={m} min={min} />
            {/* spin bracket */}
            <line x1={X(S.from)} x2={X(S.to)} y1={pl.y + pl.h + 5} y2={pl.y + pl.h + 5} className="tr-spin" />
          </g>
          {/* how often the kernel ran the guardian while the runaway spun, from the trace's own count */}
          <Plate x={X(S.from) + 10} y={gl.y + gl.h / 2 + 5} className="tr-gcount">guardian ran {n}× during the spin</Plate>
          <text x={X(S.from)} y={TOP - 12} className="tr-note">spins from {f3(S.from)} s</text>
          {sig && (
            <g className={'tr-killg' + (killed ? ' tr-in' : '')}>
              <line x1={X(sig.t)} x2={X(sig.t)} y1={TOP - 22} y2={y - 4} className="tr-kill" />
              <circle cx={X(sig.t)} cy={pl.y + pl.h / 2} r="9" className="tr-ring" />
              <text x={X(sig.t) - 6} y={TOP - 12} textAnchor="end" className="tr-killt">SIGKILL at {f3(sig.t)} s, sent by the guardian's thread {sig.sender_tid}</text>
              <text x={X(sig.t) + 12} y={pl.y + pl.h / 2 + 4} className="tr-note">gone: SLM logs it</text>
              <text x={X(sig.t) + 12} y={pl.y + pl.h / 2 + 20} className="tr-sub">restarted at {restart ? f3(restart.t) + ' s' : '?'}</text>
            </g>
          )}
          {live && <line x1={X(t)} x2={X(t)} y1={TOP - 4} y2={y - 4} className="tr-headline" />}
          <rect x={LX} y={TOP} width={RX - LX} height={y - TOP} className="tr-hit" onMouseMove={hover} onMouseLeave={() => { tip.current!.style.display = 'none'; }} />
        </svg>
        <div className="tr-tip" ref={tip} />
      </div>
    </figure>
  );
}

// a label on a solid plate of the figure's background, so the translucent patient columns behind it do not cross its text
function Plate({ x, y, className, children }: { x: number; y: number; className: string; children: React.ReactNode }) {
  const ref = useRef<SVGTextElement>(null), [box, setBox] = useState<DOMRect | null>(null);
  useLayoutEffect(() => { if (ref.current) setBox(ref.current.getBBox()); }, [children, x, y]);
  return <>{box && <rect x={box.x - 4} y={box.y - 2} width={box.width + 8} height={box.height + 4} className="tr-plate" />}
    <text ref={ref} x={x} y={y} className={className}>{children}</text></>;
}

export default function Trace() {
  const still = !!useReducedMotion();
  const [D, setD] = useState<any>();
  const [err, setErr] = useState('');
  useEffect(() => {
    let on = true;
    fetch(doc(SRC)).then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }).then(j => on && setD(j)).catch(e => on && setErr(e.message));
    return () => { on = false; };
  }, []);
  const m = useMemo(() => D ? build(D) : null, [D]);
  const h1 = <h2 id="trace-h">Kernel trace: the runaway AI only gets the CPU nobody above it wants</h2>;
  if (err) return (
    <section id="trace" aria-labelledby="trace-h" className="wrap tr-page"><header className="ph">{h1}</header>
      <p className="tr-fail" role="alert">The trace data (<code>docs/{SRC}</code>) could not be loaded: {err}. Make it with <code>scripts/kev-timeline.py
        docs/qnx-runs/trace-cpu-hog-plan.kev -o docs/media/trace-cpu-hog-plan.json</code>. Nothing is drawn in its place.</p></section>
  );
  if (!m) return (
    <section id="trace" aria-labelledby="trace-h" className="wrap tr-page tr-loading"><header className="ph">{h1}
      <p className="lede tr-lede">A QNX kernel trace of VitalLoop's untrusted AI controller spinning in SCHED_FIFO at priority 10 on one CPU.</p></header>
      {/* the chart's final box while the trace loads: its transport, disabled, and the room of the drawing */}
      <div className="tr-fig" aria-busy="true"><div className="tr-wait" inert><Transport tone="paper" t={0} from={0} to={1} playing={false} onToggle={noop} onSeek={noop} rate={1} rates={[1]} onRate={noop} jumps={JUMPS.map(label => ({ t: 0, label }))} /></div>
        <div className="tr-plot tr-hold" role="status">Loading recording trace-cpu-hog-plan.json</div></div></section>
  );

  const { S, death, prio, gd, lastBefore, inSpin, afterSig, fbSends } = m, h = D.header;
  return (
    <section id="trace" aria-labelledby="trace-h" className="wrap tr-page">
      <header className="ph">
        {h1}
        <p className="lede tr-lede">The untrusted AI spins in SCHED_FIFO at priority {prio('primary')} on one CPU for <b className="num">{f3(S.to - S.from)} s</b>. The kernel still
          dispatches the guardian <b className="num">{S.dispatches_in_window.guardian}</b> times and the patient model <b className="num">{S.dispatches_in_window.patient}</b> times,
          and the guardian's watchdog kills the runaway with SIGKILL.</p>
      </header>

      <Timeline m={m} still={still} />
      <p className="tr-after"><b>On one CPU, every moment the guardian and the patient model run is a moment the runaway does not.</b></p>
      {/* docs/qnx-design.md: vl-patient is the bench ("root (bench)"); "The simulated body and the observer run above the device (50/49), so physiology never waits for the device's CPU" */}
      <details className="tr-howd"><summary>How this was measured</summary>
        <p className="cap tr-cap">Dark: each guardian dispatch. Faint green: the patient model. Why the patient model (prio {prio('patient')}) outranks the guardian
          (prio {prio('guardian')}): it is the test bench standing in for the physical patient, not part of the device. It runs above every device process so the
          simulated physiology never waits for the device's CPU.</p>
        <p className="cap tr-cap">Time from the start of the trace; each bar is a thread RUNNING on the one CPU, from its THRUNNING event to its next state change.
          Dark: each guardian dispatch, <b>drawn at least 3 px wide so it shows</b> (in the trace they last {gd.length ? `${us(Math.min(...gd))} to ${us(Math.max(...gd))}` : '?'}; true
          widths in the zoom below).</p>
        <p className="cap tr-cap">The runaway's last message to the guardian is at {lastBefore ? f3(lastBefore.t) + ' s' : '?'}, before the spin starts at {f3(S.from)} s,
          and it sends {inSpin || 'none'} during the spin before the SIGKILL{afterSig.length ? ` (the ${afterSig.map((s: any) => s.kind === 'msg' ? 'message' : s.kind).join(' and ')} at ${f3(afterSig[0].t)} s come after the signal: its teardown)` : ''},
          against {fbSends} from the fallback. SLM's log line: <code>{death ? death.slog : ''}</code> at {death ? f3(death.t) : '?'} s.</p>
      </details>

      {/* one line of method and limits; the full account is in the run's log and docs/qnx-design.md */}
      <p className="cap tr-cap">Method: tracelogger on QNX {h.TRACE_SYS_RELEASE}'s instrumented kernel (<code>procnto-smp-instr</code>) in QEMU, {h.TRACE_CPU_NUM} vCPU,
        decoded with <code>traceprinter</code> and <code>scripts/kev-timeline.py</code>; durations as the QEMU guest saw them, priority labels from the build's source, and
        the flat-priority half of the comparison not traced (its outcome is on <Link to={`/attack?tab=${HOG}`}>Attacks</Link>). Full method: <a href={RUNS + 'trace-cpu-hog-plan.txt'}>trace-cpu-hog-plan.txt</a>,{' '}
        <a href={doc('qnx-design.md')}>docs/qnx-design.md</a>.</p>
    </section>
  );
}
