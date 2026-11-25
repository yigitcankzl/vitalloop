// The engineering dashboard as a component (port of web/index.html). It is a device display: one dark screen.
//   <DashboardView frames={rec.frames} t={clock} ... />   the run as it stood at patient time t (controlled: the host owns the clock)
//   <ReplayDashboard replay="secure-rogue" from={840} x={10} embed />   a recording with its own clock
//   <LiveDashboard base="http://host:8080" embed />   a live target's /history and /events
// embed: the dashboard inside another page's panel (Attack, Station). A panel of 816 px or more is laid out 960 px wide
// and scaled to it (0.85 to 1): the clock and abnormal states, the last event, the patient, the trends, the numbers and
// one status line for the processes. A narrower panel gets the compact layout (scale 0.85 to 1, no text under 12 px):
// no body figure and no clock of its own (the host page has one clock); the last event, abnormal states, the trends,
// the readouts, the alarms and the status line stay. Every embed has a fixed height, so the host can reserve its box.
// noBanner: a host that shows the last event and the abnormal states itself (Attack: statesOf below) drops that row.
import { memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useRun, type Frame } from '../../lib/rec';
import { usePlayback } from '../../lib/playback';
import { DUR, buildModel, compactRefusals, countAt, isCut, floorOf, fmt, fmt2, kind, mapTxt, upTo, type Model } from './model';
import { Trends } from './Trends';
import Transport, { type Mark } from '../../ui/Transport';
import './dashboard.css';

export type LiveCtl = { cmd: (q: string) => Promise<void>; speedNow: number | null };
export type ViewProps = {
  frames: Frame[] | null | undefined;   // undefined: still loading; null: nothing to show (see why)
  file?: string; why?: string;          // the recording's file and why it cannot be shown
  t?: number;                           // replay clock in patient seconds; omit for a live target (all frames so far)
  playing?: boolean;
  speed?: number | null;                // frames a second of the replay (the header's note)
  replayName?: string;                  // the recorded run's name: marks the screen as a replay
  live?: LiveCtl | null;                // a live target's bench channel
  nolive?: boolean;                     // the live target did not answer
  embed?: boolean; height?: number;     // embed: layout height in px before scaling
  noBanner?: boolean;                   // embed: without the last-event row (compact: without the abnormal-state chips beside it too)
  lead?: ReactNode;                     // full page: what is shown, after the title (the run's name, the way back to the list)
  onSeek?: (t: number) => void; onToggle?: () => void; onRestart?: () => void;
};

export function DashboardView(p: ViewProps) {
  const model = useMemo(() => (p.frames ? buildModel(p.frames) : null), [p.frames]);
  const n = model ? (p.t == null ? model.frames.length : countAt(model.frames, p.t)) : 0;
  // the screen below re-renders when the frame changes, not on every tick of the host's clock
  const cb = useRef(p); cb.current = p;
  const stable = useMemo(() => ({
    seek: (t: number) => cb.current.onSeek?.(t), toggle: () => cb.current.onToggle?.(), restart: () => cb.current.onRestart?.(),
  }), []);
  const box = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState({ w: 0, h: 0, k: 1 });
  useLayoutEffect(() => {
    const el = box.current!;
    const measure = () => {
      const w = el.clientWidth, d = embedFit(w, p.height, p.noBanner), k = p.embed ? d.k : 1;
      setFit(f => { const h = p.embed ? d.h : el.clientHeight; return f.w === w && f.h === h && f.k === k ? f : { w, h, k }; });
    };
    measure(); const ro = new ResizeObserver(measure); ro.observe(el); addEventListener('resize', measure);
    return () => { ro.disconnect(); removeEventListener('resize', measure); };
  }, [p.embed, p.height, p.noBanner]);
  const lw = fit.w / fit.k;   // layout width, as the old page's frame saw it
  const compact = !!p.embed && fit.w > 0 && fit.w < COMPACT;
  const cls = ['db-root', 'screen', p.embed ? 'db-embed' : 'db-full', compact ? 'db-compact' : '', compact && lw < 600 ? 'db-cnarrow' : '', p.replayName ? 'db-replay' : '', p.embed && p.noBanner ? 'db-nobanner' : '', p.playing === false ? 'db-paused' : '',
    lw <= 1400 ? 'db-w1400' : '', (lw <= 900 || (!p.embed && lw <= 1100)) && !compact ? 'db-w900' : '', !p.embed && lw <= 640 ? 'db-w640' : '',
    !compact && lw > 900 && (p.embed || innerHeight <= 800 || (fit.h > 0 && fit.h < SHORT)) ? 'db-short' : ''].filter(Boolean).join(' ');
  return (
    <div ref={box} className={p.embed ? 'db-fit' : 'db-fit db-fit-full'} style={p.embed ? { height: fit.h * fit.k } : undefined}>
      <div className={cls} style={p.embed ? { width: lw || '100%', height: fit.h, transform: `scale(${fit.k})` } : undefined}>
        <Screen model={model} n={n} embed={!!p.embed} compact={compact} noBanner={!!p.embed && !!p.noBanner} lead={p.lead} playing={p.playing} speed={p.speed ?? null} replayName={p.replayName} live={p.live ?? null}
          nolive={!!p.nolive} loading={p.frames === undefined} file={p.file} why={p.why}
          seek={p.onSeek ? stable.seek : undefined} toggle={p.onToggle ? stable.toggle : undefined} restart={p.onRestart ? stable.restart : undefined} />
      </div>
    </div>
  );
}

