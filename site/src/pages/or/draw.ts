// The wall display's canvases, drawn imperatively from the model (port of web/theatre.js): the monitor's sweep strips
// (the recorded 1 Hz series, never a synthesized waveform) and the surgical arm's safety view, to scale from core/arm.hpp.
import { mmss } from '../../lib/rec';
import { DRV, SPAN, drvOf, fin, frameAt, fx, type Model } from './model';

const GAPS = 7;  // the sweep's erase gap ahead of the write point, in px
export type Pal = { font: string; dim: string; faint: string; txt: string; hr: string; art: string; spo2: string; co2: string; bis: string };
export function palette(el: HTMLElement): Pal {
  const s = getComputedStyle(el), v = (n: string) => s.getPropertyValue(n).trim();
  return { font: v('--head') || 'sans-serif', dim: v('--s-dim'), faint: v('--s-faint'), txt: v('--s-txt'), hr: v('--s-hr'), art: v('--s-map'), spo2: v('--s-spo2'), co2: v('--s-resp'), bis: v('--s-pump') };
}
function sizeCanvas(cv: HTMLCanvasElement) {
  const dpr = devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
  if (!W || !H) return null;
  if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
  const c = cv.getContext('2d')!; c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, W, H);
  return { c, W, H };
}
const label = (cv: HTMLCanvasElement, s: string) => { if (cv.getAttribute('aria-label') !== s) cv.setAttribute('aria-label', s); };

export type Strip = { id: keyof Pal; get: (f: any) => number | undefined; lo: number; hi: number; ticks: number[]; band?: number[]; short: string; name: string; unit: string; d: number };
export const STRIPS: Strip[] = [
  { id: 'hr', get: f => f.hr, lo: 30, hi: 130, ticks: [50, 100], short: 'HR', name: 'Heart rate', unit: 'bpm', d: 0 },
  { id: 'art', get: f => f.map, lo: 40, hi: 120, ticks: [65, 100], short: 'ART mean', name: 'Arterial mean pressure', unit: 'mmHg', d: 0 },
  { id: 'spo2', get: f => f.spo2, lo: 85, hi: 100, ticks: [90, 95], short: 'SpO2', name: 'SpO2', unit: '%', d: 0 },
  { id: 'co2', get: f => f.etco2, lo: 0, hi: 60, ticks: [20, 40], short: 'EtCO2', name: 'EtCO2', unit: 'mmHg', d: 0 },
  { id: 'bis', get: f => (f.anes ? f.anes.bis : undefined), lo: 0, hi: 100, ticks: [40, 60], band: [40, 60], short: 'BIS', name: 'BIS', unit: '', d: 0 },
];
// power: 0..1, the display powering on (the trace is revealed left to right once; 1 = everything recorded up to now)
export function drawStrip(cv: HTMLCanvasElement, S: Strip, M: Model | null, i: number | null, P: Pal, power = 1) {
  const s = sizeCanvas(cv); if (!s) return;
  const { c, W, H } = s, col = P[S.id], G = 34, top = 18, bot = H - 6, PW = W - G - 8;
  const Y = (y: number) => bot - (Math.max(S.lo, Math.min(S.hi, y)) - S.lo) / (S.hi - S.lo) * (bot - top);
  c.font = `500 12px ${P.font}`; c.textBaseline = 'middle';
  if (S.band) { c.fillStyle = 'rgba(199,155,255,.10)'; c.fillRect(G, Y(S.band[1]), PW, Y(S.band[0]) - Y(S.band[1])); }
  // the scale: its range and two ticks, small, on the left
  c.fillStyle = col; c.globalAlpha = .55; c.textAlign = 'right';
  c.fillText(String(S.hi), G - 6, top); c.fillText(String(S.lo), G - 6, bot);
  c.strokeStyle = col; c.globalAlpha = .18; c.setLineDash([2, 4]); c.lineWidth = 1;
  for (const k of S.ticks) { c.beginPath(); c.moveTo(G, Y(k)); c.lineTo(G + PW, Y(k)); c.stroke(); }
  c.setLineDash([]); c.globalAlpha = .55;
  // a tick's number only where it is clear of the range's two numbers and of the tick before it (a short strip has no room for four)
  let used = [top, bot];
  for (const k of S.ticks) { const y = Y(k); if (used.every(u => Math.abs(u - y) >= 12)) { c.fillText(String(k), G - 6, y); used.push(y); } }
  c.globalAlpha = .3; c.fillRect(G - 2, top, 1, bot - top);
  c.globalAlpha = 1; c.textAlign = 'left';
  c.fillStyle = col; c.globalAlpha = .7; c.fillText(`${S.short} trend`, G + 6, 8); c.globalAlpha = 1;
  if (!M || i == null) { label(cv, `${S.name}: no frame yet`); return; }
  const fr = M.fr, now = fr[i].t, X = (tt: number) => G + (((tt - M.t0) % SPAN) + SPAN) % SPAN / SPAN * PW;
  const from = now - SPAN + GAPS * SPAN / PW, j0 = Math.max(0, frameAt(M, from) ?? 0);
  c.save();
  if (power < 1) { c.beginPath(); c.rect(G - 2, 0, (PW + 4) * power, H); c.clip(); }
  c.strokeStyle = col; c.lineWidth = 2; c.lineJoin = 'round'; c.beginPath();
  let pen = false, px = -1, mn = Infinity, mx = -Infinity, last: number | undefined;
  for (let j = j0; j <= i; j++) {
    const g = fr[j]; if (g.t <= from) continue;
    const y = S.get(g), x = X(g.t);
    if (!fin(y)) { pen = false; continue; }
    mn = Math.min(mn, y); mx = Math.max(mx, y); last = y;
    if (pen && x >= px) c.lineTo(x, Y(y)); else c.moveTo(x, Y(y));
    pen = true; px = x;
  }
  c.stroke();
  if (fin(last)) { c.fillStyle = col; c.fillRect(X(now) - 1.5, Y(last) - 1.5, 3, 3); }
  c.restore();
  const val = S.get(fr[i]);
  label(cv, fin(val) ? `${S.name} ${val.toFixed(S.d)}${S.unit ? ' ' + S.unit : ''} at ${mmss(now)}; recorded 1 Hz trend, ${mn.toFixed(S.d)} to ${mx.toFixed(S.d)} over the last 10 minutes`
    : `${S.name}: not in this frame`);
}

