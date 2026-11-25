// A runaway AI on two QNX targets (port of web/twin.html), a section of #/qnx. By default it replays the recorded twin runs
// (?from=<s>&x=<patient seconds per second>, ?still=<s> paused at a time); with ?left=URL and/or ?right=URL (or ?live=1 for
// the default :8080 and :8090) it polls two live targets, and ?bench=TOKEN lets its buttons use their bench channel.
import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { animate, AnimatePresence, motion, useMotionValue, useReducedMotion } from 'motion/react';
import Transport, { type Mark as TMark } from '../ui/Transport';
import { Swap } from './arm/Swap';
import { RUNS, useRun, type Frame, type Rec } from '../lib/rec';
import { usePlayback } from '../lib/playback';
import { drawBeat, drawChart, HYPO, type Mark } from './twin/chart';
import './twin/twin.css';

const mapTxt = (v: number) => (v < 65 && v >= 64.5 ? v.toFixed(1) : v.toFixed(0));   // never show a hypotensive MAP as "65"
const fmt2 = (t: number) => String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(Math.floor(t % 60)).padStart(2, '0');
const kind = (e: string) => /refused|rejected/.test(e) ? 'info' : /died|injected|bypass|switched the guardian off|drove|lost for|stopped itself/.test(e) ? 'bad'
  : /fallback|watchdog|lost|stopped|deadline|distrusted/.test(e) ? 'warn' : 'ok';
const REPLAY = { L: 'twin-cpu-hog-L', R: 'twin-cpu-hog-R' };

export default function Twin() {
  const [sp] = useSearchParams();
  // a replay unless live targets are given (the old page defaulted to live; the site's nav opens the recording)
  const live = !sp.get('replay') && !!(sp.get('left') || sp.get('right') || sp.get('live'));
  return (
    <section className="tw-page" id="twin" aria-labelledby="twin-h">
      <div className="wrap wide">
        <header className="ph ph-stage">
          <h2 id="twin-h">A runaway AI: flat priorities vs the priority plan</h2>
          <p className="lede">Two QNX targets, same patient, controller and fault, injected into both at once; only the priority plan
            differs{live ? '.' : ' (no security policy on either side).'}</p>
        </header>
        {live ? <Live sp={sp} /> : <Replay sp={sp} />}
      </div>
    </section>
  );
}

function Replay({ sp }: { sp: URLSearchParams }) {
  const recL = useRun(REPLAY.L + '.json'), recR = useRun(REPLAY.R + '.json');
  const ready = recL && recR;
  return (
    <>
      {!ready ? <Shell />
        : (recL.frames || recR.frames
        ? <Player recs={[recL, recR]} sp={sp} />
        : <section className="screen tw-screen" aria-label="The two recorded runs"><div className="tw-sides">
            {[recL, recR].map((r, i) => <div className="tw-side" key={i}><Pending rec={r} /></div>)}</div></section>)}
      <div className="tw-below">
        <section>
          <h3>What was recorded</h3>
          <p className="tw-outcome">At 15:01 a runaway SCHED_FIFO loop is injected into the AI on both targets
            (<Link to="/product/bedside?run=twin-cpu-hog-L&from=840">twin-cpu-hog-L</Link>, <Link to="/product/bedside?run=twin-cpu-hog-R&from=840">twin-cpu-hog-R</Link>).
            Flat priorities: the guardian never runs again and the patient ends at MAP 38, 62% hypotensive. With the plan, the runaway is killed at 15:07 and hypotension stays at 1%:
            6 frames after the fault, 1.2 s wall at 5×.</p>
        </section>
        <section>
          <h3>Reading it</h3>
          <p className="tw-note">The heartbeat strip ticks once for each recorded second the guardian ran: green while the AI drives the pump,
            amber on the fallback. A starved guardian leaves it flat. Figures: <a href={RUNS + 'twin-cpu-hog.txt'}><code>twin-cpu-hog.txt</code></a>.</p>
          <details className="tw-dev"><summary>For developers</summary>
            <p className="tw-note">With two running targets, <Link to="/qnx?part=twin&live=1">open the live view</Link>: <code>#/qnx?left=URL&amp;right=URL</code>,
              default :8080 and :8090. Sim time is shown per side.</p></details>
        </section>
      </div>
    </>
  );
}

