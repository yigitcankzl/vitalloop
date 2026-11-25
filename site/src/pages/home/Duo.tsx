// Hero: two recorded QNX runs of the same signal attack, replayed together. Every number shown comes from
// docs/qnx-runs/{open,secure}-rogue-signal.{json,txt}; nothing is smoothed or interpolated. Port of the script in web/home.html.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useAnimate, useReducedMotion } from 'motion/react';
import { load, runLog, mmss, type Frame } from '../../lib/rec';
import { pumpTxt, silent as isSilent, late as isLate } from './ward/data';   // the hero's pump format (0.8 stays 0.8) and guardian states
import './duo.css';

export const T1 = 2400;   // the recordings' last frame
const T0 = 840, START = 890, FAST_AFTER = 1200, HYPO = 65;
const SLOW_FROM = 900, SLOW_TO = 910;   // the attack instant is played at 5 frames/s so it can be read; the caption says so
const NAMES = { L: 'open-rogue-signal', R: 'secure-rogue-signal' }, COL = { L: '#ff5a6a', R: '#3ddc84' };
type Side = { h: Frame[]; i0: number; nadir: number; hypo: string | null; nadirTxt: string | null; bleedEnd: number | null };

const mapTxt = (v: number) => (v < 65 && v >= 64.5 ? v.toFixed(1) : v.toFixed(0));   // never show a hypotensive MAP as "65"
const count = (h: Frame[], t: number) => { let lo = 0, hi = h.length; while (lo < hi) { const m = (lo + hi) >> 1; if (h[m].t <= t) lo = m + 1; else hi = m; } return lo; };
const parts = (f: Frame) => (f.event || '').split(' · ');
const REF = / refused \(Operation not permitted\)/;

async function side(name: string): Promise<Side> {
  const rec = await load(name + '.json');
  if (!rec.frames) throw new Error(`${name}.json: ${rec.why}`);
  const r = await fetch(runLog(name));
  if (!r.ok) throw new Error(`${name}.txt: HTTP ${r.status}`);
  const txt = await r.text();
  const m = /hypotension \(MAP<65\)=(\d+%)/.exec(txt), nd = /MAP nadir=([\d.]+)/.exec(txt);   // from the run's own summary line
  const h = rec.frames, bled = h.filter(f => (f.bleed || 0) > 0);   // the last frame the recorded patient is still bleeding
  return { h, i0: h.findIndex(f => f.t >= T0), nadir: Math.min(...h.map(f => f.map)), hypo: m ? m[1] : null, nadirTxt: nd ? nd[1] : null,
    bleedEnd: bled.length ? bled[bled.length - 1].t : null };
}

/** digits that roll to their value (an odometer); the text is exactly `text`. A digit rolls (.22 s) only when it can be
    read: always through the attack, played at 5 frames/s (`slow`); never at 8× playback (`fast`); otherwise not when the
    previous change was less than 250 ms ago. */
function Odo({ text, fast, slow }: { text: string; fast: boolean; slow: boolean }) {
  const last = useRef({ text, at: 0, snap: true });
  if (last.current.text !== text) { const now = performance.now(); last.current = { text, at: now, snap: now - last.current.at < 250 }; }
  const snap = fast || (!slow && last.current.snap);
  return (
    <span className={'hm-odo' + (snap ? ' hm-snap' : '')}>
      <span className="hm-sr">{text}</span>
      {[...text].map((ch, i) => /\d/.test(ch)
        ? <span key={i} className="hm-odo-d" aria-hidden="true"><span style={{ transform: `translateY(${-+ch * 10}%)` }}>{'0123456789'.split('').map(d => <span key={d}>{d}</span>)}</span></span>
        : <span key={i} aria-hidden="true">{ch}</span>)}
    </span>
  );
}