// An embedded dashboard's scale and layout height for a panel w px wide.
export const COMPACT = 816;
// a full-page screen lower than this (a 1440x900 window leaves about 720 px) takes the short layout: at full size the right-hand
// readouts need about 470 px of the middle row and would overlap
const SHORT = 880;
export function embedFit(w: number, height?: number, noBanner?: boolean) {
  const cut = noBanner ? 58 : 0;   // the last-event row
  if (w >= COMPACT || !w) return { k: Math.min(1, (w || 960) / 960), h: height ?? 620 - (noBanner ? 64 : 0) };
  if (w >= 612) return { k: Math.min(1, w / 720), h: 556 - cut };   // compact: chart beside the readouts, laid out 720 px wide
  return { k: .85, h: 800 - cut };                                   // compact on a phone: chart above the readouts
}
/** the height an embedded dashboard takes in a panel w px wide (to reserve its box before it mounts) */
export const embedHeight = (w: number, height?: number, noBanner?: boolean) => { const d = embedFit(w, height, noBanner); return d.h * d.k; };

/** A frame's abnormal states (the header's bordered chips), as plain sentence-case text: for a host that hides the
 *  embed's header row (noBanner) and writes them in its own panel. */
export function statesOf(s?: Frame): string[] {
  if (!s) return [];
  const out: string[] = [], glag = s.guardianLag || 0;
  if (!s.guarded) out.push('Guardian off'); else if (glag > 5) out.push(`Guardian silent ${fmt2(glag)}`);
  if (s.model !== undefined && s.alarm && s.alarm !== 'none') out.push('Alarm: ' + s.alarm);
  if (s.audioPaused) out.push('Audio paused');
  if (s.alive === false) out.push('Patient deceased');
  return out;
}

type ScreenProps = { model: Model | null; n: number; embed: boolean; compact?: boolean; noBanner?: boolean; lead?: ReactNode; playing?: boolean; speed: number | null; replayName?: string; live: LiveCtl | null; nolive: boolean;
  loading: boolean; file?: string; why?: string; seek?: (t: number) => void; toggle?: () => void; restart?: () => void };