const Pending = ({ rec }: { rec: Rec }) => (
  <div className="tw-pending" role="note"><strong>QNX recording pending</strong><code>{rec.file}</code><span>{rec.why}. Nothing is drawn in its place.</span></div>
);

const NAMES = ['Flat priorities', 'Priority plan'], JUMPS = ['runaway starts', 'watchdog kills it in 6 frames (1.2 s wall), priority plan', "flat side's pump stops itself"];
const noop = () => {};
// The screen's final box while the two recordings load: the same rows as the replay, with no frames, the transport disabled.
function Shell() {
  return (
    <section className="screen tw-screen" aria-label="The two recorded runs" aria-busy="true">
      <div className="tw-wait" inert>
        <Transport t={0} from={0} to={1} playing={false} onToggle={noop} onSeek={noop} rate={10} rates={[10]} onRate={noop} fmt={fmt2} jumps={JUMPS.map(label => ({ t: 0, label }))} />
      </div>
      <div className="tw-sides">
        {NAMES.map((name, i) => <Side key={name} name={name} tone={i ? 'ok' : 'bad'} frames={[]} n={0} now={0} moving={false} swap={false} replay loading file={REPLAY[i ? 'R' : 'L']} />)}
      </div>
    </section>
  );
}

// the first frame whose event has a part matching re
const firstEv = (r: Rec | undefined, re: RegExp) => r?.frames?.find(f => f.event && f.event.split(' · ').some((p: string) => re.test(p)))?.t ?? null;

function Player({ recs, sp }: { recs: Rec[]; sp: URLSearchParams }) {
  const reduced = useReducedMotion();
  const num = (k: string, d: number) => { const v = sp.get(k); return v !== null && v !== '' && isFinite(+v) && +v >= 0 ? +v : d; };
  const to = Math.max(...recs.filter(r => r.frames).map(r => r.end!));
  // the moments, from the recordings' events: the fault (the earlier of the two sides), the watchdog's kill on the side with
  // the plan, the pump stopping itself on the flat side
  const faults = recs.map(r => firstEv(r, /^fault injected: /)).filter(x => x != null) as number[];
  const faultAt = faults.length ? Math.min(...faults) : null, killAt = firstEv(recs[1], /watchdog.*killed/), stopAt = firstEv(recs[0], /pump stopped itself/);
  // opens 5 s before the fault (?from=<s> overrides); ?still=<s>: paused there; reduced motion: paused on the final frame
  const from = Math.min(to, num('from', faultAt != null ? Math.max(0, faultAt - 5) : 0)), x = num('x', 10) || 10;
  const stillAt = sp.get('still') !== null ? Math.min(to, num('still', from)) : reduced ? to : null;
  const pb = usePlayback({ from: 0, to, rate: x, still: stillAt ?? from });
  useEffect(() => { if (stillAt == null) pb.play(); }, []);
  const { t, playing, rate } = pb;
  const rates = [...new Set([1, 10, 40, x])].sort((a, b) => a - b);
  const jumps = ([[faultAt, JUMPS[0]], [killAt, JUMPS[1]], [stopAt, JUMPS[2]]] as [number | null, string][]).filter(j => j[0] != null).map(([t, label]) => ({ t: t!, label }));
  // every recorded event of either side as a tick on the track, in the colour of its kind
  const marks: TMark[] = [];
  recs.forEach((r, i) => r.frames?.forEach(f => { if (f.event) for (const p of f.event.split(' · ')) if (p) { const k = kind(p);
    marks.push({ t: f.t, label: `${NAMES[i].toLowerCase()}: ${p}`, tone: k === 'info' ? undefined : k as TMark['tone'] }); } }));
  return (
    <section className="screen tw-screen" aria-label="The two recorded runs">
      <Transport t={t} from={0} to={to} playing={playing} onSeek={pb.seek} rate={rate} rates={rates} onRate={pb.setRate} fmt={fmt2} marks={marks} jumps={jumps}
        onToggle={() => { if (!playing && t >= to) pb.seek(from); pb.toggle(); }} label="Replay time, patient time on both targets"
        right={<span className="tw-time">patient time, both targets</span>} />
      <div className="tw-sides">
        {recs.map((r, i) => {
          const id = i ? 'R' : 'L';
          if (!r.frames) return <div className="tw-side" key={id}><Pending rec={r} /></div>;
          let n = 0; { let lo = 0, hi = r.frames.length; while (lo < hi) { const m = (lo + hi) >> 1; if (r.frames[m].t <= t) lo = m + 1; else hi = m; } n = lo; }
          return <Side key={id} name={NAMES[i]} tone={i ? 'ok' : 'bad'} frames={r.frames} n={n} now={Math.min(t, r.end!)}
            moving={playing && !reduced} swap={playing && !reduced} replay file={REPLAY[id as 'L' | 'R']} />;
        })}
      </div>
    </section>
  );
}

