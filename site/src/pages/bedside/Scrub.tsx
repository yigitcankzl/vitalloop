// Scrub bar: MAP over the whole run, who drove the pump, injected faults, and a playhead on a spring.
import { useEffect, useRef, useState } from 'react';
import { motion, useMotionValue, useReducedMotion, useSpring, useTransform } from 'motion/react';
import { floorOf, fmt2, type Model } from './model';

export default function Scrub({ M, idx, onSeek, onDone }: { M: Model; idx: number; onSeek: (t: number) => void; onDone: () => void }) {
  const box = useRef<HTMLDivElement>(null), cv = useRef<HTMLCanvasElement>(null);
  const [w, setW] = useState(0), [tip, setTip] = useState('');
  const still = useReducedMotion(), drag = useRef(false);
  const { H, t0, t1 } = M, frac = (H[idx].t - t0) / (t1 - t0 || 1);
  const target = useMotionValue(frac), spring = useSpring(target, { stiffness: 420, damping: 30, mass: .7 });
  const pos = still ? target : spring;
  const x = useTransform(pos, v => v * w), shade = useTransform(pos, v => Math.max(0, 1 - v));
  useEffect(() => { target.set(frac); if (drag.current) spring.jump(frac); }, [frac]);
  useEffect(() => { const ro = new ResizeObserver(() => setW(box.current!.clientWidth)); ro.observe(box.current!); return () => ro.disconnect(); }, []);

  useEffect(() => {   // the track: drawn once per run and width
    const c0 = cv.current!, h = c0.clientHeight, dpr = devicePixelRatio || 1; if (!w || !h) return;
    c0.width = Math.round(w * dpr); c0.height = Math.round(h * dpr);
    const c = c0.getContext('2d')!; c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, w, h);
    const X = (t: number) => (t - t0) / (t1 - t0 || 1) * w;
    c.fillStyle = '#0d151d'; c.fillRect(0, 0, w, h);
    H.forEach((f, i) => { const n = H[i + 1]; if (!n) return;
      c.fillStyle = !f.guarded ? '#ff4d5e' : f.active === 'clinician' ? '#4cc9f0' : f.active === 'fallback' ? '#ffb020' : '#1f6b45';
      c.fillRect(X(f.t), h - 5, X(n.t) - X(f.t) + .6, 5); });
    c.fillStyle = 'rgba(255,77,94,.08)';
    if (!M.ordered) { const y65 = 6 + (h - 14) * (1 - (65 - 20) / 100); c.fillRect(0, y65, w, h - 5 - y65); }
    else {  // the floor follows the clinician's order over the run
      const yF = (f: any) => 6 + (h - 14) * (1 - (floorOf(f) - 20) / 100);
      c.beginPath(); c.moveTo(0, h - 5); c.lineTo(0, yF(H[0]));
      H.forEach((f, i) => { if (i && floorOf(f) !== floorOf(H[i - 1])) { c.lineTo(X(f.t), yF(H[i - 1])); c.lineTo(X(f.t), yF(f)); } });
      c.lineTo(w, yF(H[H.length - 1])); c.lineTo(w, h - 5); c.closePath(); c.fill();
    }
    c.strokeStyle = 'rgba(255,90,106,.9)'; c.lineWidth = 1.3; c.beginPath();
    H.forEach((f, i) => { const y = 6 + (h - 14) * (1 - (Math.max(20, Math.min(120, f.map)) - 20) / 100); i ? c.lineTo(X(f.t), y) : c.moveTo(X(f.t), y); }); c.stroke();
    M.faults.forEach(m => { const fx = X(m.t); c.fillStyle = '#ffb020'; c.fillRect(fx - .5, 0, 1.5, h - 5);
      c.beginPath(); c.moveTo(fx - 4, 0); c.lineTo(fx + 4, 0); c.lineTo(fx, 6); c.fill(); });
  }, [M, w]);

  const at = (e: React.PointerEvent) => { const r = box.current!.getBoundingClientRect(); return t0 + Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * (t1 - t0); };
  return (
    <div className="bs-scrub screen" ref={box} role="slider" tabIndex={0} aria-label="Position in the recorded run" aria-valuemin={t0} aria-valuemax={t1} aria-valuenow={H[idx].t}
      aria-valuetext={fmt2(H[idx].t)} title={(tip || fmt2(H[idx].t)) + ', click or drag to seek'}
      onKeyDown={e => { if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); onSeek(e.key === 'Home' ? t0 : t1); onDone(); } }}
      onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); onSeek(at(e)); }}
      onPointerMove={e => {
        const t = at(e); if (e.buttons & 1 && e.currentTarget.hasPointerCapture(e.pointerId)) { drag.current = true; onSeek(t); }
        const near = M.faults.find(m => Math.abs(m.t - t) < (t1 - t0) * .006);
        setTip(near ? `${fmt2(near.t)} fault injected: ${near.label}` : fmt2(t));
      }}
      onPointerUp={() => { drag.current = false; onDone(); }} onPointerCancel={() => { drag.current = false; }}>
      <canvas ref={cv} />
      <motion.i className="bs-shade" style={{ scaleX: shade }} />
      <motion.i className="bs-head" style={{ x }} />
    </div>
  );
}
