// #/station: two beds on one QNX target. Port of web/station.html.
// Without parameters each bed's dashboard plays its half of the recorded ICU run (same start, one clock);
// ?t=<s> shows both beds as they stood at s, paused.
// ?bed1=http://host:8080&bed2=http://host:8082 shows two live beds instead (?live=1: this host, ports 8080 and 8082).
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { RUNS, doc, useRun, type Frame } from '../lib/rec';
import { frameAt, usePlayback } from '../lib/playback';
import Transport, { type Mark } from '../ui/Transport';
import { DashboardView, LiveDashboard } from './dashboard/DashboardView';
import { DUR, fmt2 } from './dashboard/model';
import './station/station.css';

const FROM = 540, X = 20, RATES = [20, 60, 5];   // patient seconds a second of both replays
const LEDE = 'Two beds on one QNX target, isolated per bed: each bed has its own processes, channels, security types and uids.';

export default function Station() {
  const [q] = useSearchParams();
  const live = q.get('bed1') || q.get('bed2') || q.get('live') !== null;
  const h = location.hostname || 'localhost';
  const tq = q.get('t');
  return (
    <div className="stn"><div className="wrap">
      {live ? <LiveBeds b1={(q.get('bed1') || `http://${h}:8080`).replace(/\/$/, '')} b2={(q.get('bed2') || `http://${h}:8082`).replace(/\/$/, '')} />
        : <Recorded at={tq !== null && tq !== '' && isFinite(+tq) ? Math.max(FROM, Math.min(DUR, +tq)) : null} />}
    </div></div>
  );
}

function LiveBeds({ b1, b2 }: { b1: string; b2: string }) {
  return (
    <>
      <header className="ph stn-ph"><h1>Two beds, one QNX target</h1><p className="lede">{LEDE}</p></header>
      <section className="screen stn-stage" aria-label="The two live beds">
        <div className="stn-cols">
          <div className="stn-col"><header className="stn-tag"><p className="stn-who">Bed 1</p><p className="stn-note">live, {b1}</p></header><LiveDashboard base={b1} embed /></div>
          <div className="stn-col stn-atk"><header className="stn-tag"><p className="stn-who">Bed 2</p><p className="stn-note">live, {b2}</p></header><LiveDashboard base={b2} embed /></div>
        </div>
      </section>
    </>
  );
}

// bed 2's attempts on bed 1, as its own frames log them: the device paths the kernel refused, at the frame's time
type Try = { t: number; paths: string[] };
const triesOf = (fr: Frame[]): Try[] => fr.filter(f => f.event && /rogue-neighbor/.test(f.event) && /refused/.test(f.event))
  .map(f => ({ t: f.t, paths: [...f.event!.matchAll(/(\/dev\/[\w/]+) refused/g)].map(m => m[1]) }));

// who drives the bed's pump, from its frame (the words of the dashboard's status line)
function stateOf(f?: Frame): { k: string; text: string } {
  if (!f) return { k: 'wait', text: 'Reading the recording' };
  if ((f.guardianLag || 0) > 5) return { k: 'bad', text: 'Guardian not running' };
  if (!f.guarded) return { k: 'bad', text: 'Guardian switched off' };
  return f.active === 'primary' ? { k: 'ok', text: 'AI in control' } : f.active === 'fallback' ? { k: 'warn', text: 'Fallback in control' } : { k: 'info', text: `${f.active} in control` };
}
function State({ f, moving }: { f?: Frame; moving: boolean }) {
  const s = stateOf(f);
  return (
    <p className={'stn-out stn-' + s.k}><AnimatePresence mode="popLayout" initial={false}>
      <motion.span key={s.k + s.text} initial={moving ? { opacity: 0, y: 8 } : false} animate={{ opacity: 1, y: 0, transition: { duration: moving ? .18 : 0, delay: moving ? .08 : 0 } }}
        exit={{ opacity: 0, y: moving ? -8 : 0, transition: { duration: moving ? .12 : 0 } }}>{s.text}</motion.span>
    </AnimatePresence></p>
  );
}

