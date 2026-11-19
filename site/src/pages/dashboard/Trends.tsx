// The trend chart: MAP, HR (or SpO2 / EtCO2 on a bedside run) and the pump over the run's 40 minutes, with the event
// markers. Port of web/index.html draw(); it draws the first n frames only, so the traces grow as the clock passes.
import { memo, useEffect, useRef, useState } from 'react';
import { DUR, HYPO, TARGET, floorOf, targetOf, upTo, type Model } from './model';

const UNIT: Record<string, string> = { map: 'mmHg', hr: 'bpm', spo2: '%', etco2: 'mmHg', pump: 'mL/min' };
const PADL = 58, PADR = 14, PADT = 26, PADB = 26;
const C = { map: '#ff5a6a', hr: '#3ddc84', spo2: '#3fd0f5', etco2: '#ffb020', pump: '#c79bff', dim: '#8a9bab', line: '#1c2a37', bad: '#ff4d5e', warn: '#ffb020', info: '#3fd0f5', ok: '#3ddc84' };

function draw(c: HTMLCanvasElement, m: Model, n: number, embed: boolean) {
  const dpr = devicePixelRatio || 1, W = c.clientWidth, H = c.clientHeight;
  if (!W || !H) return;
  if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
  const g = c.getContext('2d')!; g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
  const fr = m.frames, s = fr[n - 1], L = PADL, R = PADR, T = PADT, B = PADB, x = (t: number) => L + (W - L - R) * t / DUR;
  const bed = s && s.bed && s.bed !== 'none' ? s.bed : '';
  const lanes = [
    { k: 'map', lo: 20, hi: 120, col: C.map, name: 'MAP', frac: .56 },
    bed === 'icu' ? { k: 'spo2', lo: 70, hi: 100, col: C.spo2, name: 'SpO2', frac: .16 }
      : bed === 'ward' ? { k: 'etco2', lo: 20, hi: 60, col: C.etco2, name: 'EtCO2', frac: .16 }
      : { k: 'hr', lo: 40, hi: 160, col: C.hr, name: 'HR', frac: .16 },
    { k: 'pump', lo: 0, hi: 260, col: C.pump, name: 'Pump', frac: .28 },
  ];
  const FS = embed ? 15 : 14, GAP = 18;   // label size; the empty band between two lanes
  g.font = `${FS}px Barlow, system-ui, sans-serif`; g.textBaseline = 'middle'; g.textAlign = 'left';
  // bleeding window
  let b0 = -1, b1 = -1;
  for (let i = 0; i < n; i++) if (fr[i].bleed > 0) { if (b0 < 0) b0 = i; b1 = i; }
  if (b0 >= 0) {
    g.fillStyle = 'rgba(255,77,94,.07)'; g.fillRect(x(fr[b0].t), T, x(fr[b1].t) - x(fr[b0].t), H - T - B);
    g.fillStyle = '#ff8f9b'; g.fillText('Bleeding', x(fr[b0].t) + 6, T - 12);
  }
  let top = T;
  const inner = H - T - B - GAP * (lanes.length - 1);
  lanes.forEach((ln, li) => {
    const h = inner * ln.frac, y = (v: number) => top + h - h * (Math.min(Math.max(v, ln.lo), ln.hi) - ln.lo) / (ln.hi - ln.lo);
    if (ln.k === 'pump') {  // who drove the pump: primary green, fallback amber, clinician blue, unguarded red
      for (let i = 0; i + 1 < n; i++) {
        const f = fr[i];
        g.fillStyle = !f.guarded ? 'rgba(255,77,94,.13)' : f.active === 'clinician' ? 'rgba(63,208,245,.14)' : f.active === 'fallback' ? 'rgba(255,176,32,.16)' : 'rgba(61,220,132,.06)';
        g.fillRect(x(f.t), top, x(fr[i + 1].t) - x(f.t) + .5, h);
      }
    }
    if (ln.k === 'map') {
      // floor and target follow the clinician's order (a step where it changed; straight 65 / 74 without an order)
      const step = (of: (f: any) => number, close?: boolean) => {
        g.beginPath(); g.moveTo(L, y(of(fr[0])));
        for (let i = 1; i < n; i++) if (of(fr[i]) !== of(fr[i - 1])) { g.lineTo(x(fr[i].t), y(of(fr[i - 1]))); g.lineTo(x(fr[i].t), y(of(fr[i]))); }
        g.lineTo(W - R, y(of(fr[n - 1])));
        if (close) { g.lineTo(W - R, y(ln.lo)); g.lineTo(L, y(ln.lo)); g.closePath(); }
      };
      g.fillStyle = 'rgba(255,77,94,.05)';
      const fl0 = n ? floorOf(fr[0]) : HYPO;
      let flat = true; for (let i = 0; i < n; i++) if (floorOf(fr[i]) !== fl0) { flat = false; break; }
      if (flat) g.fillRect(L, y(fl0), W - L - R, y(ln.lo) - y(fl0)); else { step(floorOf, true); g.fill(); }
      g.setLineDash([6, 5]); g.strokeStyle = C.bad; g.lineWidth = 1.2;
      if (n) step(floorOf); else { g.beginPath(); g.moveTo(L, y(HYPO)); g.lineTo(W - R, y(HYPO)); } g.stroke();
      g.setLineDash([2, 5]); g.strokeStyle = C.dim;
      if (n) step(targetOf); else { g.beginPath(); g.moveTo(L, y(TARGET)); g.lineTo(W - R, y(TARGET)); } g.stroke(); g.setLineDash([]);
      g.textAlign = 'right';
      g.fillStyle = '#ff8f9b'; g.fillText(floorOf(s) + ' hypotension', W - R - 4, y(floorOf(s)) + 12);
      if (n && fr[0].aline !== undefined) {  // what the arterial line told the controllers
        g.setLineDash([5, 4]); g.strokeStyle = 'rgba(232,238,244,.55)'; g.lineWidth = 1.4; g.beginPath();
        for (let i = 0; i < n; i++) i ? g.lineTo(x(fr[i].t), y(fr[i].aline)) : g.moveTo(x(fr[i].t), y(fr[i].aline));
        g.stroke(); g.setLineDash([]);
        g.fillStyle = C.spo2;  // cuff readings
        for (let i = 1; i < n; i++) if (fr[i].nibp !== fr[i - 1].nibp) { g.beginPath(); g.arc(x(fr[i].t), y(fr[i].nibp), 3.5, 0, 7); g.fill(); }
        // the key sits in the top margin, right-aligned, above the plot: the event markers start at T and never cross it
        g.textAlign = 'left';
        const key = '— patient   - - a-line   • cuff', kx = W - R - g.measureText(key).width;
        const blEnd = b0 >= 0 ? x(fr[b0].t) + 6 + g.measureText('Bleeding').width + 16 : 0;
        g.fillStyle = C.dim; g.fillText(key, Math.max(kx, blEnd), T - 12);
      }
      g.textAlign = 'right'; g.fillStyle = C.dim; g.fillText(targetOf(s) + ' target', W - R - 4, y(targetOf(s)) - 10); g.textAlign = 'left';
    }
    // lane name (with its unit) inside the lane, top left; its scale in the margin, right-aligned at the lane's top and bottom
    if (li < lanes.length - 1) { g.strokeStyle = C.line; g.lineWidth = 1; g.beginPath(); g.moveTo(L, top + h + GAP / 2); g.lineTo(W - R, top + h + GAP / 2); g.stroke(); }
    g.fillStyle = C.dim; g.textAlign = 'right'; g.fillText(String(ln.hi), L - 8, top + 6); g.fillText(String(ln.lo), L - 8, top + h - 6); g.textAlign = 'left';
    if (n) {
      g.strokeStyle = ln.col; g.lineWidth = ln.k === 'map' ? 2.4 : 1.8; g.beginPath();
      for (let i = 0; i < n; i++) i ? g.lineTo(x(fr[i].t), y(fr[i][ln.k])) : g.moveTo(x(fr[i].t), y(fr[i][ln.k]));
      g.stroke();
    }
    const nm = ln.name + ' ' + UNIT[ln.k];   // on a dark plate, so a trace running along the lane's top does not strike it
    g.fillStyle = 'rgba(5,8,11,.82)'; g.fillRect(L + 4, top + 1, g.measureText(nm).width + 8, FS + 4);
    g.fillStyle = ln.col; g.fillText(nm, L + 8, top + 3 + FS / 2);
    top += inner * ln.frac + GAP;
  });
  // event markers across all lanes
  const colors: Record<string, string> = { fault: C.warn, bad: C.bad, warn: C.warn, info: C.info, ok: C.ok };
  const nm = upTo(m.marks, n), labels: { X: number; text: string }[] = [];
  for (let j = 0; j < nm; j++) {
    const mk = m.marks[j], X = x(mk.t), fault = mk.cls === 'fault';
    g.strokeStyle = colors[mk.cls] || C.dim; g.globalAlpha = fault ? .9 : .5; g.lineWidth = fault ? 1.6 : 1;
    g.setLineDash(fault ? [] : [3, 4]); g.beginPath(); g.moveTo(X, T); g.lineTo(X, H - B); g.stroke(); g.setLineDash([]); g.globalAlpha = 1;
    if (fault) labels.push({ X, text: mk.label });
  }
  // Fault names, drawn after every line, each on a dark plate so no marker strikes it: on two levels, a name going
  // on the first level where it is clear of the one before. A narrow chart (the side panels) names the latest fault
  // only; the lines of the earlier ones stay. A name that would run off the plot stands left of its line.
  const narrow = W - L - R < 520, rowEnd = [-1e9, -1e9];
  for (const lb of narrow ? labels.slice(-1) : labels) {
    const w = g.measureText(lb.text).width, flip = lb.X + 4 + w + 4 > W - R, x0 = flip ? lb.X - 8 - w : lb.X + 4;
    let row = rowEnd.findIndex(e => x0 > e);
    if (row < 0) row = rowEnd.indexOf(Math.min(...rowEnd));
    rowEnd[row] = x0 + w + 12;
    const yc = T + 32 + row * (FS + 5);
    g.fillStyle = 'rgba(5,8,11,.82)'; g.fillRect(x0 - 3, yc - FS / 2 - 2, w + 6, FS + 4);
    g.fillStyle = colors.fault; g.fillText(lb.text, x0, yc);
  }
  g.fillStyle = C.dim; g.textBaseline = 'alphabetic';
  // the last label ends at the chart's right edge rather than past it
  for (let mnt = 0; mnt <= 40; mnt += W - L - R < 330 ? 10 : 5) { if (mnt === 40) g.textAlign = 'right'; g.fillText(mnt + 'm', mnt === 40 ? W - 2 : x(mnt * 60) - 10, H - 6); }
  g.textAlign = 'left';
}