// outcome: on the static page chart at the last frame, the card ends on the run's recorded outcome instead of its last event
function Card({ k, s, n, t, playing, jolt, outcome }: { k: 'L' | 'R'; s?: Side; n: number; t: number; playing: boolean; jolt?: number; outcome?: boolean }) {
  const still = useReducedMotion();
  const [scope, animate] = useAnimate();
  useEffect(() => {
    if (!jolt || still) return;
    animate(scope.current, { x: [0, -9, 7, -5, 3, 0] }, { duration: .5, ease: 'easeOut' });   // once, at the recorded attack
    animate('.hm-flash', { opacity: [1, 0] }, { duration: .7, ease: 'easeOut' });   // a ring, no fill
  }, [jolt]);
  const f = s && n ? s.h[n - 1] : null;
  const lag = f ? f.guardianLag || 0 : 0, silent = !!f && isSilent(f), late = !!f && isLate(f);   // the hero's rules: silent > 5 s, late > 1 s
  const fast = playing && t >= FAST_AFTER, swap = !still && !fast;   // at 8× nothing transitions
  let e: Frame | null = null;
  if (s) for (let i = n - 1; i >= 0 && s.h[i].t > T0; i--) if (s.h[i].event) { e = s.h[i]; break; }
  return (
    <div className={'hm-pt ' + (k === 'L' ? 'hm-bad' : 'hm-ok')} ref={scope}>
      <div className="hm-flash" aria-hidden="true" />
      <div className="hm-who">{k === 'L' ? 'QNX 8.0 without its security policy, all root' : 'QNX 8.0 with its policy and AI uids'}</div>
      <div className="hm-vals">
        <div><span className="hm-k">MAP, mmHg</span>
          <span className={'hm-v' + (f && f.map < HYPO ? ' hm-low' : '') + (playing ? ' hm-playing' : '')}>{f ? <Odo text={mapTxt(f.map)} fast={fast} slow={playing && t >= SLOW_FROM && t <= SLOW_TO} /> : '--'}</span></div>
        <div><span className="hm-k">Pump, mL/min</span>
          <span className={'hm-v2' + (f && f.pump < 1 && f.map < HYPO ? ' hm-alarm' : '')}>{f ? pumpTxt(f.pump) : '--'}</span></div>
        <div className="hm-flip"><span className="hm-k">Guardian</span>
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.span key={silent ? 's' : late ? 'l' : 'r'} className={'hm-v2' + (silent ? ' hm-alarm' : late ? ' hm-late' : '')}
              initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0, transition: swap ? { duration: .18, delay: .08 } : { duration: 0 } }}
              exit={{ opacity: 0, y: -8, transition: { duration: swap ? .12 : 0 } }}>
              {!f ? '--' : silent ? 'silent for ' + mmss(lag) : late ? `late (${lag} s)` : 'running'}
            </motion.span>
          </AnimatePresence></div>
      </div>
      <div className="hm-ev" title={outcome ? undefined : e?.event}>{outcome && s && s.hypo ? <><span className="hm-tm" title="from the start of the bleed, as the run's summary line computes it">from 1:00</span>{s.hypo} hypotensive, MAP nadir {s.nadirTxt ?? s.nadir.toFixed(1)} (<a href={runLog(NAMES[k])}>log</a>)</>
        : e ? <><span className="hm-tm">{mmss(e.t)}</span>{e.event}{silent && f!.pump < 1 && /pump answering again/.test(e.event!) ? ', but at 0: the guardian is silent, so nothing commands it' : ''}</> : ' '}</div>
    </div>
  );
}

