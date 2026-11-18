// Home hero: a 3D illustration of the two recorded QNX runs of the same signal attack (open-rogue-signal and
// secure-rogue-signal). The scene, the labels and the clock all read the recorded frame at the current patient time;
// the attack, where each signal lands and the refusals come from the recordings' frames and events.
import { Component, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Canvas } from '@react-three/fiber';
import { useReducedMotion } from 'motion/react';
import { useSearchParams } from 'react-router-dom';
import { NeutralToneMapping } from 'three';
import { mmss, runLog } from '../../../lib/rec';
import { HYPO, NAMES, W0, W1, frameAt, loadStory, mapTxt, pace, pumpDown, silent, stateLine, type Story } from './data';
import Scene, { type Clock } from './Scene';
import './ward.css';

function hasWebGL() {
  try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch { return false; }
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
  return `Illustration of two recorded QNX 8.0 runs, two ICU beds side by side. At ${mmss(S.L.atk)} patient time the AI controller sends signals to the fluid pump and its guardian. `
    + `Left, without the security policy, the signals land: the pump stops, the guardian goes silent and MAP falls to ${nadir.toFixed(0)} by ${mmss(W1)}. `
    + `Right, with the policy, the kernel refuses ${n} signal${n === 1 ? '' : 's'} (EPERM), the pump keeps running and MAP stays at or above ${low.toFixed(1)}.`;
}