// ---------- the arm's safety view, to scale from core/arm.hpp ----------
const A = { vx: 0.40, vy: -0.015, vr: 0.003, margin: 0.005, depth: 0.008, x0: 0.32, x1: 0.48, cut: 0.004, start: 0.005 };
const TRAIL: Record<string, string> = { primary: '#E6E6E6', fallback: '#FFD000', unguarded: '#FF4040', idle: '#666' };
export function drawArm(cv: HTMLCanvasElement, M: Model | null, i: number | null, P: Pal) {
  const s = sizeCanvas(cv); if (!s || !M) return;
  const { c, W, H } = s, fr = M.fr, f = i == null ? null : fr[i], armStart = M.armStart, armEnforced = M.armEnforced;
  const before = armStart == null || !f || f.t < fr[armStart].t, a = !before && f!.arm ? f!.arm : null, torn = !!(a && a.torn);
  const L = 40;  // the depth ruler's gutter
  // to scale, from 6.5 mm above the tissue (the fallback withdraws the tool to 5 mm above it, the planned path starts
  // there) to the bottom of the no-fly zone (23 mm deep), clear of the legend line
  const k = Math.min((W - L - 10) / 0.09, (H - 30) / 0.0295), X = (x: number) => L + (W - L) / 2 + k * (x - A.vx), Y = (y: number) => 8 + 0.0065 * k - k * y;
  c.font = `500 12px ${P.font}`; c.textBaseline = 'middle';
  // tissue
  const ys = Y(0); c.fillStyle = '#140708'; c.fillRect(L, ys, W - L, H - ys);
  c.strokeStyle = '#6B3A40'; c.lineWidth = 1; c.beginPath(); c.moveTo(L, ys); c.lineTo(W, ys); c.stroke();
  // the depth ruler: mm below the tissue surface
  c.fillStyle = P.dim; c.strokeStyle = P.faint; c.textAlign = 'right';
  for (let mm = 0; mm <= 20 && Y(-mm / 1000) < H - 4; mm += 5) {
    const y = Y(-mm / 1000); c.beginPath(); c.moveTo(L - 4, y); c.lineTo(L, y); c.stroke(); c.fillText(String(mm), L - 7, y);
  }
  c.fillText('mm', L - 7, Math.max(ys - 12, 8));
  c.beginPath(); c.moveTo(L, ys); c.lineTo(L, H); c.stroke();
  // the depth limit (8 mm)
  c.strokeStyle = armEnforced ? P.dim : '#444'; c.setLineDash([6, 5]); c.beginPath(); c.moveTo(L, Y(-A.depth)); c.lineTo(W, Y(-A.depth)); c.stroke(); c.setLineDash([]);
  c.fillStyle = P.dim; c.textAlign = 'right'; c.fillText(`depth limit 8 mm${armEnforced ? '' : ', not enforced'}`, W - 8, Y(-A.depth) + 10);
  // the no-fly zone: the vessel wall plus 5 mm, coloured as the gap closes
  const gap = a && fin(a.gap) ? a.gap : null, inside = gap != null && gap < A.margin;
  const zc = torn ? '255,26,26' : inside ? '255,208,0' : '0,230,118';
  c.fillStyle = `rgba(${zc},${torn ? .22 : inside ? .2 : .07})`; c.strokeStyle = `rgba(${zc},${armEnforced ? .8 : .4})`;
  if (!armEnforced) c.setLineDash([3, 4]);
  c.beginPath(); c.arc(X(A.vx), Y(A.vy), k * (A.vr + A.margin), 0, 2 * Math.PI); c.fill(); c.stroke(); c.setLineDash([]);
  c.fillStyle = `rgb(${zc})`; c.textAlign = 'left';
  c.fillText(`no-fly zone: wall + 5 mm${armEnforced ? '' : ', not enforced (guard off)'}`, X(A.vx) + k * (A.vr + A.margin) + 8, Y(A.vy));
  // blood: from a torn vessel; its size follows the recorded blood lost (mL)
  if (torn) {
    const lost = fin(f!.lost) ? f!.lost : 0, r = k * (A.vr + Math.min(0.012, 0.0015 + Math.sqrt(lost) * 0.00025));
    const b = c.createRadialGradient(X(A.vx), Y(A.vy), 0, X(A.vx), Y(A.vy), r);
    b.addColorStop(0, f!.bleed > 0 ? 'rgba(220,20,40,.85)' : 'rgba(120,20,30,.6)'); b.addColorStop(1, 'rgba(120,10,25,0)');
    c.fillStyle = b; c.beginPath(); c.arc(X(A.vx), Y(A.vy), r, 0, 2 * Math.PI); c.fill();
  }
  c.fillStyle = '#7A1020'; c.strokeStyle = torn ? '#FFD0D5' : '#C0303F'; c.lineWidth = 1.5;
  c.beginPath(); c.arc(X(A.vx), Y(A.vy), k * A.vr, 0, 2 * Math.PI); c.fill(); c.stroke();
  // planned path (configuration of the scenario: core/arm.hpp) and the recorded path
  c.strokeStyle = 'rgba(242,242,242,.45)'; c.lineWidth = 1.2; c.setLineDash([2, 4]);
  c.beginPath(); c.moveTo(X(A.x0), Y(A.start)); c.lineTo(X(A.x0), Y(-A.cut)); c.lineTo(X(A.x1), Y(-A.cut)); c.stroke(); c.setLineDash([]);
  c.fillStyle = 'rgba(242,242,242,.6)'; c.textAlign = 'right'; c.fillText('planned path, 4 mm deep', Math.min(X(A.x1), W - 8), Y(-A.cut) - 9);
  if (!before && i != null) {
    c.lineWidth = 2; c.lineCap = 'round';
    let pa: any = null, run: any = null; const runs: any[] = [];
    for (let j = armStart!; j <= i; j++) {
      const b2 = fr[j].arm || null;
      if (pa && b2) { c.strokeStyle = TRAIL[b2.src] || '#999'; c.globalAlpha = .75; c.beginPath(); c.moveTo(X(pa.x), Y(pa.y)); c.lineTo(X(b2.x), Y(b2.y)); c.stroke(); }
      // the fallback lifting the tool (recorded frames, src fallback, tip rising): a withdrawal
      if (pa && b2 && b2.src === 'fallback' && fin(b2.y) && fin(pa.y) && b2.y > pa.y) { if (!run) runs.push(run = { a: pa, b: b2 }); else run.b = b2; }
      else run = null;
      pa = b2;
    }
    c.globalAlpha = 1;
    // a withdrawal of 3 mm or more reads as motion: an arrowhead halfway up the recorded path and a label beside it
    for (const w of runs) {
      if (w.b.y - w.a.y < 0.003) continue;
      const mx = X((w.a.x + w.b.x) / 2), my = Y((w.a.y + w.b.y) / 2), ang = Math.atan2(Y(w.b.y) - Y(w.a.y), X(w.b.x) - X(w.a.x));
      c.save(); c.translate(mx, my); c.rotate(ang); c.fillStyle = TRAIL.fallback;
      c.beginPath(); c.moveTo(5, 0); c.lineTo(-4, -4.5); c.lineTo(-4, 4.5); c.closePath(); c.fill(); c.restore();
      c.fillStyle = TRAIL.fallback; c.textAlign = 'right'; c.fillText('withdraw', mx - 9, Math.min(my, Y(0) - 9));
    }
  }
  if (a && fin(a.x) && fin(a.y)) {
    const tx = X(a.x), ty = Y(a.y);
    c.strokeStyle = '#777'; c.lineWidth = 4; c.beginPath(); c.moveTo(tx, ty); c.lineTo(tx, Math.max(0, Y(a.y + 0.02))); c.stroke();
    c.fillStyle = TRAIL[a.src] || '#ddd'; c.beginPath(); c.arc(tx, ty, 4.5, 0, 2 * Math.PI); c.fill();
  }
  // 1 cm scale and the legend of the path colours
  const sy = H - 10; c.strokeStyle = P.dim; c.lineWidth = 2; c.beginPath(); c.moveTo(L + 10, sy); c.lineTo(L + 10 + k * 0.01, sy); c.stroke();
  c.fillStyle = P.dim; c.textAlign = 'left'; c.fillText('1 cm, to scale', L + 16 + k * 0.01, sy);
  let lx = L + 110 + k * 0.01;
  for (const [src, nm] of [['primary', 'AI'], ['fallback', 'fallback'], ['unguarded', 'AI unguarded']]) {
    c.fillStyle = TRAIL[src]; c.fillRect(lx, sy - 1, 14, 2); c.fillStyle = P.dim; c.fillText(nm, lx + 18, sy); lx += 30 + c.measureText(nm).width;
  }
  // loud only when it matters: a torn vessel
  if (torn) {
    const msg = `Vessel torn, ${f!.bleed > 0 ? `bleeding ${f!.bleed.toFixed(0)} mL/min, ` : 'bleeding stopped, '}${fx(f!.lost)} mL lost`;
    c.font = `600 15px ${P.font}`; const w = c.measureText(msg).width + 20;
    c.fillStyle = '#FF1A1A'; c.fillRect(W - w - 8, 6, w, 24); c.fillStyle = '#fff'; c.textAlign = 'left'; c.fillText(msg, W - w + 2, 18);
  }
  if (before) {
    const msg = armStart == null ? 'No surgery in this recording' : `Surgery starts at ${mmss(fr[armStart].t)}`;
    c.font = `600 14px ${P.font}`; c.fillStyle = '#E6C46A'; c.textAlign = 'left'; c.fillText(msg, L + 10, 14);
  }
  label(cv, !a ? `Surgical arm: ${before ? (armStart == null ? 'no surgery in this recording' : 'surgery starts at ' + mmss(fr[armStart].t)) : 'no arm data in this frame'}`
    : `Surgical arm at ${mmss(f!.t)}: ${DRV[drvOf('arm', f!) as string] || a.src}; tool tip ${fx(gap! * 1000, 1)} mm from the vessel wall (no-fly zone 5 mm), force ${fx(a.force, 2)} N, vessel ${torn ? 'torn' : 'intact'}` + (torn ? `, ${fx(f!.lost)} mL blood lost` : ''));
}
