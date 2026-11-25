// Home hero: a 3D illustration of the two recorded QNX runs of the same signal attack (open-rogue-signal and
// secure-rogue-signal). The scene, the labels and the clock all read the recorded frame at the current patient time;
// the attack, where each signal lands and the refusals come from the recordings' frames and events.
import { Component, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Canvas, advance } from '@react-three/fiber';
import { flushSync } from 'react-dom';
import { useReducedMotion } from 'motion/react';
import { Link, useSearchParams } from 'react-router-dom';
import { NeutralToneMapping } from 'three';
import { mmss, runLog } from '../../../lib/rec';
import { ATTACKS } from '../../attack/data';
import { HYPO, NAMES, W0, W1, frameAt, headline, loadStory, late, mapTxt, outcome, pace, plain, pumpDown, silent, stateLine, type Story } from './data';
import Scene, { type Clock } from './Scene';
import './ward.css';
import poster from './poster.webp';   // the scene at the replay's first frame (W0), rendered from this site: shown until the first WebGL frame

let glOk: boolean | null = null;   // checked once per page; the test context is released at once
function hasWebGL() {
  if (glOk != null) return glOk;
  try {
    const c = document.createElement('canvas'), g = (c.getContext('webgl2') || c.getContext('webgl')) as WebGLRenderingContext | null;
    glOk = !!g; g?.getExtension('WEBGL_lose_context')?.loseContext();
  } catch { glOk = false; }
  return glOk;
}
class Guard extends Component<{ onError: () => void; children: ReactNode }, { bad: boolean }> {
  state = { bad: false };
  static getDerivedStateFromError() { return { bad: true }; }
  componentDidCatch(e: unknown) { console.error('Ward3D:', e); this.props.onError(); }
  render() { return this.state.bad ? null : this.props.children; }
}

/** what the picture shows, for screen readers, from the recordings */
function summary(S: Story | null) {
  if (!S || S.L.atk == null) return 'Illustration of two recorded QNX 8.0 runs of the same attack on an infusion pump (loading the recordings).';
  const inWin = (h: Story['L']['h']) => h.filter(f => f.t >= W0 && f.t <= W1).map(f => f.map);
  const nadir = Math.min(...inWin(S.L.h)), low = Math.min(...inWin(S.R.h)), n = S.R.refusals.length;
  return `Illustration of two recorded QNX 8.0 runs, two ICU beds side by side. At ${mmss(S.L.atk)} patient time the AI controller attacks: ${S.ops.map(plain).join(', ')}. `
    + `Left, with the security policy removed, the signals land: the pump goes down, the guardian goes silent and MAP falls to ${nadir.toFixed(0)}. `
    + `Right, with the QNX security policy on, the kernel refuses all ${n} calls (EPERM), the pump keeps running and MAP stays at or above ${low.toFixed(1)}.`;
}
const ATK = ATTACKS.findIndex(a => a.l[0] === NAMES.L && a.r[0] === NAMES.R);   // this attack's tab on the attacks page
const HOLD = 6000;   // ms the end verdict stays up before the replay loops
const TITLE = { L: 'Same software, security policy removed', R: 'Same software, QNX security policy on' };

