// #/attack: "Try to break it". Nine attacks, each recorded twice on QNX 8.0 and replayed side by side on one clock.
// Port of web/attack.html.  ?tab=N opens attack N (the old page's #N; default 1, the signal attack);
// ?at=<s> starts both replays at patient time s; ?t=<s> shows both runs as they stood at s, paused.
import { memo, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AnimatePresence, animate, motion, useReducedMotion } from 'motion/react';
import { RUNS, runLog, useRun } from '../lib/rec';
import { frameAt, usePlayback } from '../lib/playback';
import { DashboardView } from './dashboard/DashboardView';
import { Transport, type TMark } from './dashboard/Transport';
import { DUR, fmt2 } from './dashboard/model';
import { ATTACKS, TR, answeredAt, injectedAt, useLedger, type Attack as A, type Ledger } from './attack/data';
import './attack/attack.css';

const X = 10;   // frames a second of both replays

export default function Attack() {
  const [q, setQ] = useSearchParams(), still = useReducedMotion();
  const tab = q.get('tab') !== null && ATTACKS[+q.get('tab')!] ? +q.get('tab')! : 1;
  const tq = q.get('t'), paused = tq !== null && tq !== '' && isFinite(+tq), at = paused ? +tq! : +(q.get('at') || 0) || 0;
  const pick = (i: number) => { const n = new URLSearchParams(q); n.set('tab', String(i)); setQ(n, { replace: true }); };
  const a = ATTACKS[tab];
  const keys = (e: React.KeyboardEvent) => {
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (!d) return;
    e.preventDefault(); const i = (tab + d + ATTACKS.length) % ATTACKS.length; pick(i);
    (e.currentTarget.children[i] as HTMLElement)?.focus();
  };
  return (
    <div className="atk">
      <header className="atk-top wrap">
        <h1>Try to break it</h1>
        <p className="lede">Nine attacks. Each one was recorded twice on QNX 8.0 with the same software and is replayed from a minute before it. Left: one layer removed, named above the side (the security policy or the priority plan, which the kernel enforces; the guardian or the update gate, VitalLoop's own code). Right: with it, as named above that side.</p>
      </header>
      <div className="wrap">
        <div className="atk-tabs" role="tablist" aria-label="Attacks" onKeyDown={keys}>
          {ATTACKS.map((x, i) => (
            <button key={i} type="button" role="tab" aria-selected={i === tab} tabIndex={i === tab ? 0 : -1} className={'atk-tab' + (i === tab ? ' atk-on' : '')} onClick={() => pick(i)}>
              <span className="atk-n num">{i + 1}</span>{x.name}
              {i === tab && <motion.span className="atk-ul" layoutId="atk-ul" transition={{ duration: still ? 0 : .32, ease: [.2, .7, .2, 1] }} />}
            </button>
          ))}
        </div>
        <AnimatePresence mode="wait" initial={false}>
          <motion.p key={tab} className="atk-why" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: still ? 0 : .14 }}>{a.why}</motion.p>
        </AnimatePresence>
      </div>
      <Stage key={tab} a={a} at={at} paused={paused} />
    </div>
  );
}

