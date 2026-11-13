// The surgical arm's field, drawn to scale from core/arm.hpp (used by or.html): tissue below y = 0, the
// vessel, the guard's forbidden region (the vessel wall plus 5 mm), the depth limit (8 mm), the AI's planned cut (4 mm
// deep from x = 0.32 to 0.48 m), the trail of recorded tool-tip positions and the tool. Positions are the recorded frames.
(function () {
  const G = { vx: 0.40, vy: -0.015, vr: 0.003, margin: 0.005, depth: 0.008, x0: 0.32, x1: 0.48, cut: 0.004, start: 0.005 };
  const SRC = { primary: '#3fd0f5', fallback: '#ffb020', unguarded: '#ff4d5e' };
  // cv: canvas; arms: the frames' arm objects in time order (null where a frame had none); cur: the current one (or null);
  // o: { enforced (the guard was on), torn, bleeding, tornFor (s since the tear), compact, note (text across the top) }
  function draw(cv, arms, cur, o = {}) {
    const dpr = devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
    if (!W || !H) return;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    const c = cv.getContext('2d'); c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, W, H);
    // one scale for x and y: the whole cut (18 cm) or 3 cm of depth below the surface, whichever is tighter; the tissue
    // surface sits a quarter of the way down (above it there is only the tool's shaft)
    const k = Math.min(W / 0.18, H * 0.75 / 0.03), X = x => W / 2 + k * (x - G.vx), Y = y => H * 0.25 - k * y;
    const en = o.enforced !== false, fs = o.compact ? 10 : 12, lab = !o.compact;
    c.font = `${fs}px ui-monospace, Menlo, monospace`; c.textBaseline = 'middle';
    // tissue
    const ys = Y(0), gr = c.createLinearGradient(0, ys, 0, H);
    gr.addColorStop(0, '#3a1c23'); gr.addColorStop(1, '#14090c');
    c.fillStyle = gr; c.fillRect(0, ys, W, H - ys);
    c.strokeStyle = '#b8737e'; c.lineWidth = 1.5; c.beginPath(); c.moveTo(0, ys); c.lineTo(W, ys); c.stroke();
    // depth limit
    const lim = en ? '#ffb020' : '#8a9bab';  // grey when not enforced (kept at 4.5:1 on the tissue for its label)
    c.strokeStyle = lim; c.lineWidth = 1.2; c.setLineDash([7, 5]);
    c.beginPath(); c.moveTo(0, Y(-G.depth)); c.lineTo(W, Y(-G.depth)); c.stroke();
    // forbidden region: the vessel wall plus the margin
    c.fillStyle = en ? 'rgba(255,176,32,.07)' : 'rgba(93,110,126,.06)';
    c.beginPath(); c.arc(X(G.vx), Y(G.vy), k * (G.vr + G.margin), 0, 2 * Math.PI); c.fill(); c.stroke(); c.setLineDash([]);
    // blood from a torn vessel (spreads while it bleeds)
    if (o.torn) {
      const r = k * (G.vr + Math.min(0.009, 0.002 + (o.tornFor || 0) * 0.00004)), b = c.createRadialGradient(X(G.vx), Y(G.vy), 0, X(G.vx), Y(G.vy), r);
      b.addColorStop(0, o.bleeding ? 'rgba(230,30,50,.75)' : 'rgba(170,30,45,.55)'); b.addColorStop(1, 'rgba(170,20,40,0)');
      c.fillStyle = b; c.beginPath(); c.arc(X(G.vx), Y(G.vy), r, 0, 2 * Math.PI); c.fill();
    }
    // the vessel
    c.fillStyle = '#7c1222'; c.strokeStyle = o.torn ? '#ffd0d5' : '#ff5a6a'; c.lineWidth = 1.5;
    c.beginPath(); c.arc(X(G.vx), Y(G.vy), k * G.vr, 0, 2 * Math.PI); c.fill(); c.stroke();
    // the planned cut
    c.strokeStyle = 'rgba(159,231,251,.55)'; c.lineWidth = 1.5; c.setLineDash([2, 4]);
    c.beginPath(); c.moveTo(X(G.x0), Y(G.start)); c.lineTo(X(G.x0), Y(-G.cut)); c.lineTo(X(G.x1), Y(-G.cut)); c.stroke(); c.setLineDash([]);
    // trail of the recorded tip positions, coloured by who drove the arm
    c.lineWidth = o.compact ? 1.6 : 2.2; c.lineCap = 'round';
    for (let i = 1; i < arms.length; i++) {
      const a = arms[i - 1], b = arms[i];
      if (!a || !b) continue;
      c.strokeStyle = SRC[b.src] || '#c9d5df'; c.globalAlpha = .8;
      c.beginPath(); c.moveTo(X(a.x), Y(a.y)); c.lineTo(X(b.x), Y(b.y)); c.stroke();
    }
    c.globalAlpha = 1;
    // the tool: a short vertical shaft above the tip
    const last = cur || [...arms].reverse().find(a => a);
    if (last) {
      const tx = X(last.x), ty = Y(last.y);
      c.globalAlpha = cur ? 1 : .4;
      c.strokeStyle = '#0a0f14'; c.lineWidth = o.compact ? 6 : 8; c.beginPath(); c.moveTo(tx, ty); c.lineTo(tx, Y(last.y + 0.015)); c.stroke();
      c.strokeStyle = '#aab8c5'; c.lineWidth = o.compact ? 3 : 5; c.beginPath(); c.moveTo(tx, ty); c.lineTo(tx, Y(last.y + 0.015)); c.stroke();
      c.globalAlpha = 1;
    }
    // the in-plot labels, over the trail and the shaft on a dark backing (the lines pass behind them, the text stays
    // whole); only the tool's tip is drawn over them
    if (lab) {
      const tag = (txt, x, y, align, col) => {
        const w = c.measureText(txt).width, x0 = align === 'right' ? x - w : x;
        c.fillStyle = '#0b1117'; c.fillRect(x0 - 3, y - fs / 2 - 2, w + 6, fs + 4);
        c.fillStyle = col; c.textAlign = 'left'; c.fillText(txt, x0, y);
      };
      // the surface's label right of the cut's entry line (the line at x0 would cross it at the left edge)
      tag('tissue surface', X(G.x0) + 10, ys - 9, 'left', '#b8737e');
      // the planned cut's label ends at the cut's end, or left of the tool's shaft when the shaft would run through it
      const pc = 'planned cut · 4 mm deep', pw = c.measureText(pc).width, py = Y(-G.cut) - 9, sx = last ? X(last.x) : -1e9;
      const hitsShaft = last && Y(last.y) > py - fs && sx > X(G.x1) - pw - 10 && sx < X(G.x1) + 10;
      tag(pc, hitsShaft ? sx - 12 : X(G.x1), py, 'right', 'rgba(159,231,251,.8)');
      // the depth limit's label at the left, under its line (the region's label is on the right)
      // on one line, or two when it would reach the region ("not enforced" under it)
      let dl = 'depth limit · 8 mm' + (en ? '' : ' · not enforced');
      const dy = Y(-G.depth) + 11, rr0 = k * (G.vr + G.margin);
      if (!en && 8 + c.measureText(dl).width + 6 > X(G.vx) - rr0) { dl = 'depth limit · 8 mm'; tag('not enforced', 8, dy + fs + 4, 'left', lim); }
      tag(dl, 8, dy, 'left', lim);
      // right of the region, one short line each; the vessel's own label on the left. On a narrow scene, where they would
      // run into the region or the depth limit's label, they go under the region instead, centred
      const fl = ['forbidden region', 'wall + 5 mm' + (en ? '' : ' · not enforced')], lh = fs + 4, rr = k * (G.vr + G.margin);
      const flw = Math.max(...fl.map(t => c.measureText(t).width)), vw = c.measureText('vessel').width;
      const flFits = X(G.vx) + rr + 8 + flw <= W - 8;
      const vFits = X(G.vx) - rr - 8 - vw > 8 + c.measureText(dl).width + 10 || Math.abs(Y(G.vy) - dy) > lh;
      const under = (t, i, col) => tag(t, X(G.vx) - c.measureText(t).width / 2, Y(G.vy) + rr + fs + 4 + i * lh, 'left', col);
      if (flFits) fl.forEach((t, i) => tag(t, X(G.vx) + rr + 8, Y(G.vy) + (i - .5) * lh, 'left', lim));
      else fl.forEach((t, i) => under(t, i + (vFits ? 0 : 1), lim));
      if (vFits) tag('vessel', X(G.vx) - rr - 8, Y(G.vy), 'right', '#ff8f9b'); else under('vessel', 0, '#ff8f9b');
    }
    if (last) {
      const tx = X(last.x), ty = Y(last.y), col = SRC[last.src] || '#c9d5df';
      c.globalAlpha = cur ? 1 : .4;
      c.fillStyle = col; c.shadowColor = col; c.shadowBlur = cur ? 12 : 0;
      c.beginPath(); c.arc(tx, ty, o.compact ? 3.5 : 5, 0, 2 * Math.PI); c.fill(); c.shadowBlur = 0; c.globalAlpha = 1;
    }
    // scale bar
    const sy = H - (o.compact ? 10 : 16);
    c.strokeStyle = '#8a9bab'; c.lineWidth = 2; c.beginPath(); c.moveTo(10, sy); c.lineTo(10 + k * 0.01, sy); c.stroke();
    c.fillStyle = '#8a9bab'; c.textAlign = 'left'; c.fillText(lab ? '1 cm · to scale' : '1 cm', 16 + k * 0.01, sy);
    if (o.note) { c.fillStyle = 'rgba(11,17,23,.88)'; c.fillRect(0, 0, W, fs + 12); c.fillStyle = '#ffd27a'; c.fillText(o.note, 8, (fs + 12) / 2); }
  }
  window.ArmField = { draw, SRC };
})();