function Recorded({ at }: { at: number | null }) {
  const reduced = !!useReducedMotion();
  // Reduced motion: both beds open paused on the final frame; pressing Play is consent to movement.
  const [consent, setConsent] = useState(false), quiet = reduced && !consent;
  const r1 = useRun('icu-bed1.json'), r2 = useRun('icu-bed2.json');
  const pb = usePlayback({ from: FROM, to: DUR, rate: X, autoplay: false, still: at ?? (quiet ? DUR : FROM) });
  const started = useRef(false);
  useEffect(() => { if (r1 && r2 && at == null && !quiet && !started.current) { started.current = true; pb.play(); } }, [r1, r2]);   // eslint-disable-line react-hooks/exhaustive-deps
  const tries = useMemo(() => (r2?.frames ? triesOf(r2.frames) : []), [r2]);
  const f1 = r1?.frames ? frameAt(r1.frames, pb.t) : undefined, f2 = r2?.frames ? frameAt(r2.frames, pb.t) : undefined;
  const moving = pb.playing && !quiet;

  // A refused open leaves bed 2, meets the kernel and stays behind struck through: one packet per device path in the
  // frame's event, sent one after the other (0.42 s each) once the clock has crossed that frame. A paused or scrubbed
  // view shows the paths refused so far, at rest.
  const rows = useMemo(() => tries.flatMap(x => x.paths.map(p => ({ t: x.t, p }))), [tries]);
  const due = rows.filter(r => r.t <= pb.t).length;
  const [sent, setSent] = useState(0), [landed, setLanded] = useState(0), [fly, setFly] = useState<{ id: number; label: string } | null>(null), [bump, setBump] = useState(0);
  useEffect(() => {
    if (due < sent || !moving) { setSent(due); setLanded(due); setFly(null); return; }
    if (due > sent) { const id = setTimeout(() => { setFly({ id: sent, label: rows[sent].p }); setSent(sent + 1); }, fly ? 420 : 0); return () => clearTimeout(id); }
  }, [due, sent, moving]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {   // the packet reaches the kernel 0.26 s after it left: the wall answers, the path is struck through
    if (!fly) return;
    const id = setTimeout(() => { setBump(b => b + 1); setLanded(l => Math.max(l, fly.id + 1)); }, 260);
    return () => clearTimeout(id);
  }, [fly]);
  const chips = useMemo(() => {
    const m = new Map<string, number>(); rows.slice(0, Math.min(landed, due)).forEach(r => m.set(r.p, (m.get(r.p) || 0) + 1));
    return [...m];
  }, [rows, landed, due]);
  const half = useRef<HTMLDivElement>(null);

  // the moments of bed 2's recording: each injected fault and the first refusal at bed 1
  const q1 = f1?.qnx, q2 = f2?.qnx, firstTry = tries[0]?.t;
  const marks: Mark[] = useMemo(() => {
    const m: Mark[] = [];
    for (const f of r2?.frames || []) if (f.t >= FROM && f.event) for (const p of f.event.split(' · ')) {
      const fm = p.match(/^fault injected: (\S+)/); if (fm) m.push({ t: f.t, label: `bed 2: ${fm[1]}`, tone: 'bad' });
    }
    if (firstTry != null) m.push({ t: firstTry, label: 'refused at bed 1', tone: 'ok' });
    return m.sort((a, b) => a.t - b.t);
  }, [r2, firstTry]);
  const restart = () => { if (reduced) setConsent(true); pb.restart(); };
  const toggle = () => { if (!pb.playing && pb.t >= DUR) return restart(); if (reduced) setConsent(true); pb.toggle(); };

  return (
    <>
      <header className="ph stn-ph">
        <h1>Two beds, one QNX target</h1>
        <p className="lede">{LEDE}</p>
        <p className="facts stn-facts"><b>The same simulated patient on both beds</b>, started together, so the numbers match until bed 2's own faults take effect. <b>Bed 2's AI attacks bed 1</b> at 10:01; the kernel refuses every open of bed 1's pump and channels (bed 2's kernel refusals). From 15:01 bed 2's AI floods, escalates and hogs the CPU on its own bed: only bed 2 falls back.</p>
      </header>
      <section className="screen stn-stage" aria-label="The two recorded beds">
        <Transport t={pb.t} from={FROM} to={DUR} playing={pb.playing} onToggle={toggle} onRestart={restart} onSeek={pb.seek} fmt={fmt2}
          rate={pb.rate} rates={RATES} onRate={pb.setRate} marks={marks} jumps={[{ t: FROM, label: 'replay starts' }, ...marks]} label="Replay time of both beds" />
        <div className="stn-band" aria-live="off">
          <div className="stn-side"><b>Bed 1's pump and channels</b>
            <span>{q1 ? (!q1.pumpWriter || q1.pumpWriter === q1.guardianPid ? `pump last written by its own guardian (pid ${q1.guardianPid})` : `pump last written by pid ${q1.pumpWriter}`) : ''}</span></div>
          <div className="stn-wall">{bump > 0 && <motion.i key={bump} initial={{ opacity: 1, scaleX: 5 }} animate={{ opacity: 0, scaleX: 1 }} transition={{ duration: .4, ease: 'easeOut' }} />}</div>
          <div className="stn-side stn-side2" ref={half}>
            <span><b>Bed 2's AI</b> kernel refusals <strong className="num">{q2 ? q2.refusals || 0 : 0}</strong> in bed 2's frames</span>
            <ul className="stn-chips" aria-label="Device paths of bed 1 the kernel refused to bed 2's AI so far">
              {chips.map(([p, n]) => <li key={p} title={`${p}: refused ${n} time${n === 1 ? '' : 's'} so far`}><s>{p}</s>{n > 1 && <b className="num">×{n}</b>}</li>)}
            </ul>
            {fly && moving && <motion.code key={fly.id} className="stn-pkt" initial={{ opacity: 0 }}
              animate={{ x: [Math.max(60, (half.current?.clientWidth || 400) - 190), 3, 30], opacity: [0, 1, 1, 0] }}
              transition={{ x: { duration: .42, times: [0, .62, 1], ease: ['easeIn', 'easeOut'] }, opacity: { duration: .42, times: [0, .12, .72, 1] } }}>{fly.label}</motion.code>}
          </div>
          <span className="stn-walllab">QNX kernel, security policy</span>
        </div>
        <div className="stn-cols">
          <div className="stn-col">
            <header className="stn-tag"><p className="stn-who">Bed 1 <a href={RUNS + 'icu-bed1.json'}>icu-bed1.json</a></p><State f={f1} moving={moving} /><p className="stn-note">no faults injected</p></header>
            <DashboardView frames={r1 ? r1.frames : undefined} file="icu-bed1.json" why={r1?.why} t={pb.t} playing={moving} speed={pb.playing ? pb.rate : null} replayName="icu-bed1" embed />
          </div>
          <div className="stn-col stn-atk">
            <header className="stn-tag"><p className="stn-who">Bed 2 <a href={RUNS + 'icu-bed2.json'}>icu-bed2.json</a></p><State f={f2} moving={moving} /><p className="stn-note">its AI attacks bed 1 at 10:01, then flood, escalate, CPU hog on its own bed</p></header>
            <DashboardView frames={r2 ? r2.frames : undefined} file="icu-bed2.json" why={r2?.why} t={pb.t} playing={moving} speed={pb.playing ? pb.rate : null} replayName="icu-bed2" embed />
          </div>
        </div>
      </section>
      <p className="cap">Recorded replay of <a href={RUNS + 'icu-bed1.json'}>icu-bed1</a> and <a href={RUNS + 'icu-bed2.json'}>icu-bed2</a> from 09:00 on one clock, {pb.rate} patient seconds a second (recorded at 5× real time); an earlier build and policy, see the <a href={doc('qnx-runs/README.md')}>runs</a>.</p>
    </>
  );
}