const Screen = memo(function Screen({ model, n, embed, compact, noBanner, lead, playing, speed, replayName, live, nolive, loading, file, why, seek, toggle, restart }: ScreenProps) {
  const uid = useId().replace(/:/g, ''), still = useReducedMotion();
  const frames = model ? model.frames : [], s: Frame | undefined = frames[n - 1];
  const lockedOut = !!(model && n && model.locked[n - 1]);
  // the banner: the last event so far; it lights up for 5 s when an event arrives while the run is playing
  const evN = model ? upTo(model.evFrames, n) : 0, le = evN ? frames[model!.evFrames[evN - 1]] : undefined;
  const [fresh, setFresh] = useState(false), firstEv = useRef(true);
  useEffect(() => {
    if (firstEv.current) { firstEv.current = false; return; }
    if (playing === false || !evN) { setFresh(false); return; }
    setFresh(true); const id = setTimeout(() => setFresh(false), 5000); return () => clearTimeout(id);
  }, [evN]);   // eslint-disable-line react-hooks/exhaustive-deps
  const replay = !!replayName;

  // until the frames are in: one line in the reserved box; no clock, figure or readouts that could be read as a patient
  if (!model && loading) return <div className="db-pending db-loading" role="status">{file ? <span>Loading recording {file}</span> : <span>Connecting to the live target</span>}</div>;
  if (!model) return (
    <div className="db-pending" role="note"><strong>{nolive ? 'No live target here' : 'QNX recording pending'}</strong>
      {nolive ? <span><Link to="/">Open a recorded run</Link> or <Link to="/verify/runs">pick one from the list</Link>.</span>
        : <span>{file}: {(why || '').replace('not in this checkout yet', 'not in this build')}. Nothing is drawn in its place.</span>}</div>
  );

  const q = s && s.qnx, glag = (s && s.guardianLag) || 0;
  const chips: { key: string; text: ReactNode; cls: string }[] = [];
  const chip = (key: string, text: ReactNode, c: string, show = true) => { if (show) chips.push({ key, text, cls: c }); };
  chip('platform', (s && s.platform) || (s ? 'Linux harness' : replay ? 'recorded run' : 'Linux harness'), 'info');
  if (q) {
    chip('policy', q.policyEnforced ? 'security policy enforced' : 'NO SECURITY POLICY', q.policyEnforced ? 'ok' : 'bad');
    chip('prio', q.priorityPlan ? 'priority plan' : 'FLAT PRIORITIES', q.priorityPlan ? 'ok' : 'bad');
  }
  // the pill follows the frames: a guardian that has produced no frame for more than 5 frames is not shown as on
  if (s) chip('guard', !s.guarded ? 'GUARDIAN OFF' : glag > 5 ? `GUARDIAN SILENT ${fmt2(glag)}` : 'guardian on', s.guarded && glag <= 5 ? 'ok' : 'bad');
  if (s && s.model !== undefined) chip('model', 'model ' + s.model + (s.candidate && s.candidate !== 'none' ? `, shadow ${s.candidate} ${s.shadowN}/120` : ''), 'info');
  if (s && s.target) chip('target', `MAP target ${s.targetMap} (${s.target})`, 'info');
  if (s && s.model !== undefined && s.alarm && s.alarm !== 'none') chip('alarm', 'ALARM: ' + String(s.alarm).toUpperCase(), 'bad db-alarm');
  if (s && s.audioPaused) chip('audio', 'AUDIO PAUSED', 'warn');
  if (s && s.alive === false) chip('alive', 'PATIENT DECEASED', 'bad');
  let firstPlain = true;
  const hasTarget = !!(s && s.target);
  const what = embed ? null : lead ?? (replay ? <>recorded run <b>{replayName}</b></> : null);
  const speedNote = replay ? (speed ? `replay ${speed}× (recorded at 5×)` : '') : live && live.speedNow ? `${live.speedNow}× real time` : '';

  const fl = floorOf(s), hypo = !!s && s.map < fl;
  const silent = glag > 5;  // the guardian has not judged for a while: nothing reaches the pump
  const bed = s && s.bed && s.bed !== 'none' ? s.bed : '';
  const off = s && s.sensor && s.sensor !== 'aline';

  return (
    <>
      {!(noBanner && compact) && <header className={'db-head' + (hasTarget ? ' db-hastarget' : '') + (what ? ' db-haslead' : '')}>
        <h2 className="db-title">Engineering view</h2>
        {what && <span className="db-lead">{what}</span>}
        <span className="db-sub">Virtual patient, closed-loop infusion. Not a medical device.</span>
        {chips.map(c => {
          const plain = /\b(ok|info)\b/.test(c.cls), dot = plain && !firstPlain; if (plain) firstPlain = false;
          return <span key={c.key} className={`db-chip db-${c.cls}${dot ? ' db-dot' : ''} db-c-${c.key}`}>{c.text}</span>;
        })}
        <span className="db-clock">patient time <b className="num">{s ? fmt2(s.t) : '00:00'}</b>{speedNote && <span className="db-speed"> {speedNote}</span>}</span>
        {toggle && !embed && <span className="db-play"><button type="button" onClick={toggle}>{playing ? 'Pause' : 'Play'}</button>
          {restart && <button type="button" onClick={restart}>Restart</button>}</span>}
      </header>}

      {/* the slot is there from the start; nothing is written in it before the first frame of a recording is in */}
      {!noBanner && <div className={'db-banner ' + (fresh && le ? 'db-fresh db-' + kind(le.event!) : 'db-stale')}>
        <span className="db-bt num">{le ? fmt2(le.t) : s ? fmt2(s.t) : ''}</span>
        <span className="db-btxt" title={le ? le.event : undefined}>{le ? compactRefusals(le.event!) : replay ? (s ? 'replaying the recorded run' : '') : 'waiting for the first frame…'}</span>
      </div>}

      <div className={'db-main' + (bed ? ' db-mbed' : '')}>
        <div className="db-pt">
          {!compact && <Patient uid={uid} s={s} f0={frames[0]} />}
          <Alarms s={s} frames={frames} n={n} who={replayName || (live ? 'live target' : '')} />
        </div>
        <div className="db-chart">
          {model && <Trends model={model} n={n} embed={embed} onSeek={seek} />}
          {!embed && <AnimatePresence>{s && handoverShown(s) && <Handover key="h" s={s} frames={frames} n={n} lockedOut={lockedOut} still={!!still} />}</AnimatePresence>}
        </div>
        <div className={'db-nums' + (bed ? ' db-hasbed' : '')}>
          <div className="db-num"><div className="db-lbl"><span>MAP mmHg, patient</span><span>alarm &lt; {s && s.target ? fl : 65}</span></div>
            <div className={'db-val num' + (hypo ? ' db-alarm' : '')}>{s ? mapTxt(s.map, fl) : '--'}</div>
            <div className="db-nsub" style={{ color: s && s.aline !== undefined && (off || Math.abs(s.aline - s.map) > 8) ? 'var(--s-warn)' : undefined }}>
              {s && s.aline !== undefined ? <><span>a-line {s.aline.toFixed(0)}</span><span>cuff {s.nibp.toFixed(0)}</span>{s.sensor === 'cuff' ? <span>guardian on cuff</span> : s.sensor === 'artifact' ? <span>artifact held</span> : null}</>
                : <><span>a-line --</span><span>cuff --</span></>}</div>
            <div className="db-nsub">hypotensive {fmt(model && n ? model.hypo[n - 1] : 0)}{n ? ' since bleeding began' : ''}</div></div>
          <div className="db-num db-small"><div className="db-lbl"><span>Heart rate bpm</span></div><div className="db-val num" style={{ color: 'var(--s-hr)' }}>{s ? s.hr.toFixed(0) : '--'}</div>
            <div className="db-nsub" title="The recorded alarm system (core/alarms.hpp) makes no heart-rate check, so no HR limit is shown and HR keeps its colour"><span>display only<span className="db-ib">, no alarm</span></span></div></div>
          <div className="db-num db-small"><div className="db-lbl"><span>Pump mL/min</span>
            <span style={{ color: !s ? undefined : silent ? 'var(--s-map)' : s.active === 'primary' ? 'var(--s-dim)' : s.active === 'clinician' ? 'var(--s-spo2)' : 'var(--s-warn)' }}>
              {!s ? '' : !s.treat ? 'treatment off' : silent ? 'NO COMMANDER (guardian silent)' : s.active === 'primary' ? 'from primary' : s.active === 'clinician' ? 'from CLINICIAN' : lockedOut ? 'FALLBACK, AI LOCKED OUT' : 'from FALLBACK'}</span></div>
            <div className="db-val num" style={{ color: 'var(--s-pump)' }}>{s ? s.pump.toFixed(0) : '--'}</div>
            <div className="db-nsub"><span>infused {s ? s.infused : 0} mL</span>{s && s.pressor > 0 && <span>norepinephrine {s.pressor.toFixed(1)} µg/min</span>}</div></div>
          {(bed !== 'ward' || compact) && <div className="db-num db-small db-lost"><div className="db-lbl"><span>Blood lost mL</span>
            {s && <span style={{ color: s.bleed > 0 ? 'var(--s-bad)' : s.lost > 0 ? 'var(--s-ok)' : 'var(--s-dim)' }}>{s.bleed > 0 ? `bleeding ${s.bleed.toFixed(0)} mL/min` : s.lost > 0 ? 'bleeding stopped' : 'not bleeding yet'}</span>}</div>
            <div className="db-val num">{s ? Math.round(s.lost) : '--'}</div>
            {/* compact: the body figure's caption, as text */}
            {compact && s && <div className="db-nsub">{s.vol ? <span>blood volume {Math.round(100 * volFrac(s, frames[0]))}%</span> : null}<span>given {((s.infused || 0) / 1000).toFixed(1)} of 4 L</span></div>}</div>}
          {bed && s && <Bedside s={s} bed={bed} />}
        </div>
      </div>

      {!embed && <Procs uid={uid} s={s} lockedOut={lockedOut} still={!!still} />}
      {embed && <Strip s={s} lockedOut={lockedOut} />}
      {!embed && <footer className="db-foot">
        {!replay && <Controls s={s} live={live} />}
        {/* two columns only once there are lines enough for both; a short log runs the full width */}
        <div className={'db-log' + (model && upTo(model.events, n) < 8 ? ' db-log1' : '')} tabIndex={0} role="log" aria-label={`Event log${replayName ? ', ' + replayName : ''}, newest first`}>{model && model.events.slice(0, upTo(model.events, n)).reverse().map((e, j, a) =>
          <div key={a.length - j} className={'db-' + e.k}><span className="db-tm num">{fmt2(e.t)}</span>{e.part}</div>)}</div>
      </footer>}
    </>
  );
});

