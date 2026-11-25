// Home hero: a 3D illustration of the two recorded QNX runs of the same signal attack (open-rogue-signal and
// secure-rogue-signal). The scene, the labels and the clock all read the recorded frame at the current patient time;
// the attack, where each signal lands and the refusals come from the recordings' frames and events.
import { Component, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Canvas, advance } from '@react-three/fiber';
import { flushSync } from 'react-dom';
import { useReducedMotion } from 'motion/react';
import { Link, useSearchParams } from 'react-router-dom';
import { NeutralToneMapping } from 'three';
import { mmss, runLog } from '../../../lib/rec';
import { ATTACKS } from '../../attack/data';
import { BLEED_FROM, HYPO, NAMES, W0, W1, frameAt, headline, loadStory, late, mapTxt, moments, outcome, pace, plain, pumpDown, silent, stateLine, type Story } from './data';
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
  const fig = useRef<HTMLElement>(null);
  const pointer = useRef({ x: 0, y: 0 });
  const anchors = useRef<Record<string, HTMLElement | null>>({});
  const inv = useRef<() => void>(() => {});
  // nothing is laid over the top of the stage any more (the labels sit in the window's bar), so the camera frames the whole stage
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
  // the left bay's outcome as its frames record it (no refusals there): pump down, then guardian silent; it folds to a pill
  // the left bay's tags carry its outcome as the frames record it: the pump down, the guardian late then silent, and the
  // kernel's refusals there (the frame's own count: 0, there is no policy to refuse anything)
  const pumpTag = S && S.pumpOff != null && tick >= S.pumpOff ? `pump down (${mmss(S.pumpOff)})` : '';
  const guardTag = !fL ? '' : silent(fL) ? `guardian silent (since ${mmss(S!.silentSince ?? fL.t - fL.guardianLag)})` : late(fL) ? `guardian late (${fL.guardianLag} s)` : '';
  const noPolTag = S && fL && S.L.atk != null && tick >= S.L.atk && typeof fL.qnx?.refusals === 'number' ? `no policy: ${fL.qnx.refusals} refused` : '';
  const label = useMemo(() => summary(S), [S]);
  useEffect(() => { fig.current?.querySelector('canvas')?.setAttribute('aria-label', label); }, [label, ready]);
  const scenes = useMemo(() => moments(S), [S]);
  // a scene: jump to its start and play from there (paused under reduced motion)
  const seek = (t: number) => { started.current = true; auto.current = false; set(t); if (!reduced) setPlaying(t < W1); };

  // the window's bar: who each bed is and its MAP, as recorded at the current frame
  const bay = (k: 'L' | 'R', f: typeof fL) => (
    <div className={'w3-bay w3-' + k.toLowerCase()}>
      <span className="w3-who"><b className={k === 'R' ? 'w3-on' : 'w3-off'}>{k === 'R' ? 'Policy on' : 'Policy off'}</b> {TITLE[k]}</span>
      <span className={'w3-map' + (f && f.map < HYPO ? ' w3-low' : '')}><span className="sr">MAP (blood pressure) </span>{f ? mapTxt(f.map) : '--'}<small>MAP mmHg</small></span>
    </div>
  );
  // the subtitle: what the AI attempts, then what each bed is doing (the state lines), and at the end each run's share of time hypotensive
  const line = (k: 'L' | 'R', f: typeof fL) => (S && f ? stateLine(k, S[k], f, tick) : '');
  const cap = err ? 'Could not load the recordings: ' + err + '.' : !S ? 'Loading the two recordings'
    : head.atk ? head.atk
    : done && head.end ? `Hypotensive after the bleed began (${mmss(BLEED_FROM)}): ${head.off}, ${head.on}.`
    : tick < S.slowFrom ? 'Two beds, the same AI, the same code. Only the right one runs the QNX security policy.'
    : `Policy off: ${line('L', fL)}. Policy on: ${line('R', fR)}.`;
  // what a screen reader hears: the moments, not every second of the state lines
  const said = !S ? '' : head.atk ? head.atk : head.off || head.on ? [head.off, head.on].filter(Boolean).join('. ') : '';

  const out = S && outcome(S);
  const end = (
    <div className="w3-end">
      {out ? <p><span className="w3-bad">Without QNX's security policy: {out.off}.</span> <span className="w3-good">With it: {out.on}.</span></p> : <p>{cap}</p>}
      <div>{ATK >= 0 && <Link className="pill fill" to={`/attack?tab=${ATK}`}>See all {ATTACKS.length} attacks</Link>}
        {show && <button type="button" className="pill line" onClick={() => { auto.current = false; set(W0); setPlaying(true); }}>Replay</button>}</div>
    </div>
  );
  const sources = <figcaption className="cap w3-cap">Two virtual patients (Pulse physiology engine), the same AI attack, replayed from two QNX 8.0 recordings:{' '}
    <a href={runLog(NAMES.L)}>{NAMES.L}</a> and <a href={runLog(NAMES.R)}>{NAMES.R}</a>. Pick a scene to jump to it.</figcaption>;
  const bar = <div className="w3-bays">{bay('L', fL)}{bay('R', fR)}</div>;

  // without WebGL: the window with the recorded outcome as text
  if (!show) return (
    <figure className="w3 w3-text" ref={fig}>
      <div className="w3-win">{bar}<div className="w3-stage w3-flat">{end}</div></div>
      {sources}
    </figure>);
  return (
    <figure className="w3 w3-gl" ref={fig}>
      <div className="w3-win">
        {bar}
        <div className={'w3-stage' + (still != null ? ' w3-still' : '')} style={still != null ? undefined : { backgroundImage: `url(${poster})` }}
          onPointerMove={e => { if (reduced) return; const r = e.currentTarget.getBoundingClientRect(); pointer.current = { x: (e.clientX - r.left) / r.width * 2 - 1, y: (e.clientY - r.top) / r.height * 2 - 1 }; if (live.current) inv.current(); }}
          onPointerLeave={() => { pointer.current = { x: 0, y: 0 }; if (live.current) inv.current(); }}>
          <Guard onError={() => setGlBad(true)}>
            <Canvas className={'w3-cv' + (ready ? ' w3-ready' : '')} shadows="percentage" dpr={[1, 2]} frameloop={looping ? 'never' : 'demand'}
              camera={{ manual: true, fov: 14, near: 0.1, far: 80, position: [0, 4, 12] }} gl={{ antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: still != null }}   // ?still: keep the frame for a headless screenshot
              onCreated={st => { st.gl.toneMapping = NeutralToneMapping; st.gl.toneMappingExposure = 1; inv.current = st.invalidate;
                const c = st.gl.domElement; c.setAttribute('role', 'img'); c.setAttribute('aria-label', label);
                c.addEventListener('webglcontextlost', e => { e.preventDefault(); setGlBad(true); }); }}>
              {S && <Scene S={S} clock={clock} fonts={fonts} pointer={pointer} still={reduced || (still != null && !playing)} anchors={anchors}
                band={band} top={top} live={live} onReady={onReady} />}
            </Canvas>
          </Guard>
          <div className={'w3-tags' + (ready ? ' w3-tags-on' : '')} aria-hidden="true">
            <div className="w3-tag w3-t-left w3-t-ai" ref={el => { anchors.current.ai = el; }}><span>AI controller</span></div>
            <div className="w3-tag w3-t-up w3-t-ai" ref={el => { anchors.current.aiR = el; }}><span>AI controller</span></div>
            <div className="w3-tag w3-t-down w3-t-nopol" ref={el => { anchors.current.nopol = el; }}><span className={noPolTag ? 'w3-hot' : ''}>{noPolTag || 'no policy'}</span></div>
            <div className="w3-tag w3-t-left w3-t-sm" ref={el => { anchors.current.pump = el; }}><span className={pumpTag ? 'w3-hot' : ''}>{pumpTag || 'pump'}</span></div>
            <div className="w3-tag w3-t-left w3-t-sm" ref={el => { anchors.current.guard = el; }}><span className={guardTag ? 'w3-hot' : ''}>{guardTag || 'guardian'}</span></div>
            <div className="w3-tag w3-t-right w3-t-sm" ref={el => { anchors.current.pumpR = el; }}><span>pump</span></div>
            <div className="w3-tag w3-t-up w3-t-bed" ref={el => { anchors.current.bedL = el; }}><span>Policy off</span></div>
            <div className="w3-tag w3-t-up w3-t-bed" ref={el => { anchors.current.bedR = el; }}><span>Policy on</span></div>
            <div className="w3-tag w3-t-up w3-t-pol" ref={el => { anchors.current.policy = el; }}>
              {nRef ? <span className={'w3-eperm w3-brief' + (brief ? '' : ' w3-early')} key="r"><b>Kernel refused ×{nRef}</b></span> : <span className="w3-pol" key="p">QNX security policy</span>}
            </div>
            {/* the refusal, over the right bay: a short leader from the boundary up to the popover */}
            <div className="w3-pop" ref={el => { anchors.current.pop = el; }}>
              {nRef > 0 && !brief && <><i className="w3-lead" /><div className="w3-eperm" key="x"><b>Kernel refused ×{nRef}</b><span className="w3-why">EPERM, operation not permitted</span>
                <span className="w3-ops">{refused.map((r, i) => <i key={i}>{plain(r.label)}</i>)}</span></div></>}
            </div>
          </div>
          {done && S && end}
        </div>
        <div className="w3-deck">
          <button type="button" className="w3-play" onClick={toggle} disabled={!S} aria-label={(playing ? 'Pause' : done ? 'Replay' : 'Play') + ' the recorded replay'}>
            {playing ? <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h3.6v14H7zM13.4 5H17v14h-3.6z" fill="currentColor" /></svg>
              : <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4.5v15l12-7.5z" fill="currentColor" /></svg>}</button>
          <p className="w3-capline" aria-hidden="true">{cap}<span className="w3-clock">{S ? mmss(tick) : '--:--'}</span></p>
          <p className="sr" role="status">{said}</p>
          <div className="w3-scenes" role="group" aria-label="Scenes of the replay">
            {scenes.map((m, i) => {
              const to = i + 1 < scenes.length ? scenes[i + 1].t : W1;
              const p = tick >= to ? 1 : tick < m.t ? 0 : to > m.t ? (tick - m.t) / (to - m.t) : 1;
              const on = tick >= m.t && (tick < to || i === scenes.length - 1);
              return <button key={m.label} type="button" style={{ '--p': p } as CSSProperties} aria-current={on || undefined} aria-label={`Jump to ${m.long} (${mmss(m.t)})`}
                onClick={() => seek(m.t)}>{m.label}</button>;
            })}
          </div>
        </div>
      </div>
      {sources}
    </figure>
  );
}
