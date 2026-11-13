// A stack of tracks sharing one x axis (port of makePlot in web/devices.html, on paper). The whole recording is drawn once
// to offscreen canvases; with `reveal` the part the replay clock has passed is in full colour and the rest is faint, so the
// chart draws as the clock moves. Nothing is hidden: the faint part is the same recorded data.
import { useEffect, useRef, useState } from 'react';
import { C } from './lib';

const NUM = '11px Barlow, system-ui, sans-serif', LAB = '600 11.5px Barlow, system-ui, sans-serif', MARK = '600 11px Barlow, system-ui, sans-serif';

function makePlot(cv: HTMLCanvasElement, spec: any, reveal: boolean) {
  const dpr = window.devicePixelRatio || 1, pad: any = { l: 50, r: 14, b: 24 };
  const W = cv.clientWidth || 800;
  const x0 = spec.x0, x1 = spec.x1, pw = W - pad.l - pad.r;
  const X = (x: number) => pad.l + (x - x0) / (x1 - x0) * pw, invX = (px: number) => x0 + (px - pad.l) / pw * (x1 - x0);
  // event markers: a dashed line across every track; a mark with a label (the scenario's schedule) gets that one label
  // above the plot, staggered in up to markRows rows (no free row: the line only, the event list has it)
  const lab = document.createElement('canvas').getContext('2d')!; lab.font = MARK;
  const marks: any[] = [...(spec.marks || [])].sort((a, b) => a.x - b.x).map(m => ({ ...m, px: X(m.x) })).filter(m => m.px >= pad.l - 1 && m.px <= pad.l + pw + 1);
  const ends = new Array(spec.markRows || 0).fill(-1e9);
  let rows = 0;
  for (const m of marks) {
    if (!m.label || !ends.length) continue;
    const w = lab.measureText(m.label).width, lx = Math.min(Math.max(m.px - w / 2, pad.l), W - w - 2);
    const r = ends.findIndex(e => e < lx - 8); if (r < 0) continue;
    ends[r] = lx + w; m.lx = lx; m.row = r; rows = Math.max(rows, r + 1);
  }
  pad.t = 10 + rows * 15;
  const tracks = spec.tracks.map((t: any) => ({ ...t }));
  let y = pad.t;
  for (const tr of tracks) { tr.top = y; y += tr.h + (tr.gap ?? 20); }
  const H = y - (tracks[tracks.length - 1].gap ?? 20) + pad.b;
  cv.style.height = H + 'px'; cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
  const Yf = (tr: any) => (v: number) => tr.top + (tr.hi - Math.max(tr.lo, Math.min(tr.hi, v))) / (tr.hi - tr.lo) * tr.h;

  // data: the alpha of the recorded data (series, strips, spans, caps); the frame, the limits and the marks are always full
  function render(data: number) {
    const base = document.createElement('canvas'); base.width = cv.width; base.height = cv.height;
    const g = base.getContext('2d')!; g.scale(dpr, dpr);
    g.font = NUM; g.textBaseline = 'alphabetic';
    let lastR = -Infinity;
    for (const [x, l] of spec.xticks) {
      const w = g.measureText(l).width, right = X(x) > W - 30, left = right ? W - 2 - w : X(x) - w / 2;
      if (left < lastR + 8) continue;
      lastR = left + w;
      g.fillStyle = C.axis; g.textAlign = right ? 'right' : 'center'; g.fillText(l, right ? W - 2 : X(x), H - 8);
    }
    for (const tr of tracks) {
      const Y = Yf(tr);
      g.save(); g.beginPath(); g.rect(pad.l, tr.top, pw, tr.h); g.clip();
      g.fillStyle = '#fff'; g.fillRect(pad.l, tr.top, pw, tr.h);
      g.strokeStyle = C.grid; g.lineWidth = 1;
      for (const [x] of spec.xticks) { g.beginPath(); g.moveTo(Math.round(X(x)) + .5, tr.top); g.lineTo(Math.round(X(x)) + .5, tr.top + tr.h); g.stroke(); }
      g.globalAlpha = data;
      for (const s of tr.spans || []) { g.fillStyle = s.fill; g.fillRect(X(s.a), tr.top, Math.max(1, X(s.b) - X(s.a)), tr.h); }
      g.globalAlpha = 1;
      for (const b of tr.bands || []) { g.fillStyle = b.fill; g.fillRect(pad.l, Y(b.hi), pw, Y(b.lo) - Y(b.hi)); }
      for (const v of tr.ticks || []) { g.strokeStyle = C.grid; g.beginPath(); g.moveTo(pad.l, Math.round(Y(v)) + .5); g.lineTo(pad.l + pw, Math.round(Y(v)) + .5); g.stroke(); }
      for (const l of tr.lines || []) {
        g.strokeStyle = l.color; g.lineWidth = 1; g.setLineDash(l.dash || [5, 4]); g.beginPath();
        g.moveTo(pad.l, Math.round(Y(l.v)) + .5); g.lineTo(pad.l + pw, Math.round(Y(l.v)) + .5); g.stroke(); g.setLineDash([]);
        if (l.label) { g.fillStyle = l.color; g.textAlign = 'right'; g.fillText(l.label, pad.l + pw - 6, Y(l.v) + (l.below ? 12 : -4)); }
      }
      g.globalAlpha = data;
      for (const s of tr.strip || []) { g.fillStyle = s.color; g.fillRect(X(s.a), tr.top, Math.max(1, X(s.b) - X(s.a)), tr.h); }
      g.globalAlpha = 1;
      for (const z of tr.hatch || []) {  // no frames here: hatched, labelled, never filled in
        const a = X(Math.max(x0, z.a)), b = X(Math.min(x1, z.b));
        if (b <= a) continue;
        g.save(); g.beginPath(); g.rect(a, tr.top, b - a, tr.h); g.clip(); g.fillStyle = 'rgba(242,244,245,.8)'; g.fillRect(a, tr.top, b - a, tr.h);
        g.strokeStyle = 'rgba(161,92,0,.28)'; g.lineWidth = 1;
        for (let x = a - tr.h; x < b; x += 8) { g.beginPath(); g.moveTo(x, tr.top + tr.h); g.lineTo(x + tr.h, tr.top); g.stroke(); }
        if (z.label && tr.h > 30) {
          g.font = LAB; const w = g.measureText(z.label).width;
          g.fillStyle = 'rgba(255,255,255,.9)'; g.fillRect(a + 4, tr.top + tr.h / 2 - 9, w + 8, 18);
          g.fillStyle = C.end; g.textAlign = 'left'; g.fillText(z.label, a + 8, tr.top + tr.h / 2 + 4); g.font = NUM;
        }
        g.restore();
      }
      g.globalAlpha = data;
      for (const s of tr.series || []) {
        g.strokeStyle = s.color; g.lineWidth = s.w || 2; g.lineJoin = 'round'; g.setLineDash(s.dash || []);
        g.beginPath(); let pen = false, px = -1e9;
        for (const [x, v] of s.pts) {
          if (v == null || !isFinite(v) || x - px > (s.gap || 5)) pen = false;
          if (v == null || !isFinite(v)) continue;
          if (pen) g.lineTo(X(x), Y(v)); else { g.moveTo(X(x), Y(v)); pen = true; }
          px = x;
        }
        g.stroke(); g.setLineDash([]);
      }
      for (const c of tr.caps || []) {  // values above the scale: a cap and its label
        g.fillStyle = c.color; g.fillRect(X(c.x) - 1.5, tr.top, 3, 6);
        g.textAlign = 'left'; g.fillText(c.label, Math.min(X(c.x) + 5, pad.l + pw - 40), tr.top + 12);
      }
      g.globalAlpha = 1;
      g.restore();
      g.strokeStyle = '#d7dce0'; g.strokeRect(pad.l + .5, tr.top + .5, pw - 1, tr.h - 1);
      g.fillStyle = C.axis; g.textAlign = 'right';
      for (const v of tr.ticks || []) g.fillText(tr.fmt ? tr.fmt(v) : v, pad.l - 6, Y(v) + 4);
      if (tr.title) {
        g.font = LAB; const w = g.measureText(tr.title).width;
        g.fillStyle = 'rgba(255,255,255,.88)'; g.fillRect(pad.l + 4, tr.top + 3, w + 10, 16);
        g.fillStyle = tr.titleColor || '#44525f'; g.textAlign = 'left'; g.fillText(tr.title, pad.l + 9, tr.top + 15);
        g.font = NUM;
      }
      if (tr.side) { g.save(); g.fillStyle = C.txt; g.textAlign = 'right'; g.font = '600 10.5px Barlow, system-ui, sans-serif'; g.fillText(tr.side, pad.l - 6, tr.top + tr.h - 1); g.restore(); }
    }
    g.font = MARK;
    for (const m of marks) {
      g.strokeStyle = m.color || C.mark; g.globalAlpha = m.label ? .55 : .8; g.setLineDash([3, 3]); g.beginPath();
      g.moveTo(Math.round(m.px) + .5, m.row != null ? 14 + m.row * 15 : pad.t - 2); g.lineTo(Math.round(m.px) + .5, H - pad.b); g.stroke(); g.setLineDash([]); g.globalAlpha = 1;
      if (m.row != null) { g.fillStyle = m.color || C.mark; g.textAlign = 'left'; g.fillText(m.label, m.lx, 11 + m.row * 15); }
    }
    return base;
  }
  const full = render(1), faint = reveal ? render(.3) : null;
  const ctx = cv.getContext('2d')!;
  const near = (px: number) => marks.filter(m => Math.abs(m.px - px) <= 4 && m.text);
  return { X, invX, pad, W, H, near, draw(cx: number | null) {
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, cv.width, cv.height);
    const on = cx != null && isFinite(cx), px = on ? Math.round(X(Math.max(x0, Math.min(x1, cx!)))) + .5 : 0;
    if (faint && on) {
      ctx.drawImage(faint, 0, 0);
      ctx.save(); ctx.beginPath(); ctx.rect(0, 0, px * dpr, cv.height); ctx.clip(); ctx.drawImage(full, 0, 0); ctx.restore();
    } else ctx.drawImage(full, 0, 0);
    if (!on) return;
    ctx.scale(dpr, dpr);
    ctx.strokeStyle = 'rgba(20,32,43,.8)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(px, pad.t - 4); ctx.lineTo(px, H - pad.b + 2); ctx.stroke();
  } };
}