export default function Ward3D() {
  const [q] = useSearchParams();
  const sv = q.get('still'), still = sv != null && sv !== '' && isFinite(+sv) ? +sv : null;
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
  const started = useRef(false);
  const set = useCallback((v: number) => { clock.current.pt = v; setTick(Math.floor(v)); }, []);

  useEffect(() => { let live = true;
    loadStory().then(s => live && setS(s)).catch(e => { if (live) setErr(String(e.message || e)); console.error(e); });
    return () => { live = false; }; }, []);
  useEffect(() => { let live = true;   // the screens are drawn with the site's fonts
    Promise.all(['600 100px "Barlow SC"', '500 26px Barlow'].map(f => document.fonts?.load(f))).finally(() => live && setFonts(1));
    return () => { live = false; }; }, []);
  useEffect(() => { const el = fig.current; if (!el) return;
    const io = new IntersectionObserver(([e]) => setInView(e.isIntersecting), { threshold: 0.12 });
    io.observe(el); return () => io.disconnect(); }, []);
  // start once the recordings are in and the scene is on screen; ?still and reduced motion open paused
  useEffect(() => {
    if (!S || started.current) return;
    if (still != null) { started.current = true; set(still); }
    else if (reduced) { started.current = true; set(W1); }
    else if (inView) { started.current = true; set(W0); setPlaying(true); }
  }, [S, inView, still, reduced, set]);
  useEffect(() => { (window as any).wardAt = (v: number) => { setPlaying(false); set(+v); }; return () => { delete (window as any).wardAt; }; }, [set]);

  // the clock: patient seconds advance at pace(t) per wall second, paused while the scene is off screen
  useEffect(() => {
    if (!playing || !inView || !S) return;
    const rate = pace(S);
    let raf = 0, last = performance.now();
    const step = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000); last = now;
      const pt = Math.min(W1, clock.current.pt + rate(clock.current.pt) * dt);
      clock.current.pt = pt; setTick(Math.floor(pt));
      if (pt >= W1) setPlaying(false); else raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [playing, inView, S]);
  const replay = () => { started.current = true; set(W0); setPlaying(true); };

  const fL = S ? frameAt(S.L.h, tick) : null, fR = S ? frameAt(S.R.h, tick) : null;
  const nRef = S ? S.R.refusals.filter(r => r.t <= tick).length : 0, done = tick >= W1;
  const label = useMemo(() => summary(S), [S]);
  const show = gl && !glBad;
  useEffect(() => { fig.current?.querySelector('canvas')?.setAttribute('aria-label', label); }, [label, ready]);

  // the state line turns red once the recorded pump or guardian is down, green once the kernel has refused a signal
  const tone = (k: 'L' | 'R', f: typeof fL) => !f ? '' : (pumpDown(f) || f.pump < 1 || silent(f)) ? 'bad' : k === 'R' && nRef ? 'good' : '';
  const bay = (k: 'L' | 'R', f: typeof fL) => {
    const s = S?.[k];
    return (
      <div className={'w3-bay w3-' + k.toLowerCase()} aria-live="off">
        <div className="w3-who">{k === 'L' ? 'QNX 8.0 without its security policy' : 'QNX 8.0 with its security policy'}</div>
        <div className="w3-row">
          <span className={'w3-map' + (f && f.map < HYPO ? ' w3-low' : '')}><span className="w3-k">MAP</span>{f ? mapTxt(f.map) : '--'}<span className="w3-u">mmHg</span></span>
          <span className={'w3-st' + (tone(k, f) ? ' w3-' + tone(k, f) : '')}>{s && f ? stateLine(k, s, f, tick) : err ? '' : 'loading the recording'}</span>
        </div>
        {done && s?.hypo ? <div className="w3-hy">{s.hypo} of the whole run (to {mmss(s.h[s.h.length - 1].t)}) hypotensive</div> : null}
      </div>
    );
  };

  return (
    <figure className="w3" ref={fig}>
      {show && (
        <div className="w3-stage"
          onPointerMove={e => { if (reduced) return; const r = e.currentTarget.getBoundingClientRect(); pointer.current = { x: (e.clientX - r.left) / r.width * 2 - 1, y: (e.clientY - r.top) / r.height * 2 - 1 }; inv.current(); }}
          onPointerLeave={() => { pointer.current = { x: 0, y: 0 }; inv.current(); }}>
          <Guard onError={() => setGlBad(true)}>
            <Canvas className={'w3-cv' + (ready ? ' w3-on' : '')} shadows="percentage" dpr={[1, 2]} frameloop={playing && inView ? 'always' : 'demand'}
              camera={{ fov: 24, near: 0.1, far: 60, position: [0, 4, 10] }} gl={{ antialias: true, powerPreference: 'high-performance' }}
              onCreated={st => { st.gl.toneMapping = NeutralToneMapping; st.gl.toneMappingExposure = 1.0; inv.current = st.invalidate;
                const c = st.gl.domElement; c.setAttribute('role', 'img'); c.setAttribute('aria-label', label); }}>
              {S && <Scene S={S} clock={clock} tick={tick} fonts={fonts} pointer={pointer} still={reduced || still != null} anchors={anchors} onReady={() => setReady(true)} />}
            </Canvas>
          </Guard>
          <div className="w3-tags" aria-hidden="true" hidden={!ready}>
            <div className="w3-tag w3-t-up" ref={el => { anchors.current.ai = el; }}><span>AI controller</span></div>
            <div className="w3-tag w3-t-left" ref={el => { anchors.current.pump = el; }}><span>pump</span></div>
            <div className="w3-tag w3-t-left" ref={el => { anchors.current.guard = el; }}><span>guardian</span></div>
            <div className="w3-tag w3-t-left" ref={el => { anchors.current.kernel = el; }}><span>QNX security policy</span></div>
          </div>
          <div className="w3-tag w3-t-up w3-eperm" ref={el => { anchors.current.eperm = el; }} hidden={!ready || !nRef}><span key={nRef > 0 ? 1 : 0}>EPERM ×{nRef}</span></div>
        </div>
      )}
      <div className="w3-bays">{bay('L', fL)}{bay('R', fR)}</div>
      <figcaption className="w3-foot">
        <span className="cap w3-cap">{err ? 'Could not load the recordings: ' + err + '.' : <>Illustration driven by two QNX 8.0 recordings of the same attack: <a href={runLog(NAMES.L)}>{NAMES.L}</a>, <a href={runLog(NAMES.R)}>{NAMES.R}</a>.</>}</span>
        <span className="w3-clock">patient time <b>{S ? mmss(tick) : '--:--'}</b></span>
        <button type="button" className="btn ghost w3-replay" onClick={replay} disabled={!S}>Replay</button>
      </figcaption>
    </figure>
  );
}
