// #/attack: "Try to break it". Nine attacks, each recorded twice on QNX 8.0 and replayed side by side on one clock.
// Port of web/attack.html.  ?tab=N opens attack N (the old page's #N; default 1, the signal attack);
// ?at=<s> starts both replays at patient time s; ?t=<s> shows both runs as they stood at s, paused.
// One dark stage stays mounted: the tabs, the transport and both screen shells; a tab switch crossfades what is inside.
import { memo, useEffect, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AnimatePresence, animate, motion, useReducedMotion } from 'motion/react';
import { RUNS, runLog, useRun, type Rec } from '../lib/rec';
import { frameAt, usePlayback } from '../lib/playback';
import Transport, { type Mark } from '../ui/Transport';
import { DashboardView, statesOf } from './dashboard/DashboardView';
import { DUR, fmt2 } from './dashboard/model';
import { ATTACKS, answeredAt, injectedAt, reactions, useLedger, withIt, without, type Attack as A, type Ledger } from './attack/data';
import './attack/attack.css';

const X = 10, RATES = [10, 20, 4];   // patient seconds a second of both replays
type View = { tab: number; a: A; L: Rec; R: Rec; led: Ledger | null; err?: string };

// Nine texts in one grid cell, one visible: the cell keeps the tallest one's box, so a tab switch moves nothing.
function Stack({ on, className, render }: { on: number; className: string; render: (a: A, i: number) => ReactNode }) {
  return <div className={'atk-stack ' + className}>{ATTACKS.map((x, i) => <div key={i} className={'atk-st' + (i === on ? ' atk-st-on' : '')} aria-hidden={i !== on}>{render(x, i)}</div>)}</div>;
}
// Keyed content crossfading (.2 s) in one cell of a box that stays. Only the wrapper's own first fade is left out:
// AnimatePresence initial={false} would also switch off `initial` for everything mounted later inside the first
// child (the stamps), so it is not used here.
function Swap({ k, className, children }: { k: string | number; className: string; children: ReactNode }) {
  const reduced = useReducedMotion(), first = useRef(true);
  useEffect(() => { first.current = false; }, []);
  return (
    <div className={'atk-swap ' + className}><AnimatePresence>
      <motion.div key={k} className="atk-swap-in" initial={first.current ? false : { opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: reduced ? 0 : .2 }}>{children}</motion.div>
    </AnimatePresence></div>
  );
}

