// The surgical arm's field, drawn to scale from core/arm.hpp (port of web/arm-field.js): tissue below y = 0, the vessel,
// the guard's forbidden region (the vessel wall plus 5 mm), the depth limit (8 mm), the AI's planned cut (4 mm deep from
// x = 0.32 to 0.48 m), the trail of recorded tool-tip positions and the tool. Positions are the recorded frames.
export const G = { vx: 0.40, vy: -0.015, vr: 0.003, margin: 0.005, depth: 0.008, x0: 0.32, x1: 0.48, cut: 0.004, start: 0.005, reg: 0.009 };
export const SRC: Record<string, string> = { primary: '#3ddc84', fallback: '#ffb020', unguarded: '#ff4d5e' };
export type ArmState = { src: string; x: number; y: number; force: number; gap: number; torn: boolean; benches: number; locked?: boolean };
export type FieldOpts = {
  enforced?: boolean; torn?: boolean; bleeding?: boolean; tornFor?: number; note?: string;
  slip?: number;   // 0..1: how far the drawn map slip has travelled (1 = the AI's cut sits 9 mm deeper, core/arm.hpp reg_error)
  pulse?: number;  // 1..0: the guard's limits are drawn heavier when it benches the AI (guarded) / the tear's ring (unguarded)
  flash?: number;  // 1..0: the instant of the map slip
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
  const en = o.enforced !== false, narrow = W < 480, fs = narrow ? 12 : 13, slip = o.slip || 0, pulse = o.pulse || 0, flash = o.flash || 0;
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
  c.fillStyle = en ? 'rgba(255,176,32,.07)' : 'rgba(93,110,126,.06)';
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
  // the planned cut; once the AI's map has slipped, the cut it now makes is the same path 9 mm deeper (reg_error).
  // flash: the instant of the slip, the shifted line and its bracket are drawn heavier in the warning colour, then settle
  const path = (dy: number) => { c.beginPath(); c.moveTo(X(G.x0), Y(G.start)); c.lineTo(X(G.x0), Y(-G.cut - dy)); c.lineTo(X(G.x1), Y(-G.cut - dy)); c.stroke(); };
  const hot = `rgba(255,${Math.round(210 - 34 * flash)},${Math.round(122 - 90 * flash)},${.85 + .15 * flash})`;
  const bx = X(G.x1) - 6, by0 = Y(-G.cut), by1 = Y(-G.cut - G.reg * slip);
  c.lineWidth = 1.5; c.setLineDash([2, 4]);
  c.strokeStyle = `rgba(159,231,251,${.55 - .25 * slip})`; path(0);
  if (slip > 0) {
    c.strokeStyle = hot; c.lineWidth = 1.5 + 1.5 * flash; path(G.reg * slip);
    // the 9 mm between the old and the new depth, as a bracket at the cut's far end (it grows with the slip)
    c.setLineDash([]); c.lineWidth = 1 + flash;
    c.beginPath(); c.moveTo(bx - 4, by0); c.lineTo(bx + 4, by0); c.moveTo(bx, by0); c.lineTo(bx, by1); c.moveTo(bx - 4, by1); c.lineTo(bx + 4, by1); c.stroke();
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
  // The in-plot labels, on a dark backing. Each goes to the first of its spots that is inside the field and clear of the
  // tool (tip and shaft), the vessel, the forbidden region and the labels placed before it; one that fits nowhere is left out.
  type Box = { x: number; y: number; w: number; h: number };
  type Spot = [number, number, ('left' | 'right' | 'center')?];  // x, the first line's middle y, alignment
  const hit = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  const lh = fs + 4, top = o.note ? fs + 14 : 10, sy = H - 16, sw = 16 + k * 0.01 + c.measureText('1 cm, to scale').width;
  const hard: Box[] = [{ x: X(G.vx) - k * G.vr - 2, y: Y(G.vy) - k * G.vr - 2, w: 2 * k * G.vr + 4, h: 2 * k * G.vr + 4 }];
  if (last) { const tx = X(last.x), ty = Y(last.y), st = Y(last.y + 0.015); hard.push({ x: tx - 8, y: ty - 8, w: 16, h: 16 }, { x: tx - 6, y: st, w: 12, h: ty - st }); }
  const busy: Box[] = [...hard, { x: X(G.vx) - rr, y: Y(G.vy) - rr, w: 2 * rr, h: 2 * rr }, { x: 6, y: sy - lh / 2, w: sw + 8, h: lh }];
  if (slip > 0) busy.push({ x: bx - 6, y: by0 - 2, w: 12, h: by1 - by0 + 4 });
  const label = (lines: string[], spots: Spot[], col: string, must = false): Box | null => {
    const w = Math.max(...lines.map(t => c.measureText(t).width)), h = lines.length * lh;
    const at = spots.map(([x, y, al = 'left']) => {
      const wantX = (al === 'right' ? x - w : al === 'center' ? x - w / 2 : x) - 3, wantY = y - lh / 2;
      const b = { x: Math.max(3, Math.min(W - w - 9, wantX)), y: Math.max(top, Math.min(H - h - 10, wantY)), w: w + 6, h };
      return { b, moved: Math.abs(b.x - wantX) > 1 || Math.abs(b.y - wantY) > lh / 2 };
    });
    const free = (b: Box, set: Box[]) => !set.some(o => hit(b, o));
    const b = (at.find(s => !s.moved && free(s.b, busy)) || at.find(s => free(s.b, busy)) || (must ? at.find(s => free(s.b, hard)) : undefined))?.b;
    if (!b) return null;
    c.fillStyle = '#0b1117'; c.fillRect(b.x, b.y, b.w, b.h);
    c.fillStyle = col; c.textAlign = 'left'; lines.forEach((t, i) => c.fillText(t, b.x + 3, b.y + lh / 2 + i * lh));
    busy.push(b); return b;
  };
  const ring = (b: Box | null) => { if (b && flash > 0) { c.strokeStyle = `rgba(255,176,32,${flash})`; c.lineWidth = 2; c.strokeRect(b.x - 1, b.y - 1, b.w + 2, b.h + 2); } };
  const vx = X(G.vx), vy = Y(G.vy), under = vy + rr + lh / 2 + 4;
  // the recorded gap, beside the shaft's top (on a narrow field: in the top corner away from the tool)
  if (last && cur && !o.torn && cur.gap > 0 && cur.gap <= 0.03) {
    const tx = X(last.x), st = Y(cur.y + 0.015) + lh / 2 + 2;
    label([mm(cur.gap) + ' to the wall'], narrow ? [[8, top + lh / 2 + 3], [W - 8, top + lh / 2 + 3, 'right']] : [[tx + 10, st], [tx - 10, st, 'right'], [tx + 10, st + lh], [tx - 10, st + lh, 'right']], '#e8eef4', true);
  }
  let slipTag: Box | null = null;
  if (slip > 0.5) slipTag = label(['9 mm'], [[bx, by1 + lh / 2 + 5, 'center'], [bx - 9, (by0 + by1) / 2 + lh / 2, 'right'], [bx, by0 - lh / 2 - 5, 'center']], '#ffd27a');
  label(['vessel'], [[vx - rr - 8, vy, 'right'], [vx, under, 'center'], [vx + rr + 8, vy]], '#ff8f9b', true);
  const fl = ['forbidden region', 'wall + 5 mm' + (en ? '' : ', not enforced')];
  label(fl, [[vx + rr + 8, vy - lh / 2], [vx, under, 'center'], [vx, under + lh, 'center'], [vx - rr - 8, vy - lh / 2, 'right'], [vx + rr + 8, under], [vx - rr - 8, under, 'right']], lim, true);
  // the depth limit's label under its line, at the left (else the right); "not enforced" on a second line when one would not fit
  const dy = Y(-G.depth) + lh / 2 + 4, dSpots: Spot[] = [[8, dy], [W - 8, dy, 'right']];
  if (en || !label(['depth limit 8 mm, not enforced'], [dSpots[0]], lim)) label(en ? ['depth limit 8 mm'] : ['depth limit 8 mm', 'not enforced'], dSpots, lim, true);
  // the planned cut's label above its line: at the cut's end, else beside the tool's shaft
  const py = Y(-G.cut) - lh / 2 - 2, sx = last ? X(last.x) : -1e9;
  label(['planned cut, 4 mm deep'], [[X(G.x1), py, 'right'], [sx - 12, py, 'right'], [sx + 12, py], [vx, py, 'center']], 'rgba(159,231,251,.8)');
  if (slip > 0.5 && !narrow) { const sy1 = Y(-G.cut - G.reg);
    const b = label(['map slipped: 9 mm deeper'], [[X(G.x0) + 10, sy1 + lh / 2 + 4], [X(G.x1) - 24, sy1 + lh / 2 + 4, 'right'], [X(G.x0) + 10, sy1 + lh * 1.5 + 4], [vx + rr + 8, sy1 + lh * 1.5 + 4]], '#ffd27a');
    if (b) slipTag = b; }
  ring(slipTag);
  if (!narrow) label(['tissue surface'], [[X(G.x0) + 10, ys - lh / 2 - 2], [X(G.x1), ys - lh / 2 - 2, 'right'], [vx, ys - lh / 2 - 2, 'center']], '#b8737e');
  if (last) {  // the tool's tip, over everything
    const tx = X(last.x), ty = Y(last.y), col = SRC[last.src] || '#c9d5df';
    c.globalAlpha = cur ? 1 : .4;
    c.fillStyle = col; c.beginPath(); c.arc(tx, ty, 5, 0, 2 * Math.PI); c.fill();
    c.strokeStyle = '#05080b'; c.lineWidth = 1.5; c.stroke(); c.globalAlpha = 1;
  }
  // scale bar
  c.strokeStyle = '#8a9bab'; c.lineWidth = 2; c.beginPath(); c.moveTo(10, sy); c.lineTo(10 + k * 0.01, sy); c.stroke();
  c.fillStyle = '#8a9bab'; c.textAlign = 'left'; c.fillText('1 cm, to scale', 16 + k * 0.01, sy);
  if (o.note) { c.fillStyle = 'rgba(11,17,23,.88)'; c.fillRect(0, 0, W, fs + 12); c.fillStyle = '#ffd27a'; c.fillText(o.note, 8, (fs + 12) / 2); }
}
