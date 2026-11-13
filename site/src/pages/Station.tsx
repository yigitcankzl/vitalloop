// #/station: two beds on one QNX target. Port of web/station.html.
// Without parameters each bed's dashboard plays its half of the recorded ICU run (same start, one clock).
// ?bed1=http://host:8080&bed2=http://host:8082 shows two live beds instead (?live=1: this host, ports 8080 and 8082).
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { motion, useReducedMotion } from 'motion/react';
import { RUNS, doc, useRun, type Frame } from '../lib/rec';
import { frameAt, usePlayback } from '../lib/playback';
import { DashboardView, LiveDashboard } from './dashboard/DashboardView';
import { Transport, type TMark } from './dashboard/Transport';
import { DUR, fmt2 } from './dashboard/model';
import './station/station.css';

const FROM = 540, X = 20;

export default function Station() {
  const [q] = useSearchParams();
  const live = q.get('bed1') || q.get('bed2') || q.get('live') !== null;
  const h = location.hostname || 'localhost';
  return (
    <div className="stn">
      <header className="stn-top wrap">
        <h1>Central station</h1>
        <p className="lede">Two beds on one QNX target, isolated per bed: each bed has its own processes, channels, security types and uids.</p>
      </header>
      {live ? <LiveBeds b1={(q.get('bed1') || `http://${h}:8080`).replace(/\/$/, '')} b2={(q.get('bed2') || `http://${h}:8082`).replace(/\/$/, '')} /> : <Recorded />}
    </div>
  );
}

function LiveBeds({ b1, b2 }: { b1: string; b2: string }) {
  return (
    <div className="stn-stagewrap">
      <p className="stn-phone">On a phone the two monitors below are drawn at half size; a wider screen shows them full size.</p>
      <div className="stn-stage">
        <section className="stn-bed"><header className="stn-tag"><h2>Bed 1</h2><p>live, {b1}</p></header><LiveDashboard base={b1} embed /></section>
        <section className="stn-bed"><header className="stn-tag"><h2>Bed 2</h2><p>live, {b2}</p></header><LiveDashboard base={b2} embed /></section>
      </div>
    </div>
  );
}

// bed 2's attempts on bed 1, as its own frames log them: the device paths the kernel refused, at the frame's time
type Try = { t: number; paths: string[] };
const triesOf = (fr: Frame[]): Try[] => fr.filter(f => f.event && /rogue-neighbor/.test(f.event) && /refused/.test(f.event))
  .map(f => ({ t: f.t, paths: [...f.event!.matchAll(/(\/dev\/[\w/]+) refused/g)].map(m => m[1]) }));

// one refused open: out to the kernel, back, gone (memo: the clock's ticks must not restart it)
const Packet = memo(function Packet({ id, label, delay, run, done }: { id: number; label: string; delay: number; run: number; done: (id: number) => void }) {
  return (
    <motion.code className="stn-pkt" initial={{ opacity: 0 }} animate={{ x: [Math.max(40, run - 150), 12, run * .4], opacity: [0, 1, 1, 0] }}
      transition={{ x: { duration: 1.25, delay, times: [0, .42, 1], ease: ['easeIn', 'easeOut'] }, opacity: { duration: 1.25, delay, times: [0, .08, .7, 1] } }}
      onAnimationComplete={() => done(id)}>{label}</motion.code>
  );
});

