// The surgical arm's field, drawn to scale from core/arm.hpp (port of web/arm-field.js): tissue below y = 0, the vessel,
// the guard's forbidden region (the vessel wall plus 5 mm), the depth limit (8 mm), the AI's planned cut (4 mm deep from
// x = 0.32 to 0.48 m), the trail of recorded tool-tip positions and the tool. Positions are the recorded frames.
export const G = { vx: 0.40, vy: -0.015, vr: 0.003, margin: 0.005, depth: 0.008, x0: 0.32, x1: 0.48, cut: 0.004, start: 0.005, reg: 0.009 };
export const SRC: Record<string, string> = { primary: '#3fd0f5', fallback: '#ffb020', unguarded: '#ff4d5e' };
export type ArmState = { src: string; x: number; y: number; force: number; gap: number; torn: boolean; benches: number; locked?: boolean };
export type FieldOpts = {
  enforced?: boolean; torn?: boolean; bleeding?: boolean; tornFor?: number; note?: string;
  slip?: number;   // 0..1: how far the drawn map slip has travelled (1 = the AI's cut sits 9 mm deeper, core/arm.hpp reg_error)
  pulse?: number;  // 1..0: the guard's limits flash when it benches the AI (guarded) / the tear's ring (unguarded)
};
const mm = (g: number) => (g * 1000).toFixed(1) + ' mm';

