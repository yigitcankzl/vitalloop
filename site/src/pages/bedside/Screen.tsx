// The monitor itself: a dark device display laid out at a fixed design size (the caller scales it), or as one column on a phone.
import { useEffect, useRef, type ReactNode } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import type { Frame } from '../../lib/rec';
import { alarms, bedOf, C, fin, floorOf, fmt2, kind, mapTxt, procs, recentEvents, RUN_LIST, STRIPS, type Model, type StripDef } from './model';

// ---------- trend strips: the recorded 1 Hz series drawn as a monitor sweep (nothing synthesised) ----------
// A 10 min sweep that overwrites itself left to right with a small erase gap ahead of the write point, a fixed scale on the
// left (values outside it are drawn at its edge). Redrawn from the frames on every frame change, so seeking shows the last
// 10 min of the recording at once and playing draws the line with the clock.
const SPAN = 600, GAPS = 7;
function drawStrip(cv: HTMLCanvasElement, S: StripDef, M: Model, idx: number, any: boolean, res: number) {
  const W = cv.clientWidth, Ht = cv.clientHeight; if (!W || !Ht) return;
  const k = Math.min(3, Math.max(1, (devicePixelRatio || 1) * res));
  if (cv.width !== Math.round(W * k) || cv.height !== Math.round(Ht * k)) { cv.width = Math.round(W * k); cv.height = Math.round(Ht * k); }
  const c = cv.getContext('2d')!; c.setTransform(k, 0, 0, k, 0, 0); c.clearRect(0, 0, W, Ht);
  const H = M.H, s = H[idx], col = S.color, G = 34, top = 26, bot = Ht - 8, PW = W - G - 10;
  const Y = (y: number) => bot - (Math.max(S.lo, Math.min(S.hi, y)) - S.lo) / (S.hi - S.lo) * (bot - top);
  const ticks = S.ticks(s);
  c.font = '500 11px Barlow, system-ui, sans-serif'; c.textBaseline = 'middle';
  // the scale: range and ticks, small, on the left; dotted grid lines at the ticks
  c.fillStyle = col; c.strokeStyle = col; c.lineWidth = 1; c.textAlign = 'right';
  c.globalAlpha = .22; c.setLineDash(S.id === 'art' ? [2, 3] : [2, 5]);
  for (const t of ticks) { c.beginPath(); c.moveTo(G, Y(t)); c.lineTo(G + PW, Y(t)); c.stroke(); }
  if (S.id === 'art' && s.target && fin(s.targetMap)) {   // the clinician's MAP target (recorded order)
    c.strokeStyle = C.target; c.globalAlpha = .4; c.setLineDash([6, 5]);
    c.beginPath(); c.moveTo(G, Y(s.targetMap)); c.lineTo(G + PW, Y(s.targetMap)); c.stroke(); c.strokeStyle = col;
  }
  c.setLineDash([]); c.globalAlpha = .6;
  c.fillText(String(S.hi), G - 6, top); c.fillText(String(S.lo), G - 6, bot);
  for (const t of ticks) c.fillText(String(t), G - 6, Y(t));
  c.globalAlpha = .3; c.fillRect(G - 2, top, 1, bot - top); c.globalAlpha = 1;
  if (!any) {   // this run never recorded the series
    c.fillStyle = '#5d6e7e'; c.textAlign = 'center'; c.font = '500 12px Barlow, system-ui, sans-serif';
    c.fillText(`${S.what}: not recorded in this run`, G + PW / 2, (top + bot) / 2);
    cv.setAttribute('aria-label', `${S.what}: not recorded in this run`); return;
  }
  const now = s.t, t0 = H[0].t, X = (tt: number) => G + (((tt - t0) % SPAN) + SPAN) % SPAN / SPAN * PW;
  const from = now - SPAN + GAPS * SPAN / PW;
  let j0 = idx; while (j0 > 0 && H[j0 - 1].t > from && H[j0 - 1].t <= now) j0--;
  for (const L of S.lines) {
    c.strokeStyle = c.fillStyle = L.color || col;
    c.lineWidth = L.w || 2; c.globalAlpha = L.a || 1; c.setLineDash(L.dash || []); c.lineJoin = 'round';
    c.beginPath();
    let pen = false, px = -1, pt = -1, last: any;
    for (let j = j0; j <= idx; j++) {
      const f = H[j], y = L.get(f), x = X(f.t);
      if (!fin(y)) { pen = false; continue; }
      if (pen && x >= px && f.t - pt <= 3) c.lineTo(x, Y(y)); else c.moveTo(x, Y(y));
      pen = true; px = x; pt = f.t; last = y;
    }
    c.stroke();
    if (L === S.lines[S.lines.length - 1] && fin(last)) { c.globalAlpha = 1; c.fillRect(X(now) - 2, Y(last) - 2, 4, 4); }   // the write point
  }
  c.globalAlpha = 1; c.setLineDash([]);
  const v = S.lines[S.lines.length - 1].get(s);
  cv.setAttribute('aria-label', `${S.what} at ${fmt2(now)}: ${fin(v) ? v.toFixed(0) : 'not in this frame'}; recorded 1 Hz trend over the last 10 minutes (waveform not recorded)`);
}
function Strip({ i, M, idx, res, children }: { i: number; M: Model; idx: number; res: number; children: ReactNode }) {
  const cv = useRef<HTMLCanvasElement>(null), S = STRIPS[i];
  const draw = useRef(() => {});
  draw.current = () => { if (cv.current) drawStrip(cv.current, S, M, idx, M.any[i], res); };
  useEffect(() => { draw.current(); }, [M, idx, res]);
  useEffect(() => {   // the phone layout resizes the strip; the page font arrives after the first draw
    const ro = new ResizeObserver(() => draw.current()); ro.observe(cv.current!);
    document.fonts?.ready.then(() => draw.current());
    return () => ro.disconnect();
  }, []);
  return <div className="bs-wave">{children}<canvas ref={cv} role="img" aria-label={S.what + ' trend'} /></div>;
}

