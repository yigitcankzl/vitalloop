// Kernel trace: the scheduler timeline around the kill of a runaway AI. Port of web/sched.html.
// Data: docs/media/trace-cpu-hog-plan.json (scripts/kev-timeline.py from docs/qnx-runs/trace-cpu-hog-plan.kev).
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { animate, useInView, useReducedMotion } from 'motion/react';
import { REPO, RUNS, doc } from '../lib/rec';
import { LX, RX, SPAN, TOP, W, ZL, ZR, ZW, build, colOf, f3, laneOf, nf, type Model } from './trace/model';
import './trace/trace.css';

const SRC = 'media/trace-cpu-hog-plan.json';
const us = (x: number) => Math.round(x) + ' µs';
const rng = (a: number[]) => Math.min(...a) === Math.max(...a) ? String(a[0]) : `${Math.min(...a)} to ${Math.max(...a)}`;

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

function Timeline({ m, za, onPick, still }: { m: Model; za: number; onPick: (t: number) => void; still: boolean }) {
  const { LANES, lanesBy, X, x0, x1, y, H, S, sig, restart, ticks, gIn } = m, pl = lanesBy.primary, gl = lanesBy.guardian;
  const svg = useRef<SVGSVGElement>(null), plot = useRef<HTMLDivElement>(null), tip = useRef<HTMLDivElement>(null);
  const clip = useRef<SVGRectElement>(null), head = useRef<SVGLineElement>(null), count = useRef<SVGTextElement>(null), clock = useRef<HTMLSpanElement>(null);
  const [min, setMin] = useState(3);             // 3 CSS px in the drawing's own units
  const [killed, setKilled] = useState(true);    // the kill marker shows once the replay has passed the signal
  const [playing, setPlaying] = useState(false);
  const run = useRef<{ stop: () => void } | null>(null);
  const seen = useInView(plot, { once: true, amount: .4 });
  const started = useRef(false);

  useEffect(() => {
    const el = svg.current!; const fit = () => setMin(Math.round(3 / (el.getBoundingClientRect().width / W || 1) * 100) / 100);
    fit(); const ro = new ResizeObserver(fit); ro.observe(el); return () => ro.disconnect();
  }, []);

  // the replay: time runs left to right through the window; nothing is drawn before its time, and the count is the trace's own dispatches so far
  const show = useCallback((t: number, live: boolean) => {
    clip.current?.setAttribute('width', String(Math.max(0, X(t) - LX)));
    if (head.current) { head.current.setAttribute('x1', String(X(t))); head.current.setAttribute('x2', String(X(t))); head.current.style.display = live ? '' : 'none'; }
    const n = live ? gIn.filter(v => v.a <= t).length : S.dispatches_in_window.guardian;
    if (count.current) count.current.textContent = `guardian ran ${n}× during the spin`;
    if (clock.current) clock.current.textContent = live ? `${f3(t)} s` : '';
    setKilled(!sig || t >= sig.t);
  }, [m]);
  const play = useCallback((seconds: number) => {
    run.current?.stop(); setPlaying(true); show(x0, true);
    run.current = animate(x0, x1, { duration: seconds, ease: 'linear', onUpdate: t => show(t, true), onComplete: () => { show(x1, false); setPlaying(false); } });
  }, [m, show]);
  useEffect(() => { show(x1, false); }, [show]);
  useEffect(() => { if (!still && seen && !started.current) { started.current = true; play(1.7); } }, [seen, still, play]);
  useEffect(() => () => run.current?.stop(), []);

  const tAt = (ev: React.MouseEvent) => { const r = svg.current!.getBoundingClientRect(); return x0 + ((ev.clientX - r.left) / r.width * W - LX) / (RX - LX) * (x1 - x0); };
  // hover: what ran at that instant
  const hover = (ev: React.MouseEvent) => {
    const t = tAt(ev), v = m.IV.find(v => v.a <= t && t < v.b), r = plot.current!.getBoundingClientRect(), el = tip.current!;
    el.style.display = 'block'; el.style.left = Math.max(0, Math.min(ev.clientX - r.left + 14, r.width - 260)) + 'px'; el.style.top = ev.clientY - r.top + 14 + 'px';
    el.replaceChildren(...[`${f3(t)} s`, ...(v ? [(v.p.name.split('/').pop() || 'procnto') + ' tid ' + v.tid + (v.lane === 'idle' ? ' (idle)' : ''), `ran ${((v.b - v.a) * 1e3).toFixed(3)} ms`] : ['between events'])]
      .map(s => Object.assign(document.createElement('div'), { textContent: s })));
  };
  const zb = za + SPAN, zoomOn = !(zb < x0 || za > x1);

  return (
    <figure className="tr-fig">
      <div className="tr-bar">
        <button type="button" className="btn ghost tr-btn" onClick={() => play(6)}>{playing ? 'Restart the replay' : 'Replay the kill slowly'}</button>
        <span className="tr-clock" ref={clock} aria-hidden="true" />
      </div>
      <div className="tr-plot" ref={plot}>
        <svg ref={svg} className="tr-svg tr-main" role="img" aria-labelledby="tr-main-t" viewBox={`0 0 ${W} ${H}`}>
          <title id="tr-main-t">Running threads, one lane per process</title>
          <defs>
            <pattern id="tr-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="6" height="6" className="tr-h0" /><line x1="0" y1="0" x2="0" y2="6" className="tr-h1" />
            </pattern>
            <clipPath id="tr-clip"><rect ref={clip} x={LX} y={0} width={RX - LX} height={H} /></clipPath>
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
          <text ref={count} x={X(S.from) + 10} y={gl.y + gl.h / 2 + 5} className="tr-gcount">guardian ran {S.dispatches_in_window.guardian}× during the spin</text>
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
          <line ref={head} y1={TOP - 4} y2={y - 4} className="tr-headline" style={{ display: 'none' }} />
          {/* zoom window marker (moved by the controls) */}
          {zoomOn && <rect x={X(Math.max(za, x0))} width={Math.max(2, X(Math.min(zb, x1)) - X(Math.max(za, x0)))} y={TOP - 4} height={y - TOP} className="tr-zoomwin" />}
          <rect x={LX} y={TOP} width={RX - LX} height={y - TOP} className="tr-hit" onMouseMove={hover} onMouseLeave={() => { tip.current!.style.display = 'none'; }} onClick={ev => onPick(tAt(ev) - .01)} />
        </svg>
        <div className="tr-tip" ref={tip} />
      </div>
    </figure>
  );
}