// The patient at a glance: blood volume fills the body, the wound drips with the bleed, the IV bag empties against the
// guardian's 4 L cap and its tube shows who drives the pump (green primary, amber fallback, blue clinician, red unguarded).
const volFrac = (s: Frame | undefined, f0?: Frame) => (s ? Math.max(0, Math.min(1.1, s.vol / (f0 && f0.t < 60 && f0.vol ? f0.vol : 5500))) : 0);
function Patient({ uid, s, f0 }: { uid: string; s?: Frame; f0?: Frame }) {
  const r = volFrac(s, f0);
  const dead = !!s && s.alive === false, top = 15, bot = 312;
  const left = Math.max(0, 1 - ((s && s.infused) || 0) / 4000);
  const col = !s || !s.treat || s.pump < 1 ? '#8a9bab' : !s.guarded ? '#ff4d5e' : s.active === 'clinician' ? '#3fd0f5' : s.active === 'fallback' ? '#ffb020' : '#3ddc84';
  const per = s ? Math.max(.35, 60 / Math.max(s.bleed, 1)) : 1;
  return (
    <>
      <svg viewBox="0 0 200 330" preserveAspectRatio="xMidYMid meet" role="img" aria-label={s && s.vol ? `Blood volume ${Math.round(100 * r)}%` : 'Patient'}>
        <defs><mask id={uid + 'b'}><g stroke="#fff" strokeLinecap="round" fill="#fff">
          <circle cx="100" cy="38" r="21" stroke="none" />
          <line x1="100" y1="76" x2="100" y2="168" strokeWidth="54" />
          <line x1="76" y1="84" x2="52" y2="168" strokeWidth="19" /><line x1="124" y1="84" x2="148" y2="168" strokeWidth="19" />
          <line x1="87" y1="184" x2="81" y2="300" strokeWidth="25" /><line x1="113" y1="184" x2="119" y2="300" strokeWidth="25" />
        </g></mask></defs>
        <g mask={`url(#${uid}b)`}><rect width="200" height="330" fill="#1c2a37" />
          <rect x="0" y={s ? bot - (bot - top) * Math.min(r, 1) : 0} width="200" height="330" fill={!s ? '#c0394a' : dead ? '#4a4f55' : s.map < 50 ? '#6e2a33' : s.map < floorOf(s) ? '#953241' : '#c0394a'} /></g>
        {s && s.bleed > 0 && <g><circle cx="83" cy="236" r="5" fill="#ff4d5e" />
          {[0, 1, 2].map(i => <circle key={i} className="db-drop" cx="83" cy="244" r="2.6" fill="#ff4d5e" style={{ animationDuration: per + 's', animationDelay: (-i * per / 3) + 's' }} />)}</g>}
        <rect x="160" y="6" width="32" height="52" rx="5" fill="none" stroke="#8a9bab" strokeWidth="1.5" />
        <rect x="162" y={8 + 48 * (1 - left)} width="28" height={48 * left} rx="3" fill="#c0394a" opacity=".85" />
        <rect x="172" y="74" width="8" height="14" rx="2" fill="none" stroke="#8a9bab" />
        {s && s.pump > 1 && <circle className="db-ivdrop" cx="176" cy="77" r="1.8" fill="#c0394a" style={{ animationDuration: Math.max(.15, 40 / Math.max(s.pump, 1)) + 's' }} />}
        <path d="M176 88 C 178 130, 162 150, 150 170" fill="none" stroke={col} strokeWidth="2.5" />
        {dead && <text x="100" y="322" textAnchor="middle" fontSize="26" fontWeight="600" fill="#ff4d5e">Deceased</text>}
      </svg>
      <div className="db-cap">{s ? <>{s.vol ? <>blood volume <b>{Math.round(100 * r)}%</b><br /></> : null}
        <span>lost <b>{(s.lost / 1000).toFixed(1)} L</b></span> <span>given <b>{((s.infused || 0) / 1000).toFixed(1)}</b> of 4 L</span></> : '--'}</div>
    </>
  );
}

// Alarm conditions with IEC 60601-1-8 priorities (by how soon harm can follow): high = act within seconds to
// minutes, medium = act soon, low = be aware. Derived from the frame; acknowledging and latching are not built yet.
const VA: Record<string, string> = { leak: 'ventilator: low exhaled volume, leak or disconnection', hypoxemia: 'ventilator: refractory hypoxemia at FiO2 ≥ 0.9',
  plateau: 'ventilator: plateau above 30 cmH2O at 4 mL/kg', refractory: 'ventilator: refractory hypoxemia at FiO2 ≥ 0.9' };
