// The bedside monitor: one recorded QNX run replayed as the monitor at the bed would show it. Port of web/monitor.html.
// Route: #/product/bedside?run=<name>&from=<s>&x=<1|5|20|60>&t=<s, opens paused>&embed=1. Embedded: <Bedside embed run from x />.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { END, mmss, RUNS, runLog, useRun } from '../lib/rec';
import { GROUPS } from './runs/data';
import { bedOf, build, DEFAULT_FROM, DEFAULT_RUN, fmt2, NO_LOG, RUN_LIST, seekIndex, type Model } from './bedside/model';
import Screen from './bedside/Screen';
import Band from './bedside/Scrub';
import Transport from '../ui/Transport';
import './bedside/bedside.css';

type Props = { embed?: boolean; run?: string; from?: number; x?: number };
const SPEEDS = [1, 5, 20];
// every recording the site lists: the picker's runs and the Runs page's
const KNOWN = new Set([...RUN_LIST.map(r => r[0]), ...GROUPS.flatMap(g => g.runs.map(r => r[0]))]);
// an ICU, ward or theatre bed has one more therapy module, so its screen is taller: guessed from the name while the recording loads
const TALL = /-bed-|ward|^(or|ap|exo|flightrec)-/;

// The screen is laid out at a fixed design width and scaled to its container's width (embedded: 1100 x 619, as the old page
// was framed; on the page: 1240 wide). Its design height follows the window, so the whole screen is on view under the
// transport without scaling the text down: 640 to 720, or 760 to 800 for an ICU or ward bed, which has one more therapy
// module to show. On a phone the page shows it as one scrolling column instead.
function Stage({ embed, tall, children }: { embed: boolean; tall: boolean; children: (res: number, phone: boolean) => ReactNode }) {
  const box = useRef<HTMLDivElement>(null), [w, setW] = useState(0), [room, setRoom] = useState(0);
  useLayoutEffect(() => {
    const el = box.current!, f = () => { setW(el.clientWidth); setRoom(innerHeight - (el.getBoundingClientRect().top + scrollY) - 12); };
    f(); const ro = new ResizeObserver(f); ro.observe(el); addEventListener('resize', f);
    return () => { ro.disconnect(); removeEventListener('resize', f); };
  }, []);
  const DW = embed ? 1100 : 1240, phone = !embed && w > 0 && w < 700, k = w / DW;
  const [lo, hi] = tall ? [760, 800] : [640, 720], DH = embed ? 619 : w ? Math.max(lo, Math.min(hi, Math.floor(room / k))) : hi;
  return (
    <div ref={box} className={'bs-stage' + (embed ? ' screen bs-embed' : '') + (phone ? ' bs-flow' : '')} style={phone ? undefined : { height: w ? DH * k : undefined, aspectRatio: w ? undefined : `${DW} / ${DH}` }}>
      {w > 0 && (
        <div className="bs-fit" style={phone ? undefined : { width: DW, height: DH, transform: `scale(${k})` }}>{children(phone ? 1 : k, phone)}</div>
      )}
    </div>
  );
}

