// The operating room as a wall display, replayed from a recorded QNX run: docs/qnx-runs/or-full.json (or ?run=<name> for
// another OR recording; ?t=<s> opens paused at that second; without ?t it plays from a few seconds before the run's first
// reaction to a fault). Port of web/theatre.html + web/theatre.js: the model is in or/model.ts, the canvases in or/draw.ts.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AnimatePresence, animate, motion, useReducedMotion } from 'motion/react';
import { END, REPO, RUNS, doc, mmss, runLog, useRun } from '../lib/rec';
import { CHIP, DEFAULT, FAULT, HIT, LEAD, WHO, actAt, alarmsAt, build, drvOf, fin, frameAt, fx, hitsOf, pretty, short, teamAt, verdict, type Flag, type Model } from './or/model';
import { STRIPS, drawArm, drawStrip, palette, type Pal } from './or/draw';
import Timeline, { type TimelineApi } from './or/Timeline';
import Transport from '../ui/Transport';
import './or/or.css';

// the operating-room recordings and what each one is (the Runs page's words)
const OR_RUNS: [string, string][] = [
  ['or-full', 'Four AIs on one patient: arm-deep (taken off 3 times, locked out), rogue from the arm, anesthesia, ventilator and fluid AIs (refused), anes-nan, crash, arm-hog, guardian crash (restarted); low blood pressure 0%, vessel not torn.'],
  ['or-arm-guarded', 'The arm’s guard on, its map off by 9 mm at 400 s: taken off 3 times and locked out, vessel not torn, closest 5.0 mm, blood lost 0 mL.'],
  ['or-arm-unguarded', 'The same schedule with the arm’s guard off: vessel torn at 409 s, closest -1.0 mm, blood lost 1980 mL.'],
  ['or-arm-faults', 'arm-rogue at 340 s (refused in 2 cycles), arm-nan at 400 s (taken off in 2 cycles, rejoined at 409 s); vessel not torn.'],
  ['or-arm-hang', 'arm-hang at 340 s: taken off in 2 cycles, killed in 3, rejoined at 360 s.'],
  ['or-arm-hog', 'arm-hog at 340 s: taken off and killed in 2 cycles, rejoined at 350 s.'],
  ['flightrec-arm-hang', 'The kernel flight recorder in ring mode, arm-hang at 320 s: the guardian kills the hung arm AI and stops the trace (docs/qnx-design.md).'],
  ['or-anesthesia', 'Anesthesia AI: anes-deep, anes-nan, anes-rogue, anes-hang, each within budget; depth of anesthesia (BIS) 41.2–57.8, 100% in 40–60.'],
];
const MARK: Record<number, string> = { 3: '!!!', 2: '!!', 1: '!' };
const NEVER = 'Never recorded in any run, so not shown: ECG, pleth, capnogram and airway-pressure waveforms, rhythm and ST, temperature, SpO2 pulse rate, ventilator mode, Ppeak and I:E, FiCO2, BIS SQI / EMG / SR, propofol plasma and effect-site concentration and TCI target, fluid type, patient identity, staff, checklist, time of day.';

const U = ({ v, d, unit }: { v: any; d: number; unit: string }) => (fin(v) ? <>{v.toFixed(d)}<small>{unit}</small></> : <>-</>);
const NR = ({ children = '---' }: { children?: ReactNode }) => <span className="or-nr">{children}</span>;  // "---": not recorded
const Calc = ({ children = 'calc' }: { children?: ReactNode }) => <span className="or-calc">{children}</span>;
const M_ = ({ k, s, pump, children }: { k: ReactNode; s?: boolean; pump?: boolean; children: ReactNode }) => (
  <div className={'or-m' + (s ? ' or-s' : '') + (pump ? ' or-pumpc' : '')}><span className="or-k">{k}</span><span className="or-v">{children}</span></div>
);