// a value that changes state (who drives the pump, a process state): the old word leaves upward, the new one rises in (the site's word swap)
function Swap({ k, className, children }: { k: string; className?: string; children: ReactNode }) {
  const still = useReducedMotion();
  return (
    <AnimatePresence mode="popLayout" initial={false}>
      <motion.span key={k} className={className} style={{ display: 'inline-block' }} initial={still ? false : { opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0, transition: { duration: still ? 0 : .18, delay: still ? 0 : .08 } }} exit={still ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, y: -8, transition: { duration: .12 } }}>{children}</motion.span>
    </AnimatePresence>
  );
}
// a process row: when its state changes (the guardian benches the AI, a process stops answering) the row is marked in the
// new state's colour and the mark decays
function ProcRow({ p }: { p: ReturnType<typeof procs>[number] }) {
  const tr = useRef<HTMLTableRowElement>(null), was = useRef(p.state), still = useReducedMotion();
  useEffect(() => {
    if (was.current === p.state) return; was.current = p.state;
    if (still || !tr.current) return;
    const col = p.dot === 'b' ? 'rgba(255,77,94,.38)' : p.dot === 'w' ? 'rgba(255,176,32,.34)' : 'rgba(61,220,132,.26)';
    tr.current.animate([{ backgroundColor: col }, { backgroundColor: 'rgba(0,0,0,0)' }], { duration: 1400, easing: 'cubic-bezier(.2,.7,.2,1)' });
  }, [p.state, p.dot, still]);
  const k = p.dot === 'b' ? 'bad' : p.dot === 'w' ? 'warn' : 'ok';
  return (
    <tr ref={tr} title={p.role}>
      <td className="bs-nm"><span className={'bs-dot ' + p.dot} />{p.name}</td><td className="bs-pr">{p.prio}</td><td className="bs-pr">{p.uid}</td>
      <td className="bs-pid">{p.pid || '--'}</td><td className={'bs-st bs-k-' + k}><Swap k={p.state}>{p.state}</Swap></td>
    </tr>
  );
}
const N = ({ v, u }: { v: ReactNode; u?: ReactNode }) => <>{v}{u != null && <small>{u}</small>}</>;