// ---- live: two targets' /history, then their /events stream -------------------------------------------------------
function useLive(url: string) {
  const frames = useRef<Frame[]>([]);
  const [n, setN] = useState(0), [err, setErr] = useState('');
  useEffect(() => {
    let es: EventSource | null = null, on = true, raf = 0;
    const flush = () => { raf = 0; if (on) setN(frames.current.length); };
    const onFrame = (f: Frame) => {
      const a = frames.current, lastT = a.length ? a[a.length - 1].t : -1;
      if (f.t < lastT) a.length = 0;          // the scenario was reset
      if (f.t !== lastT || !a.length) a.push(f); else a[a.length - 1] = f;
      if (!raf) raf = requestAnimationFrame(flush);
    };
    frames.current = []; setN(0); setErr('');
    fetch(url + '/history').then(r => r.json()).then((h: Frame[]) => {
      if (!on) return;
      h.forEach(onFrame);
      es = new EventSource(url + '/events'); es.onmessage = e => onFrame(JSON.parse(e.data));
    }).catch(() => { if (on) setErr('No live target here'); });   // nothing answers at the address: said in words, with the way back to the replay
    return () => { on = false; es?.close(); cancelAnimationFrame(raf); };
  }, [url]);
  return { frames: frames.current, n, err };
}

function Live({ sp }: { sp: URLSearchParams }) {
  const reduced = useReducedMotion();
  const urls = { L: sp.get('left') || 'http://localhost:8080', R: sp.get('right') || 'http://localhost:8090' };
  const L = useLive(urls.L), R = useLive(urls.R);
  // the targets' bench channel: a cross-origin no-cors request cannot carry the X-Bench-Token header, so the token goes in
  // the query (#/qnx?left=…&bench=TOKEN, from ../vl-bench-token; both targets deployed with the same token)
  const both = (q: string) => { const b = sp.get('bench') ? '&bench=' + encodeURIComponent(sp.get('bench')!) : '';
    Object.values(urls).forEach(u => { fetch(u + '/cmd?' + q + b, { method: 'POST', mode: 'no-cors' }).catch(() => {}); }); };
  const faults: [string, string][] = [['cpu-hog', 'cpu hog'], ['rogue', 'rogue: bypass guardian'], ['rogue-signal', 'rogue: signal guardian'],
    ['escalate', 'escalate priority'], ['hang', 'hang'], ['crash', 'crash'], ['sensor-drift', 'a-line drift +25']];
  return (
    <>
      <section className="screen tw-screen" aria-label="Two live targets">
        <div className="tw-ctl" role="group" aria-label="Commands to both targets">
          <button className="btn" type="button" onClick={() => both('reset=1')}>Reset both</button>
          <button className="btn" type="button" onClick={() => both('speed=5')}>5×</button>
          <button className="btn" type="button" onClick={() => both('speed=10')}>10×</button>
          {faults.map(([f, label]) => <button key={f} className="btn tw-fault" type="button" onClick={() => both('fault=' + f)}>{label}</button>)}
        </div>
        <div className="tw-sides">
          {([['L', 'Left', L], ['R', 'Right', R]] as const).map(([id, name, s]) => (
            <Side key={id} name={name} frames={s.frames} n={s.n} now={s.n ? s.frames[s.n - 1].t : 0} moving={!reduced} swap={!reduced} err={s.err} url={urls[id]} />
          ))}
        </div>
      </section>
      <div className="tw-below">
        <section>
          <h3>Two live targets</h3>
          <p className="tw-note"><code>#/qnx?left=URL&amp;right=URL</code> (default :8080 and :8090); <Link to="/qnx?part=twin">replay the recording</Link>;
            sim time shown per side. The buttons send the command to both targets' bench channel; add <code>&amp;bench=TOKEN</code> when
            the targets were deployed with a bench token.</p>
        </section>
      </div>
    </>
  );
}