export const Trends = memo(function Trends({ model, n, embed, onSeek }: { model: Model; n: number; embed: boolean; onSeek?: (t: number) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [tick, setTick] = useState(0);   // redraw on resize and once the font is in
  useEffect(() => {
    const ro = new ResizeObserver(() => setTick(v => v + 1)); ro.observe(ref.current!);
    let on = true; document.fonts?.ready.then(() => on && setTick(v => v + 1));
    return () => { on = false; ro.disconnect(); };
  }, []);
  useEffect(() => { draw(ref.current!, model, n, embed); }, [model, n, embed, tick]);
  // replay: drag on the chart to move the clock to that minute (the chart's own time axis)
  const seek = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = e.currentTarget, r = c.getBoundingClientRect(), px = (e.clientX - r.left) * (c.clientWidth / r.width);
    onSeek!(Math.max(0, Math.min(DUR, (px - PADL) / (c.clientWidth - PADL - PADR) * DUR)));
  };
  // a picture of the history; the values at the clock are the readouts beside it, as text
  return <canvas ref={ref} className={'db-trends' + (onSeek ? ' db-seek' : '')} role="img"
    aria-label="Trend chart of the recorded vitals and pump rate up to the replay time; the current values are in the readouts beside it"
    title={onSeek ? 'Drag along the chart to move through the recording' : undefined}
    onPointerDown={onSeek ? e => { e.currentTarget.setPointerCapture(e.pointerId); seek(e); } : undefined}
    onPointerMove={onSeek ? e => { if (e.buttons & 1) seek(e); } : undefined} />;
});