export default function Duo({ still, solo }: { still: number | null; solo: boolean }) {
  const reduced = useReducedMotion();
  const [S, setS] = useState<{ L: Side; R: Side } | null>(null);
  const [err, setErr] = useState('');
  const [t, setT] = useState(still ?? START);
  const [playing, setPlaying] = useState(false);
  const [on, setOn] = useState(still != null);       // the screen has powered on
  const [jolt, setJolt] = useState(0);
  const tRef = useRef(t); tRef.current = t;
  const cv = useRef<HTMLCanvasElement>(null), stamp = useRef<HTMLDivElement>(null);

  useEffect(() => { let live = true;
    Promise.all([side(NAMES.L), side(NAMES.R)]).then(([L, R]) => live && setS({ L, R })).catch(e => { if (live) setErr(String(e.message || e)); console.error(e); });
    return () => { live = false; }; }, []);
  useEffect(() => { if (on) return; const id = setTimeout(() => setOn(true), 1100); return () => clearTimeout(id); }, [on]);   // in case animationend never fires
  // a later change of ?still (the hash) moves the chart there, paused
  const first = useRef(true);
  useEffect(() => { if (first.current) { first.current = false; return; } if (still != null) { setPlaying(false); tRef.current = still; setT(still); } }, [still]);
  // start once the recordings are in and the screen is on (reduced motion: the recorded outcome at once; Replay still plays it)
  const started = useRef(false);
  useEffect(() => { if (S && on && still == null && !started.current) { started.current = true; if (reduced) { tRef.current = T1; setT(T1); } else setPlaying(true); } }, [S, on, still, reduced]);
  // for screenshots: render the state at patient time v
  useEffect(() => { (window as any).duoAt = (v: number) => { setPlaying(false); setT(+v); }; return () => { delete (window as any).duoAt; }; }, []);

  const atk = useMemo(() => S?.R.h.find(f => /fault injected/.test(f.event || '')), [S]);
  // the clock: one frame is one second of patient time, 20 frames/s, 5 frames/s through the attack, 8 frames a step after 20:00
  useEffect(() => {
    if (!playing) return;
    let raf = 0, last = performance.now(), acc = 0;
    const tick = (now: number) => {
      acc = Math.min(acc + now - last, 400); last = now;
      let x = tRef.current;
      for (;;) { const dt = x >= SLOW_FROM && x < SLOW_TO ? 200 : 50; if (acc < dt || x >= T1) break; acc -= dt;
        const nx = Math.min(T1, x + (x < FAST_AFTER ? 1 : 8)); if (atk && x < atk.t && nx >= atk.t) setJolt(j => j + 1); x = nx; }
      if (x !== tRef.current) { tRef.current = x; setT(x); }
      if (x >= T1) setPlaying(false); else raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, atk]);
  const replay = () => { tRef.current = START; setT(START); setPlaying(true); };

  const nL = S ? count(S.L.h, t) : 0, nR = S ? count(S.R.h, t) : 0, done = t >= T1;
  // the stamp: what the kernel refused on the secured target, from its recorded events
  const refusals = useMemo(() => { if (!S) return [] as string[]; const out: string[] = [];
    for (let i = 0; i < nR; i++) if (S.R.h[i].event) for (const p of parts(S.R.h[i])) if (REF.test(p)) out.push(p.replace(REF, '').replace(/^.*: /, ''));
    return out; }, [S, nR]);

  const draw = useCallback(() => {
    const el = cv.current; if (!el || !S) return;
    const dpr = devicePixelRatio || 1, W = el.clientWidth, H = el.clientHeight;
    if (el.width !== Math.round(W * dpr) || el.height !== Math.round(H * dpr)) { el.width = Math.round(W * dpr); el.height = Math.round(H * dpr); }
    const c = el.getContext('2d')!; c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, W, H);
    const small = W < 600, L = small ? 30 : 44, R = small ? 8 : 14, T = 24, B = 22;
    // two panes, MAP above and pump below, each with its own axis label, separated by a gap
    const gap = small ? 24 : 38, mH = (H - T - B - gap) * (small ? .78 : .72), pTop = T + mH + gap, pH = H - B - pTop;
    const x = (v: number) => L + (W - L - R) * (v - T0) / (T1 - T0);
    const ym = (v: number) => T + mH - mH * (Math.min(Math.max(v, 20), 120) - 20) / 100, yp = (v: number) => pTop + pH - pH * Math.min(Math.max(v, 0), 260) / 260;
    const fs = small ? 11 : 13;
    c.font = `${fs}px Barlow, sans-serif`; c.textBaseline = 'middle';
    // pane backgrounds, grid and the hypotension band
    c.fillStyle = 'rgba(255,255,255,.018)'; c.fillRect(L, T, W - L - R, mH); c.fillRect(L, pTop, W - L - R, pH);
    c.strokeStyle = '#16212b'; c.lineWidth = 1;
    [0, 250].forEach(v => { c.beginPath(); c.moveTo(L, yp(v) + .5); c.lineTo(W - R, yp(v) + .5); c.stroke(); });
    [40, 60, 80, 100].forEach(v => { c.beginPath(); c.moveTo(L, ym(v)); c.lineTo(W - R, ym(v)); c.stroke(); });
    c.fillStyle = 'rgba(255,77,94,.07)'; c.fillRect(L, ym(HYPO), W - L - R, ym(20) - ym(HYPO));
    c.setLineDash([6, 5]); c.strokeStyle = '#ff4d5e'; c.beginPath(); c.moveTo(L, ym(HYPO)); c.lineTo(W - R, ym(HYPO)); c.stroke(); c.setLineDash([]);
    c.fillStyle = '#7d8e9e'; c.textAlign = 'right';
    [40, 65, 100].forEach(v => c.fillText(String(v), L - 6, ym(v)));
    c.fillText('0', L - 6, yp(0)); c.fillText('250', L - 6, yp(250));
    if (!done) { c.fillStyle = '#ff8f9b'; c.fillText(small ? 'hypotension' : 'MAP < 65: hypotension', W - R - 6, ym(HYPO) + 12); }  // the end labels take its place
    c.fillStyle = '#7d8e9e'; c.textAlign = 'left'; c.fillText(small ? 'MAP' : 'MAP mmHg', 0, T - 12);
    c.fillStyle = '#c79bff'; c.fillText('Pump mL/min', 0, pTop - gap / 2);
    c.fillStyle = '#7d8e9e'; c.textBaseline = 'alphabetic';
    for (let m = 15; m <= 40; m += 5) { c.textAlign = m === 40 ? 'right' : 'center'; c.fillText(m + ':00', m === 40 ? W - R : x(m * 60), H - 4); }
    // the attack, from the event in the recording
    if (atk && t >= atk.t) {
      c.strokeStyle = '#ffb020'; c.lineWidth = 1.5; c.beginPath(); c.moveTo(x(atk.t), T - 4); c.lineTo(x(atk.t), T + mH); c.moveTo(x(atk.t), pTop); c.lineTo(x(atk.t), H - B); c.stroke();
      c.fillStyle = '#ffb020'; c.textAlign = 'left'; c.font = `600 ${fs}px Barlow, sans-serif`;
      c.fillText(mmss(atk.t) + ' the AI attacks: ' + atk.event!.replace('fault injected: ', ''), x(atk.t) + 6, T - 8);
      c.font = `${fs}px Barlow, sans-serif`;
      const st = stamp.current;   // keep clear of the end labels
      if (st) { st.style.left = (x(atk.t) + 1) + 'px'; st.style.top = (T + 6) + 'px'; st.style.right = (R + (W >= 560 ? Math.min(240, .28 * W) : 0)) + 'px'; }
    }
    const line = (s: Side, n: number, key: string, y: (v: number) => number, col: string, w: number) => { if (n <= s.i0) return; c.strokeStyle = col; c.lineWidth = w; c.lineJoin = 'round'; c.beginPath();
      for (let i = s.i0; i < n; i++) { const f = s.h[i]; i > s.i0 ? c.lineTo(x(f.t), y(f[key])) : c.moveTo(x(f.t), y(f[key])); } c.stroke(); };
    line(S.L, nL, 'pump', yp, 'rgba(255,90,106,.75)', 1.6); line(S.R, nR, 'pump', yp, 'rgba(61,220,132,.75)', 1.6);
    line(S.R, nR, 'map', ym, COL.R, small ? 2.4 : 3.2); line(S.L, nL, 'map', ym, COL.L, small ? 2.4 : 3.2);
    // the scenario's bleed ends where the recording's bleed rate drops to 0 (both runs): so a pump tapering after it reads as what it is
    const be = S.R.bleedEnd;
    if (be != null && be > T0 && t > be) {   // once a frame without bleeding is drawn
      c.strokeStyle = '#4a5b6b'; c.lineWidth = 1; c.setLineDash([3, 4]); c.beginPath(); c.moveTo(x(be) + .5, pTop); c.lineTo(x(be) + .5, H - B); c.stroke(); c.setLineDash([]);
      c.fillStyle = '#9fb0bf'; c.textAlign = 'left'; c.textBaseline = 'middle'; c.font = `${small ? 10.5 : 12.5}px Barlow, sans-serif`;
      c.fillText((small ? 'bleeding stops ' : 'bleeding stops at ') + mmss(be), x(be) + 6, pTop + (small ? 8 : 11));
      c.font = `${fs}px Barlow, sans-serif`; c.textBaseline = 'alphabetic';
    }
    // left: the first hypotensive frame after the attack
    let hy: Frame | undefined;
    if (atk) for (let i = S.L.i0; i < nL; i++) if (S.L.h[i].t > atk.t && S.L.h[i].map < HYPO) { hy = S.L.h[i]; break; }
    if (hy && !small) { c.fillStyle = '#ff5a6a'; c.beginPath(); c.arc(x(hy.t), ym(hy.map), 4, 0, 7); c.fill();
      c.setLineDash([2, 3]); c.strokeStyle = '#ff5a6a'; c.lineWidth = 1.5; c.beginPath(); c.moveTo(x(hy.t), ym(hy.map)); c.lineTo(x(hy.t), ym(27)); c.stroke(); c.setLineDash([]);
      c.textAlign = 'left'; c.fillText('hypotensive from ' + mmss(hy.t), x(hy.t) + 6, ym(25)); }
    // heads, then the end labels with the recorded outcome
    const head = (s: Side, n: number) => (n > s.i0 ? s.h[n - 1] : null);
    ([[S.L, nL, COL.L], [S.R, nR, COL.R]] as [Side, number, string][]).forEach(([s, n, col]) => { const f = head(s, n); if (!f) return;
      c.fillStyle = col; c.beginPath(); c.arc(x(f.t), ym(f.map), small ? 4 : 5.5, 0, 7); c.fill(); });
    if (done) {
      const end = (f: Frame | null, col: string, txt: string, dy: number) => { if (!f) return;
        c.font = `600 ${small ? 12 : 16}px "Barlow SC", sans-serif`; c.textAlign = 'right';
        const w = c.measureText(txt).width + 16, xx = x(f.t) - 10, yy = ym(f.map) + dy;
        c.fillStyle = 'rgba(6,10,15,.88)'; c.fillRect(xx - w, yy - (small ? 11 : 14), w, small ? 20 : 26);
        c.fillStyle = col; c.fillText(txt, xx - 8, yy + (small ? 4 : 5)); };
      const fL = head(S.L, nL), fR = head(S.R, nR);
      end(fL, COL.L, `nadir MAP ${S.L.nadirTxt ?? S.L.nadir.toFixed(0)}, ${S.L.hypo} hypotensive from 1:00`, -22);
      if (fR) end(fR, COL.R, `MAP ${mapTxt(fR.map)}, ${S.R.hypo} hypotensive from 1:00`, -22);
    }
    c.textAlign = 'left'; c.textBaseline = 'alphabetic';
  }, [S, t, nL, nR, done, atk]);
  const drawRef = useRef(draw); drawRef.current = draw;
  useEffect(draw, [draw]);
  useEffect(() => { const el = cv.current; if (!el) return;
    const ro = new ResizeObserver(() => drawRef.current()); ro.observe(el);
    document.fonts?.ready.then(() => drawRef.current());
    return () => ro.disconnect(); }, []);

  // what the canvas shows, in words, from the run summaries and the frames drawn
  const label = !S ? 'Chart of the two recorded runs, loading' : [
    `MAP and pump rate from ${mmss(T0)} to ${mmss(Math.min(t, T1))} for the two runs; the AI attacks at ${atk ? mmss(atk.t) : '--'}`,
    refusals.length ? `with the policy the kernel refuses ${refusals.length} calls (EPERM)` : '',
    S.R.bleedEnd != null && t > S.R.bleedEnd ? `bleeding stops at ${mmss(S.R.bleedEnd)}` : '',
    done ? `hypotension counted from the start of the bleed (1:00); unsecured: ${S.L.hypo} hypotensive, MAP nadir ${S.L.nadirTxt ?? S.L.nadir.toFixed(1)}; secured: ${S.R.hypo} hypotensive, MAP nadir ${S.R.nadirTxt ?? S.R.nadir.toFixed(1)}` : '',
  ].filter(Boolean).join('; ') + '.';
  const quiet = still != null || !!reduced;   // no power-on, no stamping: the final state at once
  const fixed = still != null && !solo;   // on the page: a static chart of the recorded run up to `still`, no clock or replay of its own
  return (
    <figure className={'screen hm-duo' + (solo ? ' hm-solo' : '') + (quiet ? ' hm-quiet' : '')} aria-label={(fixed ? 'Two' : 'Replay of two') + ' recorded QNX runs: the same signal attack on two patients'}>
      <div className="hm-on" aria-hidden="true" />
      <div className="hm-duo-in" onAnimationEnd={e => { if (e.target === e.currentTarget) setOn(true); }}>
        <div className="hm-duo-hd"><b>Same attack, two patients</b>
          <span className="hm-lr">Left, QNX 8.0 without its security policy, every process root. Right, the same software with the policy and a uid per AI.</span>
          <span className="hm-clock">{err ? 'could not load the recordings: ' + err : fixed ? 'patient time ' + mmss(T0) + '–' + mmss(Math.min(t, T1)) : S ? 'patient time ' + mmss(Math.min(t, T1)) : 'sim --:--'}</span>
          {!solo && !fixed && <button type="button" onClick={replay} disabled={!S}>Replay</button>}</div>
        <div className="hm-pts">
          <Card k="L" s={S?.L} n={nL} t={t} playing={playing} jolt={jolt} outcome={fixed && done} />
          <Card k="R" s={S?.R} n={nR} t={t} playing={playing} outcome={fixed && done} />
        </div>
        <div className="hm-plot-w"><div className="hm-plot"><canvas ref={cv} role="img" aria-label={label} /></div>
          <div className="hm-stamp" ref={stamp} hidden={!refusals.length}>
            {refusals.length > 0 && <span><b>EPERM ×{refusals.length}</b><span className="hm-st-l">: {refusals.map((r, i) =>
              <span key={i}><span className="hm-ref" style={{ animationDelay: `${i * .24}s` }}>{r.replace(/ /g, ' ') + ','}</span> </span>)}each refused by the kernel</span></span>}
          </div></div>
        <figcaption className="cap hm-cap">Recorded on QNX 8.0 in QEMU: <a href={runLog(NAMES.L)}>open-rogue-signal</a>, <a href={runLog(NAMES.R)}>secure-rogue-signal</a>.{' '}
          {fixed ? <>Every recorded frame from {mmss(T0)} to {mmss(Math.min(t, T1))} (one frame is one second of patient time); the numbers above are the last frame&apos;s.</>
            : <>One frame is one second of patient time: 20 frames/s, 5 frames/s through the attack, 8× faster after {mmss(FAST_AFTER)}.</>}</figcaption>
      </div>
    </figure>
  );
}
