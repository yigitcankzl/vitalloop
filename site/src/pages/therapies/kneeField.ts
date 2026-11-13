// The knee exoskeleton's field (port of web/knee-field.js): a seated leg seen from the side, the guard's damped wall at 5
// and 115 degrees (core/exo.hpp), the anatomical limits (-5 and 135: past them is an injury), the trail of recorded knee
// angles coloured by who drove the knee, and the shank at the current frame. Angles are the recorded frames' knee.q
// (rad; 0 = straight, 90 degrees = hanging). This is the device's view: a dark screen.
const D = Math.PI / 180, WALL = [5, 115], ANAT = [-5, 135];
export const SRC: Record<string, string> = { primary: '#3ddc84', fallback: '#ffb020', unguarded: '#ff4d5e' };
// knees: the frames' knee objects in time order (null where a frame had none); cur: the current one (or null);
// o: { enforced, color (the shank), braked, clamp (0..1: how far the brake's ring has closed on the joint), note }
export function drawKnee(cv: HTMLCanvasElement, knees: any[], cur: any, o: { enforced?: boolean; color?: string; braked?: boolean; clamp?: number; note?: string } = {}) {
  const dpr = devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
  if (!W || !H) return;
  if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
  const c = cv.getContext('2d')!; c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, W, H);
  const en = o.enforced !== false;
  c.font = '11px Barlow, system-ui, sans-serif'; c.textBaseline = 'middle';
  const L = Math.min(W * .48, H * .64), kn: [number, number] = [Math.min(W * .45, W - L * 1.14), Math.max(24, H * .15)], hip: [number, number] = [Math.max(12, kn[0] - L * .8), kn[1]];
  const at = (a: number, r: number): [number, number] => [kn[0] + Math.cos(a) * r, kn[1] + Math.sin(a) * r];
  const wedge = (a0: number, a1: number, r: number, fill: string) => { c.beginPath(); c.moveTo(...kn); c.arc(kn[0], kn[1], r, a0 * D, a1 * D); c.closePath(); c.fillStyle = fill; c.fill(); };
  const ray = (a: number, r: number, col: string, dash: number[]) => { c.strokeStyle = col; c.setLineDash(dash); c.beginPath(); c.moveTo(...kn); c.lineTo(...at(a * D, r)); c.stroke(); c.setLineDash([]); };
  // ranges: anatomical (red tint), the guard's safe range inside its wall (green tint)
  wedge(ANAT[0], ANAT[1], L * 1.05, 'rgba(255,77,94,.08)');
  wedge(WALL[0], WALL[1], L * 1.05, en ? 'rgba(61,220,132,.10)' : 'rgba(138,155,171,.06)');
  c.lineWidth = 1;
  for (const a of ANAT) ray(a, L * 1.12, '#ff4d5e', [3, 3]);
  const wc = en ? '#ffb020' : '#8a9bab';
  c.lineWidth = 1.5; for (const a of WALL) ray(a, L * 1.12, wc, [6, 4]);
  // the wall's labels, at the ends of its rays (the anatomical limits are explained by the plot's legend)
  c.fillStyle = wc; c.textAlign = 'right';
  const p5 = at(WALL[0] * D, L * 1.12); c.fillText('5°', W - 2, p5[1] + 11);
  const p115 = at(WALL[1] * D, L * 1.12); c.textAlign = 'left'; c.fillText('115° wall' + (en ? '' : ' (off)'), Math.max(2, p115[0] - 30), Math.min(H - 7, p115[1] + 11));
  // the seat and the trunk, the thigh
  c.fillStyle = '#26384a'; c.fillRect(hip[0] - 8, hip[1] + 8, kn[0] - hip[0] + 4, 5);
  c.strokeStyle = '#8a9bab'; c.lineCap = 'round'; c.lineWidth = 6;
  c.beginPath(); c.moveTo(...hip); c.lineTo(hip[0] - 2, 3); c.stroke();
  c.beginPath(); c.moveTo(...hip); c.lineTo(...kn); c.stroke();
  // trail: the ankle's recorded path, coloured by who drove the knee
  c.lineWidth = 2.2; c.globalAlpha = .75;
  for (let i = 1; i < knees.length; i++) {
    const a = knees[i - 1], b = knees[i];
    if (!a || !b || !isFinite(a.q) || !isFinite(b.q)) continue;
    c.strokeStyle = SRC[b.src] || '#c9d5df';
    c.beginPath(); c.arc(kn[0], kn[1], L * .98, Math.min(a.q, b.q), Math.max(a.q, b.q) + 1e-3); c.stroke();
  }
  c.globalAlpha = 1;
  // the range reached so far (the guardian's own min/max): ticks
  const last = cur || [...knees].reverse().find(k => k);
  if (last && isFinite(last.min) && isFinite(last.max)) {
    c.strokeStyle = '#e8eef4'; c.lineWidth = 1.5;
    for (const a of [last.min, last.max]) { c.beginPath(); c.moveTo(...at(a, L * .9)); c.lineTo(...at(a, L * 1.06)); c.stroke(); }
  }
  // the shank and the foot
  if (last && isFinite(last.q)) {
    const q = last.q, end = at(q, L), col = last.injured ? '#ff4d5e' : o.color || SRC[last.src] || '#c9d5df', fa = q - Math.PI / 2;
    c.globalAlpha = cur ? 1 : .4;
    c.strokeStyle = col; c.lineWidth = 6; c.beginPath(); c.moveTo(...kn); c.lineTo(...end); c.stroke();
    c.lineWidth = 5; c.beginPath(); c.moveTo(...end); c.lineTo(end[0] + Math.cos(fa) * L * .22, end[1] + Math.sin(fa) * L * .22); c.stroke();
    c.globalAlpha = 1;
  }
  c.fillStyle = o.braked ? '#ff4d5e' : '#e8eef4'; c.beginPath(); c.arc(kn[0], kn[1], o.braked ? 6 : 4.5, 0, 2 * Math.PI); c.fill();
  if (o.braked) {  // the brake: a ring that closes on the joint (clamp 1: closed, as web/knee-field.js draws it)
    const k = o.clamp ?? 1, e = 1 - Math.pow(1 - k, 3);
    c.strokeStyle = '#ff4d5e'; c.lineWidth = 2; c.globalAlpha = .35 + .65 * e; c.beginPath(); c.arc(kn[0], kn[1], 11 + (1 - e) * 16, 0, 2 * Math.PI); c.stroke(); c.globalAlpha = 1;
  }
  if (o.note) {
    c.fillStyle = 'rgba(11,17,23,.88)'; c.fillRect(0, 0, W, 18);
    c.fillStyle = '#ffd27a'; c.textAlign = 'left'; c.fillText(o.note, 6, 9);
  }
}