export default function Attack() {
  const [q, setQ] = useSearchParams(), reduced = !!useReducedMotion();
  const tab = q.get('tab') !== null && ATTACKS[+q.get('tab')!] ? +q.get('tab')! : 1;
  const tq = q.get('t'), paused = tq !== null && tq !== '' && isFinite(+tq), at = paused ? +tq! : +(q.get('at') || 0) || 0;
  const pick = (i: number) => { const n = new URLSearchParams(q); n.set('tab', String(i)); setQ(n, { replace: true }); };
  const a = ATTACKS[tab];
  const tabs = useRef<HTMLDivElement>(null), [side, setSide] = useState<'l' | 'r'>('l');
  const keys = (e: React.KeyboardEvent) => {
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (!d) return;
    e.preventDefault(); const i = (tab + d + ATTACKS.length) % ATTACKS.length; pick(i);
    (e.currentTarget.children[i] as HTMLElement)?.focus();
  };

  // Reduced motion: both runs open paused on their final frame; pressing Play is consent to movement.
  const [consent, setConsent] = useState(false), quiet = reduced && !consent;
  const opens = (x: A) => (paused ? at : quiet ? DUR : at || x.l[1]);
  const pb = usePlayback({ from: 0, to: DUR, rate: X, autoplay: false, still: opens(a) });

  // The selected attack's two recordings and its log. What is shown changes only when all three are in, so a tab
  // switch is one crossfade from one complete pair to the next, and the two sides never drift apart.
  const L = useRun(a.l[0] + '.json'), R = useRun(a.r[0] + '.json'), lg = useLedger(a);
  const [view, setView] = useState<View | null>(null), shownTab = useRef(-1);
  useEffect(() => {
    if (!L || !R || !lg.ready || L.file !== a.l[0] + '.json' || R.file !== a.r[0] + '.json') return;
    setView({ tab, a, L, R, led: lg.led, err: lg.err });
    if (shownTab.current === tab) return;   // the same attack (its audit lines arrived): the clock stays
    const first = shownTab.current < 0; shownTab.current = tab;
    if (!first) { pb.seek(opens(a)); tabs.current?.children[tab]?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
    if (!paused && !quiet) pb.play();
  }, [tab, L, R, lg.ready, lg.led]);   // eslint-disable-line react-hooks/exhaustive-deps

  const vt = view ? view.tab : tab, va = view ? view.a : a, led = view ? view.led : null, lerr = view?.err;
  const Lf = view ? view.L.frames : undefined, Rf = view ? view.R.frames : undefined;
  const start = Math.min(at || va.l[1], va.l[1]);
  const inj = injectedAt(Rf, va.r[1]) ?? injectedAt(Lf, va.l[1]), ans = answeredAt(Rf, inj);
  // A left recording that stops early (the open target hung and never answered again): once the replay has passed its
  // last frame, say so, with the time of that last frame taken from the recording itself.
  const lastL = Lf ? view!.L.end! : null, hung = lastL != null && lastL < DUR - 5 && pb.t > lastL;
  const lf = Lf ? frameAt(Lf, pb.t) : undefined, rf = Rf ? frameAt(Rf, pb.t) : undefined, rt = rf?.t ?? -1, lt = lf?.t ?? -1;
  // the abnormal states the embedded dashboards would show in their own header row (hidden here), in each column's strip
  const lst = statesOf(lf), rst = statesOf(rf);

  // The attack instant. The unprotected screen takes the hit when the clock crosses the injection; the protected one
  // answers when its recording logs the refusal (or the fallback, the rejection, the watchdog). A seek is not an attack.
  const lref = useRef<HTMLDivElement>(null), rref = useRef<HTMLDivElement>(null), prev = useRef(pb.t);
  const [hit, setHit] = useState(0), [held, setHeld] = useState(0);
  useEffect(() => {
    const was = prev.current, now = pb.t; prev.current = now;
    if (!pb.playing || quiet || now <= was || now - was > 5) return;
    if (inj != null && was < inj && now >= inj) {
      setHit(n => n + 1);
      if (lref.current) animate(lref.current, { x: [0, -11, 9, -7, 5, -3, 1, 0] }, { duration: .62, ease: 'easeOut' });
    }
    if (ans != null && was < ans && now >= ans) {
      setHeld(n => n + 1);
      if (rref.current) animate(rref.current, { scale: [1, 1.012, 1] }, { duration: .4, ease: 'easeOut' });
    }
  }, [pb.t]);   // eslint-disable-line react-hooks/exhaustive-deps

  // ?to=refused (the home page's "See the 4 refusals"): once the pair and its ledger are in, the refusals table is brought into view, once
  const toRef = useRef(q.get('to') === 'refused');
  useEffect(() => {
    if (!toRef.current || !view || view.tab !== tab) return;
    // the ledger's audit lines can arrive a moment later and set the view again: only a scroll that happened counts
    const id = setTimeout(() => { toRef.current = false; document.getElementById('refused')?.scrollIntoView({ block: 'start', behavior: reduced ? 'auto' : 'smooth' }); }, 250);
    return () => clearTimeout(id);
  }, [view]);   // eslint-disable-line react-hooks/exhaustive-deps

  const marks: Mark[] = [];
  if (inj != null) marks.push({ t: inj, label: 'attack', tone: 'bad' });
  if (ans != null) marks.push({ t: ans, label: led ? 'refused' : 'protected side reacts', tone: 'ok' });
  if (lastL != null && lastL < DUR - 5) marks.push({ t: lastL, label: 'left recording ends', tone: 'bad' });
  const restart = () => { if (reduced) setConsent(true); pb.seek(start); pb.play(); };
  const toggle = () => { if (!pb.playing && pb.t >= DUR) return restart(); if (reduced) setConsent(true); pb.toggle(); };
  const power = (d: number) => (reduced ? {} : { initial: { opacity: 0, scaleY: .92 }, animate: { opacity: 1, scaleY: 1 }, transition: { duration: .38, delay: d, ease: [.2, .7, .2, 1] as any } });
  const moving = pb.playing && !quiet;
  const stamps = useStamps(led, rt, moving);

  return (
    <div className="atk">
      <div className="wrap wide">
        <header className="ph ph-stage">
          <h1>Try to break it</h1>
          <p className="lede">Nine attacks, each recorded twice on QNX 8.0: once with one protection layer removed, once with it.</p>
        </header>
        <div className="atk-ctl"><div className="seg atk-tabs" role="tablist" aria-label="Attacks" onKeyDown={keys} ref={tabs}>
          {ATTACKS.map((x, i) => (
            <button key={i} type="button" role="tab" aria-selected={i === tab} tabIndex={i === tab ? 0 : -1} title={x.name} onClick={() => pick(i)}>
              <span className="atk-n">{i + 1}</span>{x.tab}
            </button>
          ))}
        </div></div>
        {/* what the selected attack tries and what stops it: one line per tab, the tallest one's box */}
        <Stack on={tab} className="atk-plot" render={x => <p><b>Attack:</b> {x.tries}. <b>Stopped by:</b> {x.stop}.</p>} />

        <section className="screen atk-stage" aria-label="The two recorded runs of the selected attack">
          <div className={view ? undefined : 'atk-off'} inert={!view}><Transport t={pb.t} from={start} to={DUR} playing={pb.playing} onToggle={toggle} onSeek={pb.seek} fmt={fmt2}
            rate={pb.rate} rates={RATES} onRate={pb.setRate} marks={marks} jumps={[{ t: start, label: 'replay starts' }, ...marks]} label="Replay time of both runs" /></div>
          {/* a phone shows one run at a time, full width; the clock is one for both */}
          <div className="atk-sides" role="group" aria-label="Which run to show">
            <button type="button" className={'atk-sbtn atk-sl' + (side === 'l' ? ' on' : '')} aria-pressed={side === 'l'} onClick={() => setSide('l')}>{va.pill} off</button>
            <button type="button" className={'atk-sbtn atk-sr' + (side === 'r' ? ' on' : '')} aria-pressed={side === 'r'} onClick={() => setSide('r')}>{va.pill} on</button>
          </div>
          <div className={'atk-cols atk-show-' + side}>
            <div className={'atk-col atk-l' + (hung ? ' atk-frozen' : '')} role="group" aria-label="Left: recorded run without the protection">
              <header className="atk-tag">
                <Stack on={vt} className="atk-who" render={x => <><span>{without(x)}</span> <a href={RUNS + x.l[0] + '.json'}>{x.l[0]}.json</a></>} />
                <div className="atk-top"><span className="atk-olab">Recorded outcome:</span></div>
                <Stack on={vt} className="atk-out" render={x => x.lo} />
                <Swap k={vt} className="atk-strip">
                  <p className="atk-rm">Removed: {va.rm}.{led && <> Kernel refusals <b className="num">{led.left.refusals}</b> {led.left.hasLog ? "in this run's log" : '(no event log for this run)'}.</>}
                    {lst.length > 0 && <> <span className="atk-state">{lst.join('. ')}.</span></>}</p>
                  {/* what the attack did here keeps its lines from the start, so the screens do not move when it appears */}
                  {led?.left.did && <p className="atk-did" style={lt >= led.left.did.t ? undefined : { visibility: 'hidden' }} aria-hidden={lt < led.left.did.t}><span className="num">{fmt2(led.left.did.t)}</span> {led.left.did.text}</p>}
                  {hung && <p className="atk-hung" role="status" title={`The recording ends at ${fmt2(lastL!)} of ${fmt2(DUR)}: the open target stopped answering the dashboard after the attack.`}>
                    The unprotected target stopped answering at {fmt2(lastL!)}: no frames after this (<a href={runLog(va.l[0])}>log</a>)</p>}
                </Swap>
              </header>
              <motion.div className="atk-shell" {...power(0)}><div ref={lref} className="atk-shake">
                <Swap k={vt} className="atk-dash">
                  <DashboardView frames={view ? view.L.frames : undefined} file={va.l[0] + '.json'} why={view?.L.why} t={pb.t} playing={moving && !hung} speed={pb.playing ? pb.rate : null} replayName={va.l[0]} embed noBanner lean />
                </Swap>
                {hit > 0 && <Flash key={hit} tone="bad" />}
              </div></motion.div>
            </div>
            <div className="atk-col atk-r" role="group" aria-label="Right: recorded run on QNX 8.0 with the protection">
              <header className="atk-tag">
                <Stack on={vt} className="atk-who" render={x => <><span>{withIt(x)}</span> <a href={RUNS + x.r[0] + '.json'}>{x.r[0]}.json</a></>} />
                <div className="atk-top">
                  <span className="atk-olab">Recorded outcome:</span>
                  {/* the slot is kept for a pair without a ledger, so every tab has the same lines */}
                  <p className="atk-count" style={led ? undefined : { visibility: 'hidden' }} aria-hidden={!led}>Kernel refusals <b className="num">{stamps.n} / {led ? led.rows.length : 0}</b></p>
                </div>
                <Stack on={vt} className="atk-out" render={x => x.ro} />
                <Swap k={vt} className="atk-strip">
                  <div aria-live="polite" className="atk-live">
                    {led ? <Stamps led={led} n={stamps.n} from={stamps.from} playing={moving} />
                      : lerr ? <p className="atk-wait" role="alert">Could not load the run's event log ({lerr}): its kernel refusals are not shown.</p>
                      : inj != null && ans != null ? <p className="atk-wait">Attack at {fmt2(inj)}; the protected side's first recorded reaction is at {fmt2(ans)}. No kernel refusal is logged for this pair.</p> : null}
                    {rst.length > 0 && <p className="atk-state">{rst.join('. ')}</p>}
                  </div>
                </Swap>
              </header>
              <motion.div className="atk-shell" {...power(.08)}><div ref={rref} className="atk-shake">
                <Swap k={vt} className="atk-dash">
                  <DashboardView frames={view ? view.R.frames : undefined} file={va.r[0] + '.json'} why={view?.R.why} t={pb.t} playing={moving} speed={pb.playing ? pb.rate : null} replayName={va.r[0]} embed noBanner lean />
                </Swap>
                {held > 0 && <Flash key={held} tone="ok" />}
              </div></motion.div>
            </div>
          </div>
        </section>
        <p className="cap"><b>What you're looking at:</b> the same simulated bleeding patient under the same attack, left with one protection removed, right with it. The big number on each screen is
          blood pressure (MAP): it blinks red below 65 mmHg, dangerously low, and the outcome % is the share of time it spent there. Kernel refusals (EPERM) are the attack being blocked.{' '}
          One clock for both sides, {pb.rate} patient seconds a second (the runs were recorded at 5× real time); left and right are two separate recordings of the same software.</p>

        <div className={'atk-below' + (view ? '' : ' atk-loading')}>
          <section className="atk-ev" id="refused">
            <Swap k={vt} className="atk-evswap"><Evidence a={va} led={led} rows={led ? [] : reactions(Rf, inj)} t={pb.t} /></Swap>
          </section>
          <section className="atk-what">
            <Stack on={vt} className="atk-why" render={(x, i) => <><h2>{i + 1}. {x.name}</h2><p>{x.why}</p></>} />
            <p className="atk-files">Recordings replayed above: left <a href={RUNS + va.l[0] + '.json'}>{va.l[0]}.json</a>, right <a href={RUNS + va.r[0] + '.json'}>{va.r[0]}.json</a>. A simulated patient on a QNX 8.0 target.</p>
          </section>
        </div>
      </div>
    </div>
  );
}

// the instant's mark on a screen: a ring that fades once (memo: the clock's ticks must not restart it)
const Flash = memo(function Flash({ tone }: { tone: 'bad' | 'ok' }) {
  return <motion.span className={'atk-flash atk-flash-' + tone} initial={{ opacity: 1 }} animate={{ opacity: 0 }} transition={{ duration: .7, ease: 'easeIn' }} />;
});

// Each refusal in the right run's log is stamped when the right replay reaches the time it was logged: one by one,
// 0.45 s apart, while it plays; a paused or scrubbed view shows the ledger as it stood. n: how many are stamped so far
// (the count on the column's title line); from: the first one that arrived while playing (those before it are at rest).
const NONE: Ledger['rows'] = [];
function useStamps(led: Ledger | null, t: number, playing: boolean) {
  const rows = led ? led.rows : NONE, due = rows.filter(r => r.t <= t).length;
  const [shown, setShown] = useState(due), stampFrom = useRef(due);
  useEffect(() => {
    if (due < shown || !playing) { stampFrom.current = due; setShown(due); return; }
    if (due > shown) { const id = setTimeout(() => setShown(s => Math.min(due, s + 1)), shown === stampFrom.current ? 0 : 450); return () => clearTimeout(id); }
  }, [due, shown, playing]);
  return { n: Math.min(shown, due), from: stampFrom.current };
}
function Stamps({ led, n, from, playing }: { led: Ledger; n: number; from: number; playing: boolean }) {
  if (!n) return null;
  return (
    <ol className="atk-stamps">{led.rows.slice(0, n).map((r, i) => (
      <motion.li key={i} title={r.text} initial={i >= from && playing ? { opacity: 0, scale: 1.7, rotate: -9 } : false} animate={{ opacity: 1, scale: 1, rotate: 0 }}
        transition={{ type: 'spring', stiffness: 520, damping: 22, opacity: { duration: .12 } }}><code>EPERM</code>{r.short}</motion.li>))}</ol>
  );
}

// The refusals in full, the run's reaction-table row and the kernel's own audit. Where the right run logs no kernel
// refusal (the layer is the priority plan or VitalLoop's own code), what its frames logged from the attack on.
// t: the replay's clock. A row shows once the replay has reached the time it was logged (all of them at the end, and in reduced
// motion, which opens on the end); the rows still to come keep their place, so the table does not grow under the reader.
function Evidence({ a, led, rows, t }: { a: A; led: Ledger | null; rows: { t: number; text: string }[]; t: number }) {
  const tr = (r: { t: number; text: string }, i: number) => { const due = r.t > t + 1e-6;
    return <tr key={i} className={due ? 'atk-due' : undefined} aria-hidden={due || undefined}><td><span className="num">{fmt2(r.t)}</span></td><td>{r.text}</td></tr>; };
  if (!led) return rows.length ? (
    <>
      <h2>What the protected run logged</h2>
      <table className="tbl atk-table"><thead><tr><th>Logged</th><th>Event, as recorded</th></tr></thead>
        <tbody>{rows.map(tr)}</tbody></table>
      <p className="cap">From the frames of <a href={RUNS + a.r[0] + '.json'}>{a.r[0]}.json</a>, wording as recorded: its events in the 30 s from the attack on. No kernel refusal is logged for this pair.</p>
    </>
  ) : null;
  const seen = led.rows.filter(r => r.t <= t + 1e-6).length;
  return (
    <>
      <h2>What the kernel refused</h2>
      <p className="atk-take" aria-live="polite"><b>{seen === led.rows.length ? `The kernel refused ${led.rows.length === 1 ? 'the operation' : `all ${led.rows.length} operations`} with EPERM ("Operation not permitted").`
        : seen ? `${seen} of ${led.rows.length} refused so far (EPERM, "Operation not permitted").`
        : `No refusal yet: the ${led.rows.length === 1 ? 'refusal is' : `${led.rows.length} refusals are`} logged at ${led.at} and appear here as the replay reaches ${led.rows.length === 1 ? 'it' : 'them'}.`}</b></p>
      <table className="tbl atk-table"><thead><tr><th>Logged</th><th>Refused operation{led.who ? `, as reported by ${led.who}` : ''}</th></tr></thead>
        <tbody>{led.rows.map(tr)}</tbody></table>
      <details className="atk-howd"><summary>How this was measured</summary>
        <p className="cap">Attack at {fmt2(led.injT)}; the {led.rows.length === 1 ? 'refusal' : `${led.rows.length} refusals`} logged at {led.at} {led.rows.length === 1 ? 'is' : 'are'} stamped on the right screen's panel when the replay reaches {led.rows.length === 1 ? 'it' : 'them'}.{' '}
          {led.react ? `Reaction table of the run: ${led.react}. ` : ''}From <a href={runLog(a.r[0])}>{a.r[0]}.txt</a>, wording as logged: the refused process's own report of each call's error (strerror), relayed by the guardian;{' '}
          {led.rows.length === 1 ? `logged at ${led.at}` : led.lines === 1 ? `all ${led.rows.length} are one log line at ${led.at}, stamped one by one in its order` : 'stamped in log order'}.</p>
        {led.audit && <div className="atk-audit">
          <p className="cap">The kernel's own side of the same attack, from a different session: <a href={RUNS + 'secpolmonitor.txt'}>secpolmonitor.txt</a> (QNX's secpolmonitor on the secured image, 8 Nov, while the primary ran rogue, rogue-signal and escalate; counts are for that whole session{led.audit.sig ? `; in QNX's signal.h ${led.audit.sig}` : ''}):</p>
          <pre>{led.audit.shown.join('\n')}{led.audit.more ? `\n… and ${led.audit.more} more lines like these` : ''}</pre>
        </div>}
      </details>
    </>
  );
}