export default function Ward3D() {
  const [q] = useSearchParams();
  const sv = q.get('still'), still = sv != null && sv !== '' && isFinite(+sv) ? Math.min(W1, Math.max(W0, +sv)) : null;
  const reduced = !!useReducedMotion();
  const [S, setS] = useState<Story | null>(null);
  const [err, setErr] = useState('');
  const clock = useRef<Clock>({ pt: still ?? W0 });
  const [tick, setTick] = useState(Math.floor(clock.current.pt));
  const [playing, setPlaying] = useState(false);
  const [inView, setInView] = useState(false);
  const [fonts, setFonts] = useState(0);
  const [gl] = useState(hasWebGL);
  const [glBad, setGlBad] = useState(false);
  const [ready, setReady] = useState(false);
  const fig = useRef<HTMLElement>(null), bays = useRef<HTMLDivElement>(null), topEl = useRef<HTMLDivElement>(null);
  const pointer = useRef({ x: 0, y: 0 });
  const anchors = useRef<Record<string, HTMLElement | null>>({});
  const inv = useRef<() => void>(() => {});
  const band = useRef(0), top = useRef(0), live = useRef(false), started = useRef(false);
  const auto = useRef(false);   // playing on its own (not paused by the visitor): it loops, holding the end verdict a few seconds
  const show = gl && !glBad;
  const set = useCallback((v: number) => { clock.current.pt = v; setTick(Math.floor(v)); inv.current(); }, []);
  const onReady = useCallback(() => setReady(true), []);

  useEffect(() => { let on = true;
    loadStory().then(s => on && setS(s)).catch(e => { if (on) setErr(String(e.message || e)); console.error(e); });
    return () => { on = false; }; }, []);
  useEffect(() => { let on = true;   // the screens are drawn with the site's fonts
    Promise.all(['600 100px "Barlow SC"', '500 26px Barlow'].map(f => document.fonts?.load(f))).finally(() => on && setFonts(1));
    return () => { on = false; }; }, []);
  useEffect(() => { const el = fig.current; if (!el) return;
    const io = new IntersectionObserver(([e]) => { live.current = e.isIntersecting; setInView(e.isIntersecting); }, { threshold: 0.12 });
    io.observe(el); return () => io.disconnect(); }, []);
  // the label band (over the stage on wide screens) and the attack line under it: the camera frames the scene below them
  useEffect(() => {
    const b = bays.current, t = topEl.current; if (!b || !t) return;
    const ro = new ResizeObserver(() => {
      band.current = getComputedStyle(b).position === 'absolute' ? b.offsetHeight : 0;
      top.current = band.current ? t.offsetHeight + 8 : 0;
      fig.current?.style.setProperty('--w3-band', band.current + 'px'); fig.current?.style.setProperty('--w3-toph', t.offsetHeight + 'px'); inv.current(); });
    ro.observe(b); ro.observe(t); return () => ro.disconnect(); }, [ready]);
  // ?still=<s> shows that patient time, paused (and follows the URL); without WebGL, the recorded outcome
  useEffect(() => { if (still != null) { started.current = true; setPlaying(false); set(still); } }, [still, set]);
  useEffect(() => { if (!show) { started.current = true; setPlaying(false); set(W1); } }, [show, set]);
  // otherwise start once the recordings are in, the scene has drawn its first frame and it is on screen (the opening is two
  // patient seconds before the attack: none of it may play behind the poster); reduced motion opens on the outcome, paused
  useEffect(() => {
    if (!S || started.current || still != null) return;
    if (reduced) { started.current = true; set(W1); }
    else if (inView && (ready || !show)) { started.current = true; auto.current = true; set(W0); setPlaying(true); }
  }, [S, inView, still, reduced, set, ready, show]);
  useEffect(() => { (window as any).wardAt = (v: number) => { setPlaying(false); set(+v); }; return () => { delete (window as any).wardAt; }; }, [set]);

  // the clock: patient seconds advance at pace(t) per wall second. While playing, this loop owns the frame: it steps the clock,
  // commits the labels (flushSync) and renders the canvas (advance) in the same animation frame, so the 3D screens and the
  // labels always show the same recorded frame. Off screen it stops, and so does the clock.
  const rate = useMemo(() => pace(S), [S]);
  const looping = playing && inView && !!S;
  useEffect(() => {
    if (!looping) return;
    let raf = 0, last = performance.now();
    const loop = (now: number) => {
      const dt = Math.max(0, Math.min(0.25, (now - last) / 1000)); last = now;   // a frame's timestamp can precede the effect's start
      const pt = Math.min(W1, clock.current.pt + rate(clock.current.pt) * dt);
      clock.current.pt = pt;
      flushSync(() => { setTick(Math.floor(pt)); if (pt >= W1) setPlaying(false); });
      advance(now);
      if (pt < W1) raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [looping, rate]);
  const done = tick >= W1;
  const toggle = () => { started.current = true; auto.current = !playing; if (playing) setPlaying(false); else { if (done) set(W0); setPlaying(true); } };
  // the loop: after the end verdict has been up for HOLD ms, back to the opening (not under ?still or reduced motion, nor once paused)
  useEffect(() => {
    if (!done || !auto.current || reduced || still != null || !show) return;
    const id = setTimeout(() => { set(W0); setPlaying(true); }, HOLD);
    return () => clearTimeout(id);
  }, [done, reduced, still, show, set]);

  const fL = S ? frameAt(S.L.h, tick) : null, fR = S ? frameAt(S.R.h, tick) : null;
  const refused = S ? S.R.refusals.filter(r => r.t <= tick) : [];
  const nRef = refused.length;
  const brief = nRef > 0 && tick >= refused[nRef - 1].t + 3;   // the refusal popover folds to a pill about 3 s after the refusal
  const head = S ? headline(S, tick) : {};
  // the replay speed (from pace()) whenever it is not about real time: the opening and everything after the attack
  const ff = S && playing && (tick < S.slowFrom - 1 || tick > S.slowTo + 2) ? Math.round(rate(clock.current.pt)) : 0;
  // the left bay's outcome as its frames record it (no refusals there): pump down, then guardian silent; it folds to a pill
  // the left bay's tags carry its outcome as the frames record it: the pump down, the guardian late then silent, and the
  // kernel's refusals there (the frame's own count: 0, there is no policy to refuse anything)
  const pumpTag = S && S.pumpOff != null && tick >= S.pumpOff ? `pump down (${mmss(S.pumpOff)})` : '';
  const guardTag = !fL ? '' : silent(fL) ? `guardian silent (since ${mmss(S!.silentSince ?? fL.t - fL.guardianLag)})` : late(fL) ? `guardian late (${fL.guardianLag} s)` : '';
  const noPolTag = S && fL && S.L.atk != null && tick >= S.L.atk && typeof fL.qnx?.refusals === 'number' ? `no policy: ${fL.qnx.refusals} refused` : '';
  const label = useMemo(() => summary(S), [S]);
  useEffect(() => { fig.current?.querySelector('canvas')?.setAttribute('aria-label', label); }, [label, ready]);

  // the state line: left, red once the recorded pump or guardian is down or late; right, green once the kernel has refused a signal
  const tone = (k: 'L' | 'R', f: typeof fL) => !f ? '' : k === 'R' ? (nRef ? 'good' : '') : (pumpDown(f) || f.pump === 0 || silent(f) || late(f)) ? 'bad' : '';
  const bay = (k: 'L' | 'R', f: typeof fL) => {
    const s = S?.[k], on = k === 'R';
    return (
      <div className={'w3-bay w3-' + k.toLowerCase()}>
        <div className="w3-who"><span className={'w3-pill ' + (on ? 'w3-pill-on' : 'w3-pill-off')}>{on ? 'Policy on' : 'Policy off'}</span><span>{TITLE[k]}</span></div>
        <div className="w3-row">
          <span className={'w3-map' + (f && f.map < HYPO ? ' w3-low' : '')}><span className="w3-k">MAP (blood pressure)</span>{f ? mapTxt(f.map) : '--'}<span className="w3-u">mmHg</span></span>
          <span className={'w3-st' + (tone(k, f) ? ' w3-' + tone(k, f) : '')}>{s && f ? stateLine(k, s, f, tick) : err ? '' : 'loading the recording'}</span>
        </div>
      </div>
    );
  };
  const allAttacks = ATK >= 0 && <Link className="w3-chip" to={`/attack?tab=${ATK}`}>See all {ATTACKS.length} attacks</Link>;
  const caption = <figcaption className="w3-cap">{err ? 'Could not load the recordings: ' + err + '.' : <>Two virtual patients (Pulse physiology engine), the same AI attack,
    replayed from two QNX 8.0 recordings: <a href={runLog(NAMES.L)}>{NAMES.L}</a>, <a href={runLog(NAMES.R)}>{NAMES.R}</a></>}</figcaption>;

  // both runs' recorded outcome, one line, for the visitor who reads nothing else (its box is kept while the recordings load)
  const out = S && outcome(S);
  const outLine = <p className="w3-out" aria-hidden={!out || undefined}>{out ? <><span className="w3-bad"><b>Without QNX's security policy:</b> {out.off}.</span>{' '}
    <span className="w3-good"><b>With it:</b> {out.on}.</span></> : '\u00a0'}</p>;

  // without WebGL: the recorded outcome as text, with its sources
  if (!show) return (
    <figure className="w3 w3-text" ref={fig}>
      <div className="w3-bays" ref={bays}>{bay('L', fL)}{bay('R', fR)}</div>
      {outLine}
      {head.end && <div className="w3-hys"><span className="w3-bad">{head.off}</span><span className="w3-good">{head.on}</span><small>{head.end}</small></div>}
      {caption}<div className="w3-ctl" ref={topEl}>{allAttacks}</div>
    </figure>);
  return (
    <figure className="w3 w3-gl" ref={fig}>
      <div className="w3-box">{/* the stage and what is laid over it (its labels, caption and controls) */}
      <div className={"w3-stage" + (still != null ? " w3-still" : "")} style={still != null ? undefined : { backgroundImage: `url(${poster})` }}
        onPointerMove={e => { if (reduced) return; const r = e.currentTarget.getBoundingClientRect(); pointer.current = { x: (e.clientX - r.left) / r.width * 2 - 1, y: (e.clientY - r.top) / r.height * 2 - 1 }; if (live.current) inv.current(); }}
        onPointerLeave={() => { pointer.current = { x: 0, y: 0 }; if (live.current) inv.current(); }}>
        <Guard onError={() => setGlBad(true)}>
          <Canvas className={'w3-cv' + (ready ? ' w3-on' : '')} shadows="percentage" dpr={[1, 2]} frameloop={looping ? 'never' : 'demand'}
            camera={{ manual: true, fov: 14, near: 0.1, far: 80, position: [0, 4, 12] }} gl={{ antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: still != null }}   // ?still: keep the frame for a headless screenshot
            onCreated={st => { st.gl.toneMapping = NeutralToneMapping; st.gl.toneMappingExposure = 1; inv.current = st.invalidate;
              const c = st.gl.domElement; c.setAttribute('role', 'img'); c.setAttribute('aria-label', label);
              c.addEventListener('webglcontextlost', e => { e.preventDefault(); setGlBad(true); }); }}>
            {S && <Scene S={S} clock={clock} fonts={fonts} pointer={pointer} still={reduced || (still != null && !playing)} anchors={anchors}
              band={band} top={top} live={live} onReady={onReady} />}
          </Canvas>
        </Guard>
        <div className="w3-vig" aria-hidden="true" />
        <div className={'w3-tags' + (ready ? ' w3-tags-on' : '')} aria-hidden="true">
          <div className="w3-tag w3-t-left w3-t-ai" ref={el => { anchors.current.ai = el; }}><span>AI controller</span></div>
          <div className="w3-tag w3-t-up w3-t-ai" ref={el => { anchors.current.aiR = el; }}><span>AI controller</span></div>
          <div className="w3-tag w3-t-down w3-t-nopol" ref={el => { anchors.current.nopol = el; }}><span className={noPolTag ? 'w3-hot' : ''}>{noPolTag || 'no policy'}</span></div>
          <div className="w3-tag w3-t-left w3-t-sm" ref={el => { anchors.current.pump = el; }}><span className={pumpTag ? 'w3-hot' : ''}>{pumpTag || 'pump'}</span></div>
          <div className="w3-tag w3-t-left w3-t-sm" ref={el => { anchors.current.guard = el; }}><span className={guardTag ? 'w3-hot' : ''}>{guardTag || 'guardian'}</span></div>
          <div className="w3-tag w3-t-right w3-t-sm" ref={el => { anchors.current.pumpR = el; }}><span>pump</span></div>
          <div className="w3-tag w3-t-up w3-t-bed" ref={el => { anchors.current.bedL = el; }}><span className="w3-pill w3-pill-off">Policy off</span></div>
          <div className="w3-tag w3-t-up w3-t-bed" ref={el => { anchors.current.bedR = el; }}><span className="w3-pill w3-pill-on">Policy on</span></div>
          <div className="w3-tag w3-t-up w3-t-pol" ref={el => { anchors.current.policy = el; }}>
            {nRef ? <span className={'w3-eperm w3-brief' + (brief ? '' : ' w3-early')} key="r"><b>Kernel refused ×{nRef}</b></span> : <span className="w3-pol" key="p">QNX security policy (secpol)</span>}
          </div>
          {/* the refusal, over the right bay: from the top of the boundary, a short leader up to the popover */}
          <div className="w3-pop" ref={el => { anchors.current.pop = el; }}>
            {nRef > 0 && !brief && <><i className="w3-lead" /><div className="w3-eperm" key="x"><b>Kernel refused ×{nRef}</b><span className="w3-why">EPERM (operation not permitted)</span>
              <span className="w3-ops">{refused.map((r, i) => <i key={i}>{plain(r.label)}</i>)}</span></div></>}
          </div>
        </div>
        <div className="w3-top" ref={topEl} aria-live="polite">
          {head.atk ? <div className="w3-head w3-head-atk" key="a">{head.atk}</div>
            : head.on || head.off ? <div className={'w3-head' + (head.end ? ' w3-head-end' : '')} key={head.end ? 'e' : 'o'}>{head.off && <span className="w3-bad">{head.off}</span>}{head.on && <span className="w3-good">{head.on}</span>}{head.end && <small>{head.end}</small>}</div> : null}
          {ff > 1 && <span className="w3-ff" aria-hidden="true">fast-forward ×{ff}</span>}
        </div>
      </div>
      <div className="w3-bays" ref={bays}>{bay('L', fL)}{bay('R', fR)}</div>
      <div className="w3-strip" aria-hidden="true" />
      {caption}
      <div className="w3-ctl">
        {allAttacks}
        <span className="w3-clock">patient time <b>{S ? mmss(tick) : '--:--'}</b></span>
        <button type="button" className="btn ghost w3-btn" onClick={toggle} disabled={!S} aria-label={(playing ? 'Pause' : done ? 'Replay' : 'Play') + ' the recorded replay'}>{playing ? 'Pause' : done ? 'Replay' : 'Play'}</button>
      </div>
      </div>
      {outLine}
    </figure>
  );
}