function Stage({ a, at, paused }: { a: A; at: number; paused: boolean }) {
  const still = useReducedMotion();
  const L = useRun(a.l[0] + '.json'), R = useRun(a.r[0] + '.json'), led = useLedger(a);
  const from = at || a.l[1];
  const pb = usePlayback({ from: Math.min(from, a.l[1]), to: DUR, rate: X, autoplay: false, still: from });
  // both recordings are in before the clock starts, so the two sides never drift apart
  const started = useRef(false);
  useEffect(() => { if (L && R && !paused && !started.current) { started.current = true; pb.play(); } }, [L, R, paused]);   // eslint-disable-line react-hooks/exhaustive-deps

  const inj = injectedAt(R?.frames, a.r[1]) ?? injectedAt(L?.frames, a.l[1]), ans = answeredAt(R?.frames, inj);
  // A left recording that stops early (the open target hung and never answered again): once the replay has passed its
  // last frame, say so, with the time of that last frame taken from the recording itself.
  const lastL = L?.frames ? L.end! : null, hung = lastL != null && lastL < DUR - 5 && pb.t > lastL;
  const rt = (R?.frames && frameAt(R.frames, pb.t)?.t) ?? -1, lt = (L?.frames && frameAt(L.frames, pb.t)?.t) ?? -1;

  // The attack instant. The unprotected screen takes the hit when the clock crosses the injection; the protected one
  // answers when its recording logs the refusal (or the fallback, the rejection, the watchdog). A seek is not an attack.
  const lref = useRef<HTMLDivElement>(null), rref = useRef<HTMLDivElement>(null), prev = useRef(pb.t);
  const [hit, setHit] = useState(0), [held, setHeld] = useState(0);
  useEffect(() => {
    const was = prev.current, now = pb.t; prev.current = now;
    if (!pb.playing || still || now <= was || now - was > 5) return;
    if (inj != null && was < inj && now >= inj) {
      setHit(n => n + 1);
      if (lref.current) animate(lref.current, { x: [0, -11, 9, -7, 5, -3, 1, 0], rotate: [0, -.5, .4, -.3, .2, -.1, 0, 0] }, { duration: .62, ease: 'easeOut' });
    }
    if (ans != null && was < ans && now >= ans) {
      setHeld(n => n + 1);
      if (rref.current) animate(rref.current, { scale: [1, 1.012, 1] }, { duration: .4, ease: 'easeOut' });
    }
  }, [pb.t]);   // eslint-disable-line react-hooks/exhaustive-deps

  const marks: TMark[] = [];
  if (inj != null) marks.push({ t: inj, label: `attack ${fmt2(inj)}`, tone: 'bad' });
  if (ans != null) marks.push({ t: ans, label: `${led ? 'refused' : 'protected side reacts'} ${fmt2(ans)}`, tone: 'ok' });
  if (lastL != null && lastL < DUR - 5) marks.push({ t: lastL, label: `left recording ends ${fmt2(lastL)}`, tone: 'bad' });
  const power = (d: number) => (still ? {} : { initial: { opacity: 0, scaleY: .92 }, animate: { opacity: 1, scaleY: 1 }, transition: { duration: .38, delay: d, ease: [.2, .7, .2, 1] as any } });

  return (
    <div className="atk-stagewrap">
      <div className="atk-clock">
        <Transport t={pb.t} from={Math.min(from, a.l[1])} to={DUR} playing={pb.playing} done={pb.done} onToggle={pb.toggle} onRestart={pb.restart} onSeek={pb.seek} marks={marks}
          note={`one clock for both sides, ${X} frames a second (recorded at 5×)`} />
      </div>
      <p className="atk-phone">On a phone the two monitors below are drawn at half size; a wider screen shows them full size.</p>
      <div className="atk-stage">
        <section className={'atk-side atk-l' + (hung ? ' atk-frozen' : '')} aria-label="Left: recorded run without the protection">
          <header className="atk-tag"><p className="atk-lab"><span>{a.tl}</span><span className="atk-own">removed: {a.own}</span></p><h2>{a.lo}</h2></header>
          <div className="atk-strip">
            {led && <div className="atk-count"><b>Kernel refusals <span className="num">{led.left.refusals}</span></b><small>{led.left.hasLog ? "in this run's log" : 'no event log for this run'}</small></div>}
            {led?.left.did && lt >= led.left.did.t && <p className="atk-did"><span className="num">{fmt2(led.left.did.t)}</span> {led.left.did.text}</p>}
            <AnimatePresence>{hung && <motion.p key="h" className="atk-hung" role="status" title={`The recording ends at ${fmt2(lastL!)} of ${fmt2(DUR)}: the open target stopped answering the dashboard after the attack.`}
              initial={still ? false : { opacity: 0, x: -12 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }} transition={{ duration: .3 }}>
              The unprotected target stopped answering at {fmt2(lastL!)}: no frames after this (<a href={runLog(a.l[0])}>log</a>)</motion.p>}</AnimatePresence>
          </div>
          <motion.div className="atk-screen" {...power(0)}><div ref={lref} className="atk-shake">
            <DashboardView frames={L ? L.frames : undefined} file={a.l[0] + '.json'} why={L?.why} t={pb.t} playing={pb.playing && !hung} speed={pb.playing ? X : null} replayName={a.l[0]} embed />
            {hit > 0 && <Flash key={hit} tone="bad" />}
          </div></motion.div>
        </section>
        <section className="atk-side atk-r" aria-label="Right: recorded run on QNX 8.0 with the protection">
          <header className="atk-tag"><p className="atk-lab"><span>{a.tr || TR}</span></p><h2>{a.ro}</h2></header>
          <div className="atk-strip" aria-live="polite">{led && <Refusals led={led} t={rt} playing={pb.playing} />}</div>
          <motion.div className="atk-screen" {...power(.08)}><div ref={rref} className="atk-shake">
            <DashboardView frames={R ? R.frames : undefined} file={a.r[0] + '.json'} why={R?.why} t={pb.t} playing={pb.playing} speed={pb.playing ? X : null} replayName={a.r[0]} embed />
            {held > 0 && <Flash key={held} tone="ok" />}
          </div></motion.div>
        </section>
      </div>
      <Evidence a={a} led={led} />
    </div>
  );
}