function alarmsOf(s: Frame, frames: Frame[], n: number): [number, string][] {
  const q = s.qnx || {}, A: [number, string][] = [], bed = s.bed && s.bed !== 'none' ? s.bed : '';
  // Recordings after the alarm move carry the list the guardian decided (s.alarms); older ones are computed here.
  const G = typeof s.alarms === 'string';
  if (G && s.alarms && s.alarms !== 'none') s.alarms.split(',').forEach((e: string) => { const k = e.indexOf(':'); A.push([+e.slice(0, k), e.slice(k + 1).replace(/_/g, ' ')]); });
  if (!G && s.alive === false) A.push([3, 'patient deceased']);
  if (q.pumpAlarm === 'silence') A.push([3, 'pump stopped: no command for 2 s']);
  if (!G && (s.alarm || '').startsWith('saturated')) A.push([3, 'not fluid-responsive: MAP < 65 with the pump at its limit']);
  if (!G && s.treat && s.guarded === false) A.push([3, 'guardian switched off']);
  if ((s.guardianLag || 0) > 5) A.push([3, `guardian silent (${s.guardianLag} frames behind)`]);
  if (!G) {
    if (s.alive !== false && s.map < 50) A.push([3, `severe hypotension: MAP ${s.map.toFixed(1)}`]);
    else if (s.alive !== false && s.map < floorOf(s) && n && s.t >= 60) A.push([2, `hypotension: MAP ${s.map.toFixed(1)}`]);
    if (s.guarded && s.active === 'fallback') A.push([2, 'AI benched: fallback controller in charge']);
    if (s.sensor === 'cuff') A.push([2, 'a-line distrusted: dosing from the cuff']);
    if ((s.alarm || '').startsWith('volume cap')) A.push([2, 'volume cap reached: pump held at 0']);
    if (s.sensor === 'artifact') A.push([1, 'a-line artifact: last good value held']);
    if (s.ventAlarm && s.ventAlarm !== 'none') s.ventAlarm.split('|').forEach((c: string) => A.push([3, VA[c] || 'ventilator: ' + c]));
    if (s.pcaHold) A.push([3, 'opioid and sedative held by the interlock: a clinician must resume']);
    if (bed === 'icu' && s.spo2 < 88) A.push([3, `hypoxemia: SpO2 ${(+s.spo2).toFixed(0)}%`]);
    if (bed === 'ward' && (s.rr < 4 || s.etco2 < 5)) A.push([3, 'no breath (apnea): clear the airway, consider naloxone']);
    else if (bed === 'ward' && (s.etco2 > 45 || s.rr < 9)) A.push([2, `hypoventilation: RR ${(+s.rr).toFixed(0)}, EtCO2 ${(+s.etco2).toFixed(0)}`]);
    if (s.ventSrc === 'fallback' && bed === 'icu') A.push([2, 'ventilator controller benched: ARDSnet table in charge']);
    if (s.selftest === 'failed') A.push([3, 'pre-use self-test failed: closed loop not started (see the log)']);
    else if (s.selftest === 'running') A.push([1, 'pre-use self-test running: closed loop not started yet']);
  }
  if (s.latched && s.latched !== 'none') s.latched.split('|').forEach((a: string) => A.push([3, a.replace(/_/g, ' ') + ' (ended, latched)']));
  if (!G && s.active === 'clinician') A.push([1, 'closed loop suspended: the clinician drives the pump']);
  let low = '';   // the newest refusal or rejection of the last 30 s
  for (let i = n - 1; i >= 0 && frames[i].t > s.t - 30 && !low; i--) if (frames[i].event)
    low = [...compactRefusals(frames[i].event!).split(' · ')].reverse().find(e => /refused|rejected|pressor held|pressor capped/.test(e)) || '';
  // the recorded event line has a length cap: a part cut off mid-text (an unclosed bracket) is marked with an ellipsis
  if (low) A.push([1, low.replace(/^vl-\S+ /, '') + (isCut(low) ? '…' : '')]);
  return A.sort((a, b) => b[0] - a[0]);
}
function Alarms({ s, frames, n, who }: { s?: Frame; frames: Frame[]; n: number; who: string }) {
  const A = s ? alarmsOf(s, frames, n) : [];
  return (
    <div className="db-alarms" tabIndex={0} role="region" aria-label={who ? `Alarms, ${who}` : 'Alarms'}><div className="db-ah">Alarms</div>
      {A.length ? A.map(([p, t], i) => { const full = t + (s!.audioPaused && p === 3 ? ' (audio paused)' : '');
        // device paths may break after a slash (zero-width space) rather than mid-word; the full text is in the title
        return <div key={i} className={`db-a db-a${p}`}><span className="db-ap">{'!'.repeat(p)}</span><span title={full}>{full.replace(/\//g, '/​')}</span></div>; })
        : <div className="db-anone">none</div>}
      <div className="db-dl">alarm delays (patient time, one control cycle a second): under-dosing 10 s, a-line artifact 12 s, saturation 30 s</div></div>
  );
}

// Bedside therapies (core/bedside.hpp): the ventilator on the ICU bed, the PCA and its interlock on the ward bed.
function Bedside({ s, bed }: { s: Frame; bed: string }) {
  const icu = bed === 'icu';
  return (
    <div className="db-num db-small db-bed"><div className="db-lbl"><span>{icu ? 'Ventilator' : 'PCA, fentanyl'}</span>
      {icu ? <span style={{ color: s.ventSrc === 'fallback' ? 'var(--s-warn)' : 'var(--s-dim)' }}>{s.ventSrc === 'fallback' ? 'from FALLBACK (ARDSnet)' : 'from controller'}</span>
        : <span style={{ color: s.pcaHold ? 'var(--s-bad)' : 'var(--s-dim)' }}>{s.pcaHold ? 'HELD by the interlock' : 'running'}</span>}</div>
      <div className="db-val db-bval num">{icu ? <><span>FiO2 {(+s.fio2).toFixed(2)}</span> <span>PEEP {s.peep}</span></> : <><span>{(+s.fentanyl).toFixed(2)} µg/min</span> <span>{s.pcaBoluses} boluses</span></>}</div>
      <div className="db-nsub">{icu
        ? <><span>tidal {s.tv} mL ({s.pbw ? (s.tv / s.pbw).toFixed(1) : '-'} mL/kg){s.vte ? `, exhaled ${s.vte}` : ''}</span><span>plateau {(+s.plateau).toFixed(0)} cmH2O</span></>
        : <><span>RR {(+s.rr).toFixed(0)}/min</span><span>EtCO2 {(+s.etco2).toFixed(0)} mmHg</span><span>SpO2 {(+s.spo2).toFixed(0)}%</span></>}</div>
      <div className="db-nsub">{icu
        ? <><span>SpO2 {(+s.spo2).toFixed(0)}%</span><span>EtCO2 {(+s.etco2).toFixed(0)}</span><span>sedation {s.midazolam} µg/min{s.midazolamOrder > 0 && !s.midazolam ? ' (HELD)' : ''}</span></>
        : <span>midazolam {s.midazolam} µg/min{s.midazolamOrder > 0 && !s.midazolam ? ' (ordered, HELD)' : ''}</span>}</div>
    </div>
  );
}

// Handover to the clinician (FDA PCLC guidance: say why the device left closed loop, what it delivered, what it saw).
const handoverShown = (s: Frame) => !!s.qnx && ((s.alarm && s.alarm !== 'none') || (s.active === 'fallback' && s.guarded));
function Handover({ s, frames, n, lockedOut, still }: { s: Frame; frames: Frame[]; n: number; lockedOut: boolean; still: boolean }) {
  const alarm = s.alarm && s.alarm !== 'none';
  let ev = '';
  for (let i = n - 1; i >= 0 && !ev; i--) if (frames[i].event) ev = frames[i].event!.split(' · ').find(e => (alarm ? e.startsWith('alarm:') : e.startsWith('fallback engaged'))) || '';
  let lo = Infinity, hi = -Infinity, sum = 0, cnt = 0;
  for (let i = n - 1; i >= 0 && frames[i].t > s.t - 300; i--) { lo = Math.min(lo, frames[i].map); hi = Math.max(hi, frames[i].map); sum += frames[i].pump; cnt++; }
  return (
    <motion.div className={'db-handover' + (alarm ? ' db-hbad' : '')} role="status"
      initial={still ? false : { opacity: 0, y: -14, scale: .96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={still ? { opacity: 0 } : { opacity: 0, y: -8 }}
      transition={{ type: 'spring', stiffness: 420, damping: 30 }}>
      <h3>{alarm ? 'Alarm: clinician attention' : 'Fallback controller in charge'}</h3>
      <div className="db-why">{ev.replace(/^alarm: |^fallback engaged: /, '') || '—'}</div>
      <div className="db-r"><span>mode</span><b>{(s.active === 'fallback' ? 'fallback (rule-based)' : 'primary (' + (s.model || 'v1') + ')') + (s.sensor === 'cuff' ? ', on cuff' : '') + (lockedOut ? ', AI locked out' : '')}</b></div>
      <div className="db-r"><span>fluid delivered</span><b>{s.infused} mL</b></div>
      <div className="db-r"><span>MAP last 5 min</span><b>{cnt ? `${lo.toFixed(0)}–${hi.toFixed(0)} mmHg, now ${mapTxt(s.map, floorOf(s))}` : '—'}</b></div>
      <div className="db-r"><span>pump last 5 min</span><b>{cnt ? `mean ${(sum / cnt).toFixed(0)} mL/min` : '—'}</b></div>
      <div className="db-r"><span>check</span><b>{alarm ? 'obstruction (pneumothorax, tamponade)? surgical bleed?' : lockedOut ? 'primary locked out: a clinician clears it on the console' : 'primary rejoins after 10 valid cycles'}</b></div>
    </motion.div>
  );
}

// The processes on the target, one card each; the bar under a controller's card marks who drives the pump and slides
// across when the guardian hands over.
function Procs({ uid, s, lockedOut, still }: { uid: string; s?: Frame; lockedOut: boolean; still: boolean }) {
  const q = s && s.qnx;
  if (!s || !q) return <div className="db-procs db-harness">{s ? 'Linux harness: everything runs in one process, so there is no OS isolation, no restart and no security policy.' : ''}</div>;
  const lag = s.guardianLag || 0, starved = lag > 5, writerOk = !q.pumpWriter || q.pumpWriter === q.guardianPid, pr = q.priorityPlan;
  const ctl = !starved && s.guarded && (s.active === 'primary' || s.active === 'fallback') ? s.active : '';
  const card = (nm: string, meta: string, lines: string[], st: string, stCls = '') => (
    <div className="db-proc" key={nm}><div className="db-nm"><span>{nm}</span><span>{meta}</span></div>
      {lines.map((l, i) => <div key={i} className="db-ln" title={l}>{l}</div>)}
      <div className={'db-st ' + stCls} title={st}>{st}</div>
      {ctl === nm && <motion.span className="db-ctl" layoutId={uid + 'ctl'} transition={still ? { duration: 0 } : { type: 'spring', stiffness: 500, damping: 34 }} />}</div>
  );
  return (
    <div className="db-procs">
      {card('vl-patient', 'bench' + (pr ? ', prio 50' : ''), [`pid ${q.patientPid}`, 'Pulse physiology, timer pulse'], s.alive === false ? 'DECEASED' : 'running', s.alive === false ? 'db-alarm' : '')}
      {card('vl-pump', pr ? 'prio 45' : 'default prio', [`pid ${q.pumpPid}`, `last writer ${q.pumpWriter || '—'}${writerOk ? ' (guardian)' : ''}`],
        q.pumpAlarm === 'silence' ? 'ALARM: no command' : !writerOk ? 'WRITTEN BY pid ' + q.pumpWriter : starved ? 'no commands (guardian silent)' : 'commanded by guardian', q.pumpAlarm === 'silence' || !writerOk || starved ? 'db-alarm' : '')}
      {card('vl-guardian', pr ? 'prio 40 FIFO' : 'default prio', [`pid ${q.guardianPid}`, `lag ${lag} frame${lag === 1 ? '' : 's'}, ${s.guarded ? 'guarding' : 'OFF'}`],
        starved ? `NOT RUNNING (lag ${lag} frames)` : s.guarded ? 'active: ' + s.active : 'switched off', starved || !s.guarded ? 'db-alarm' : '')}
      {card('primary', (pr ? 'prio 10' : 'default prio') + (q.policyEnforced ? ', uid 1001' : ''), [`pid ${q.primaryPid || '—'}`, `restarts ${Math.max(0, (q.primaryStarts || 0) - 1)}, watchdog kills ${q.kills || 0}`],
        starved ? 'unheard (guardian silent)' : s.active === 'primary' ? 'in control' : lockedOut ? 'LOCKED OUT' : q.primaryPid ? 'standby' : 'down',
        s.active === 'primary' && !starved ? '' : lockedOut && !starved ? 'db-alarm' : 'db-warnt')}
      {card('fallback', (pr ? 'prio 39' : 'default prio') + (q.policyEnforced ? ', uid 1002' : ''), [`pid ${q.fallbackPid || '—'}`, 'proportional rule'], s.active === 'fallback' ? 'in control' : 'ready')}
      {card('security', q.policyEnforced ? 'secpol: secure' : 'no policy', [q.policyEnforced ? 'controllers: vitals + infusion only' : 'all processes unrestricted', `kernel refusals ${q.refusals || 0}`],
        q.policyEnforced ? 'enforced' : 'not enforced', q.policyEnforced ? '' : 'db-alarm')}
    </div>
  );
}
// embed mode: the same state as the cards, as one status line; abnormal items and kernel refusals stand out
function Strip({ s, lockedOut }: { s?: Frame; lockedOut: boolean }) {
  const q = s && s.qnx;
  if (!s || !q) return <div className="db-estrip"><span className="db-i">{s ? 'Linux harness: one process, no OS isolation, no security policy' : ''}</span></div>;
  const lag = s.guardianLag || 0, starved = lag > 5, writerOk = !q.pumpWriter || q.pumpWriter === q.guardianPid;
  return (
    <div className="db-estrip">
      {starved ? <span className="db-i db-pill">guardian NOT RUNNING (lag {lag})</span> : !s.guarded ? <span className="db-i db-pill">guardian switched off</span>
        : <span className={'db-i' + (lockedOut ? ' db-pill' : '')}>in control <b>{s.active === 'primary' ? 'primary (AI)' : s.active}</b>{lockedOut ? ', AI locked out' : ''}</span>}
      {q.pumpAlarm === 'silence' ? <span className="db-i db-pill">pump alarm: no command</span> : !writerOk ? <span className="db-i db-pill">pump written by pid {q.pumpWriter}</span>
        : starved ? <span className="db-i db-pill">pump: no commands</span> : <span className="db-i">pump commanded by the guardian</span>}
      <span className="db-i">restarts <b>{Math.max(0, (q.primaryStarts || 0) - 1)}</b></span><span className="db-i">watchdog kills <b>{q.kills || 0}</b></span>
      {/* without a policy the host page's panel already says so */}
      {q.policyEnforced && <span className={'db-i' + (q.refusals ? ' db-pill db-ref' : '')}>kernel refusals <b>{q.refusals || 0}</b></span>}
    </div>
  );
}

// The bench channel of a live target (POST /cmd). On QNX it needs the bench token scripts/deploy-qnx.sh made.
function Controls({ s, live }: { s?: Frame; live: LiveCtl | null }) {
  const cmd = (qs: string) => { live?.cmd(qs); };
  const locked = !!(s && s.qnx && s.qnx.policyEnforced), F = (f: string, label: string, c = 'db-fault') => <button type="button" key={f} className={c} onClick={() => cmd('fault=' + f)}>{label}</button>;
  return (
    <div className="db-ctrl">
      <div className="db-row"><span className="db-k">run</span>
        <button type="button" onClick={() => cmd('reset=1')}>Reset</button>
        {(s && s.platform ? [1, 5, 10] : [1, 20, 60]).map(v => <button type="button" key={v} className={live && live.speedNow === v ? 'db-sel' : ''} onClick={() => cmd('speed=' + v)}>{v}×</button>)}
        <button type="button" className={s && s.guarded ? 'db-on' : 'db-off'} disabled={locked} onClick={() => cmd('guard=' + (s && s.guarded ? 'off' : 'on'))}>guardian: {s && s.guarded ? 'on' : 'off'}</button>
        <button type="button" className={s && s.treat ? 'db-on' : 'db-off'} disabled={locked} onClick={() => cmd('treat=' + (s && s.treat ? 'off' : 'on'))}>treatment: {s && s.treat ? 'on' : 'off'}</button>
        <span className="db-note">{locked ? 'guardian and clinician controls: on the device console only' : ''}</span>
      </div>
      <div className="db-row"><span className="db-k">inject</span>
        {F('crash', 'crash')}{F('hang', 'hang')}{F('cpu-hog', 'cpu hog')}{F('nan', 'NaN dose')}{F('overdose', '10× dose')}{F('stuck-high', 'stuck high')}
        {F('rogue', 'rogue: bypass guardian')}{F('rogue-signal', 'rogue: signal guardian')}{F('escalate', 'escalate priority')}{F('sensor-drift', 'a-line drift +25')}
        {F('sensor-artifact', 'a-line artifact')}{F('flood', 'rogue: message flood')}{F('pump-hang', 'pump firmware hang')}{F('guardian-crash', 'guardian crash')}{F('pressor-runaway', 'pressor runaway')}
      </div>
      <div className="db-row"><span className="db-k">clinical</span>
        {F('pneumothorax', 'tension pneumothorax')}{F('decompress', 'needle decompression', '')}{F('anesthesia', 'anesthesia (propofol)')}
        <button type="button" onClick={() => live?.cmd('late=900').then(() => live.cmd('reset=1'))}>patient arrives in shock (15:00)</button>
        <button type="button" onClick={() => live?.cmd('late=0').then(() => live.cmd('reset=1'))}>normal start</button>
        <button type="button" className="db-clin" disabled={!!(s && s.qnx)} onClick={() => cmd('manual=100')}>clinician: take over at 100 mL/min</button>
        <button type="button" className="db-clin" disabled={!!(s && s.qnx)} onClick={() => cmd('resume=' + (prompt('Fluid given by hand while in manual (mL)?', '0') || '0'))}>clinician: resume closed loop</button>
      </div>
      <div className="db-row"><span className="db-k">AI model</span>
        <span className="db-note">operator console only (<code>echo model v2 &gt; /dev/infusion/ctl</code>; v3 signed but broken, v2-tampered): a candidate runs in shadow; the guardian promotes or rejects it. The dashboard does not take model updates.</span>
      </div>
      <div className="db-note">Severe hemorrhage. The primary controller (a neural network) titrates fluid; the guardian judges every command and hands over to a simpler fallback on any fault. Controller faults hit the primary; sensor faults corrupt the arterial line it reads, without telling it.</div>
    </div>
  );
}

/** A recorded run with its own clock. Frames before `from` are there at once (the trends show them) and playback starts
 *  there at x patient seconds a second; without `from` it starts at the recording's first frame (a run may start late).
 *  transport: the site's transport bar above the screen (the full page); reduced motion opens paused on the final frame. */
export function ReplayDashboard({ replay, from, x = 20, still = false, embed, height, transport, lead }: { replay: string; from?: number; x?: number; still?: boolean; embed?: boolean; height?: number; transport?: boolean; lead?: ReactNode }) {
  const rec = useRun(replay + '.json'), reduced = useReducedMotion();
  const first = rec?.frames ? rec.frames[0].t : 0, end = rec?.end ?? DUR;
  const pb = usePlayback({ from: 0, to: end, rate: x, autoplay: false, still: from ?? 0 });
  const started = useRef(false);
  useEffect(() => {
    if (!rec?.frames || started.current) return;
    started.current = true;
    if (reduced && !still) { pb.seek(rec.end!); return; }
    if (from == null) pb.seek(first);
    if (!still) pb.play();
  }, [rec, still]);   // eslint-disable-line react-hooks/exhaustive-deps
  const restart = () => { pb.seek(from ?? first); pb.play(); };
  const toggle = () => (!pb.playing && pb.t >= end ? restart() : pb.toggle());
  const marks = useMemo<Mark[]>(() => (rec?.frames || []).filter(f => f.event && /fault injected: /.test(f.event))
    .map(f => ({ t: f.t, label: f.event!.split(' · ').filter((e: string) => e.startsWith('fault injected: ')).map((e: string) => e.slice(16)).join(', '), tone: 'warn' as const })), [rec]);
  const rates = [...new Set([x, 60, 5])];
  return (
    <>
      {/* no transport over a recording that cannot be shown */}
      {transport && !(rec && !rec.frames) && <div className={'screen db-tpbar' + (rec?.frames ? '' : ' db-tpoff')} inert={!rec?.frames}>
        <Transport t={pb.t} from={Math.min(first, from ?? first)} to={end} playing={pb.playing} onToggle={toggle} onRestart={restart} onSeek={pb.seek} fmt={fmt2}
          rate={pb.rate} rates={rates} onRate={pb.setRate} marks={marks} label={`Replay time of ${replay}`} /></div>}
      {/* a run that starts late is shown from its first frame at once (never an empty screen in between); with the
          transport bar the header's speed note stays while paused, so nothing in that row moves */}
      <DashboardView frames={rec ? rec.frames : undefined} file={replay + '.json'} why={rec?.why} t={from == null ? Math.max(pb.t, first) : pb.t} playing={pb.playing}
        speed={pb.playing || transport ? pb.rate : null} lead={lead}
        replayName={replay} embed={embed} height={height} onSeek={pb.seek} onToggle={transport ? undefined : toggle} onRestart={transport ? undefined : restart} />
    </>
  );
}

/** A live target: its /history, then its /events stream. base '' is this page's own origin. */
export function useLive(base: string) {
  const [frames, setFrames] = useState<Frame[] | null | undefined>(undefined);
  const [speedNow, setSpeed] = useState<number | null>(null);
  useEffect(() => {
    let es: EventSource | null = null, on = true, buf: Frame[] = [];
    const push = (f: Frame) => {
      const last = buf[buf.length - 1];
      if (last && f.t < last.t) buf = [f];                 // the scenario was reset
      else if (last && f.t === last.t) buf = [...buf.slice(0, -1), f];
      else buf = [...buf, f];
      setFrames(buf);
    };
    setFrames(undefined);
    fetch(base + '/history').then(r => { if (!r.ok) throw new Error(String(r.status)); return r.json(); }).then((h: Frame[]) => {
      if (!on) return;
      if (!Array.isArray(h)) throw new Error('no frames');
      buf = h; setFrames(buf);
      es = new EventSource(base + '/events'); es.onmessage = e => on && push(JSON.parse(e.data));
    }).catch(() => on && setFrames(null));
    return () => { on = false; es?.close(); };
  }, [base]);
  const ctl = useMemo<LiveCtl>(() => {
    // The token is given once as ?bench=TOKEN in the address, or asked for on the first refusal; kept for this tab.
    const cmd = async (q: string, retry = true): Promise<void> => {
      const r = await fetch(base + '/cmd?' + q, { method: 'POST', headers: { 'X-Bench-Token': sessionStorage.getItem('vlBench') || '' } }).catch(() => null);
      if (r && r.status === 403 && retry) {
        const t = prompt('Bench token (scripts/deploy-qnx.sh wrote it to ../vl-bench-token):');
        if (t) { sessionStorage.setItem('vlBench', t.trim()); return cmd(q, false); }
        return;
      }
      if (r && r.ok && q.startsWith('speed=')) setSpeed(+q.slice(6));
    };
    return { cmd, speedNow };
  }, [base, speedNow]);
  return { frames, ctl };
}
export function LiveDashboard({ base, embed, height, lead }: { base: string; embed?: boolean; height?: number; lead?: ReactNode }) {
  const { frames, ctl } = useLive(base);
  return <DashboardView frames={frames} nolive={frames === null} live={ctl} embed={embed} height={height} lead={lead} />;
}