export default function Screen({ M, idx, res, phone }: { M: Model; idx: number; res: number; phone: boolean }) {
  const still = useReducedMotion();
  const H = M.H, s: Frame = H[idx], q = s.qnx || {}, bed = bedOf(s), dead = s.alive === false, fl = floorOf(s);
  const desc = (RUN_LIST.find(r => r[0] === M.run) || [M.run, ''])[1] || M.run;
  const silent = s.guarded && (s.guardianLag || 0) > 5, lag = s.guardianLag || 0;
  const tgt = s.target && fin(s.targetMap), hasResp = fin(s.rr);
  const A = alarms(H, idx), shown = A.slice(0, 3);
  const SRC: Record<string, string> = { aline: 'a-line', cuff: 'cuff', artifact: 'artifact' };
  const pre = M.hypoPre[idx], tot = M.totPre[idx];
  const chip = (text: string, ok: boolean) => <span className={'bs-chip' + (ok ? '' : ' bad')}>{text}</span>;
  const who = (cls: string, text: string) => <Swap k={text} className={'bs-who ' + cls}>{text}</Swap>;
  const tileMap = s.map < 50 ? ' a3' : s.map < fl && s.t >= 60 ? ' a2' : '';
  const tileSpo2 = bed === 'icu' && s.spo2 < 88 ? ' a3' : '';
  const tileCo2 = bed === 'ward' && (s.rr < 4 || s.etco2 < 5) ? ' a3' : bed === 'ward' && (s.etco2 > 45 || s.rr < 9) ? ' a2' : '';
  const tr = <span className="bs-tr">trend, 1 Hz recorded</span>;

  return (
    <div className={'bs-mon' + (phone ? ' bs-phone' : '')}>
      <div className="bs-ptbar">
        <span className="bs-bed">{bed === 'icu' ? 'ICU bed' : bed === 'ward' ? 'Ward bed' : 'Fluid resuscitation'}</span>{/* the fluid pump's bed (no ICU or ward devices): the runs name no bay */}
        {/* the run's name, the scenario under it: two lines, so neither is cut short */}
        <span className="bs-scn"><b>{desc}</b> <span>{bed === 'icu' ? 'Trauma patient on a breathing machine.' : bed === 'ward' ? 'Patient on a painkiller pump (PCA).' : 'Severe bleeding, closed-loop transfusion.'} Pulse physiology on {s.platform || 'QNX 8.0'}</span></span>
        {s.qnx && chip(q.policyEnforced ? 'Security policy' : 'NO SECURITY POLICY', !!q.policyEnforced)}
        {s.qnx && chip(q.priorityPlan ? 'Priority plan' : 'FLAT PRIORITIES', !!q.priorityPlan)}
        {chip(!s.guarded ? 'GUARDIAN OFF' : silent ? 'GUARDIAN SILENT' : 'Guardian on', !!s.guarded && !silent)}
        {chip('AI model ' + (s.model || 'v1') + (s.candidate && s.candidate !== 'none' ? `, shadow ${s.candidate} ${s.shadowN}/120` : ''), true)}
        {/* the clinician's MAP order; recordings made before it existed have no target field: no chip */}
        {s.target && chip(`MAP target ${s.targetMap} (${s.target})`, true)}
        <span className="bs-clock"><small>patient time</small><span className="num">{fmt2(s.t)}</span></span>
      </div>

      {/* alarm bar (IEC 60601-1-8: high !!! red, flashes fast; medium !! yellow, flashes slow; low ! cyan, steady) */}
      <div className="bs-alarmbar" role="status" aria-label="Alarms">
        {!A.length && <div className="bs-al none"><i />No active alarms</div>}
        <AnimatePresence initial={false}>
          {shown.map((a, i) => {
            const tail = (a.lt ? ', ' + a.lt : '') + (s.audioPaused && a.p === 3 ? ' (audio paused)' : '');
            return (
              <motion.div key={a.key} className={`bs-al a${a.p}${i ? '' : ' top'}${a.lt ? ' latched' : ''}`}
                title={a.lt ? 'latched: the alarm condition ended; it stays until a clinician acknowledges it' : a.name + tail}
                initial={still ? false : { y: -64, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ opacity: 0, transition: { duration: still ? 0 : .14 } }}
                transition={{ type: 'spring', stiffness: 460, damping: 26 }}>
                <span className="bs-p">{'!'.repeat(a.p)}</span><span className="bs-at">{a.name}{tail && <span className="bs-lt">{tail}</span>}
                  {/* a latched alarm left by an injected test fault says so, with the log's times, so it does not read as a failure of the device */}
                  {a.cause && <span className="bs-cause">{a.cause}</span>}</span>
              </motion.div>
            );
          })}
        </AnimatePresence>
        {A.length > 3 && <div className="bs-al more">+{A.length - 3}</div>}
      </div>

      <div className="bs-main">
        <div className="bs-left">
          <div className="bs-row">
            <Strip i={0} M={M} idx={idx} res={res}><span className="bs-lab"><b className="bs-c-hr">HR</b>{tr}<i>ECG waveform not recorded</i></span></Strip>
            <div className="bs-tile"><div className="bs-hd bs-c-hr"><b>HR</b><span className="bs-lim" /><span className="bs-unit">bpm</span></div>
              <div className="bs-v bs-c-hr num">{fin(s.hr) ? s.hr.toFixed(0) : '--'}</div>
              {/* the recorded alarm system (core/alarms.hpp) makes no heart-rate check: say so, so a green HR is not read as checked */}
              <div className="bs-s" title="The recorded alarm system (core/alarms.hpp) makes no heart-rate check, so no HR limit is shown and HR keeps its colour">{dead ? 'patient deceased' : 'display only, no alarm'}</div></div>
          </div>
          <div className="bs-row">
            <Strip i={1} M={M} idx={idx} res={res}><span className="bs-lab"><b className="bs-c-spo2">SpO<sub>2</sub></b>{tr}<i>pleth waveform not recorded</i></span></Strip>
            <div className={'bs-tile' + tileSpo2}><div className="bs-hd bs-c-spo2"><b>SpO<sub>2</sub></b><span className="bs-lim">{bed === 'icu' ? 'alarm < 88' : ''}</span><span className="bs-unit">%</span></div>
              <div className="bs-v bs-c-spo2 num">{fin(s.spo2) ? s.spo2.toFixed(0) : '--'}</div>
              <div className="bs-s">{bed === 'icu' ? <>FiO2 <b>{(+s.fio2).toFixed(2)}</b></> : ' '}</div></div>
          </div>
          <div className="bs-row">
            <Strip i={2} M={M} idx={idx} res={res}><span className="bs-lab"><b className="bs-c-map">MAP</b>{tr}
              <i>arterial waveform not recorded</i></span></Strip>
            <div className={'bs-tile' + tileMap}><div className="bs-hd bs-c-map">
              <b>MAP{SRC[s.sensor] && <span className="bs-tag" title={s.sensor === 'cuff' ? 'a-line distrusted: dosing from the cuff' : s.sensor === 'artifact' ? 'a-line artifact: last good value held' : 'dosing from the arterial line'}>{SRC[s.sensor]}</span>}</b>
              {/* order-aware limits; recordings without an order show the default floor only */}
              <span className="bs-lim"><span>alarm &lt; {fl}</span>{tgt && <span>target {s.targetMap}</span>}</span><span className="bs-unit">mmHg, mean</span></div>
              <div className="bs-v bs-c-map num">{fin(s.map) ? mapTxt(s.map, fl) : '--'}</div>
              <div className="bs-s">{fin(s.aline) ? <>a-line <b>{s.aline.toFixed(0)}</b>{' '}cuff <b>{fin(s.nibp) ? s.nibp.toFixed(0) : '--'}</b></> : ' '}</div></div>
          </div>
          <div className="bs-row">
            <Strip i={3} M={M} idx={idx} res={res}><span className="bs-lab"><b className="bs-c-resp">EtCO<sub>2</sub>, RR</b>{tr}
              <i>capnogram not recorded</i></span>
              {hasResp && (s.rr < 1 || s.etco2 < 1) && <span className="bs-flag">APNEA</span>}</Strip>
            <div className={'bs-tile' + tileCo2}><div className="bs-hd bs-c-resp"><b>EtCO<sub>2</sub></b>
              <span className="bs-lim">{bed === 'ward' && <><span>apnea</span><span>RR &lt; 4</span></>}</span><span className="bs-unit">mmHg</span></div>
              <div className="bs-v bs-c-resp num">{hasResp ? s.etco2.toFixed(0) : ''}</div>{/* none recorded: the line under it says so */}
              <div className="bs-s">{hasResp ? <>awRR <b>{s.rr.toFixed(0)}</b> /min</> : 'not recorded in this run'}</div></div>
          </div>
          <div className="bs-second">
            <div><span className="bs-k">A-line / cuff</span><span className="bs-n num">{fin(s.aline) ? <>{s.aline.toFixed(0)}<small>/</small>{s.nibp.toFixed(0)}<small>mmHg</small></> : '--'}</span></div>
            <div><span className="bs-k">Blood in the body</span><span className="bs-n num">{fin(s.vol) ? <N v={(s.vol / 1000).toFixed(2)} u="L" /> : '--'}</span></div>
            {bed !== 'ward' && <>{/* no hemorrhage on the ward bed */}
              <div><span className="bs-k">Blood lost so far</span><span className="bs-n num bs-k-bad"><N v={((s.lost || 0) / 1000).toFixed(2)} u="L" /></span></div>
              <div><span className="bs-k">Bleeding</span><span className="bs-n num">{s.bleed > 0 ? <><span className="bs-k-bad">{s.bleed.toFixed(0)}</span><small>mL/min</small></> : <span className="bs-k-ok">none</span>}</span></div></>}
            <div><span className="bs-k">{M.ordered && !M.oneFloor ? 'Time below floor so far' : `Time MAP < ${M.ordered ? floorOf(H[0]) : 65} so far`}</span>
              <span className="bs-n num"><N v={fmt2(pre)} u={tot ? Math.round(100 * pre / tot) + '%' : ''} /></span></div>
            <div><span className="bs-k">Patient</span><span className="bs-n num">{dead ? <span className="bs-k-bad">DECEASED</span> : <span className="bs-k-ok">alive</span>}</span></div>
          </div>
        </div>

        <div className="bs-right">
          <div className="bs-sec"><div className="bs-h"><span>Fluid pump, whole blood</span>
            {!s.treat ? who('idle', 'Treatment off') : !s.guarded ? who('off', 'UNGUARDED') : s.active === 'clinician' ? who('clinician', 'Clinician, manual')
              : s.active === 'fallback' ? who('fallback', M.locked[idx] ? 'Backup, AI locked out' : 'Backup, rule-based') : who('primary', 'AI primary ' + (s.model || 'v1'))}</div>
            <div className="bs-pumpv"><span className="bs-big num">{fin(s.pump) ? s.pump.toFixed(0) : '--'}</span><span className="bs-u">mL/min</span>
              <div className="bs-side">BP drug<br /><b className="num">{s.pressor > 0 ? `${s.pressor.toFixed(1)} µg/min` : 'off'}</b></div></div>
            <div className="bs-cap"><i style={{ width: Math.min(100, (s.infused || 0) / 40) + '%' }} /></div>
            <div className="bs-capl"><span>infused {s.infused || 0} mL{s.selftest && s.selftest !== 'passed' ? `, self-test ${s.selftest}` : ''}</span><span>guardian volume cap 4 L</span></div></div>
          {bed === 'icu' && <div className="bs-sec"><div className="bs-h"><span>Breathing machine, volume control</span>{s.ventSrc === 'fallback' ? who('fallback', 'Backup, ARDSnet') : who('primary', 'AI controller')}</div>
            <div className="bs-grid">
              <div><span className="bs-k">FiO2</span><span className="bs-n num">{(+s.fio2).toFixed(2)}</span></div>
              <div><span className="bs-k">PEEP</span><span className="bs-n num"><N v={s.peep} u="cmH2O" /></span></div>
              <div><span className="bs-k">Vt set</span><span className="bs-n num"><N v={s.tv} u={s.pbw ? (s.tv / s.pbw).toFixed(1) + ' mL/kg' : 'mL'} /></span></div>
              <div><span className="bs-k">Pplat</span><span className={'bs-n num' + (s.plateau > 30 ? ' bs-held' : '')}><N v={(+s.plateau).toFixed(0)} u="cmH2O" /></span></div>
              <div><span className="bs-k">Vte exhaled</span><span className="bs-n num"><N v={s.vte || 0} u="mL" /></span></div>
              <div><span className="bs-k">Sedation</span><span className="bs-n num"><N v={s.midazolam} u={'µg/min' + (s.midazolamOrder > 0 && !s.midazolam ? ' HELD' : '')} /></span></div>
            </div>
            <div className="bs-note">Guardian envelope: Vt 4-8 mL/kg, plateau 30 cmH2O, driving pressure 15.</div></div>}
          {bed === 'ward' && <div className="bs-sec"><div className="bs-h"><span>Painkiller pump (PCA), fentanyl</span>{s.pcaHold ? who('off', 'HELD BY INTERLOCK') : who('primary', 'Running')}</div>
            <div className="bs-grid">
              <div><span className="bs-k">Basal</span><span className="bs-n num"><N v={(+s.fentanyl).toFixed(2)} u="µg/min" /></span></div>
              <div><span className="bs-k">Boluses</span><span className="bs-n num">{s.pcaBoluses}</span></div>
              <div><span className="bs-k">Midazolam</span><span className={'bs-n num' + (s.midazolamOrder > 0 && !s.midazolam ? ' bs-held' : '')}><N v={s.midazolam} u="µg/min" /></span></div>
            </div>
            <div className="bs-note">{s.pcaHold ? 'Opioid and sedative held by the respiratory interlock until a clinician resumes.' : 'Respiratory interlock: RR, EtCO2, SpO2 and MAP hold the opioid and the sedative.'}</div></div>}
          <div className="bs-sec"><div className="bs-h"><span>QNX 8.0 processes</span><span className={'bs-chip' + (q.policyEnforced ? '' : ' bad')}>{q.policyEnforced ? 'secpol: secure, procnto -P39' : 'no security policy'}</span></div>
            <table className="bs-procs"><thead><tr><th>process</th><th className="bs-pr">prio</th><th className="bs-pr">uid</th><th className="bs-pid">pid</th><th className="bs-st">state</th></tr></thead>
              <tbody>{procs(M, idx).map(p => <ProcRow key={p.name} p={p} />)}</tbody></table>
            <table className="bs-qstats"><tbody><tr><td className="bs-r">kernel refusals</td><td className="bs-r">watchdog kills</td><td className="bs-r">AI restarts</td><td className="bs-r">guardian lag</td></tr>
              <tr><td className={'bs-q num' + (q.refusals ? ' bs-k-info' : '')}>{q.refusals || 0}</td><td className="bs-q num">{q.kills || 0}</td><td className="bs-q num">{Math.max(0, (q.primaryStarts || 1) - 1)}</td>
                <td className={'bs-q num' + (lag > 5 ? ' bs-k-bad' : '')}><N v={lag} u={'frame' + (lag === 1 ? '' : 's')} /></td></tr></tbody></table></div>
          <div className="bs-log"><div className="bs-h">Event log, guardian black box</div>
            {recentEvents(H, idx).map(([t, e], i) => <div className="bs-e" key={i}><span className="num">{fmt2(t)}</span><span className={'bs-k-' + kind(e)}>{e}</span></div>)}</div>
        </div>
      </div>
    </div>
  );
}