function Zoom({ m, a }: { m: Model; a: number }) {
  const { ZLANES, zy, ZH, IV, sig, D, P } = m, b = a + SPAN;
  const ZX = (t: number) => ZL + (t - a) / SPAN * (ZR - ZL);
  const zl: Record<string, any> = Object.fromEntries(ZLANES.map(l => [l.k, l]));
  return (
    <svg className="tr-svg tr-zoom" role="img" aria-labelledby="tr-zoom-t" viewBox={`0 0 ${ZW} ${ZH}`}>
      <title id="tr-zoom-t">A 20 ms window of the trace</title>
      <defs><clipPath id="tr-zclip"><rect x={ZL} y={0} width={ZR - ZL} height={ZH} /></clipPath></defs>
      {ZLANES.map(l => (
        <g key={l.k}><rect x={ZL} y={l.y} width={ZR - ZL} height={l.h} className="tr-lane" />
          <text x={ZL - 8} y={l.y + l.h / 2 + 4} textAnchor="end" className="tr-sub">{l.name}</text></g>
      ))}
      {[0, 5, 10, 15, 20].map(ms => (
        <g key={ms}><line x1={ZX(a + ms / 1e3)} x2={ZX(a + ms / 1e3)} y1={20} y2={zy - 4} className="tr-grid" />
          <text x={ZX(a + ms / 1e3)} y={zy + 12} textAnchor="middle" className="tr-tick">+{ms} ms</text></g>
      ))}
      <line x1={ZL} x2={ZR} y1={zy - 4} y2={zy - 4} className="tr-axis" />
      <g clipPath="url(#tr-zclip)">
        {IV.filter(v => v.b > a && v.a < b && zl[v.lane]).map((v, i) => {
          const l = zl[v.lane], s = Math.max(v.a, a), e = Math.min(v.b, b);
          return <rect key={i} x={ZX(s)} y={l.y} width={Math.max(1, ZX(e) - ZX(s))} height={l.h} fill={v.lane === 'idle' ? 'url(#tr-hatch)' : colOf(v.lane)} />;
        })}
      </g>
      {/* messages between VitalLoop processes: a dot in the sender's lane */}
      {D.sends.filter((s: any) => s[0] / 1e6 >= a && s[0] / 1e6 < b).map(([t, from, , kind]: any, i: number) => {
        const l = zl[laneOf(P[from], 0)]; if (!l) return null;
        return <circle key={i} cx={ZX(t / 1e6)} cy={l.y - 2.5} r="2" className={kind === 'msg' ? 'tr-msg' : 'tr-pulse'} />;
      })}
      {sig && sig.t >= a && sig.t < b && <>
        <line x1={ZX(sig.t)} x2={ZX(sig.t)} y1={14} y2={zy - 4} className="tr-kill" />
        <text x={ZX(sig.t) + (sig.t - a > .014 ? -6 : 6)} y={13} textAnchor={sig.t - a > .014 ? 'end' : 'start'} className="tr-killt">SIGKILL (si_signo {sig.signo}) from guardian thread {sig.sender_tid}</text>
      </>}
    </svg>
  );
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
  const [za, setZa] = useState<number | null>(null);
  const a = m ? (za ?? m.killAt) : 0;
  const fly = useRef<{ stop: () => void } | null>(null), cur = useRef(0); cur.current = a;
  const clamp = (v: number) => Math.max(0, Math.min(m!.zmax, v));
  // the window glides to where it was sent (a spring on its start time); the slider moves it directly
  const flyTo = (v: number) => {
    fly.current?.stop(); const to = clamp(v);
    if (still) return setZa(to);
    fly.current = animate(cur.current, to, { type: 'spring', stiffness: 150, damping: 24, restDelta: .00005, onUpdate: x => setZa(clamp(x)), onComplete: () => setZa(to) });
  };
  useEffect(() => () => fly.current?.stop(), []);

  const h1 = <h1>The runaway AI only gets the CPU nobody above it wants</h1>;
  if (err) return (
    <div className="wrap tr-page"><header className="ph">{h1}</header>
      <p className="tr-fail" role="alert">The trace data (<code>docs/{SRC}</code>) could not be loaded: {err}. Make it with <code>scripts/kev-timeline.py
        docs/qnx-runs/trace-cpu-hog-plan.kev -o docs/media/trace-cpu-hog-plan.json</code>. Nothing is drawn in its place.</p></div>
  );
  if (!m) return (
    <div className="wrap tr-page"><header className="ph">{h1}
      <p className="lede tr-lede">A QNX kernel trace of VitalLoop's untrusted AI controller spinning in SCHED_FIFO at priority 10 on one CPU.</p></header>
      <div className="tr-fig"><div className="tr-bar" /><div className="tr-plot tr-hold" role="status">Loading recording trace-cpu-hog-plan.json</div></div></div>
  );

  const { S, sig, death, rsp, restart, prio, gd, lastBefore, inSpin, afterSig, fbSends, IV, secs, dps, before, fnSec, fnMs, spinSec, rows, hz } = m, h = D.header;
  const nIn = (r: string) => IV.filter(v => v.lane === r && v.a >= a && v.a < a + SPAN).length;
  return (
    <div className="wrap tr-page">
      <header className="ph">
        {h1}
        <p className="lede tr-lede">A QNX kernel trace of VitalLoop's untrusted AI controller spinning in SCHED_FIFO at priority {prio('primary')} on one CPU.
          It spins for <b className="num">{f3(S.to - S.from)} s</b> and gets <b className="num">{f3(S.primary_cpu_s)} s</b> of CPU: only time the threads above it leave idle.
          In that window the kernel still dispatches the guardian <b className="num">{S.dispatches_in_window.guardian}</b> times and the patient model{' '}
          <b className="num">{S.dispatches_in_window.patient}</b> times, and the guardian's watchdog kills the runaway with SIGKILL.</p>
      </header>

      <Timeline m={m} za={a} onPick={flyTo} still={still} />
      <p className="cap tr-cap">Time from the start of the trace; each bar is a thread RUNNING on the one CPU, from its THRUNNING event to its next state change.
        Dark: each guardian dispatch, <b>drawn at least 3 px wide so it shows</b> (in the trace they last {gd.length ? `${us(Math.min(...gd))} to ${us(Math.max(...gd))}` : '?'}; true
        widths in the zoom below). Faint green: the patient model.</p>
      <p className="tr-after">On one CPU, every moment the guardian and the patient model run is a moment the runaway does not.
        The runaway stops talking to the guardian: its last message to it is at {lastBefore ? f3(lastBefore.t) + ' s' : '?'}, before the spin starts at {f3(S.from)} s,
        and it sends {inSpin || 'none'} during the spin before the SIGKILL{afterSig.length ? ` (the ${afterSig.map((s: any) => s.kind === 'msg' ? 'message' : s.kind).join(' and ')} at ${f3(afterSig[0].t)} s come after the signal: its teardown)` : ''},
        against {fbSends} from the fallback, so the guardian's watchdog fires. SLM's log line: <code>{death ? death.slog : ''}</code> at {death ? f3(death.t) : '?'} s.</p>

      <div className="tr-two">
        <section>
          <h2>20 ms under the microscope</h2>
          <p className="tr-h">{f3(a)} to {f3(a + SPAN)} s: guardian dispatched {nIn('guardian')} times, patient model {nIn('patient')}, primary {nIn('primary')}. Dots: messages a process
            sent (hollow: pulses). Click the trace above or use the slider to move the window.</p>
          <div className="tr-plot"><Zoom m={m} a={a} /></div>
          <div className="tr-ctl">
            <label htmlFor="tr-zr">Window start</label>
            <input id="tr-zr" type="range" aria-label="Window start" aria-valuetext={`${f3(a)} to ${f3(a + SPAN)} s`} min={0} max={m.zmax.toFixed(3)} step={0.001} value={a.toFixed(3)} onChange={e => { fly.current?.stop(); setZa(clamp(+e.target.value)); }} />
            <span className="tr-zv">{f3(a)} to {f3(a + SPAN)} s</span>
            <button type="button" className="btn ghost tr-btn" onClick={() => flyTo(m.killAt)}>The kill</button>
          </div>
        </section>
        <section>
          <h2>Every second of the trace</h2>
          <p className="tr-h">CPU share from RUNNING time, and how many times the kernel dispatched each VitalLoop process (THRUNNING events).</p>
          <div className="tr-tblw">
            <table className="tr-tbl">
              <thead><tr><th scope="col">second</th>{secs.map((s, i) => <th key={i} scope="col" className={spinSec(s) ? 'tr-spincol' : ''}>{s.from}–{s.to}</th>)}</tr></thead>
              <tbody>{rows.map(([k, name, f, star]) => (
                <tr key={name}><td><i className="tr-key" style={{ background: k === 'idle' ? 'var(--tr-idle-key)' : colOf(k) }} />{name}</td>
                  {secs.map((s, i) => <td key={i} className={spinSec(s) ? 'tr-spincol' : ''}>{f(s, i)}{star && fnSec.includes(i) && <sup>*</sup>}</td>)}</tr>
              ))}</tbody>
            </table>
          </div>
          {fnSec.length > 0 && <p className="cap tr-fn"><sup>*</sup> The restarted primary (pid {rsp.pid}, started by SLM at {restart ? f3(restart.t) : '?'} s) is
            dispatched {fnSec.map(i => `${dps['primary-restarted'][i]} times in ${secs[i].from}–${secs[i].to} s`).join(', ')} while it starts up, but each run is
            microseconds long: {fnSec.map(i => `${fnMs(i).toFixed(2)} ms`).join(', ')} of CPU in all, so its share rounds to 0%. Before the spin the primary
            ran {rng(before)} times a second.</p>}
        </section>
      </div>

      <div className="tr-two tr-how">
        <section>
          <h2>How this was recorded</h2>
          <dl className="tr-dl">
            <dt>Target</dt><dd>QNX {h.TRACE_SYS_RELEASE} (kernel build {h.TRACE_SYS_VERSION}), the instrumented kernel <code>procnto-smp-instr</code>, {h.TRACE_MACHINE} in
              QEMU, <b>{h.TRACE_CPU_NUM} vCPU</b> (trace header; QEMU per <a href={RUNS + 'README.md'}>docs/qnx-runs/README.md</a>)</dd>
            <dt>Image</dt><dd>the priority-plan image <b>without the security policy</b>, simulation at 5× (<a href={RUNS + 'trace-cpu-hog-plan.txt'}>trace-cpu-hog-plan.txt</a>).
              The primary is made to spin about 2 s into the trace (the <code>cpu-hog</code> fault)</dd>
            <dt>Capture</dt><dd><code>{h.TRACE_TRACELOGGER_ARGS}</code>: {D.duration_s.toFixed(3)} s, kernel-call and interrupt classes off (<code>-F1 -F2</code>),
              started {h.TRACE_DATE} (target clock)</dd>
            <dt>Decoded</dt><dd><code>traceprinter</code> of the QNX SDP 8.0 on the host: {nf(D.events)} events, {nf(D.thrunning_events)} of them
              THRUNNING; <a href={REPO + 'scripts/kev-timeline.py'}>scripts/kev-timeline.py</a> turns them into <a href={doc(SRC)}>trace-cpu-hog-plan.json</a></dd>
            <dt>Timing</dt><dd>the guest's cycle counter, {nf(hz)} cycles per second (trace header). Durations are as the QEMU guest saw them, not bare-metal timings</dd>
            <dt>Priorities</dt><dd>{D.prio_plan_source}</dd>
            <dt>Who is who</dt><dd>process names from the trace; the primary is the pid SLM names as component <code>{death ? death.component : ''}</code> when it dies
              (the SLM configuration's name for the primary), the fallback is the other <code>vl-controller</code></dd>
          </dl>
        </section>
        <section>
          <h2>What this trace does not show</h2>
          <ul className="tr-miss">
            <li>Priorities. This capture's thread events carry a pid and a tid only, so the priority labels come from the build's source, not from the kernel.</li>
            <li>Time inside kernel calls and interrupt handlers as separate events (filtered out by <code>-F1 -F2</code>); it is counted in the thread that was running.</li>
            <li>The other half of the comparison: the same runaway with flat priorities has not been traced yet. Its recorded outcome, side by side with the plan,
              is on <Link to="/twin?replay=1">Two targets</Link>.</li>
            <li>Why priorities rather than CPU partitions or HAM: adaptive partitioning is discontinued in QNX 8.0, and HAM is deprecated with PLMS as its
              replacement, which VitalLoop uses (<a href={doc('submission/qnx-showcase.md')}>sources</a>).</li>
          </ul>
        </section>
      </div>
    </div>
  );
}
