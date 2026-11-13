// The band under the transport's rail: MAP over the whole run and who drove the pump. Drawn once per run and width;
// the transport's own rail, knob and fault marks sit above it and take the pointer.
import { useEffect, useRef, useState } from 'react';
import { floorOf, type Model } from './model';

export default function Band({ M }: { M: Model }) {
  const cv = useRef<HTMLCanvasElement>(null), [w, setW] = useState(0);
  useEffect(() => { const el = cv.current!, ro = new ResizeObserver(() => setW(el.clientWidth)); ro.observe(el); return () => ro.disconnect(); }, []);
  useEffect(() => {
    const c0 = cv.current!, h = c0.clientHeight, dpr = devicePixelRatio || 1; if (!w || !h) return;
    c0.width = Math.round(w * dpr); c0.height = Math.round(h * dpr);
    const c = c0.getContext('2d')!; c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, w, h);
    const { H, t0, t1 } = M, X = (t: number) => (t - t0) / (t1 - t0 || 1) * w, B = 5, top = 2, yOf = (v: number) => top + (h - B - top - 2) * (1 - (v - 20) / 100);
    c.fillStyle = '#0d151d'; c.fillRect(0, 0, w, h);
    H.forEach((f, i) => { const n = H[i + 1]; if (!n) return;
      c.fillStyle = !f.guarded ? '#ff4d5e' : f.active === 'clinician' ? '#4cc9f0' : f.active === 'fallback' ? '#ffb020' : '#1f6b45';
      c.fillRect(X(f.t), h - B, X(n.t) - X(f.t) + .6, B); });
    c.fillStyle = 'rgba(255,77,94,.08)';
    if (!M.ordered) { const y65 = yOf(65); c.fillRect(0, y65, w, h - B - y65); }
    else {  // the floor follows the clinician's order over the run
      const yF = (f: any) => yOf(floorOf(f));
      c.beginPath(); c.moveTo(0, h - B); c.lineTo(0, yF(H[0]));
      H.forEach((f, i) => { if (i && floorOf(f) !== floorOf(H[i - 1])) { c.lineTo(X(f.t), yF(H[i - 1])); c.lineTo(X(f.t), yF(f)); } });
      c.lineTo(w, yF(H[H.length - 1])); c.lineTo(w, h - B); c.closePath(); c.fill();
    }
    c.strokeStyle = 'rgba(255,90,106,.9)'; c.lineWidth = 1.3; c.beginPath();
    H.forEach((f, i) => { const y = yOf(Math.max(20, Math.min(120, f.map))); i ? c.lineTo(X(f.t), y) : c.moveTo(X(f.t), y); }); c.stroke();
  }, [M, w]);
  return <canvas className="bs-band" ref={cv} aria-hidden="true" />;
}
