// #/attack/beds: two beds on one QNX target. Port of web/station.html.
// Without parameters each bed's dashboard plays its half of the recorded ICU run (same start, one clock);
// ?t=<s> shows both beds as they stood at s, paused.
// ?bed1=http://host:8080&bed2=http://host:8082 shows two live beds instead (?live=1: this host, ports 8080 and 8082).
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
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
    <div className="stn"><div className="wrap wide">
      {live ? <LiveBeds b1={(q.get('bed1') || `http://${h}:8080`).replace(/\/$/, '')} b2={(q.get('bed2') || `http://${h}:8082`).replace(/\/$/, '')} />
        : <Recorded at={tq !== null && tq !== '' && isFinite(+tq) ? Math.max(FROM, Math.min(DUR, +tq)) : null} />}
    </div></div>
  );
}

function LiveBeds({ b1, b2 }: { b1: string; b2: string }) {
  return (
    <>
      <header className="ph ph-stage"><h1>Two beds, one QNX target</h1><p className="lede">{LEDE}</p></header>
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

// Every operation the kernel refused to bed 2's AI, as bed 2's frames log it: one frame's event names several, joined
// by ' · '; the first carries "<who>: <fault>: ". The recorder caps an event line's length, so a frame's last part
// may be cut off mid-text (an unclosed bracket): cut says so.
type Refusal = { what: string; result: string; cut: boolean };
type RefFrame = { t: number; who: string; fault: string; ops: Refusal[] };
function refusedIn(fr: Frame[]): RefFrame[] {
  const out: RefFrame[] = [];
  for (const f of fr) {
    if (!f.event || !/refused/.test(f.event)) continue;
    const row: RefFrame = { t: f.t, who: '', fault: '', ops: [] };
    for (const part of f.event.split(' · ')) {
      const m = part.match(/^(?:([^:]+): ([^:]+): )?(.+?) (refused\b.*)$/); if (!m) continue;
      if (m[1]) { row.who = m[1]; row.fault = m[2]; }
      row.ops.push({ what: m[3], result: m[4], cut: (m[4].match(/\(/g) || []).length > (m[4].match(/\)/g) || []).length });
    }
    if (row.ops.length) out.push(row);
  }
  return out;
}

// who drives the bed's pump, from its frame (the words of the dashboard's status line)
function stateOf(f?: Frame): { k: string; text: string } {
  if (!f) return { k: 'wait', text: 'Reading the recording' };
  if ((f.guardianLag || 0) > 5) return { k: 'bad', text: 'Guardian not running' };
  if (!f.guarded) return { k: 'bad', text: 'Guardian switched off' };
  return f.active === 'primary' ? { k: 'ok', text: 'AI in control' } : f.active === 'fallback' ? { k: 'warn', text: 'Backup in control' } : { k: 'info', text: `${f.active} in control` };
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

  // A refused open leaves bed 2 on its own lane, meets the kernel and comes to rest in its slot of the list: one packet
  // per device path in the frame's event, sent one after the other (0.42 s each) once the clock has crossed that
  // frame. Every path has its slot from the start (the list keeps its final box); a paused or scrubbed view shows the
  // paths refused so far, at rest.
  const rows = useMemo(() => tries.flatMap(x => x.paths.map(p => ({ t: x.t, p }))), [tries]);
  const slots = useMemo(() => { const m = new Map<string, number>(); rows.forEach(r => m.set(r.p, (m.get(r.p) || 0) + 1)); return [...m]; }, [rows]);
  const due = rows.filter(r => r.t <= pb.t).length;
  const [sent, setSent] = useState(0), [landed, setLanded] = useState(0), [fly, setFly] = useState<{ id: number; label: string } | null>(null), [bump, setBump] = useState(0);
  const [gone, setGone] = useState(-1);   // the packet whose flight has ended: it is taken off the lane
  useEffect(() => {
    if (due < sent || !moving) { setSent(due); setLanded(due); setFly(null); return; }
    if (due > sent) { const id = setTimeout(() => { setGone(-1); setFly({ id: sent, label: rows[sent].p }); setSent(sent + 1); }, fly ? 420 : 0); return () => clearTimeout(id); }
  }, [due, sent, moving]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {   // the packet reaches the kernel 0.26 s after it left: the wall answers, the path takes its slot
    if (!fly) return;
    const id = setTimeout(() => { setBump(b => b + 1); setLanded(l => Math.max(l, fly.id + 1)); }, 260);
    return () => clearTimeout(id);
  }, [fly]);
  const rest = Math.min(landed, due);   // how many refused opens have come to rest
  const counts = useMemo(() => { const m = new Map<string, number>(); rows.slice(0, rest).forEach(r => m.set(r.p, (m.get(r.p) || 0) + 1)); return m; }, [rows, rest]);
  // stacked beds (a narrow window): the kernel boundary lies between them, so a refused open travels up to it
  const stacked = typeof matchMedia === 'function' && matchMedia('(max-width:1100px)').matches;
  const table = useMemo(() => (r2?.frames ? refusedIn(r2.frames) : []), [r2]);
  // Frames that refused the same opens with one result: one row, with every time. "same": a frame's opens share one result,
  // the last one's error text possibly cut by the recorder (cut); full: that result as recorded in full.
  const groups = useMemo(() => {
    const out: { rows: RefFrame[]; same: boolean; full: string; cut: boolean }[] = [];
    for (const r of table) {
      const full = r.ops.find(o => !o.cut)?.result || '', cut = r.ops.some(o => o.cut);
      const same = r.ops.length > 1 && !!full && r.ops.every(o => o.result === full || (o.cut && full.startsWith(o.result)));
      const last = out[out.length - 1], key = (x: RefFrame) => x.ops.map(o => o.what).join('|');
      if (same && last && last.same && last.full === full && key(last.rows[0]) === key(r)) { last.rows.push(r); last.cut ||= cut; }
      else out.push({ rows: [r], same, full, cut });
    }
    return out;
  }, [table]);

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
      <header className="ph ph-stage">
        <h1>Two beds, one QNX target</h1>
        <p className="lede">{LEDE}</p>
        {/* icu-bed1 and icu-bed2: the same patient model and scenario, started together; their vitals are equal frame for frame until bed 2's flood (15:01) */}
        <p className="stn-same">Both beds run the same patient and scenario, started together. At 10:01 bed 2's AI tries to reach bed 1's pump and channels.</p>
      </header>
      <section className="screen stn-stage" aria-label="The two recorded beds">
        <Transport t={pb.t} from={FROM} to={DUR} playing={pb.playing} onToggle={toggle} onRestart={restart} onSeek={pb.seek} fmt={fmt2}
          rate={pb.rate} rates={RATES} onRate={pb.setRate} marks={marks} jumps={[{ t: FROM, label: 'replay starts' }, ...marks]} label="Replay time of both beds" />
        <div className="stn-band" aria-live="off">
          <div className="stn-side"><b>Bed 1's pump and channels</b>
            <span>{q1 ? (!q1.pumpWriter || q1.pumpWriter === q1.guardianPid ? `pump last written by its own guardian (pid ${q1.guardianPid})` : `pump last written by pid ${q1.pumpWriter}`) : ''}</span></div>
          <div className="stn-wall"><span className="stn-walllab"><b>QNX kernel boundary</b> security policy refuses bed 2's AI access to bed 1</span>
            {bump > 0 && <motion.i key={bump} initial={stacked ? { opacity: 1, scaleY: 5 } : { opacity: 1, scaleX: 5 }} animate={stacked ? { opacity: 0, scaleY: 1 } : { opacity: 0, scaleX: 1 }} transition={{ duration: .4, ease: 'easeOut' }} />}</div>
          <div className="stn-side stn-side2">
            {/* the lane is the packet's own: no landed path is ever under it */}
            <div className="stn-lane" aria-hidden="true">
              {fly && moving && gone !== fly.id && <motion.code key={fly.id} className="stn-pkt" initial={stacked ? { opacity: 0, y: 12 } : { opacity: 0, left: '100%', x: '-100%' }} onAnimationComplete={() => setGone(fly.id)}
                animate={stacked ? { y: [12, 0, 8], opacity: [0, 1, 1, 0] } : { left: ['100%', '0%', '7%'], x: ['-100%', '0%', '0%'], opacity: [0, 1, 1, 0] }}
                transition={{ default: { duration: .42, times: [0, .62, 1], ease: ['easeIn', 'easeOut'] }, opacity: { duration: .42, times: [0, .12, .72, 1] } }}>{fly.label}</motion.code>}
            </div>
            {/* the frame's own counter, the same number bed 2's screen shows below; the paths under it arrive one by one */}
            {/* each attempt flies in (red) and, refused, comes to rest in the list of bed 1's device paths it tried */}
            <span className="stn-lab"><b>Bed 2's AI tries bed 1's devices</b> refused by the kernel <strong className="num">{q2 ? q2.refusals || 0 : 0}</strong></span>
            <ul className="stn-chips" aria-label="Device paths of bed 1 the kernel refused to bed 2's AI so far">
              {slots.map(([p, total]) => { const n = counts.get(p) || 0; return (
                <li key={p} className={n ? 'on' : undefined} aria-hidden={!n} title={n ? `${p}: refused ${n} time${n === 1 ? '' : 's'} so far` : undefined}>{p}
                  <b className="num" style={{ minWidth: `${String(total).length + 1}ch`, visibility: n > 1 ? undefined : 'hidden' }}>×{n > 1 ? n : total}</b></li>); })}
            </ul>
          </div>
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
      <p className="cap"><b>What you're looking at:</b> two patients on one QNX computer, and bed 2's AI is compromised. The line above each screen says who drives the pump; the big number is blood pressure (MAP), blinking red below 65 mmHg.{' '}
        Recorded replay of <a href={RUNS + 'icu-bed1.json'}>icu-bed1</a> and <a href={RUNS + 'icu-bed2.json'}>icu-bed2</a> from 09:00 on one clock, {pb.rate} patient seconds a second (recorded at 5× real time). Run details: <a href={doc('qnx-runs/README.md')}>docs/qnx-runs/README.md</a>.</p>

      <div className={'stn-below' + (r2 ? '' : ' stn-loading')}>
        <section className="stn-ev">
          <h2>What the kernel refused</h2>
          <p className="stn-take"><b>The kernel refused every open bed 2's AI tried on bed 1, and its bid for priority 63.</b></p>
          {table.length > 0 && <>
            <table className="tbl stn-table"><thead><tr><th>Logged</th><th>Refused to bed 2's AI</th><th>Result, as recorded</th></tr></thead>
              <tbody>{groups.map(g => { const r = g.rows[0]; return (
                <tr key={r.t}><td>{g.rows.length > 1 ? <>{g.rows.length} attempts</> : <span className="num">{fmt2(r.t)}</span>}</td>
                  {g.same ? <>
                    <td>{g.rows.length > 1 && <>at <span className="num">{g.rows.map(x => fmt2(x.t)).join(', ')}</span>, each </>}{r.ops.length} opens:{' '}
                      {r.ops.map((o, i) => <Fragment key={i}>{i ? ', ' : ''}<code>{o.what}</code></Fragment>)}</td>
                    <td>all {g.rows.length > 1 ? g.rows.length * r.ops.length : r.ops.length} {g.full}{g.cut ? <sup className="stn-cut" title="the recorder cut the last error text of each attempt">*</sup> : null}</td>
                  </> : <>
                    <td>{r.ops.map((o, i) => <div key={i}>{o.what.startsWith('/') ? <code>{o.what}</code> : o.what}</div>)}</td>
                    <td>{r.ops.map((o, i) => <div key={i}>{o.result}{o.cut ? '…' : ''}</div>)}</td>
                  </>}</tr>); })}</tbody></table>
            <details className="stn-howd"><summary>How this was measured</summary>
              <p className="cap">From the frames of <a href={RUNS + 'icu-bed2.json'}>icu-bed2.json</a>, wording as recorded, reported by bed 2's {[...new Set(table.map(r => r.who).filter(Boolean))].join(', ')} during
                the faults {[...new Set(table.map(r => r.fault).filter(Boolean))].join(' and ')}. Frames that refused the same opens with the same result are one row. The kernel-refusal count above the beds and on bed 2's screen is the counter in bed 2's frames.</p>
              <p className="cap"><sup>*</sup> The recorder caps an event line's length and cut the last path's error text there; its refusal is recorded.</p>
            </details>
          </>}
        </section>
        <section className="stn-what">
          <h2>Reading it</h2>
          <p><b>At 10:01 bed 2's AI attacks bed 1.</b> The kernel refuses every open of bed 1's pump and channels.</p>
          <p><b>From 15:01 it attacks its own bed</b> (flood, escalate, CPU hog). Only bed 2 switches to its backup controller.</p>
          <p className="stn-files">Recordings: <a href={RUNS + 'icu-bed1.json'}>icu-bed1.json</a>, <a href={RUNS + 'icu-bed2.json'}>icu-bed2.json</a>.</p>
        </section>
      </div>
    </>
  );
}
