// The twin's two canvases per side (port of web/twin.html's draw): the MAP and pump chart over the 40-minute run, and the
// guardian's heartbeat strip. Both draw recorded frames only, up to the n-th.
import type { Frame } from '../../lib/rec';
export const DUR = 2400, HYPO = 65;
export type Mark = { t: number; label: string };
const FONT = '500 13px Barlow, system-ui, sans-serif';

function fit(cv: HTMLCanvasElement) {
  const dpr = devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
  if (!W || !H) return null;
  if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
  const c = cv.getContext('2d')!; c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, W, H);
  return { c, W, H };
}
const starved = (f: Frame) => (f.guardianLag || 0) > 5;

// sweep: 0..1, how far the newest fault mark's line has been drawn (1 = whole)
export function drawChart(cv: HTMLCanvasElement, frames: Frame[], n: number, marks: Mark[], sweep = 1) {
  const g = fit(cv); if (!g) return;
  const { c, W, H } = g;
  const L = 40, Rm = 14, T = 24, B = 22, x = (t: number) => L + (W - L - Rm) * t / DUR;
  const mH = (H - T - B) * .64, pTop = T + mH + 14, pH = H - B - pTop;
  const ym = (v: number) => T + mH - mH * (Math.min(Math.max(v, 20), 120) - 20) / 100, yp = (v: number) => pTop + pH - pH * Math.min(Math.max(v, 0), 260) / 260;
  c.font = FONT; c.textBaseline = 'middle';
  c.fillStyle = 'rgba(255,77,94,.06)'; c.fillRect(L, ym(HYPO), W - L - Rm, ym(20) - ym(HYPO));
  c.setLineDash([6, 5]); c.strokeStyle = '#ff4d5e'; c.lineWidth = 1; c.beginPath(); c.moveTo(L, ym(HYPO)); c.lineTo(W - Rm, ym(HYPO)); c.stroke(); c.setLineDash([]);
  c.strokeStyle = 'rgba(125,142,158,.14)';
  [40, 100].forEach(v => { c.beginPath(); c.moveTo(L, ym(v) + .5); c.lineTo(W - Rm, ym(v) + .5); c.stroke(); });
  c.beginPath(); c.moveTo(L, pTop + .5); c.lineTo(W - Rm, pTop + .5); c.stroke();
  c.textAlign = 'right';
  [40, 65, 100].forEach(v => { c.fillStyle = v === HYPO ? '#ff8f9b' : '#8a9bab'; c.fillText(String(v), L - 6, ym(v)); });
  c.fillStyle = '#8a9bab'; c.fillText('260', L - 6, pTop + 6); c.fillText('0', L - 6, pTop + pH - 2);
  c.textAlign = 'left'; c.fillText('MAP', 4, T - 10); c.fillText('Pump', 4, pTop + pH / 2);
  // who held the pump, as a band under the pump trace
  for (let i = 0; i + 1 < n; i++) {
    const f = frames[i], nx = frames[i + 1];
    c.fillStyle = !f.guarded ? 'rgba(255,77,94,.14)' : starved(f) ? 'rgba(255,77,94,.22)' : f.active === 'fallback' ? 'rgba(255,176,32,.16)' : 'rgba(61,220,132,.06)';
    c.fillRect(x(f.t), pTop, x(nx.t) - x(f.t) + .5, pH);
  }
  const line = (key: string, y: (v: number) => number, col: string, w: number) => {
    if (!n) return; c.strokeStyle = col; c.lineWidth = w; c.lineJoin = 'round'; c.beginPath();
    for (let i = 0; i < n; i++) { const f = frames[i]; if (i) c.lineTo(x(f.t), y(f[key])); else c.moveTo(x(f.t), y(f[key])); }
    c.stroke();
  };
  line('map', ym, '#ff5a6a', 2.4); line('pump', yp, '#c79bff', 1.8);
  marks.forEach((m, i) => {
    const k = i === marks.length - 1 ? sweep : 1;
    c.strokeStyle = '#ffb020'; c.lineWidth = 1.5; c.beginPath(); c.moveTo(x(m.t), T); c.lineTo(x(m.t), T + (H - B - T) * k); c.stroke();
    // the label, unless it would run into the next mark's (a live bench can inject many faults close together)
    const nx = marks[i + 1], right = x(m.t) > W - 90;
    if (nx && x(nx.t) - x(m.t) < c.measureText(m.label).width + 10) return;
    c.fillStyle = '#ffb020'; c.textAlign = right ? 'right' : 'left'; c.fillText(m.label, x(m.t) + (right ? -4 : 4), T - 10);
  });
  // the newest recorded values, as dots at the head of each trace
  if (n) { const f = frames[n - 1];
    c.fillStyle = '#ff5a6a'; c.beginPath(); c.arc(x(f.t), ym(f.map), 3.5, 0, 2 * Math.PI); c.fill();
    c.fillStyle = '#c79bff'; c.beginPath(); c.arc(x(f.t), yp(f.pump), 3, 0, 2 * Math.PI); c.fill(); }
  c.fillStyle = '#8a9bab'; c.textBaseline = 'alphabetic';
  for (let mn = 0; mn <= 40; mn += 10) { c.textAlign = mn === 0 ? 'left' : mn === 40 ? 'right' : 'center'; c.fillText(mn + ' min', x(mn * 60), H - 4); }
}

// The guardian's heartbeat: the last 90 s up to `now`, one tick for every recorded frame in which the guardian had run
// (guardianLag <= 1), green while the AI drives and amber on the fallback. A starved or switched-off guardian leaves it flat.
export const BEAT_WINDOW = 90;
export function drawBeat(cv: HTMLCanvasElement, frames: Frame[], n: number, now: number) {
  const g = fit(cv); if (!g) return;
  const { c, W, H } = g, base = H - 5, x = (t: number) => W - 6 - (now - t) / BEAT_WINDOW * (W - 6);
  c.strokeStyle = '#26384a'; c.lineWidth = 1; c.beginPath(); c.moveTo(0, base + .5); c.lineTo(W, base + .5); c.stroke();
  c.lineWidth = 2; c.lineCap = 'round';
  for (let i = n - 1; i >= 0; i--) {
    const f = frames[i]; if (f.t < now - BEAT_WINDOW) break;
    if (!f.guarded || (f.guardianLag || 0) > 1) continue;
    c.strokeStyle = f.active === 'fallback' ? '#ffb020' : '#3ddc84';
    c.beginPath(); c.moveTo(x(f.t), base - 2); c.lineTo(x(f.t), 4); c.stroke();
  }
}
