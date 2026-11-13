// The bedside monitor: one recorded QNX run replayed as the monitor at the bed would show it. Port of web/monitor.html.
// Route: #/bedside?run=<name>&from=<s>&x=<1|5|20|60>&t=<s, opens paused>&embed=1. Embedded: <Bedside embed run from x />.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { END, mmss, RUNS, runLog, useRun } from '../lib/rec';
import { bedOf, build, DEFAULT_FROM, DEFAULT_RUN, fmt2, NO_LOG, RUN_LIST, seekIndex, type Model } from './bedside/model';
import Screen from './bedside/Screen';
import Scrub from './bedside/Scrub';
import './bedside/bedside.css';

type Props = { embed?: boolean; run?: string; from?: number; x?: number };
const SPEEDS = [1, 5, 20];

// The screen is laid out at a fixed design size and scaled to its container's width (embedded: 1100 x 619, as the old page
// was framed; on the page: 1240 x 720, or 800 for an ICU or ward bed, which has one more therapy module to show). On a phone the page shows it as one scrolling column instead.
function Stage({ embed, tall, children }: { embed: boolean; tall: boolean; children: (res: number, phone: boolean) => ReactNode }) {
  const box = useRef<HTMLDivElement>(null), [w, setW] = useState(0);
  useLayoutEffect(() => { const el = box.current!, f = () => setW(el.clientWidth); f(); const ro = new ResizeObserver(f); ro.observe(el); return () => ro.disconnect(); }, []);
  const [DW, DH] = embed ? [1100, 619] : [1240, tall ? 800 : 720], phone = !embed && w > 0 && w < 700, k = w / DW;
  return (
    <div ref={box} className={'screen bs-stage' + (embed ? ' bs-embed' : '') + (phone ? ' bs-flow' : '')} style={phone ? undefined : { height: w ? DH * k : undefined, aspectRatio: w ? undefined : `${DW} / ${DH}` }}>
      {w > 0 && (
        <div className="bs-fit" style={phone ? undefined : { width: DW, height: DH, transform: `scale(${k})` }}>{children(phone ? 1 : k, phone)}</div>
      )}
    </div>
  );
}