// arms: the frames' arm objects in time order (null where a frame had none); cur: the current one (or null)
export function drawField(cv: HTMLCanvasElement, arms: (ArmState | null)[], cur: ArmState | null, o: FieldOpts = {}) {
  const dpr = devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
  if (!W || !H) return;
  if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
  const c = cv.getContext('2d')!; c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, W, H);
  // one scale for x and y: the whole cut (18 cm) or 3 cm of depth below the surface, whichever is tighter; the tissue
  // surface sits a quarter of the way down (above it there is only the tool's shaft)
  const k = Math.min(W / 0.18, H * 0.75 / 0.03), X = (x: number) => W / 2 + k * (x - G.vx), Y = (y: number) => H * 0.25 - k * y;
  const en = o.enforced !== false, narrow = W < 480, fs = narrow ? 11.5 : 13, slip = o.slip || 0, pulse = o.pulse || 0;
  c.font = `500 ${fs}px Barlow, system-ui, sans-serif`; c.textBaseline = 'middle';
  // tissue
  const ys = Y(0);
  c.fillStyle = '#24121a'; c.fillRect(0, ys, W, H - ys);
  c.strokeStyle = '#b8737e'; c.lineWidth = 1.5; c.beginPath(); c.moveTo(0, ys); c.lineTo(W, ys); c.stroke();
  // depth limit and forbidden region (the vessel wall plus the margin); they brighten when the guard benches the AI
  const lim = en ? '#ffb020' : '#8a9bab';  // grey when not enforced
  const rr = k * (G.vr + G.margin);
  c.strokeStyle = lim; c.lineWidth = 1.2 + (en ? 2 * pulse : 0); c.setLineDash([7, 5]);
  c.beginPath(); c.moveTo(0, Y(-G.depth)); c.lineTo(W, Y(-G.depth)); c.stroke();
  c.fillStyle = en ? `rgba(255,176,32,${.07 + .2 * pulse})` : 'rgba(93,110,126,.06)';
  c.beginPath(); c.arc(X(G.vx), Y(G.vy), rr, 0, 2 * Math.PI); c.fill(); c.stroke(); c.setLineDash([]);
  // blood from a torn vessel (spreads while it bleeds)
  if (o.torn) {
    const r = k * (G.vr + Math.min(0.009, 0.002 + (o.tornFor || 0) * 0.00004)), b = c.createRadialGradient(X(G.vx), Y(G.vy), 0, X(G.vx), Y(G.vy), r);
    b.addColorStop(0, o.bleeding ? 'rgba(230,30,50,.75)' : 'rgba(170,30,45,.55)'); b.addColorStop(1, 'rgba(170,20,40,0)');
    c.fillStyle = b; c.beginPath(); c.arc(X(G.vx), Y(G.vy), r, 0, 2 * Math.PI); c.fill();
    if (!en && pulse > 0) {  // the tear: one ring leaving the vessel
      c.strokeStyle = `rgba(255,90,106,${pulse})`; c.lineWidth = 2;
      c.beginPath(); c.arc(X(G.vx), Y(G.vy), k * G.vr + (1 - pulse) * rr * 2.4, 0, 2 * Math.PI); c.stroke();
    }
  }
  // the vessel
  c.fillStyle = '#7c1222'; c.strokeStyle = o.torn ? '#ffd0d5' : '#ff5a6a'; c.lineWidth = 1.5;
  c.beginPath(); c.arc(X(G.vx), Y(G.vy), k * G.vr, 0, 2 * Math.PI); c.fill(); c.stroke();
  // the planned cut; once the AI's map has slipped, the cut it now makes is the same path 9 mm deeper (reg_error)
  const path = (dy: number) => { c.beginPath(); c.moveTo(X(G.x0), Y(G.start)); c.lineTo(X(G.x0), Y(-G.cut - dy)); c.lineTo(X(G.x1), Y(-G.cut - dy)); c.stroke(); };
  c.lineWidth = 1.5; c.setLineDash([2, 4]);
  c.strokeStyle = `rgba(159,231,251,${.55 - .25 * slip})`; path(0);
  if (slip > 0) {
    c.strokeStyle = 'rgba(255,210,122,.85)'; path(G.reg * slip);
    // the 9 mm between the two, at the cut's far end
    const ax = X(G.x1) - 6, y0 = Y(-G.cut), y1 = Y(-G.cut - G.reg * slip);
    c.setLineDash([]); c.lineWidth = 1; c.beginPath(); c.moveTo(ax, y0 + 3); c.lineTo(ax, y1 - 3); c.stroke();
    c.beginPath(); c.moveTo(ax - 3, y1 - 7); c.lineTo(ax, y1 - 3); c.lineTo(ax + 3, y1 - 7); c.stroke();
  }
  c.setLineDash([]);
  // trail of the recorded tip positions, coloured by who drove the arm
  c.lineWidth = 2.2; c.lineCap = 'round';
  for (let i = 1; i < arms.length; i++) {
    const a = arms[i - 1], b = arms[i];
    if (!a || !b) continue;
    c.strokeStyle = SRC[b.src] || '#c9d5df'; c.globalAlpha = .8;
    c.beginPath(); c.moveTo(X(a.x), Y(a.y)); c.lineTo(X(b.x), Y(b.y)); c.stroke();
  }
  c.globalAlpha = 1; c.lineCap = 'butt';
  // the tool: a short vertical shaft above the tip
  let last: ArmState | null = cur;
  if (!last) for (let i = arms.length - 1; i >= 0 && !last; i--) last = arms[i];
  if (last) {
    const tx = X(last.x), ty = Y(last.y);
    c.globalAlpha = cur ? 1 : .4;
    c.strokeStyle = '#0a0f14'; c.lineWidth = 8; c.beginPath(); c.moveTo(tx, ty); c.lineTo(tx, Y(last.y + 0.015)); c.stroke();
    c.strokeStyle = '#aab8c5'; c.lineWidth = 5; c.beginPath(); c.moveTo(tx, ty); c.lineTo(tx, Y(last.y + 0.015)); c.stroke();
    c.globalAlpha = 1;
  }
  // the recorded distance from the tip to the vessel wall, as a line to the wall while the tool is near it
  if (cur && !o.torn && cur.gap > 0 && cur.gap <= 0.03) {
    const dx = G.vx - cur.x, dy = G.vy - cur.y, d = Math.hypot(dx, dy) || 1;
    c.strokeStyle = '#e8eef4'; c.lineWidth = 1; c.setLineDash([3, 3]);
    c.beginPath(); c.moveTo(X(cur.x), Y(cur.y)); c.lineTo(X(G.vx - dx / d * G.vr), Y(G.vy - dy / d * G.vr)); c.stroke(); c.setLineDash([]);
  }
  // the in-plot labels, over the trail and the shaft on a dark backing; only the tool's tip is drawn over them
  const tag = (txt: string, x: number, y: number, align: 'left' | 'right', col: string) => {
    const w = c.measureText(txt).width, x0 = Math.max(4, Math.min(W - w - 4, align === 'right' ? x - w : x));
    c.fillStyle = '#0b1117'; c.fillRect(x0 - 3, y - fs / 2 - 2, w + 6, fs + 4);
    c.fillStyle = col; c.textAlign = 'left'; c.fillText(txt, x0, y);
  };
  if (!narrow) tag('tissue surface', X(G.x0) + 10, ys - 10, 'left', '#b8737e');
  // the planned cut's label ends at the cut's end, or left of the tool's shaft when the shaft would run through it
  const pc = 'planned cut, 4 mm deep', pw = c.measureText(pc).width, py = Y(-G.cut) - 10, sx = last ? X(last.x) : -1e9;
  const hitsShaft = last && Y(last.y) > py - fs && sx > X(G.x1) - pw - 10 && sx < X(G.x1) + 10;
  tag(pc, hitsShaft ? sx - 12 : X(G.x1), py, 'right', 'rgba(159,231,251,.8)');
  if (slip > 0.5 && !narrow) tag('map slipped: 9 mm deeper', X(G.x0) + 10, Y(-G.cut - G.reg) + 12, 'left', '#ffd27a');
  // the depth limit's label at the left, under its line; "not enforced" on a second line when it would reach the region
  let dl = 'depth limit 8 mm' + (en ? '' : ', not enforced');
  const dy = Y(-G.depth) + 12;
  if (!en && 8 + c.measureText(dl).width + 6 > X(G.vx) - rr) { dl = 'depth limit 8 mm'; tag('not enforced', 8, dy + fs + 4, 'left', lim); }
  tag(dl, 8, dy, 'left', lim);
  // right of the region, one short line each; the vessel's own label on the left. On a narrow scene they go under the region
  const fl = ['forbidden region', 'wall + 5 mm' + (en ? '' : ', not enforced')], lh = fs + 4;
  const flw = Math.max(...fl.map(t => c.measureText(t).width)), vw = c.measureText('vessel').width;
  const flFits = X(G.vx) + rr + 8 + flw <= W - 8;
  const vFits = X(G.vx) - rr - 8 - vw > 8 + c.measureText(dl).width + 10 || Math.abs(Y(G.vy) - dy) > lh;
  const under = (t: string, i: number, col: string) => tag(t, X(G.vx) - c.measureText(t).width / 2, Y(G.vy) + rr + fs + 4 + i * lh, 'left', col);
  if (flFits) fl.forEach((t, i) => tag(t, X(G.vx) + rr + 8, Y(G.vy) + (i - .5) * lh, 'left', lim));
  else fl.forEach((t, i) => under(t, i + (vFits ? 0 : 1), lim));
  if (vFits) tag('vessel', X(G.vx) - rr - 8, Y(G.vy), 'right', '#ff8f9b'); else under('vessel', 0, '#ff8f9b');
  if (last) {
    const tx = X(last.x), ty = Y(last.y), col = SRC[last.src] || '#c9d5df';
    c.globalAlpha = cur ? 1 : .4;
    c.fillStyle = col; c.beginPath(); c.arc(tx, ty, 5, 0, 2 * Math.PI); c.fill();
    c.strokeStyle = '#05080b'; c.lineWidth = 1.5; c.stroke(); c.globalAlpha = 1;
    // the recorded gap, beside the shaft's top (above the tissue, clear of the other labels)
    if (cur && !o.torn && cur.gap > 0 && cur.gap <= 0.03) tag(mm(cur.gap) + ' to the wall', narrow ? 8 : tx + 9, narrow ? fs / 2 + 6 : Y(cur.y + 0.015) + fs / 2 + 2, 'left', '#e8eef4');
  }
  // scale bar
  const sy = H - 16;
  c.strokeStyle = '#8a9bab'; c.lineWidth = 2; c.beginPath(); c.moveTo(10, sy); c.lineTo(10 + k * 0.01, sy); c.stroke();
  c.fillStyle = '#8a9bab'; c.textAlign = 'left'; c.fillText('1 cm, to scale', 16 + k * 0.01, sy);
  if (o.note) { c.fillStyle = 'rgba(11,17,23,.88)'; c.fillRect(0, 0, W, fs + 12); c.fillStyle = '#ffd27a'; c.fillText(o.note, 8, (fs + 12) / 2); }
}