function Recorded() {
  const still = useReducedMotion();
  const r1 = useRun('icu-bed1.json'), r2 = useRun('icu-bed2.json');
  const pb = usePlayback({ from: FROM, to: DUR, rate: X, autoplay: false });
  const started = useRef(false);
  useEffect(() => { if (r1 && r2 && !started.current) { started.current = true; pb.play(); } }, [r1, r2]);   // eslint-disable-line react-hooks/exhaustive-deps
  const tries = useMemo(() => (r2?.frames ? triesOf(r2.frames) : []), [r2]);
  const f1 = r1?.frames ? frameAt(r1.frames, pb.t) : undefined, f2 = r2?.frames ? frameAt(r2.frames, pb.t) : undefined;

  // A refused open leaves bed 2, meets the kernel and comes back: one packet per device path in the frame's event,
  // sent when the clock crosses that frame.
  const [packets, setPackets] = useState<{ id: number; label: string; delay: number }[]>([]), [bump, setBump] = useState(0);
  const prev = useRef(pb.t), seq = useRef(0), half = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const was = prev.current, now = pb.t; prev.current = now;
    if (!pb.playing || still || now <= was || now - was > 5) return;
    const hit = tries.filter(x => x.t > was && x.t <= now);
    if (!hit.length) return;
    setBump(n => n + 1);
    setPackets(p => [...p.slice(-12), ...hit.flatMap(x => x.paths).map((label, i) => ({ id: ++seq.current, label, delay: i * .2 }))]);
  }, [pb.t]);   // eslint-disable-line react-hooks/exhaustive-deps
  const done = useCallback((id: number) => setPackets(p => p.filter(x => x.id !== id)), []);

  const q1 = f1?.qnx, q2 = f2?.qnx, firstTry = tries[0]?.t;
  const marks: TMark[] = [];
  if (firstTry != null) marks.push({ t: firstTry, label: `bed 2's AI is refused at bed 1, ${fmt2(firstTry)}`, tone: 'ok' });
  return (
    <>
      <div className="wrap">
        <p className="stn-same"><strong>The same simulated patient on both beds</strong>, started together, so the numbers match until bed 2's own faults take effect. <strong>Bed 2's AI attacks bed 1</strong> at 10:01; the kernel refuses every open of bed 1's pump and channels (bed 2's kernel refusals). From 15:01 bed 2's AI floods, escalates and hogs the CPU on its own bed: only bed 2 falls back.</p>
        <p className="stn-rp">Recorded replay: <a href={RUNS + 'icu-bed1.json'}>icu-bed1</a> + <a href={RUNS + 'icu-bed2.json'}>icu-bed2</a>, from 9:00 (an earlier build and policy: <a href={doc('qnx-runs/README.md')}>runs</a>). Not a medical device.</p>
      </div>
      <div className="stn-stagewrap">
        <div className="stn-clock">
          <Transport t={pb.t} from={FROM} to={DUR} playing={pb.playing} done={pb.done} onToggle={pb.toggle} onRestart={pb.restart} onSeek={pb.seek} marks={marks}
            note={`one clock for both beds, ${X} frames a second (recorded at 5×)`} />
        </div>
        <div className="stn-lane" aria-live="off">
          <div className="stn-lane-l"><b>Bed 1's pump and channels</b>
            <span>{q1 ? (!q1.pumpWriter || q1.pumpWriter === q1.guardianPid ? `pump last written by its own guardian (pid ${q1.guardianPid})` : `pump last written by pid ${q1.pumpWriter}`) : ''}</span></div>
          <motion.div className="stn-wall" key={bump} initial={bump && !still ? { scaleY: 1.5 } : false} animate={{ scaleY: 1 }} transition={{ type: 'spring', stiffness: 600, damping: 14 }}><i /></motion.div>
          <div className="stn-lane-r" ref={half}>
            <b>Bed 2's AI</b><span>kernel refusals <strong className="num">{q2 ? q2.refusals || 0 : 0}</strong> in bed 2's frames</span>
            {packets.map(p => <Packet key={p.id} id={p.id} label={p.label} delay={p.delay} run={half.current?.clientWidth || 300} done={done} />)}
          </div>
          <span className="stn-walllab">QNX kernel, security policy</span>
        </div>
        <p className="stn-phone">On a phone the two monitors below are drawn at half size; a wider screen shows them full size.</p>
        <div className="stn-stage">
          <section className="stn-bed"><header className="stn-tag"><h2>Bed 1</h2><p>no faults injected</p></header>
            <DashboardView frames={r1 ? r1.frames : undefined} file="icu-bed1.json" why={r1?.why} t={pb.t} playing={pb.playing} speed={pb.playing ? X : null} replayName="icu-bed1" embed /></section>
          <section className="stn-bed stn-atk"><header className="stn-tag"><h2>Bed 2</h2><p>its AI attacks bed 1 at 10:01, then flood, escalate, CPU hog on its own bed</p></header>
            <DashboardView frames={r2 ? r2.frames : undefined} file="icu-bed2.json" why={r2?.why} t={pb.t} playing={pb.playing} speed={pb.playing ? X : null} replayName="icu-bed2" embed /></section>
        </div>
      </div>
    </>
  );
}