function Player({ run, from, x, paused, embed, sync, qFrom, qX, onPick }: { run: string; from: number; x: number; paused: boolean; embed: boolean;
  sync: null | ((from: number, x: number) => void); qFrom: string | null; qX: string | null; onPick: (run: string, x: number) => void }) {
  const rec = useRun(run + '.json');
  const M = useMemo<Model | null>(() => (rec?.frames ? build(run, rec.frames) : null), [rec, run]);
  const [idx, setIdx] = useState(-1), [playing, setPlaying] = useState(!paused), [speed, setSpeed] = useState(x);
  const sim = useRef(from), live = useRef({ playing, speed }); live.current = { playing, speed };
  const wrote = useRef(qFrom), still = useReducedMotion();

  useEffect(() => {   // the replay clock: patient time advances at `speed` simulated seconds per second
    if (!M) return;
    const H = M.H; sim.current = Math.max(M.t0, Math.min(sim.current, M.t1)); setIdx(seekIndex(H, sim.current));
    let raf = 0, last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(.1, (now - last) / 1000); last = now;
      if (live.current.playing) {
        sim.current += dt * live.current.speed;
        if (sim.current >= M.t1) { if (embed) sim.current = Math.max(M.t0, Math.min(from, M.t1)); else { sim.current = M.t1; setPlaying(false); } }
        setIdx(seekIndex(H, sim.current));
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [M, embed, from]);

  const push = useCallback((sp = live.current.speed) => { if (!sync) return; wrote.current = String(Math.floor(sim.current)); sync(Math.floor(sim.current), sp); }, [sync]);
  const seek = useCallback((t: number) => { if (!M) return; sim.current = Math.max(M.t0, Math.min(M.t1, t)); setIdx(seekIndex(M.H, sim.current)); }, [M]);
  const toggle = useCallback(() => { setPlaying(p => !p); push(); }, [push]);
  const rate = useCallback((v: number) => { setSpeed(v); push(v); }, [push]);
  // a link that changes ?from= or ?x= while the page is open (not our own URL update) moves the replay
  useEffect(() => { if (qFrom !== null && qFrom !== wrote.current && isFinite(+qFrom)) { wrote.current = qFrom; seek(+qFrom); } }, [qFrom, seek]);
  useEffect(() => { if (qX !== null && SPEEDS.concat(60).includes(+qX)) setSpeed(+qX); }, [qX]);

  useEffect(() => {   // space, arrows (30 s, shift 5 min), 1 2 3
    if (embed || !M) return;
    const key = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'SELECT' || tag === 'INPUT' || tag === 'TEXTAREA' || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.code === 'Space') { if (tag === 'BUTTON' || tag === 'A') return; e.preventDefault(); toggle(); }
      else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); seek(sim.current + (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 300 : 30)); push(); }
      else if (['1', '2', '3'].includes(e.key)) rate(SPEEDS[+e.key - 1]);
    };
    addEventListener('keydown', key); return () => removeEventListener('keydown', key);
  }, [embed, M, toggle, seek, push, rate]);

  const file = run + '.json';
  const screen = (
    <Stage embed={embed} tall={!!M && bedOf(M.H[0]) !== ''}>
      {(res, phone) => M && idx >= 0
        // the screen powers on when the recording is in: a bright line opens to the full picture, once
        // (its own AnimatePresence: the layout's page transition switches initial animations off for everything below it)
        ? <AnimatePresence><motion.div key="on" className="bs-on" initial={still ? false : { clipPath: 'inset(49.6% 0% 49.6% 0%)', filter: 'brightness(2.6)' }} animate={{ clipPath: 'inset(0% 0% 0% 0%)', filter: 'brightness(1)' }}
            transition={{ duration: .5, ease: [.2, .7, .2, 1] }}><Screen M={M} idx={Math.min(idx, M.H.length - 1)} res={res} phone={phone} /></motion.div></AnimatePresence>
        : <div className="bs-wait" role="status">{!rec || M ? 'Loading the recorded run…'
          : <><b>QNX recording pending</b><code>docs/qnx-runs/{file}</code><span>{rec.why}. Nothing is drawn in its place.</span></>}</div>}
    </Stage>
  );
  if (embed) return screen;

  const desc = (RUN_LIST.find(r => r[0] === run) || [run, ''])[1];
  const list = RUN_LIST.some(([n]) => n === run) ? RUN_LIST : ([[run, run]] as [string, string][]).concat(RUN_LIST);  // a run from the Runs page that is not in this list: shown by its name
  const ready = !!M && idx >= 0, cur = ready ? M!.H[Math.min(idx, M!.H.length - 1)].t : 0;
  return (
    <div className="wrap bs-page">
      <header className="bs-top">
        <h1>Bedside monitor</h1>
        <label className="bs-pick"><span>Recorded run</span>
          <select value={run} onChange={e => onPick(e.target.value, speed)}>{list.map(([n, d]) => <option key={n} value={n}>{d}</option>)}</select></label>
      </header>
      {screen}
      {ready && M && (
        <div className="bs-transport">
          <button className="btn bs-pp" onClick={toggle} title="Play or pause (space)">{playing ? 'Pause' : 'Play'}</button>
          <span className="bs-speeds" role="group" aria-label="Replay speed">
            {SPEEDS.map(v => <button key={v} className={speed === v ? 'on' : ''} aria-pressed={speed === v} onClick={() => rate(v)} title={`${v}× (recorded at 5× real time)`}>{v}×</button>)}</span>
          <span className="bs-tpos num"><b>{fmt2(cur)}</b> / {fmt2(M.t1)}</span>
          <Scrub M={M} idx={Math.min(idx, M.H.length - 1)} onSeek={seek} onDone={() => push()} />
        </div>
      )}
      {M && (
        <section className="bs-about">
          <div className="bs-what">
            <h2>{desc || run}</h2>
            <p className="lede">This is a recorded QNX 8.0 run, replayed as the monitor at the bed would show it. Every number on the screen is a recorded frame. No waveform is synthesised:
              each strip is the recorded 1 Hz series over the last ten minutes, and the ECG, pleth, arterial and capnogram waveforms were not recorded, as the strips say.</p>
            <p className="bs-legend">The band under the scrubber shows who drove the pump: <i className="bs-sq ai" />the AI, <i className="bs-sq fb" />the fallback controller, <i className="bs-sq cl" />the clinician,
              {' '}<i className="bs-sq off" />nobody guarding. The red line is MAP over the whole run and the yellow marks are injected faults.</p>
            <p className="bs-legend">On the MAP strip the bold line is the pressure the guardian doses on, the thin line is the arterial line and the dashed white line is the cuff.
              The dotted line is the alarm floor and the dashed blue line is the clinician's MAP target, when the recording has one. EtCO2 (bold) and respiratory rate (dashed) share one scale.</p>
            <p className="bs-legend">Alarm priorities follow IEC 60601-1-8: !!! high, !! medium, ! low. An outlined alarm is latched: its condition ended and it stays until a clinician acknowledges it.</p>
            <p className="bs-legend">Space plays or pauses, the arrow keys move 30 seconds (5 minutes with shift), and 1, 2, 3 set the speed. <Link to="/runs">All recorded runs</Link></p>
          </div>
          <table className="bs-facts">
            <tbody>
              <tr><th>Recording</th><td><a href={RUNS + file}><code>docs/qnx-runs/{file}</code></a><br />{M.H.length} frames, {fmt2(M.t0)} to {fmt2(M.t1)}
                {rec!.partial && <em>, partial: frames to {mmss(rec!.end!)} of {mmss(END)}</em>}</td></tr>
              <tr><th>Log</th><td>{NO_LOG.has(run) ? 'No log file was saved with this recording.' : <a href={runLog(run)}><code>docs/qnx-runs/{run}.txt</code></a>}</td></tr>
              <tr><th>Platform</th><td>Pulse physiology on {M.H[0].platform || 'QNX 8.0'}</td></tr>
              <tr><th>Faults injected</th><td>{M.faults.length
                ? <ul className="bs-faults">{M.faults.map((f, i) => <li key={i}><button onClick={() => { seek(f.t - 5); push(); }} title={`Replay from 5 s before ${f.label}`}><span className="num">{fmt2(f.t)}</span>{f.label}</button></li>)}</ul>
                : 'None in this recording.'}</td></tr>
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}

export default function Bedside(props: Props) {
  const [sp, setSp] = useSearchParams();
  // embedded by another page: that page's query string is not ours to read
  const hosted = props.embed !== undefined || props.run !== undefined || props.from !== undefined || props.x !== undefined;
  const q = (k: string) => (hosted ? null : sp.get(k));
  const runQ = props.run ?? q('run'), run = /^[A-Za-z0-9-]+$/.test(runQ || '') ? runQ! : DEFAULT_RUN;
  const embed = props.embed ?? q('embed') === '1';
  const xQ = props.x ?? +(q('x') ?? NaN), x = [1, 5, 20, 60].includes(xQ) ? xQ : 5;
  // &t=<s>: open at patient time s, paused (screenshots)
  const tQ = q('t'), pauseT = tQ !== null && isFinite(+tQ) ? +tQ : null;
  const fromQ = props.from ?? q('from');
  const from = pauseT ?? Math.max(0, +(fromQ ?? (runQ ? 0 : DEFAULT_FROM)) || 0);
  const sync = useCallback((f: number, v: number) => setSp({ run, from: String(f), x: String(v) }, { replace: true }), [run, setSp]);
  const onPick = useCallback((r: string, v: number) => setSp({ run: r, x: String(v) }), [setSp]);
  return <Player key={run} run={run} from={from} x={x} paused={pauseT !== null} embed={embed} sync={hosted || embed ? null : sync}
    qFrom={hosted ? null : q('from')} qX={hosted ? null : q('x')} onPick={onPick} />;
}
