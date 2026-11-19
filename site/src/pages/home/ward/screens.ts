// What the scene's screens show, drawn into 2D canvases (used as CanvasTextures). Every value is the recorded frame's.
import { CanvasTexture, LinearFilter, SRGBColorSpace } from 'three';
import type { Frame } from '../../../lib/rec';
import { HYPO, W0, W1, mapTxt, pumpDown, pumpTxt } from './data';

export const C = { map: '#ff5a6a', ok: '#3ddc84', pump: '#c79bff', dim: '#8a9bab', faint: '#2a3846', bg: '#06090c', txt: '#e8eef4' };
const HEAD = '"Barlow SC", Barlow, sans-serif', BODY = 'Barlow, sans-serif';

export function texCanvas(w: number, h: number) {
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const tex = new CanvasTexture(cv);
  tex.colorSpace = SRGBColorSpace; tex.generateMipmaps = false; tex.minFilter = LinearFilter; tex.magFilter = LinearFilter;
  return { cv, ctx: cv.getContext('2d')!, tex };
}

const TL = 30, TR = 30, TT = 262, TB = 34;   // the trend's margins in the 768x476 monitor canvas
/** what the monitor would show for frame n: a key that changes only when the drawing would (the trend moves in 2 px steps) */
export function monitorKey(h: Frame[], n: number, W = 768) {
  const f = n ? h[n - 1] : null;
  if (!f) return '';
  return `${mapTxt(f.map)}|${f.map < HYPO}|${Math.round((W - TL - TR) * (f.t - W0) / (W1 - W0) / 2)}`;
}
/** the bedside monitor: MAP large and its trend over the replay so far; light, and red only while the frame's MAP is below 65 */
export function drawMonitor(c: CanvasRenderingContext2D, h: Frame[], n: number) {
  const W = c.canvas.width, H = c.canvas.height, f = n ? h[n - 1] : null;
  c.fillStyle = C.bg; c.fillRect(0, 0, W, H);
  if (!f) return;
  const low = f.map < HYPO, col = low ? C.map : C.txt;
  c.textBaseline = 'alphabetic'; c.textAlign = 'left';
  c.font = `500 30px ${BODY}`; c.fillStyle = low ? C.map : C.dim; c.fillText('MAP  mmHg', 32, 58);
  if (low) {   // the alarm: a red tag and a red frame
    c.fillStyle = C.map; c.beginPath(); c.roundRect(W - 32 - 176, 24, 176, 46, 8); c.fill();
    c.fillStyle = '#16060a'; c.font = `600 30px ${HEAD}`; c.textAlign = 'center'; c.fillText('MAP LOW', W - 32 - 88, 58);
    c.strokeStyle = C.map; c.lineWidth = 12; c.strokeRect(6, 6, W - 12, H - 12);
  }
  c.font = `600 196px ${HEAD}`; c.fillStyle = col; c.textAlign = 'left'; c.fillText(mapTxt(f.map), 26, 236);
  // trend: MAP from the start of the replay to this frame, 20..100 mmHg, with the 65 line
  const L = TL, R = W - TR, T = TT, B = H - TB;
  const xs = (t: number) => L + (R - L) * (t - W0) / (W1 - W0), ys = (v: number) => B - (B - T) * (Math.min(Math.max(v, 20), 100) - 20) / 80;
  c.strokeStyle = C.faint; c.lineWidth = 2; c.beginPath(); c.moveTo(L, B); c.lineTo(R, B); c.stroke();
  c.setLineDash([9, 8]); c.strokeStyle = 'rgba(255,90,106,.45)'; c.beginPath(); c.moveTo(L, ys(HYPO)); c.lineTo(R, ys(HYPO)); c.stroke(); c.setLineDash([]);
  c.strokeStyle = col; c.lineWidth = 5; c.lineJoin = 'round'; c.beginPath();
  let first = true;
  for (let i = 0; i < n; i++) { const g = h[i]; if (g.t < W0) continue; first ? c.moveTo(xs(g.t), ys(g.map)) : c.lineTo(xs(g.t), ys(g.map)); first = false; }
  c.stroke();
  if (!first) { c.fillStyle = col; c.beginPath(); c.arc(xs(f.t), ys(f.map), 8, 0, 7); c.fill(); }
}

export const pumpKey = (f: Frame | null) => (!f || pumpDown(f) ? 'off' : pumpTxt(f.pump));
/** the pump's own display: its rate; dark while the pump process does not answer; a stopped pump is red only where it is the
    attack's doing (`alarm`), an idle one on the protected side is not */
export function drawPump(c: CanvasRenderingContext2D, f: Frame | null, alarm: boolean) {
  const W = c.canvas.width, H = c.canvas.height;
  c.fillStyle = '#05080b'; c.fillRect(0, 0, W, H);
  if (!f || pumpDown(f)) return;
  c.textBaseline = 'alphabetic'; c.textAlign = 'left';
  c.font = `600 104px ${HEAD}`; c.fillStyle = f.pump === 0 ? (alarm ? C.map : C.dim) : C.pump; c.textAlign = 'center'; c.fillText(pumpTxt(f.pump), W / 2, 116);
}

/** a printed label; bg null leaves the canvas transparent (an etching) */
export function drawLabel(c: CanvasRenderingContext2D, text: string, fg: string, bg: string | null, size: number, spacing = 0) {
  const W = c.canvas.width, H = c.canvas.height;
  c.clearRect(0, 0, W, H);
  if (bg) { c.fillStyle = bg; c.fillRect(0, 0, W, H); }
  c.font = `600 ${size}px ${HEAD}`; c.fillStyle = fg; c.textAlign = 'center'; c.textBaseline = 'middle';
  (c as any).letterSpacing = spacing + 'px';
  c.fillText(text, W / 2, H / 2 + size * .04);
  (c as any).letterSpacing = '0px';
}

/** a soft round shadow (alpha), for contact shadows and the signals' halo */
export function radial(size: number, inner: string, outer: string) {
  const t = texCanvas(size, size), g = t.ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, inner); g.addColorStop(1, outer);
  t.ctx.fillStyle = g; t.ctx.fillRect(0, 0, size, size); t.tex.needsUpdate = true;
  return t.tex;
}

/** the refusal mark on the boundary: a green tick in a white disc */
export function drawTick(c: CanvasRenderingContext2D) {
  const W = c.canvas.width, r = W / 2 - 6;
  c.clearRect(0, 0, W, W);
  c.fillStyle = '#ffffff'; c.beginPath(); c.arc(W / 2, W / 2, r, 0, 7); c.fill();
  c.strokeStyle = '#0a6b41'; c.lineWidth = W * 0.06; c.stroke();
  c.lineWidth = W * 0.1; c.lineCap = 'round'; c.lineJoin = 'round';
  c.beginPath(); c.moveTo(W * 0.3, W * 0.52); c.lineTo(W * 0.45, W * 0.66); c.lineTo(W * 0.71, W * 0.37); c.stroke();
}