type Tip = { x: number; y: number; flip: boolean; lines: string[]; marks: { text: string; color?: string }[] };
/** spec: { x0, x1, xticks, marks, markRows, tracks }; cursor in x units; tip(x) -> lines (null: none); onSeek(x) on a click */
export function Plot({ spec, cursor, tip, onSeek, summary, reveal = true }: { spec: any; cursor: number | null; tip?: (x: number) => string[] | null;
  onSeek?: (x: number) => void; summary: string; reveal?: boolean }) {
  const cv = useRef<HTMLCanvasElement>(null), plot = useRef<ReturnType<typeof makePlot> | null>(null);
  const cur = useRef(cursor); cur.current = cursor;
  const [tp, setTp] = useState<Tip | null>(null);
  useEffect(() => {
    let on = true, tm = 0, w = 0;
    const build = () => { if (!on || !cv.current) return; w = cv.current.clientWidth; plot.current = makePlot(cv.current, spec, reveal); plot.current.draw(cur.current); };
    build();
    const ro = new ResizeObserver(() => { if (cv.current && cv.current.clientWidth !== w) { clearTimeout(tm); tm = window.setTimeout(build, 150); } });
    ro.observe(cv.current!);
    (document as any).fonts?.ready.then(build);  // the labels are measured in Barlow
    return () => { on = false; clearTimeout(tm); ro.disconnect(); };
  }, [spec, reveal]);
  useEffect(() => { plot.current?.draw(cursor); }, [cursor]);
  const move = (e: React.MouseEvent) => {
    const p = plot.current; if (!p || !tip) return;
    const r = cv.current!.getBoundingClientRect(), px = e.clientX - r.left;
    const lines = px >= p.pad.l ? tip(p.invX(px)) : null;
    if (!lines) { setTp(null); return; }
    setTp({ x: px, y: Math.max(4, e.clientY - r.top - 10), flip: px > r.width * .6, lines, marks: p.near(px) });
  };
  const click = (e: React.MouseEvent) => {
    const p = plot.current; if (!p || !onSeek) return;
    onSeek(p.invX(e.clientX - cv.current!.getBoundingClientRect().left));
  };
  return (
    <div className="th-plot">
      <canvas ref={cv} role="img" aria-label={summary} onMouseMove={move} onMouseLeave={() => setTp(null)} onClick={click}>The plot of the recorded run: the numbers are beside it.</canvas>
      {tp && <div className="th-tip" aria-hidden="true" style={tp.flip ? { right: `calc(100% - ${tp.x - 14}px)`, top: tp.y } : { left: tp.x + 14, top: tp.y }}>
        {tp.lines.map((l, i) => <div key={i}>{l}</div>)}
        {tp.marks.map((m, i) => <div key={'m' + i} style={{ color: m.color }}>{m.text}</div>)}
      </div>}
    </div>
  );
}