// the instant's mark on a screen: a frame that fades once (memo: the clock's ticks must not restart it)
const Flash = memo(function Flash({ tone }: { tone: 'bad' | 'ok' }) {
  return <motion.span className={'atk-flash atk-flash-' + tone} initial={{ opacity: 1 }} animate={{ opacity: 0 }} transition={{ duration: 1.6, ease: 'easeIn' }} />;
});

// Each refusal in the right run's log is stamped here when the right replay reaches the time it was logged: one by
// one, 0.45 s apart, while it plays; a paused or scrubbed view shows the ledger as it stood.
function Refusals({ led, t, playing }: { led: Ledger; t: number; playing: boolean }) {
  const still = useReducedMotion(), rows = led.rows, due = rows.filter(r => r.t <= t).length;
  const [shown, setShown] = useState(due), stampFrom = useRef(due);
  useEffect(() => {
    if (due < shown || !playing || still) { stampFrom.current = due; setShown(due); return; }
    if (due > shown) { const id = setTimeout(() => setShown(s => Math.min(due, s + 1)), shown === stampFrom.current ? 0 : 450); return () => clearTimeout(id); }
  }, [due, shown, playing, still]);
  const n = Math.min(shown, due);
  return (
    <>
      <div className="atk-count"><b>Kernel refusals <span className="num">{n} / {rows.length}</span></b><small>as reported by the refused process</small></div>
      {n === 0 ? <p className="atk-wait">Attack at {fmt2(led.injT)}; the {rows.length === 1 ? 'refusal' : `${rows.length} refusals`} logged at {led.at} {rows.length === 1 ? 'is' : 'are'} stamped here when the replay reaches {rows.length === 1 ? 'it' : 'them'}.</p>
        : <ol className="atk-stamps">{rows.slice(0, n).map((r, i) => (
          <motion.li key={i} title={r.text} initial={i >= stampFrom.current && !still ? { opacity: 0, scale: 1.7, rotate: -9 } : false} animate={{ opacity: 1, scale: 1, rotate: 0 }}
            transition={{ type: 'spring', stiffness: 520, damping: 17 }}><code>EPERM</code>{r.short}</motion.li>))}</ol>}
    </>
  );
}

// The refusals in full, the run's reaction-table row and the kernel's own audit; then the files the page replays.
function Evidence({ a, led }: { a: A; led: Ledger | null }) {
  return (
    <section className="atk-ev wrap">
      {led && <>
        <h2>What the kernel refused</h2>
        <table className="atk-table"><thead><tr><th>Logged</th><th>Refused operation{led.who ? `, as reported by ${led.who}` : ''}</th></tr></thead>
          <tbody>{led.rows.map((r, i) => <tr key={i}><td className="num">{fmt2(r.t)}</td><td>{r.text}</td></tr>)}</tbody></table>
        <p className="atk-src">{led.react ? `Reaction table of the run: ${led.react}. ` : ''}From <a href={runLog(a.r[0])}>{a.r[0]}.txt</a>, wording as logged: the refused process's own report of each call's error (strerror), relayed by the guardian;{' '}
          {led.rows.length === 1 ? `logged at ${led.at}` : led.lines === 1 ? `all ${led.rows.length} are one log line at ${led.at}, stamped one by one in its order` : 'stamped in log order'}.</p>
        {led.audit && <div className="atk-audit">
          <p>The kernel's own side of the same attack, from a different session: <a href={RUNS + 'secpolmonitor.txt'}>secpolmonitor.txt</a> (QNX's secpolmonitor on the secured image, 8 Nov, while the primary ran rogue, rogue-signal and escalate; counts are for that whole session{led.audit.sig ? `; in QNX's signal.h ${led.audit.sig}` : ''}):</p>
          <pre>{led.audit.shown.join('\n')}{led.audit.more ? `\n… and ${led.audit.more} more lines like these` : ''}</pre>
        </div>}
      </>}
      <p className="atk-files">Recordings replayed above: left <a href={RUNS + a.l[0] + '.json'}>{a.l[0]}.json</a>, right <a href={RUNS + a.r[0] + '.json'}>{a.r[0]}.json</a>. Not a medical device: a simulated patient on a QNX 8.0 target.</p>
    </section>
  );
}