function Player({ run, from, x, paused, atEnd, embed, sync, qFrom, qX }: { run: string; from: number; x: number; paused: boolean; atEnd: boolean; embed: boolean;
  sync: null | ((from: number, x: number) => void); qFrom: string | null; qX: string | null }) {
  const rec = useRun(run + '.json');
  const M = useMemo<Model | null>(() => (rec?.frames ? build(run, rec.frames) : null), [rec, run]);
  const [idx, setIdx] = useState(-1), [playing, setPlaying] = useState(!paused), [speed, setSpeed] = useState(x);
  const sim = useRef(from), live = useRef({ playing, speed }); live.current = { playing, speed };
  const wrote = useRef(qFrom), still = useReducedMotion(), opened = useRef(false), later = useRef(0);

  useEffect(() => {   // the replay clock: patient time advances at `speed` simulated seconds per second
    if (!M) return;
    const H = M.H; if (atEnd && !opened.current) sim.current = M.t1;   // reduced motion, no time asked for: the final frame
    opened.current = true; sim.current = Math.max(M.t0, Math.min(sim.current, M.t1)); setIdx(seekIndex(H, sim.current));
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
  }, [M, embed, from, atEnd]);

  const push = useCallback((sp = live.current.speed) => { if (!sync) return; wrote.current = String(Math.floor(sim.current)); sync(Math.floor(sim.current), sp); }, [sync]);
  const seek = useCallback((t: number) => { if (!M) return; sim.current = Math.max(M.t0, Math.min(M.t1, t)); setIdx(seekIndex(M.H, sim.current)); }, [M]);
  const toggle = useCallback(() => { if (!live.current.playing && M && sim.current >= M.t1) sim.current = M.t0; setPlaying(p => !p); push(); }, [push, M]);
  const rate = useCallback((v: number) => { setSpeed(v); push(v); }, [push]);
  // the transport seeks on every pointer move: the address follows once the hand rests
  const scrub = useCallback((t: number) => { seek(t); clearTimeout(later.current); later.current = window.setTimeout(() => push(), 250); }, [seek, push]);
  useEffect(() => () => clearTimeout(later.current), []);
  const marks = useMemo(() => (M ? M.faults.map(f => ({ t: f.t, label: 'fault injected: ' + f.label, tone: 'warn' as const })) : []), [M]);
  // Previous fault / Next fault: the clock goes to the frame the fault was injected in
  const hop = useCallback((dir: number) => {
    if (!M) return; const now = sim.current;
    const f = dir > 0 ? M.faults.find(x => x.t > now + 1) : [...M.faults].reverse().find(x => x.t < now - 1);
    if (f) { seek(f.t); push(); }
  }, [M, seek, push]);
  // a link that changes ?from= or ?x= while the page is open (not our own URL update) moves the replay
  useEffect(() => { if (qFrom !== null && qFrom !== wrote.current && isFinite(+qFrom)) { wrote.current = qFrom; seek(+qFrom); } }, [qFrom, seek]);
  useEffect(() => { if (qX !== null && SPEEDS.concat(60).includes(+qX)) setSpeed(+qX); }, [qX]);

  useEffect(() => {   // the site's key map: space, arrows 5 s, shift+arrows and PageUp/PageDown 60 s, Home/End; 1 2 3 set the speed
    if (embed || !M) return;
    const key = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'SELECT' || tag === 'INPUT' || tag === 'TEXTAREA' || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.code === 'Space') { if (tag === 'BUTTON' || tag === 'A') return; e.preventDefault(); toggle(); }
      else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); seek(sim.current + (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 60 : 5)); push(); }
      else if (e.key === 'PageUp' || e.key === 'PageDown') { e.preventDefault(); seek(sim.current + (e.key === 'PageUp' ? 60 : -60)); push(); }
      else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); seek(e.key === 'Home' ? M.t0 : M.t1); push(); }
      else if (['1', '2', '3'].includes(e.key)) rate(SPEEDS[+e.key - 1]);
    };
    addEventListener('keydown', key); return () => removeEventListener('keydown', key);
  }, [embed, M, toggle, seek, push, rate]);

  const file = run + '.json';
  const screen = (
    <Stage embed={embed} tall={M ? bedOf(M.H[0]) !== '' : TALL.test(run)}>
      {(res, phone) => M && idx >= 0
        // the screen powers on when the recording is in: a bright line opens to the full picture, once
        // (its own AnimatePresence: the layout's page transition switches initial animations off for everything below it)
        ? <AnimatePresence><motion.div key="on" className="bs-on" initial={still ? false : { clipPath: 'inset(49.6% 0% 49.6% 0%)', filter: 'brightness(2.6)' }} animate={{ clipPath: 'inset(0% 0% 0% 0%)', filter: 'brightness(1)' }}
            transition={{ duration: .5, ease: [.2, .7, .2, 1] }}><Screen M={M} idx={Math.min(idx, M.H.length - 1)} res={res} phone={phone} /></motion.div></AnimatePresence>
        : <div className="bs-wait" role="status">{!rec || M ? <>Loading recording {file}</>
          : <><b>QNX recording pending</b><code>docs/qnx-runs/{file}</code><span>{rec.why.replace('not in this checkout yet', 'not in this build')}. Nothing is drawn in its place.</span></>}</div>}
    </Stage>
  );
  if (embed) return screen;

  const desc = (RUN_LIST.find(r => r[0] === run) || [run, ''])[1];
  const ready = !!M && idx >= 0, cur = ready ? M!.H[Math.min(idx, M!.H.length - 1)].t : 0;
  return (
    <>
      {/* one dark screen: the site's transport as its first row (the band under its rail is this run's MAP and who drove the pump), the monitor below */}
      <div className="screen bs-screen">
        <div className="bs-tp" inert={!ready}>
          <Transport t={ready ? cur : 0} from={ready ? M!.t0 : 0} to={ready ? M!.t1 : 1} playing={playing && ready} onToggle={toggle} onSeek={scrub} rate={speed} rates={SPEEDS} onRate={rate}
            marks={marks} fmt={fmt2} label="Position in the recorded run"
            right={<span className="bs-hop"><button type="button" className="btn ghost" disabled={!ready || !M!.faults.length} onClick={() => hop(-1)}>Previous fault</button>
              <button type="button" className="btn ghost" disabled={!ready || !M!.faults.length} onClick={() => hop(1)}>Next fault</button></span>} under={ready ? <Band M={M!} /> : <i className="bs-band" />} />
        </div>
        {screen}
      </div>
      {M && (
        <section className="bs-about">
          <div className="bs-what">
            <h2>{desc || run}</h2>
            <p className="lede">A recorded QNX 8.0 run, replayed as the monitor at the bed would show it. Every number is a recorded frame, and each strip
              is the recorded 1 Hz series over the last ten minutes. ECG, pleth, arterial and capnogram waveforms were not recorded, so none is drawn.</p>
            <p className="cap bs-legend">The band under the scrub rail shows who drove the pump: <i className="bs-sq ai" />the AI, <i className="bs-sq fb" />the backup controller (fallback), <i className="bs-sq cl" />the clinician,
              {' '}<i className="bs-sq off" />nobody guarding. The red line is blood pressure (MAP) over the whole run and the yellow marks on the rail are injected faults.</p>
            <p className="cap bs-legend">On the blood-pressure (MAP) strip the bold line is the reading the guardian doses on, the thin line is the sensor in the artery (arterial line) and the dashed white line is the arm cuff.
              The dotted line is the alarm floor and the dashed blue line is the clinician's MAP target, when the recording has one. Exhaled CO2 (EtCO2, bold) and breaths per minute (dashed) share one scale.</p>
            <p className="cap bs-legend">Alarm priorities follow IEC 60601-1-8: !!! high, !! medium, ! low. An outlined alarm is latched: its condition ended and it stays until a clinician acknowledges it.</p>
            <p className="cap bs-legend">Space plays or pauses, the arrow keys move 5 seconds (60 seconds with shift, or with Page Up and Page Down), Home and End go to the ends of the run, and 1, 2, 3 set the speed. <Link to="/verify/runs">All recorded runs</Link></p>
          </div>
          <table className="bs-facts">
            <tbody>
              <tr><th>Recording</th><td><a href={RUNS + file}><code>docs/qnx-runs/{file}</code></a><br />{M.H.length} frames, {fmt2(M.t0)} to {fmt2(M.t1)}
                {rec!.partial && <em>, partial: frames to {mmss(rec!.end!)} of {mmss(END)}</em>}</td></tr>
              <tr><th>Log</th><td>{NO_LOG.has(run) ? 'No log file was saved with this recording.' : <a href={runLog(run)}><code>docs/qnx-runs/{run}.txt</code></a>}</td></tr>
              <tr><th>Platform</th><td>Pulse physiology on {M.H[0].platform || 'QNX 8.0'}</td></tr>
              <tr><th>Faults injected</th><td>{M.faults.length
                ? <ul className="bs-faults">{M.faults.map((f, i) => <li key={i}><span className="num">{fmt2(f.t)}</span><button type="button" className="link-btn" onClick={() => { seek(f.t - 5); push(); }} title={`Replay from 5 s before ${f.label}`}>{f.label}</button></li>)}</ul>
                : 'None in this recording.'}</td></tr>
            </tbody>
          </table>
        </section>
      )}
    </>
  );
}