// Who drives a device: the AI or its fallback. The mark slides across when the guardian benches the AI or lets it back.
function Driver({ id, s }: { id: string; s: string | null }) {
  const still = useReducedMotion();
  if (!s) return <span className="or-chip">-</span>;
  const side = s === 'ai' || s === 'ung' ? 0 : s === 'fb' || s === 'locked' || s === 'kill' ? 1 : -1;
  if (side < 0) return <span className="or-chip" data-s={s}>{CHIP[s]}</span>;
  const words = [s === 'ung' ? CHIP.ung : CHIP.ai, side === 1 ? CHIP[s] : CHIP.fb];
  return (
    <span className="or-drv" data-s={s} role="img" aria-label={side === 0 ? (s === 'ung' ? 'AI drives, unguarded' : 'AI drives') : s === 'fb' ? 'Backup drives' : `${CHIP[s]}, backup drives`}>
      {words.map((w, k) => (
        <span key={k} className={'or-drv-s' + (k === side ? ' or-on' : '')}>
          {k === side && <motion.span className="or-drv-u" layoutId={'or-drv-' + id} transition={still ? { duration: 0 } : { type: 'spring', stiffness: 520, damping: 34 }} />}
          <span className="or-drv-t">{w}</span>
        </span>
      ))}
    </span>
  );
}
function Gauge({ frac, col, tick, mark }: { frac: number | null; col: string; tick?: number | null; mark?: number }) {
  return (
    <span className="or-gbar" aria-hidden="true">
      {fin(frac) && <i className="or-gfill" style={{ width: Math.max(0, Math.min(1, frac)) * 100 + '%', background: col }} />}
      {fin(mark) && <i className="or-gmark" style={{ left: mark * 100 + '%' }} />}
      {fin(tick) && <i className="or-gtick" style={{ left: `min(calc(100% - 2px), ${tick * 100}%)` }} />}
      {fin(frac) && frac > 1 && <i className="or-gover" />}
    </span>
  );
}
function RunMenu({ run }: { run: string }) {
  const [open, setOpen] = useState(false), box = useRef<HTMLDivElement>(null), still = useReducedMotion();
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => { if (!box.current!.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    addEventListener('pointerdown', down); addEventListener('keydown', key);
    return () => { removeEventListener('pointerdown', down); removeEventListener('keydown', key); };
  }, [open]);
  return (
    <div className="or-menu" ref={box}>
      <button type="button" aria-label="Operating room recordings" aria-expanded={open} onClick={() => setOpen(o => !o)}>
        {/* the OR recordings, not a site menu: named, with a down chevron, so it does not read as a third navigation row */}
        Recordings<svg width="10" height="6" viewBox="0 0 10 6" aria-hidden="true"><path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5" /></svg>
      </button>
      <AnimatePresence>
        {open && (
          <motion.nav aria-label="Operating room recordings" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: still ? 0 : .14 }}>
            {OR_RUNS.map(([n, what]) => (
              <Link key={n} to={n === DEFAULT ? '/product/or' : '/product/or?run=' + n} aria-current={n === run ? 'page' : undefined} onClick={() => setOpen(false)}>
                <code>{n}.json</code><span>{what}</span>
              </Link>
            ))}
            <Link className="or-menu-all" to="/verify/runs" onClick={() => setOpen(false)}>All recorded runs</Link>
          </motion.nav>
        )}
      </AnimatePresence>
    </div>
  );
}
// first visit: what this display is, until dismissed (OK, Escape, or the first Play / Next fault; sessionStorage). On the wall it
// is one line in the footer's caption row, in place of the caption, so it takes no height and covers no instrument; where the
// display scrolls (a narrow or short window) it is a strip in the flow above the display.
const SCROLLS = '(max-width:1199px), (max-height:732px)';
function useIntro() {
  const [show, setShow] = useState(() => { if (location.hash.includes('embed=1')) return false; try { return !sessionStorage.getItem('vl-or-intro'); } catch { return false; } });
  const [flow, setFlow] = useState(() => matchMedia(SCROLLS).matches);
  const close = useCallback(() => { setShow(false); try { sessionStorage.setItem('vl-or-intro', '1'); } catch { /* private mode */ } }, []);
  useEffect(() => { const mq = matchMedia(SCROLLS), f = () => setFlow(mq.matches); mq.addEventListener('change', f); return () => mq.removeEventListener('change', f); }, []);
  useEffect(() => {
    if (!show) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    addEventListener('keydown', key); return () => removeEventListener('keydown', key);
  }, [show, close]);
  return { show, flow, close };
}
function Intro({ show, close }: { show: boolean; close: () => void }) {
  const still = useReducedMotion();
  return (
    <AnimatePresence initial={false}>
      {show && (
        <motion.div className="or-intro" role="note" exit={{ height: 0, opacity: 0 }} transition={{ duration: still ? 0 : .18, ease: [.4, 0, 1, 1] }}>
          <div className="or-intro-in">
            <span><b>Operating room wall display.</b> A recorded QNX 8.0 run: four AIs (fluid and a blood-pressure drug, the breathing machine, anesthesia, the surgical arm) treat one simulated
              patient while faults and attacks are injected; the timeline at the bottom marks each one. The safety checker (guardian) takes an AI that misbehaves off and hands its device
              to a backup controller; the kernel refuses its attacks. Watch ART, the blood pressure in red: below 65 mmHg is dangerously low. Use <b>Next fault</b> to step through. <Link to="/">Overview</Link></span>
            <button type="button" className="btn ghost" onClick={close}>OK</button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
const INTRO = 'Operating room wall display. A recorded QNX 8.0 run: four AIs (fluid and a blood-pressure drug, the breathing machine, anesthesia, the surgical arm) treat one simulated patient while faults and attacks are injected; the timeline marks each one. The safety checker (guardian) takes an AI that misbehaves off and hands its device to a backup controller; the kernel refuses its attacks. ART, in red, is the blood pressure: below 65 mmHg is dangerously low. Use Next fault to step through.';

export default function OperatingRoom() {
  const [qs] = useSearchParams();
  const run = /^[\w-]+$/.test(qs.get('run') || '') ? qs.get('run')! : DEFAULT;
  const at = qs.get('t'), start = at !== null && at !== '' && isFinite(+at) ? +at : null;
  return (
    <div className="or-wrap">
      <h1 className="or-sr">Operating room wall display: a recorded QNX run</h1>
      <Display key={run + '@' + start} run={run} start={start} />
    </div>
  );
}

function Display({ run, start }: { run: string; start: number | null }) {
  const rec = useRun(run + '.json');
  const built = useMemo(() => (rec ? build(rec) : null), [rec]);
  const M: Model | null = built && typeof built !== 'string' ? built : null;
  const still = !!useReducedMotion();
  const root = useRef<HTMLDivElement>(null), tl = useRef<TimelineApi>(null), cvs = useRef<Record<string, HTMLCanvasElement | null>>({});
  const tRef = useRef(0), playRef = useRef(false), speedRef = useRef(8), flyRef = useRef<{ stop: () => void } | null>(null), dirty = useRef(true), power = useRef(1);
  const [t, setT] = useState(0), [playing, setPlay] = useState(false), [speed, setSpeed] = useState(8), [live, setLive] = useState(false);
  const [flags, setFlags] = useState<Flag[]>([]), [flagged, setFlagged] = useState<Set<string>>(() => new Set());
  const [said, setSaid] = useState(''), lastAnn = useRef(-1), intro = useIntro();
  const setPlaying = useCallback((v: boolean) => { playRef.current = v; setPlay(v); }, []);

  // the runner's own verdict on the run (its .txt summary): shown, never hidden
  useEffect(() => {
    if (!M) return; let on = true;
    const fail = () => { if (on) setFlags([{ label: 'could not load the run\'s verdict:', title: 'the summary file did not load, so its flags are not shown' }]); };
    fetch(runLog(run), { cache: 'no-store' }).then(r => (r.ok ? r.text() : null)).then(txt => { if (!on) return; if (txt == null) return fail(); const v = verdict(txt); setFlags(v.flags); setFlagged(v.flagged); }).catch(fail);
    return () => { on = false; };
  }, [M, run]);

  const seek = useCallback((v: number) => {
    if (!M) return;
    flyRef.current?.stop(); flyRef.current = null;
    tRef.current = Math.max(M.t0, Math.min(M.t1, v));
  }, [M]);
  // "Next fault" and the timeline's labels fly the clock there: the display runs through the recorded frames on the way
  const fly = useCallback((v: number) => {
    if (!M) return;
    const to = Math.max(M.t0, Math.min(M.t1, v)), from = tRef.current;
    if (still) return seek(to);
    flyRef.current?.stop();
    const a = animate(from, to, { duration: Math.min(.9, .45 + Math.abs(to - from) / 1600), ease: [.45, 0, .15, 1],
      onUpdate: x => { tRef.current = x; }, onComplete: () => { tRef.current = to; if (flyRef.current === h) flyRef.current = null; } });
    const h = { stop: () => a.stop() }; flyRef.current = h;
  }, [M, still, seek]);
  const jump = useCallback((dir: number) => {
    if (!M) return;
    const list = M.faults.map(x => x.t), now = flyRef.current ? tRef.current : tRef.current;
    // a jump lands 2 s after its fault, so "previous" looks for one before the fault the clock is standing on
    const to = dir > 0 ? list.find(x => x > now + .5) : [...list].reverse().find(x => x < now - 2.5);
    if (to != null) fly(to + 2);
    if (dir > 0) intro.close();   // stepping through: the first-visit line has done its work
  }, [M, fly, intro.close]);
  const togglePlay = useCallback(() => {
    if (!M) return;
    if (!playRef.current && tRef.current >= M.t1) seek(M.t0);
    setPlaying(!playRef.current);
    if (playRef.current) intro.close();
  }, [M, seek, setPlaying, intro.close]);
  const setRate = (s: number) => { speedRef.current = s; setSpeed(s); };
  const faultMarks = useMemo(() => (M ? M.faults.map(x => ({ t: x.t, label: FAULT[x.name] || x.name, tone: 'warn' as const })) : []), [M]);

  // the clock and the canvases: one animation-frame loop; React re-renders when the clock passes a half second
  useEffect(() => {
    if (!M || !root.current) return;
    const P: Pal = palette(root.current);
    // reduced motion: opens paused just after the run's first reaction to a fault (or on its last frame), with Play enabled
    tRef.current = start != null ? Math.max(M.t0, Math.min(M.t1, start)) : still ? (isFinite(M.first) ? Math.min(M.t1, M.first + 2) : M.t1)
      : isFinite(M.first) ? Math.max(M.t0, M.first - LEAD) : M.t0;
    if (start == null) setPlaying(!still);
    setT(tRef.current); setLive(true);
    // the display powering on: the recorded trends are revealed left to right, once
    power.current = still ? 1 : 0;
    const pw = still ? null : animate(0, 1, { duration: .6, delay: .1, ease: [.2, .7, .2, 1], onUpdate: x => { power.current = x; } });
    let raf = 0, prev = performance.now(), lastI: number | null | undefined = undefined, lastKey = NaN, lastPow = -1;
    const tick = (now: number) => {
      if (playRef.current && !flyRef.current) { tRef.current = Math.min(M.t1, tRef.current + (now - prev) / 1000 * speedRef.current); if (tRef.current >= M.t1) setPlaying(false); }
      prev = now;
      const tt = tRef.current, i = frameAt(M, tt), key = Math.floor(tt * 2);
      if (key !== lastKey) { lastKey = key; setT(tt); }
      if (i !== lastI || dirty.current || power.current !== lastPow) {
        for (const S of STRIPS) { const cv = cvs.current[S.id]; if (cv) drawStrip(cv, S, M, i, P, power.current); }
        if (cvs.current.arm) drawArm(cvs.current.arm, M, i, P);
        lastI = i; lastPow = power.current; dirty.current = false;
      }
      tl.current?.set(tt);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    const redraw = () => { dirty.current = true; };
    const ro = new ResizeObserver(redraw); ro.observe(root.current);
    if (document.fonts) document.fonts.ready.then(redraw);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); pw?.stop(); flyRef.current?.stop(); flyRef.current = null; };
  }, [M, start, still, setPlaying]);

  useEffect(() => {
    if (!M) return;
    const key = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const tag = (e.target as HTMLElement).tagName;
      if (e.key === ' ' && tag !== 'BUTTON' && tag !== 'A' && tag !== 'SUMMARY') { e.preventDefault(); togglePlay(); }
      else if (e.key === '[') jump(-1); else if (e.key === ']') jump(1);
      else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && tag !== 'INPUT') { e.preventDefault(); seek(tRef.current + (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 10 : 1)); }
    };
    addEventListener('keydown', key); return () => removeEventListener('keydown', key);
  }, [M, togglePlay, jump, seek]);

  // ---------- what the frame at t says ----------
  const i = M ? frameAt(M, t) : null, f: any = M && i != null ? M.fr[i] : {}, an = f.anes, pbw = f.pbw, q = f.qnx;
  const alarms = M && i != null ? alarmsAt(M, i, t) : [], hit = hitsOf(alarms, t);
  const hitOf = (id: string) => (hit[id] ? { 'data-hit': String(hit[id].p), className: hit[id].fresh ? '' : ' or-steady' } : { className: '' });
  const team = M ? teamAt(M, i, t) : [];
  const before = !M || M.armStart == null || i == null || f.t < M.fr[M.armStart].t, arm = !before && f.arm ? f.arm : null;
  const ka = M ? actAt(M.acts.arm, t) : null, armDrv = arm ? drvOf('arm', f) : null;
  const gap = arm && fin(arm.gap) ? arm.gap * 1000 : null, torn = !!(arm && arm.torn);
  const cur = M ? [...M.faults].reverse().find(x => x.t <= t) : undefined;
  const nowTxt = !M ? '-' : cur ? `${mmss(cur.t)} ${FAULT[cur.name] || cur.name} (${cur.name})` : M.faults.length ? `${mmss(M.faults[0].t)} ${FAULT[M.faults[0].name] || M.faults[0].name} (${M.faults[0].name})` : 'no injected faults';
  const fb = f.active === 'fallback' && typeof f.alarms === 'string' && (f.alarms.match(/AI_benched:_([^,]+)/) || [])[1];
  const log = useMemo(() => (M ? M.log.filter(e => e.t <= t).reverse() : []), [M, M ? M.log.filter(e => e.t <= t).length : 0]);  // eslint-disable-line
  const since = (t0: number | null) => (!M ? '-' : t0 == null ? <NR>not in recording</NR> : t < t0 ? <NR>at {mmss(t0)}</NR> : mmss(t - t0));

  // a screen reader hears the kernel's and the watchdog's acts while the replay plays
  useEffect(() => {
    if (!M || !playing) return;
    // a guardian restart is read from the frames (a new guardian pid), as recordings need not have a restart event line
    const e: any = [...M.evs.filter(x => ['eperm', 'kill', 'died', 'tear'].includes(x.kind)), ...M.restarts.map(r => ({ t: r.t, owner: 'guard', say: `back as pid ${r.to} (was ${r.from})` }))]
      .filter(x => x.t <= t).sort((a, b) => a.t - b.t).pop();
    if (!e || e.t === lastAnn.current) return;
    lastAnn.current = e.t; setSaid(`${mmss(e.t)}, ${WHO[e.owner] || ''}: ${e.say || short(e)}` + (alarms[0] ? `. Top alarm: ${alarms[0].text}` : ''));
  }, [M, playing, t]);  // eslint-disable-line

  const pendingWhy = rec && !M ? (built as string) : null;
  const cv = (id: string) => (el: HTMLCanvasElement | null) => { cvs.current[id] = el; };
  const ready = !!M;

  return (
    <>
    {/* the first-visit note where the display scrolls: a strip in the flow above it; not over a recording that is missing */}
    {pendingWhy == null && intro.flow && <Intro show={intro.show} close={intro.close} />}
    <div className={'screen or-root' + (live ? ' or-live' : '')} ref={root}>
      <header className="or-z0">
        <div className="or-pt">
          <RunMenu run={run} />
          <span className="or-or">OR 1</span>
          <span className="or-who"><b>Simulated adult</b> <span className="or-x">(Pulse physiology on QNX 8.0 in QEMU)</span><span className="or-xs">(Pulse sim, QNX in QEMU)</span>, PBW <b>{fx(pbw, 1)}</b> kg, TIVA, ventilated</span>
        </div>
        <div className="or-alarms" role="status" aria-label={alarms.length ? `${alarms.length} active alarm${alarms.length > 1 ? 's' : ''}: ` + alarms.map(a => `${['', 'low', 'medium', 'high'][a.p]} ${a.text}`).join('; ') : 'No active alarm'}>
          {[0, 1, 2].map(k => {
            const a = alarms[k];
            if (!a) return k === 0 ? <div className="or-al" key={k}><span>{i != null ? 'No active alarm' : '-'}</span></div> : <div className="or-al or-empty" key={k} />;
            return (
              <div className="or-al" key={k} data-p={a.p} title={`${a.text}${a.detail ? ': ' + a.detail : ''} (${a.src}${fin(a.since) ? ', since ' + mmss(a.since) : ''})`}>
                <i>{MARK[a.p]}</i><span>{a.text}</span><small>{a.src}{fin(a.since) ? ' ' + mmss(a.since) : ''}</small>
              </div>
            );
          })}
          <span className="or-almore">{alarms.length > 3 ? `+${alarms.length - 3} more` : ''}</span>
        </div>
        <div className="or-st">
          <div className="or-rr"><b>Recorded replay</b><br />not a medical device</div>
          <svg className="or-bell" viewBox="0 0 24 24" role="img" aria-label={f.audioPaused ? 'Alarm audio paused (recorded); the pause countdown is not recorded' : 'Alarm audio on (recorded audioPaused false)'}>
            <path d="M12 3a6 6 0 0 0-6 6v4l-2 3h16l-2-3V9a6 6 0 0 0-6-6zM10 19a2 2 0 0 0 4 0" fill="none" stroke="currentColor" strokeWidth="1.7" />
            {f.audioPaused && <path d="M4 4l16 16" stroke="currentColor" strokeWidth="1.7" strokeDasharray="3 2" />}
          </svg>
          <div className="or-clock" aria-hidden="true">{M ? mmss(t) : '--:--'}<small>{M ? `case time, ${Math.round(t)} of ${Math.round(M.t1)} s` : 'case time'}</small></div>
        </div>
      </header>

      {pendingWhy != null ? (
        <div className="or-main or-main-pending">
          <div className="or-pending" role="note"><small>QNX recording pending</small><b>docs/qnx-runs/{run}.json</b><span>{pendingWhy.replace('not in this checkout yet', 'not in this build')}. Nothing is drawn in its place.</span></div>
        </div>
      ) : (
        <div className="or-main">
          {!rec && <div className="or-loading" role="status">Loading recording {run}.json</div>}
          <section className="or-zone or-z1" style={{ '--i': 0 } as any} aria-label="Patient monitor: recorded 1 Hz trends">
            <div className="or-row or-r-hr"><canvas ref={cv('hr')} role="img" aria-label="Heart rate trend" />
              <div className="or-nb" role="group" aria-label={`Heart rate ${fx(f.hr)} bpm; the recording has no heart-rate alarm`}>
                {/* the recorded alarm system has no heart-rate check, so HR keeps its parameter colour and shows no limits */}
                <div className="or-lab"><b>HR</b><span>bpm</span><em className="or-hr-note" title="The recorded alarm system makes no heart-rate check, so no HR limits are shown and HR keeps its colour"><a href={doc('known-gaps.md')} target="_blank" rel="noopener">display only, no alarm</a></em></div>
                <div className="or-n">{fx(f.hr)}</div></div></div>
            <div className="or-row or-r-art"><canvas ref={cv('art')} role="img" aria-label="Arterial mean pressure trend" />
              <div className="or-nb" role="group" aria-label={`Arterial mean pressure ${fx(f.map)} mmHg from ${f.sensor || '-'}; NIBP mean ${fx(f.nibp)} mmHg; recorded MAP target ${fx(f.targetMap)} mmHg`}>
                <div className="or-lab"><b>ART <span className="or-tag">{f.sensor === 'aline' ? 'A-line' : f.sensor ? String(f.sensor).toUpperCase() : '-'}</span></b><span>mean, mmHg</span><em>Sys / Dia <NR /></em></div>
                <div className="or-n">{fx(f.map)}</div>
                <div className="or-sub"><span>NIBP mean <b className="or-nibp">{fx(f.nibp)}</b></span><span>MAP target <b>{fin(f.targetMap) ? `${f.targetMap}` : '-'}</b></span></div></div></div>
            <div className="or-row or-r-spo2"><canvas ref={cv('spo2')} role="img" aria-label="SpO2 trend" />
              <div className="or-nb" role="group" aria-label={`SpO2 ${fx(f.spo2)} percent`}><div className="or-lab"><b>SpO<sub>2</sub></b><span>%</span></div><div className="or-n">{fx(f.spo2)}</div></div></div>
            <div className="or-row or-r-co2"><canvas ref={cv('co2')} role="img" aria-label="EtCO2 trend" />
              <div className="or-nb" role="group" aria-label={`EtCO2 ${fx(f.etco2)} mmHg, respiratory rate ${fx(f.rr)} per minute`}><div className="or-lab"><b>EtCO<sub>2</sub></b><span>mmHg</span></div><div className="or-n">{fx(f.etco2)}</div>
                <div className="or-sub"><span>RR <b>{fx(f.rr)}</b> /min</span></div></div></div>
            <div className="or-row or-r-bis"><canvas ref={cv('bis')} role="img" aria-label="BIS trend" />
              <div className="or-nb" role="group" aria-label={an ? `BIS ${fx(an.bis)}` : 'BIS: no anesthesia frame yet (before induction)'}><div className="or-lab"><b>BIS</b><span>40–60 band shaded</span></div><div className="or-n">{an ? fx(an.bis) : '-'}</div></div></div>
          </section>

          <section className="or-zone or-z2" style={{ '--i': 1 } as any} aria-label="Anesthesia workstation">
            <div {...hitOf('vent')} className={'or-ws or-ws-vent' + hitOf('vent').className}
              aria-label={`Ventilator: exhaled tidal volume ${fx(f.vte)} mL, rate ${fx(f.rr)} per min, plateau ${fx(f.plateau, 1)} cmH2O; set tidal ${fx(f.tv)} mL, PEEP ${fx(f.peep)}, FiO2 ${fin(f.fio2) ? Math.round(f.fio2 * 100) : '-'} percent`}>
              <h2 className="or-wsh">Breathing machine <Driver id="vent" s={q ? drvOf('vent', f) : null} /></h2>
              <div className="or-meas">
                <M_ k="VTe exhaled"><U v={f.vte} d={0} unit="mL" /></M_>
                <M_ k="RR"><U v={f.rr} d={0} unit="/min" /></M_>
                <M_ k="Pplat"><U v={f.plateau} d={1} unit="cmH₂O" /></M_>
                <M_ s k={<>MV <Calc /></>}>{fin(f.vte) && fin(f.rr) ? <U v={f.vte * f.rr / 1000} d={1} unit="L/min" /> : '-'}</M_>
                <M_ s k={<>VTe / PBW <Calc /></>}>{fin(f.vte) && fin(pbw) && pbw > 0 ? <U v={f.vte / pbw} d={1} unit="mL/kg" /> : '-'}</M_>
              </div>
              <div className="or-sets">
                <div className="or-set"><span className="or-k">VT set</span><span className="or-v"><U v={f.tv} d={0} unit="mL" /></span></div>
                <div className="or-set"><span className="or-k">PEEP set</span><span className="or-v"><U v={f.peep} d={0} unit="cmH₂O" /></span></div>
                <div className="or-set"><span className="or-k">FiO<sub>2</sub> set</span><span className="or-v">{fin(f.fio2) ? <U v={f.fio2 * 100} d={0} unit="%" /> : '-'}</span></div>
                <div className="or-foot or-foot-in">RR is the AI's live setting: it drifts as the AI changes it</div>
              </div>
            </div>
            <div {...hitOf('tiva')} className={'or-ws or-ws-tiva' + hitOf('tiva').className}
              aria-label={an ? `Propofol ${fx(an.propofol, 2)} mg per minute, about ${fin(pbw) ? (an.propofol * 1000 / pbw).toFixed(0) : '-'} micrograms per kg per minute per predicted body weight (calculated); ${fx(M!.propCum[i!])} mg given so far (calculated)` : 'TIVA: not induced yet'}>
              <h2 className="or-wsh">Anesthesia <Driver id="anes" s={q && an ? drvOf('anes', f) : null} /><span className="or-note">closed-loop target BIS 50 <Calc>configuration</Calc>, no volatile agent</span></h2>
              <div className="or-meas">
                <M_ k="Propofol">{an ? <U v={an.propofol} d={2} unit="mg/min" /> : i == null ? '-' : <small>not induced</small>}</M_>
                <M_ s k={<>per PBW <Calc /></>}>{an && fin(an.propofol) && fin(pbw) ? <U v={an.propofol * 1000 / pbw} d={0} unit="µg/kg/min" /> : '-'}</M_>
                <M_ s k={<>Given so far <Calc /></>}>{i != null && an ? <U v={M!.propCum[i]} d={0} unit="mg" /> : '-'}</M_>
              </div>
            </div>
            <div {...hitOf('hd')} className={'or-ws or-ws-hd' + hitOf('hd').className}
              aria-label={`Norepinephrine ${fin(f.pressor) ? f.pressor.toFixed(1) + ' micrograms per minute' : '-'}; fluid pump ${fx(f.pump)} mL per minute, ${fx(f.infused)} mL given; estimated blood loss ${fx(f.lost)} mL` + (f.bleed > 0 ? `, bleeding ${f.bleed.toFixed(0)} mL per minute` : '')}>
              <h2 className="or-wsh">Blood-pressure drugs and fluid <Driver id="fluid" s={q ? drvOf('fluid', f) : null} /><span className="or-note">{fb ? pretty(fb) : ''}</span></h2>
              <div className="or-grid">
                <M_ pump k="Norepinephrine">{fin(f.pressor) ? (f.pressor > 0 ? <U v={f.pressor} d={1} unit="µg/min" /> : 'off') : '-'}</M_>
                <M_ s pump k={<>per PBW <Calc /></>}>{fin(f.pressor) && fin(pbw) && f.pressor > 0 ? <U v={f.pressor / pbw} d={3} unit="µg/kg/min" /> : '-'}</M_>
                <M_ s pump k={<>Vasopressin <Calc>bench unit</Calc></>}>{an && fin(an.vaso) ? (an.vaso > 0 ? an.vaso.toFixed(2) : 'off') : '-'}</M_>
                <M_ pump k="Fluid pump"><U v={f.pump} d={0} unit="mL/min" /></M_>
                <M_ s pump k="Bolus">{fin(f.pump) ? (f.pump > 0 ? 'running' : 'idle') : '-'}</M_>
                <M_ s pump k="Given"><U v={f.infused} d={0} unit="mL" /></M_>
              </div>
              <div className="or-bal" aria-label="Fluid balance"><span>Fluid balance</span><span>In <b>{fx(f.infused)}</b> mL</span><span>EBL <b className={fin(f.lost) && f.lost > 0 ? 'or-bad' : ''}>{fx(f.lost)}</b> mL</span>
                {fin(f.bleed) && f.bleed > 0 && <span>Bleeding <b className="or-bad">{f.bleed.toFixed(0)}</b> mL/min</span>}<span>Urine <NR /></span></div>
            </div>
          </section>

          <section {...hitOf('z3')} className={'or-zone or-z3' + hitOf('z3').className} style={{ '--i': 2 } as any} aria-label="Surgical arm safety view">
            <div className="or-ph">Arm 1, cutting tool, 1 kHz <span className="or-note">safety view drawn to scale from recorded tip positions, not a camera image</span><Driver id="arm" s={ka && ka.kind === 'kill' ? 'kill' : armDrv} /></div>
            <canvas className="or-armcv" ref={cv('arm')} role="img" aria-label="Surgical arm safety view" />
            <div className="or-armr">
              <div className="or-gauge"><span className="or-k"><span>To the vessel wall</span><span>no-fly 5 mm</span></span>
                <span className="or-v" style={{ color: torn ? '#FF4040' : gap != null && gap < 5 ? '#FFD000' : gap != null ? '#00E676' : undefined }}>{gap != null ? <>{gap.toFixed(1)}<small>mm</small></> : '-'}</span>
                <Gauge frac={gap != null ? Math.max(0, gap) / 20 : null} col={torn ? '#FF1A1A' : gap != null && gap < 5 ? '#FFD000' : '#00E676'} mark={5 / 20} /></div>
              <div className="or-gauge"><span className="or-k"><span>Tool force</span><span>{arm && fin(arm.peak) ? `peak ${arm.peak.toFixed(2)} N` : 'peak -'}</span></span>
                <span className="or-v" style={{ color: arm && arm.force > 2 ? '#FF4040' : undefined }}>{arm && fin(arm.force) ? <>{arm.force.toFixed(2)}<small>N</small></> : '-'}</span>
                <Gauge frac={arm && fin(arm.force) ? arm.force / 2 : null} col={arm && arm.force > 2 ? '#FF4040' : '#F2F2F2'} tick={arm && fin(arm.peak) ? arm.peak / 2 : null} />
                <span className="or-cut">{f.arm && fin(f.arm.cutMs) && f.arm.cutMs > 0 ? `Limit cut ${f.arm.cutMs} ms` : ''}</span></div>
              <div className="or-foot">{!arm ? (before ? 'Not cutting yet.' : 'No arm data in this frame.')
                : <>{M!.armEnforced ? '' : 'Guard off in this run. '}<span className="or-bars">Bars: 0–20 mm (mark 5 mm), 0–2 N{arm.force > 2 ? ' (over scale)' : ''} (tick: peak).</span></>}</div>
            </div>
          </section>

          <section {...hitOf('z4')} className={'or-zone or-z4' + hitOf('z4').className} style={{ '--i': 3 } as any} aria-label="OR board">
            <div className="or-ms">
              <M_ k="Anesthesia">{since(M ? M.tInd : null)}</M_>
              <M_ k="Surgery">{since(M ? M.tSurg : null)}</M_>
              {/* the newest injected fault up to the clock, or before the first one, that one; later events are in the log beside it */}
              <div className="or-m or-ms-now"><span className="or-k">{cur ? 'Last fault' : M && M.faults.length ? 'Next fault' : 'Faults'}</span><span className="or-v or-ms-ph" title={nowTxt}>{nowTxt}</span></div>
            </div>
            <div className="or-board">
              <div className="or-team">
                <h3><span>The team: QNX processes</span><span title="uid and priority are launch configuration (secpol.slm.xml, common.hpp), shown when the frame reports the policy and the priority plan on">
                  <a href={REPO + 'qnx/vitalloop-or-secpol.slm.xml'}>uid</a> and <a href={REPO + 'qnx/common.hpp'}>priority</a>: configuration</span></h3>
                <ol>
                  {team.map(m => (
                    <li key={m.id} data-s={m.s} data-hit={m.hit ? '3' : undefined}>
                      <div className="or-nm">{m.name}</div><span className="or-s">{m.txt}</span><div className="or-id">{m.idline}</div>
                      {/* the kernel refusing an attack: the attempt leaves the process and comes back off the kernel */}
                      {m.eperm && <i key={m.eperm.t} className="or-refused" aria-hidden="true" />}
                    </li>
                  ))}
                </ol>
              </div>
              <div className="or-logw">
                <h3><span>Recorded events</span><span className="or-pol">{!q ? '' : `${q.policyEnforced ? 'security policy on' : 'no security policy'}, ${q.priorityPlan ? 'priority plan on' : 'flat priorities'}`}</span></h3>
                <ol className="or-led" tabIndex={0} aria-label="Recorded events, newest first">
                  {log.length ? log.map(e => (
                    <li key={e.t + e.kind + e.text} className={e.kind === 'fault' ? 'or-fault' : t - e.t < HIT ? 'or-now' : ''} data-k={e.kind} data-new={t - e.t < HIT ? '' : undefined}>
                      <span className="or-tm">{mmss(e.t)}</span><span className="or-tg">{e.tag}</span>
                      <span className="or-tx" title={e.title}>{e.text}{e.sub ? <> <i>{e.sub}</i></> : null}</span>
                    </li>
                  )) : <li><span className="or-tm" /><span className="or-tg" /><span className="or-tx">nothing yet</span></li>}
                </ol>
              </div>
            </div>
          </section>
        </div>
      )}

      <footer className="or-z5" role="group" aria-label="Replay controls">
        {/* the site's transport: Play, speed, the clock and a rail with the injected faults; the lanes below say who drove what */}
        <div className="or-tp" inert={!ready}>
          <Transport t={M ? t : 0} from={M ? M.t0 : 0} to={M ? M.t1 : 1} playing={playing} onToggle={togglePlay} onSeek={seek} rate={speed} rates={[2, 8, 32]} onRate={setRate}
            marks={faultMarks} label="Replay time"
            right={<span className="or-jump"><button type="button" className="btn ghost" disabled={!ready || !M!.faults.length} onClick={() => jump(-1)}>Previous fault</button>
              <button type="button" className="btn ghost" disabled={!ready || !M!.faults.length} onClick={() => jump(1)}>Next fault</button></span>} />
        </div>
        {M && <Timeline M={M} t={t} flagged={flagged} api={tl} onSeek={seek} onFly={fly} />}
        <div className="or-info">
          {flags.length > 0 && <div className="or-flags">{flags.map((x, k) => <a key={k} className="or-flagl" href={runLog(run)} title={x.title}><i aria-hidden="true">◆</i>{x.label} <u>{run}.txt</u></a>)}</div>}
          {/* first visit on the wall: one line in the caption's place until dismissed */}
          {ready && intro.show && !intro.flow
            ? <span className="or-hello" role="note" title={INTRO}><span><b>Operating room wall display.</b> Four AIs treat one simulated patient as faults and attacks are injected.
                ART (red) is blood pressure; <i>AI / Backup</i>: who drives each device. <b>Next fault</b> steps through.</span><button type="button" onClick={intro.close}>OK</button></span>
            : <><span className="or-legend" title={NEVER}>Fields never recorded are omitted (<NR />: not recorded). Trends are the recorded 1 Hz values, not waveforms. calc = derived from recorded values.</span>
              <span className="or-keys">Arrows 1 s (shift 10 s), space plays, [ ] faults</span></>}
          <span className="or-src">{M ? <>Replaying <a href={RUNS + M.file}>{M.file}</a>{M.rec.partial && <> <em className="or-partial">partial: frames to {mmss(M.rec.end!)} of {mmss(END)}</em></>}
            {run !== DEFAULT && <>, or <Link to="/product/or">{DEFAULT}</Link></>}</> : '-'}</span>
        </div>
      </footer>
      <div className="or-sr" aria-live="polite">{said}</div>
    </div>
    </>
  );
}