// ---- one target: the frames up to the n-th -----------------------------------------------------------------------
type SideProps = { name: string; tone?: 'ok' | 'bad'; frames: Frame[]; n: number; now: number; moving: boolean; swap: boolean; replay?: boolean; loading?: boolean; file?: string; err?: string; url?: string };
function Side({ name, tone, frames, n, now, moving, swap, replay, loading, file, err, url }: SideProps) {
  const chart = useRef<HTMLCanvasElement>(null), beat = useRef<HTMLCanvasElement>(null);
  const sweep = useMotionValue(1);
  const f: Frame | undefined = n ? frames[n - 1] : undefined;

  // the events so far (newest first) and the fault marks, from the frames
  const log: { t: number; text: string; k: string }[] = [], marks: Mark[] = [];
  for (let i = 0; i < n; i++) { const e = frames[i].event; if (!e) continue;
    for (const p of e.split(' · ')) { if (!p) continue; log.push({ t: frames[i].t, text: p, k: kind(p) });
      const m = p.match(/fault injected: (\S+)/); if (m) marks.push({ t: frames[i].t, label: m[1] }); } }
  log.reverse();
  // what the kernel or a device did about it, kept on show: the watchdog's kill, the pump stopping itself, a refusal
  const stamp = log.find(e => /watchdog|stopped itself|died|killed|refused|rejected/.test(e.text));

  const st = useRef({ frames, n, now, marks }); st.current = { frames, n, now, marks };
  const redraw = () => { const s = st.current;
    if (chart.current) drawChart(chart.current, s.frames, s.n, s.marks, sweep.get());
    if (beat.current) drawBeat(beat.current, s.frames, s.n, s.now); };
  useEffect(redraw);
  useEffect(() => {
    const ro = new ResizeObserver(redraw); if (chart.current) ro.observe(chart.current);
    const off = sweep.on('change', redraw);
    document.fonts?.ready.then(redraw);
    return () => { ro.disconnect(); off(); };
  }, []);
  // the instant a fault is injected: its line is drawn down the chart once
  const seen = useRef(marks.length);
  useEffect(() => {
    const was = seen.current; seen.current = marks.length;
    if (moving && marks.length > was) { sweep.set(0); animate(sweep, 1, { duration: .45, ease: 'easeOut' }); } else sweep.set(1);
  }, [marks.length]);

  const q = f?.qnx || {}, lag = f?.guardianLag || 0, starved = !!f && lag > 5;
  // the guardian's own state; who it lets drive the pump is a line of its own under it (while it runs)
  const gs: [string, string] = !f ? ['--', ''] : !f.guarded ? ['Off', 'bad'] : starved ? ['Starved', 'bad'] : ['Running', f.active === 'fallback' ? 'warn' : 'ok'];
  const inCtl = !f || !f.guarded || starved ? '' : f.active === 'primary' ? 'primary AI' : f.active === 'fallback' ? 'fallback' : String(f.active || '');
  const gName = gs[0].charAt(0).toUpperCase() + gs[0].slice(1);
  // the recorded twin: the side's name says its priorities and the lede that neither side has the policy, so only the guardian's state
  const chips: [string, boolean][] = !f ? [] : [
    ...(replay ? [] : [[q.policyEnforced ? 'Security policy' : 'No security policy', !!q.policyEnforced], [q.priorityPlan ? 'Priority plan' : 'Flat priorities', !!q.priorityPlan]] as [string, boolean][]),
    [!f.guarded ? 'Guardian off' : starved ? 'Guardian starved' : 'Guardian running', !!f.guarded && !starved]];
  // when the guardian last ran: the time of the state it last published (stateView.t)
  const ranAt: number | null = starved && typeof f!.stateView?.t === 'number' ? f!.stateView.t : null;
  const dead = !!f && f.alive === false;
  const pop = (y: number) => (moving ? { opacity: 0, y } : false);

  return (
    <div className="tw-side">
      {dead && <div className="tw-dead" role="alert">Patient deceased<small className="num">at {fmt2(f!.t)} sim time</small></div>}
      <div className="tw-head">
        {/* as on the attack and arm pages: the side's name in its meaning's colour with its file, then its state in white */}
        <h3 className={'tw-who' + (tone ? ' tw-' + tone : '')}>{name}{file && <a href={RUNS + file + '.json'}>{file}.json</a>}</h3>
        {err ? <><p className="tw-out tw-bad">{err}</p><p className="tw-err">Nothing answers at {url}. <Link to="/qnx?part=twin">Replay the recording</Link></p></>
          : !f ? <p className="tw-out tw-wait">{loading ? `Loading recording ${file}.json` : url ? `waiting for ${url}` : ''}</p>
          : <p className={'tw-out' + (chips[chips.length - 1][1] ? '' : ' tw-bad')}>{chips.map(([text], i) => (i ? ', ' + text.charAt(0).toLowerCase() + text.slice(1) : text)).join('')}</p>}
      </div>
      <dl className="tw-vit">
        <div><dt>MAP mmHg, patient</dt><dd className={'num tw-big' + (f && f.map < HYPO ? ' tw-bad' : '')}>{f ? mapTxt(f.map) : '--'}<small /></dd></div>
        <div><dt>Pump mL/min</dt><dd className="num">{f ? f.pump.toFixed(0) : '--'}<small /></dd></div>
        <div><dt>Commanded</dt><dd className={'num' + (starved || (f && !f.guarded) ? ' tw-stale' : '')}>{f && f.pumpCmd != null ? f.pumpCmd.toFixed(0) : '--'}
          <small>{starved && ranAt != null ? `frozen since ${fmt2(ranAt)}` : ''}</small></dd></div>
        <div><dt>Guardian</dt>
          <dd className={'num tw-g' + (gs[1] ? ' tw-' + gs[1] : '')}>
            <Swap k={gName} on={swap}>{gName}</Swap>
          <small>{starved && ranAt != null ? `silent for ${fmt2(f!.t - ranAt)}` : inCtl ? `in control: ${inCtl}` : ''}</small></dd></div>
        <div><dt>Patient time</dt><dd className="num">{f ? fmt2(f.t) : '--'}<small /></dd></div>
      </dl>
      <p className="tw-stamp" aria-live="polite">
        <AnimatePresence mode="popLayout" initial={false}>
          {stamp && <motion.span key={stamp.t + stamp.text} className={'tw-' + stamp.k} initial={moving ? { opacity: 0, scale: 1.18 } : false} animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, transition: { duration: 0 } }} transition={moving ? { type: 'spring', stiffness: 520, damping: 17 } : { duration: 0 }}><span className="num">{fmt2(stamp.t)}</span> {stamp.text}</motion.span>}
        </AnimatePresence>
      </p>
      <div className="tw-beat">
        <span>Guardian heartbeat</span>
        <canvas ref={beat} role="img" aria-label={!f ? 'No frames yet' : starved ? (ranAt != null ? `The guardian has not run since ${fmt2(ranAt)}` : 'The guardian is starved') : !f.guarded ? 'The guardian is off' : 'The guardian is running'} />
        <span className={gs[1] ? 'tw-' + gs[1] : ''}>{!f ? '' : starved ? (ranAt != null ? `last ran ${fmt2(ranAt)}` : 'starved') : !f.guarded ? 'off' : 'running'}</span>
      </div>
      <canvas className="tw-chart" ref={chart} role="img"
        aria-label={f ? `${name}, at ${fmt2(f.t)}: MAP ${mapTxt(f.map)} mmHg, pump ${f.pump.toFixed(0)} mL/min, guardian ${gName.toLowerCase()}.` : `${name}: no frames yet`} />
      <ul className="tw-log" aria-label="Events, newest first">
        {/* the rows below step down at once and only the new one fades in: a sliding row would pass under the new one */}
        <AnimatePresence initial={false} mode="popLayout">
          {log.slice(0, 6).map(e => (
            <motion.li key={e.t + e.text} initial={moving ? { opacity: 0 } : false} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, transition: { duration: 0 } }}
              transition={{ duration: moving ? .22 : 0 }}>
              <span className="tw-tm num">{fmt2(e.t)}</span><span className={'tw-' + e.k} title={e.text}>{e.text}</span>
            </motion.li>
          ))}
        </AnimatePresence>
      </ul>
    </div>
  );
}