export default function Bedside(props: Props) {
  const [sp, setSp] = useSearchParams();
  const still = !!useReducedMotion();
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
  // a name in the address that is no recording of the site (mistyped, or not a name at all): said, never replaced by another run
  const unknown = !hosted && runQ != null && runQ !== '' && !KNOWN.has(runQ);
  // reduced motion: opens paused, on the attack (the default view) or the final frame, with Play enabled
  const player = <Player key={run} run={run} from={from} x={x} paused={pauseT !== null || still} atEnd={still && pauseT === null && fromQ == null && runQ != null} embed={embed}
    sync={hosted || embed ? null : sync} qFrom={hosted ? null : q('from')} qX={hosted ? null : q('x')} />;
  if (embed) return player;
  return (
    <div className="wrap wide bs-page">
      <header className="ph bs-top">
        <div className="bs-head"><h1>Bedside monitor</h1>
          <p className="bs-lede">A recorded QNX 8.0 run replayed as the monitor at the bed would show it, from its recorded frames. <b>What you're looking at:</b> the patient's vital signs; MAP is blood pressure,
            dangerously low below 65 mmHg. Alarms (!!! most urgent) say what went wrong, and each device panel says who drives it: the AI, the backup controller or a clinician.</p></div>
        {/* outside the keyed player, so the picker keeps the focus when the run changes */}
        <label className="bs-pick"><span>Recorded run</span>
          <select value={unknown ? '' : run} onChange={e => setSp({ run: e.target.value, x: String(x) })}>
            {unknown && <option value="" disabled>Choose a recorded run</option>}
            {!unknown && !RUN_LIST.some(([n]) => n === run) && <option value={run}>{run}</option>}
            {RUN_LIST.map(([n, d]) => <option key={n} value={n}>{d}</option>)}
          </select></label>
      </header>
      {unknown
        ? <div className="bs-none" role="alert"><b>No recording named {runQ}</b><span>Pick a recorded run above, or see <Link to="/verify/runs">all recorded runs</Link>.</span></div>
        : player}
    </div>
  );
}
