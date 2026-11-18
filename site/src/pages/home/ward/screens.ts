// What the scene's screens show, drawn into 2D canvases (used as CanvasTextures). Every value is the recorded frame's.
import { CanvasTexture, LinearMipmapLinearFilter, SRGBColorSpace } from 'three';
import type { Frame } from '../../../lib/rec';
import { HYPO, W0, W1, mapTxt, pumpDown, silent } from './data';

export const C = { map: '#ff5a6a', ok: '#3ddc84', pump: '#c79bff', dim: '#8a9bab', faint: '#3a4a59', bg: '#06090c', txt: '#e8eef4' };
const HEAD = '"Barlow SC", Barlow, sans-serif', BODY = 'Barlow, sans-serif';
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export function texCanvas(w: number, h: number) {
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const tex = new CanvasTexture(cv);
  tex.colorSpace = SRGBColorSpace; tex.anisotropy = 8; tex.minFilter = LinearMipmapLinearFilter;
  return { cv, ctx: cv.getContext('2d')!, tex };
}

/** the bedside monitor, 640x400: MAP large, the pump rate, the guardian, and the MAP trend of the replay so far */
export function drawMonitor(c: CanvasRenderingContext2D, h: Frame[], n: number) {
  const W = c.canvas.width, H = c.canvas.height, f = n ? h[n - 1] : null;
  c.fillStyle = C.bg; c.fillRect(0, 0, W, H);
  if (!f) return;
  const low = f.map < HYPO;
  c.textBaseline = 'alphabetic';
  // header
  c.font = `500 26px ${BODY}`; c.fillStyle = C.map; c.textAlign = 'left'; c.fillText('MAP  mmHg', 28, 50);
  c.fillStyle = C.dim; c.textAlign = 'right'; c.fillText(mmss(f.t), W - 28, 50);
  if (low) {   // the alarm: a red band behind the header and a red frame
    const tw = 150; c.fillStyle = C.map; c.beginPath(); c.roundRect(W - 28 - 76 - tw, 22, tw, 38, 6); c.fill();
    c.fillStyle = '#16060a'; c.font = `600 24px ${HEAD}`; c.textAlign = 'center'; c.fillText('MAP LOW', W - 28 - 76 - tw / 2, 50);
    c.strokeStyle = C.map; c.lineWidth = 10; c.strokeRect(5, 5, W - 10, H - 10);
  }
  // MAP
  c.font = `600 168px ${HEAD}`; c.fillStyle = C.map; c.textAlign = 'left'; c.fillText(mapTxt(f.map), 22, 208);
  // pump and guardian
  const x = 392;
  c.font = `500 22px ${BODY}`; c.fillStyle = C.pump; c.fillText('PUMP  mL/min', x, 96);
  c.font = `600 66px ${HEAD}`; c.fillText(pumpDown(f) ? '--' : f.pump.toFixed(0), x, 158);
  c.font = `500 22px ${BODY}`; c.fillStyle = C.dim; c.fillText('GUARDIAN', x, 196);
  const s = silent(f); c.font = `600 30px ${HEAD}`; c.fillStyle = s ? C.map : C.ok;
  c.fillText(s ? 'silent ' + mmss(f.guardianLag) : 'running', x, 230);
  // trend: MAP from the start of the replay window to this frame, 20..100 mmHg
  const L = 28, R = W - 28, T = 262, B = H - 30;
  const xs = (t: number) => L + (R - L) * (t - W0) / (W1 - W0), ys = (v: number) => B - (B - T) * (Math.min(Math.max(v, 20), 100) - 20) / 80;
  c.strokeStyle = C.faint; c.lineWidth = 2; c.beginPath(); c.moveTo(L, B); c.lineTo(R, B); c.stroke();
  c.setLineDash([8, 7]); c.strokeStyle = 'rgba(255,90,106,.5)'; c.beginPath(); c.moveTo(L, ys(HYPO)); c.lineTo(R, ys(HYPO)); c.stroke(); c.setLineDash([]);
  c.strokeStyle = C.map; c.lineWidth = 4; c.lineJoin = 'round'; c.beginPath();
  let first = true;
  for (let i = 0; i < n; i++) { const g = h[i]; if (g.t < W0) continue; first ? c.moveTo(xs(g.t), ys(g.map)) : c.lineTo(xs(g.t), ys(g.map)); first = false; }
  c.stroke();
  if (!first) { c.fillStyle = C.map; c.beginPath(); c.arc(xs(f.t), ys(f.map), 7, 0, 7); c.fill(); }
}

/** the pump's own display, 320x150: its rate; dark while the pump process does not answer */
export function drawPump(c: CanvasRenderingContext2D, f: Frame | null) {
  const W = c.canvas.width, H = c.canvas.height;
  c.fillStyle = '#05080b'; c.fillRect(0, 0, W, H);
  if (!f || pumpDown(f)) return;
  c.textBaseline = 'alphabetic'; c.textAlign = 'left';
  c.font = `600 96px ${HEAD}`; c.fillStyle = f.pump < 1 ? C.map : C.pump; c.fillText(f.pump.toFixed(0), 22, 118);
  c.font = `500 26px ${BODY}`; c.fillStyle = C.dim; c.textAlign = 'right'; c.fillText('mL/min', W - 18, 116);
}

/** a printed label (the AI box's lid) */
export function drawLabel(c: CanvasRenderingContext2D, text: string, fg: string, bg: string, size: number) {
  const W = c.canvas.width, H = c.canvas.height;
  c.fillStyle = bg; c.fillRect(0, 0, W, H);
  c.font = `600 ${size}px ${HEAD}`; c.fillStyle = fg; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(text, W / 2, H / 2 + size * .04);
}
