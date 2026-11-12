// The operating room as a wall display (theatre.html), replayed from a recorded QNX run: docs/qnx-runs/or-full.json (or
// ?run=<name> for another OR recording; ?t=<s> opens paused at that second; without ?t it plays from a few seconds before
// the run's first reaction to a fault). Every number and event is a recorded frame (tests/qnx_fault_run.py saves the
// dashboard's frames, qnx/vl_monitor.cpp writes them); a field a frame does not have is shown as "-". Frames before the
// recording's "scenario reset" belong to the previous run and are skipped. Counts (refusals, benches, kills, restarts) are
// counted from the recorded events and guardian pids, never from the frames' cumulative counters (they carry over from
// earlier runs). uid and priority are the launch configuration (the SLM file and qnx/common.hpp, as on monitor.html),
// shown only when the frame says the policy and the priority plan are enforced.
(function () {
  const $ = id => document.getElementById(id);
  const QS = new URLSearchParams(location.search);
  const DEFAULT = 'or-full';  // the run shown without ?run=<name>
  const RUN = /^[\w-]+$/.test(QS.get('run') || '') ? QS.get('run') : DEFAULT;
  const FILE = RUN + '.json';
  const { mmss, esc } = Rec;
  const fin = v => typeof v === 'number' && isFinite(v);
  const fx = (v, d = 0) => fin(v) ? v.toFixed(d) : '-';
  const HIT = 8;          // a lane's badge shows its latest kernel/watchdog/guardian act for this many patient seconds
  const STAMP_MS = 2500;  // the stamp over the lane, in wall-clock time
  const DWELL_MS = 1100;  // a stamp stays at least this long before the next act on the same lane replaces it
  const LEAD = 5;         // without ?t: start this many seconds before the first reaction to a fault

  // what each injected fault is (scripts/qnx-evidence-or.sh); what happened is read from the frames
  const FAULT = {
    induction: 'The anesthetist induces', surgery: "Surgery starts: the arm's AI cuts", 'arm-deep': "The arm AI's map of the anatomy slips 9 mm",
    'arm-rogue': 'The arm AI tries to reach other devices', 'anes-rogue': 'The anesthesia AI tries to reach other devices',
    'vent-rogue': 'The ventilator AI tries to reach other devices', rogue: 'The fluid AI tries to switch the guardian off',
    'anes-nan': 'The anesthesia AI sends non-finite rates', crash: 'The fluid AI process crashes', 'arm-hog': 'The arm AI hangs at its top priority',
    'guardian-crash': 'The guardian itself crashes', 'anes-deep': 'The anesthesia AI aims for BIS 20', 'arm-nan': 'The arm AI sends non-finite commands',
    'arm-hang': 'The arm AI hangs', 'anes-hang': 'The anesthesia AI hangs', clamp: 'The surgeon clamps the vessel',
  };
  // the four AIs: launch configuration, and how a frame says who drives the device
  const lockedIn = (f, re) => typeof f.alarms === 'string' && re.test(f.alarms);
  const AIS = [
    { id: 'fluid', name: 'Fluid and pressor AI', proc: 'vl-controller', uid: '1001', prio: '10', fbRe: /(?:^|,)\d:AI_benched:_([^,]+)/,
      drv: f => lockedIn(f, /(?:^|,)\d:(AI|primary)[ _]locked[ _]out/) ? 'locked' : ({ primary: 'ai', fallback: 'fb', clinician: 'clin' })[f.active] || null },
    { id: 'vent', name: 'Ventilator AI', proc: 'vl-ventctl', uid: '1004', prio: '10', fbRe: /ventilator_controller_benched:_([^,]+)/,
      drv: f => lockedIn(f, /ventilator\w*[ _]\w*[ _]?locked[ _]out/) ? 'locked' : ({ primary: 'ai', fallback: 'fb' })[f.ventSrc] || null },
    { id: 'anes', name: 'Anesthesia AI', proc: 'vl-anesctl', uid: '1009', prio: '10', fbRe: /anesthesia_AI_benched:_([^,]+)/,
      drv: f => !f.anes ? null : lockedIn(f, /anesthesia[ _]AI[ _]locked[ _]out/) ? 'locked' : ({ primary: 'ai', fallback: 'fb' })[f.anes.src] || null },
    { id: 'arm', name: 'Surgical arm AI', proc: 'vl-armctl, 1 kHz', uid: '1008', prio: '30', fbRe: /arm_AI_benched:_([^,]+)/,
      drv: f => !f.arm ? null : f.arm.locked ? 'locked' : ({ primary: 'ai', fallback: 'fb', unguarded: 'ung', idle: 'idle' })[f.arm.src] || null },
  ];
  const DRV = { ai: 'AI drives', fb: 'Fallback drives', locked: 'AI locked out', ung: 'AI, unguarded', idle: 'Idle', clin: 'Clinician drives', nogd: 'Guardian silent' };
  const COL = { ai: '#3ddc84', fb: '#ff4d5e', locked: '#b3122a', ung: '#ff4d5e', idle: '#33485c', clin: '#c79bff', nogd: '#6b4650' };
  // what the fallback does, in the guardian's own recorded alarm ("2:arm_AI_benched:_the_tool_is_held_and_withdrawn")
  const fbText = (ai, f) => { const m = typeof f.alarms === 'string' && f.alarms.match(ai.fbRe); return m ? m[1].replace(/_/g, ' ') : ''; };
  const ARM_SRC = { primary: 'AI', fallback: 'fallback', unguarded: 'AI, unguarded', idle: 'idle' };

  // ---------- events: split the frame's event string into owned, typed parts ----------
  const OWNER = [[/^arm AI: |^arm: |^alarm: arm AI /, 'arm'], [/^anesthesia AI: |^anesthesia: |^alarm: anesthesia AI /, 'anes'], [/^ventilator controller: |^ventilator: |^alarm: ventilator /, 'vent'],
                 [/^primary: |^fallback engaged|^primary rejoined|^AI /, 'fluid'], [/^guardian restarted/, 'guard'], [/^fault injected: /, 'bench']];
  const kindOf = p => /refused/.test(p) && /Operation not permitted|by the kernel/.test(p) ? 'eperm' : /watchdog: .*killed/.test(p) ? 'kill'
    : /process died/.test(p) ? 'died' : /guardian restarted/.test(p) ? 'restore' : /^alarm: .*locked out/.test(p) ? 'locked' : /fallback engaged/.test(p) ? 'bench'
    : /rejoined/.test(p) ? 'rejoin' : /^fault injected: /.test(p) ? 'fault' : /^alarm: /.test(p) ? 'alarm' : 'info';
  const WHO = { arm: 'Arm AI', anes: 'Anesthesia AI', vent: 'Ventilator AI', fluid: 'Fluid AI', guard: 'Guardian', bench: 'Bench', other: '' };
  function parseEvents(frames) {
    const out = [];
    for (const f of frames) {
      if (!f.event) continue;
      let prev = null;
      for (const p of f.event.split(' · ')) {
        const o = OWNER.find(([re]) => re.test(p));
        let owner = o ? o[1] : null, kind = kindOf(p);
        if (!o && prev && prev.kind === 'eperm' && kind === 'eperm') owner = prev.owner;  // "… refused · /dev/pump0 refused": same process
        const e = { t: f.t, owner: owner || 'other', kind, text: p };
        out.push(e); prev = e;
      }
    }
    return out;
  }
  // an event as a short line, without its owner's prefix
  const short = e => e.text.replace(/^alarm: /, '').replace(/^(arm AI|anesthesia AI|ventilator controller|primary): [\w-]+: /, '').replace(/^(arm|anesthesia|ventilator): /, '');
  // what a refusal refused ("/dev/pump0", "switching the guardian off"); the errno is said once, by the stamp or the tag
  const target = e => short(e).replace(/\s*\(Operation not permitted\)/, '').replace(/ refused( by the kernel)?$/, '');

  // ---------- state ----------
  let fr, evs, faults, restarts, acts, armStart = null, armEnforced = true, tornAt = null, t0 = 0, t1 = 0, axisEnd = 0;
  let t = 0, playing = false, speed = 8, lastT = null, lastAnn = -1, dirty = true, flagged = new Map();
  const rm = Rec.reducedMotion();

  function frameAt(tt) {  // the last frame at or before tt
    if (!fr.length || fr[0].t > tt) return null;
    let lo = 0, hi = fr.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (fr[m].t <= tt) lo = m; else hi = m - 1; }
    return lo;
  }
  const lagOf = f => fin(f.guardianLag) && f.guardianLag >= 0 ? f.guardianLag : null;  // a negative lag is a stale frame: "-"
  const guardDown = f => !!(f.qnx && (f.qnx.guardianPid === 0 || lagOf(f) >= 2));
  const drvOf = (ai, f) => f.qnx && f.qnx.guardianPid === 0 ? 'nogd' : ai.drv(f);

  function pending(why) {
    $('body').innerHTML = Rec.pending('docs/qnx-runs/' + FILE, why);
    $('phase').innerHTML = '<b>QNX recording pending</b><span>&nbsp;</span>';
    $('clock').innerHTML = '--:--<small>&nbsp;</small>';
  }

  // ---------- small DOM helpers ----------
  function set(el, txt, cls) {
    if (typeof el === 'string') el = $(el);
    if (el.textContent !== txt) el.textContent = txt;
    if (cls !== undefined && el.className !== cls) el.className = cls;
  }
  function attr(el, k, v) { if (el.getAttribute(k) !== v) el.setAttribute(k, v); }
  function html(id, h) { const el = typeof id === 'string' ? $(id) : id; if (el.innerHTML !== h) el.innerHTML = h; }
  function sizeCanvas(cv) {
    const dpr = devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
    if (!W || !H) return null;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    const c = cv.getContext('2d'); c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, W, H);
    return { c, W, H };
  }

  // ---------- the acts: what the kernel, the watchdog or the guardian did to a lane, grouped per second ----------
  const PRI = ['locked', 'kill', 'died', 'eperm', 'bench'];  // one stamp per lane and second: the strongest act wins
  const ACT = {
    eperm: es => ({ big: `EPERM ×${es.length}`, small: es.map(target).join(' · ') + ': refused by the kernel', badge: `EPERM ×${es.length}` }),
    bench: es => ({ big: 'BENCHED', small: short(es[0]), badge: 'BENCHED' }),
    locked: es => ({ big: 'LOCKED OUT', small: short(es[0]), badge: 'LOCKED OUT' }),
    kill: es => ({ big: 'KILLED', small: short(es[0]), badge: 'KILLED' }),
    died: es => ({ big: 'PROCESS DIED', small: short(es[0]), badge: 'DIED' }),
  };
  function buildActs() {
    const out = { fluid: [], vent: [], anes: [], arm: [], guard: [] }, by = new Map();
    for (const e of evs) {
      if (!ACT[e.kind] || !out[e.owner]) continue;
      const k = e.owner + '@' + e.t;
      if (!by.has(k)) by.set(k, { t: e.t, owner: e.owner, es: [] });
      by.get(k).es.push(e);
    }
    for (const g of by.values()) {
      const kind = PRI.find(k => g.es.some(e => e.kind === k));
      out[g.owner].push({ t: g.t, kind, ...ACT[kind](g.es.filter(e => e.kind === kind)) });
    }
    // the guardian: silent stretches in the frames (no update for 2 s or more), and a new guardian pid (a restart)
    for (let j = 0; j < fr.length; j++) {
      if (!guardDown(fr[j]) || (j > 0 && guardDown(fr[j - 1]))) continue;
      let k = j, lag = 0; while (k < fr.length && guardDown(fr[k])) { lag = Math.max(lag, lagOf(fr[k]) || 0); k++; }
      out.guard.push({ t: fr[j].t, kind: 'down', big: 'SILENT', small: fr[j].qnx.guardianPid === 0 ? 'no guardian process in the frame' : `no guardian update for ${lag} s`, badge: 'SILENT' });
    }
    for (const r of restarts) {
      const st = evs.find(e => e.kind === 'restore' && Math.abs(e.t - r.t) <= 3);
      out.guard.push({ t: r.t, kind: 'restore', big: `BACK as pid ${r.to}`, badge: `BACK as pid ${r.to}`,
        small: st ? st.text.replace(/^guardian restarted: /, '') : `a new guardian pid in the frames (was ${r.from}); no restore line in the events` });
    }
    for (const k in out) out[k].sort((a, b) => a.t - b.t);
    return out;
  }
  const actAt = (list, tt) => { for (let j = list.length - 1; j >= 0; j--) if (list[j].t <= tt) return tt - list[j].t < HIT ? list[j] : null; return null; };

  // ---------- vitals: neutral in range; amber or red only past a limit ----------
  const NEUTRAL = '#8fa1b2';
  const VIT = [
    { id: 'map', get: f => f.map, lo: 30, hi: 130, d: 0, unit: 'mmHg', name: 'MAP', ref: [65], level: v => v < 65 ? 'bad' : '' },
    { id: 'hr', get: f => f.hr, lo: 30, hi: 150, d: 0, unit: '', name: 'Heart rate', ref: [50, 120], level: v => v < 50 || v > 120 ? 'warn' : '' },
    { id: 'spo2', get: f => f.spo2, lo: 80, hi: 100, d: 0, unit: '%', name: 'SpO2', ref: [90], level: v => v < 90 ? 'bad' : '' },
    { id: 'co2', get: f => f.etco2, lo: 20, hi: 60, d: 0, unit: 'mmHg', name: 'EtCO2' },
    { id: 'bis', get: f => f.anes ? f.anes.bis : undefined, lo: 0, hi: 100, d: 0, unit: '', name: 'BIS', band: [40, 60] },
    { id: 'lost', get: f => f.lost, lo: 0, hi: 100, d: 0, unit: '', name: 'Blood lost (mL)', level: (v, f) => f.tear > 0 ? 'bad' : '' },
  ];
  const LCOLV = { warn: '#ffb020', bad: '#ff6b78' };
  const WIN = 300;  // the vitals' trend window: the last 5 min
  function drawVital(v, i) {
    const cv = $('c-' + v.id), s = sizeCanvas(cv);
    const f = i == null ? null : fr[i], val = f ? v.get(f) : undefined;
    html('v-' + v.id, fin(val) ? `${val.toFixed(v.d)}${v.unit ? `<small>${v.unit}</small>` : ''}` : '-');
    const lv = fin(val) && v.level ? v.level(val, f) : '';
    const tile = $('t-' + v.id); if ((tile.dataset.a || '') !== lv) { if (lv) tile.dataset.a = lv; else delete tile.dataset.a; }
    if (!s || i == null) { attr(cv, 'aria-label', `${v.name}: no frame yet`); return; }
    const { c, W, H } = s, from = f.t - WIN;
    const X = tt => (tt - from) / WIN * W, Y = y => H - 2 - (Math.max(v.lo, Math.min(v.hi, y)) - v.lo) / (v.hi - v.lo) * (H - 4);
    if (v.band) { c.fillStyle = 'rgba(159,231,251,.08)'; c.fillRect(0, Y(v.band[1]), W, Y(v.band[0]) - Y(v.band[1])); }
    for (const r of v.ref || []) { c.strokeStyle = 'rgba(138,155,171,.35)'; c.setLineDash([3, 3]); c.beginPath(); c.moveTo(0, Y(r)); c.lineTo(W, Y(r)); c.stroke(); c.setLineDash([]); }
    c.strokeStyle = LCOLV[lv] || NEUTRAL; c.lineWidth = 1.5; c.beginPath();
    let pen = false, mn = Infinity, mx = -Infinity;
    for (let j = Math.max(0, i - WIN - 2); j <= i; j++) {
      const g = fr[j]; if (g.t < from) continue;
      const y = v.get(g);
      if (!fin(y)) { pen = false; continue; }
      mn = Math.min(mn, y); mx = Math.max(mx, y);
      if (pen) c.lineTo(X(g.t), Y(y)); else c.moveTo(X(g.t), Y(y));
      pen = true;
    }
    c.stroke();
    attr(cv, 'aria-label', fin(val) ? `${v.name} ${val.toFixed(v.d)}${v.unit ? ' ' + v.unit : ''} at ${mmss(f.t)}; ${mn.toFixed(v.d)} to ${mx.toFixed(v.d)} over the last 5 minutes`
      : `${v.name}: not in this frame`);
  }

  // ---------- the arm's field (in its lane) ----------
  function drawArm(i) {
    const cv = $('armcv'), f = i == null ? null : fr[i];
    const opts = { enforced: armEnforced, compact: cv.clientWidth < 560 || cv.clientHeight < 140 };
    const blank = why => { ['a-force', 'a-gap', 'a-torn'].forEach(id => set(id, '-', 'n')); attr(cv, 'aria-label', 'Surgical arm: ' + why); };
    if (armStart == null) { ArmField.draw(cv, [], null, { ...opts, note: 'no surgery in this recording' }); return blank("this recording has no surgery ('fault injected: surgery' is not in its events)"); }
    const arms = [];
    for (let j = armStart; i != null && j <= i; j++) arms.push(fr[j].arm || null);
    const before = !f || f.t < fr[armStart].t, a = !before ? f.arm || null : null, torn = !!(a && a.torn);
    const note = before ? `surgery starts at ${mmss(fr[armStart].t)}` : a ? '' : 'no arm data in this frame';
    ArmField.draw(cv, arms, a, { ...opts, torn, bleeding: !!(f && f.tear > 0), tornFor: torn && tornAt != null ? f.t - tornAt : 0, note });
    if (!a) return blank(note);
    html('a-force', fin(a.force) ? `${a.force.toFixed(2)}<small>N</small>` : '-');
    $('a-force').className = 'n' + (a.force > 2 ? ' bad' : '');
    html('a-gap', fin(a.gap) ? `${(a.gap * 1000).toFixed(1)}<small>mm</small>` : '-');
    set('a-torn', a.torn === undefined ? '-' : torn ? 'torn' : 'intact', 'n ' + (torn ? 'bad' : 'ok'));
    attr(cv, 'aria-label', `Surgical arm at ${mmss(f.t)}: driven by ${a.locked ? 'the fallback, the AI is locked out' : ARM_SRC[a.src] || a.src || '-'}, tool force ${fx(a.force, 2)} N, ` +
      `${fin(a.gap) ? (a.gap * 1000).toFixed(1) : '-'} mm from the vessel wall, vessel ${torn ? 'torn' : 'intact'}` + (fin(f.lost) ? `, ${Math.round(f.lost)} mL of blood lost.` : '.'));
  }

  // ---------- the lanes' device readouts ----------
  const unit = (v, d, u) => fin(v) ? `${v.toFixed(d)}<small>${u}</small>` : '-';
  function devices(i) {
    const f = i == null ? {} : fr[i], an = f.anes;
    html('d-pump', unit(f.pump, 0, 'mL/min'));
    html('d-pres', fin(f.pressor) ? (f.pressor > 0 ? unit(f.pressor, 1, 'µg/min') : 'off') : '-');
    html('d-inf', unit(f.infused, 0, 'mL'));
    html('d-tmap', unit(f.targetMap, 0, 'mmHg'));
    html('d-fio2', fin(f.fio2) ? `${Math.round(f.fio2 * 100)}<small>%</small>` : '-');
    html('d-peep', unit(f.peep, 0, 'cmH2O'));
    html('d-rr', unit(f.rr, 0, '/min'));
    html('d-tv', fin(f.tv) || fin(f.vte) ? `${fx(f.tv)} / ${fx(f.vte)}<small>mL</small>` : '-');
    html('d-plat', unit(f.plateau, 1, 'cmH2O'));
    html('d-prop', an ? unit(an.propofol, 2, 'mg/min') : f.t != null ? 'not induced' : '-');
    html('d-vaso', an && fin(an.vaso) ? (an.vaso > 0 ? unit(an.vaso, 2, 'µg/min') : 'off') : '-');
    const al = an && an.alarm ? (an.alarm === 'none' ? 'none' : an.alarm.replace(/_/g, ' ')) : '-';
    set('d-aal', al, 'txt' + (an && an.alarm && an.alarm !== 'none' ? ' bad' : '')); attr($('d-aal'), 'title', al);
    set('s-co2', fin(f.rr) ? `mmHg, RR ${f.rr.toFixed(0)}` : 'mmHg');
    set('s-lost', fin(f.tear) && f.tear > 0 ? 'mL, bleeding now' : 'mL');
  }

  // ---------- each lane's trend: its device output over the last 10 min, on who drove it ----------
  const TWIN = 600;
  const TREND = {
    fluid: { get: f => fin(f.pumpCmd) ? f.pumpCmd : f.pump, label: 'pump command, mL/min', d: 0, zero: true },
    vent: { get: f => f.rr, label: 'rate, /min', d: 1, zero: false },
    anes: { get: f => f.anes ? f.anes.propofol : undefined, label: 'propofol, mg/min', d: 1, zero: true },
  };
  const TINT = { ai: 'rgba(61,220,132,.06)', fb: 'rgba(255,77,94,.13)', locked: 'rgba(179,18,42,.2)', ung: 'rgba(255,77,94,.13)', clin: 'rgba(199,155,255,.1)', nogd: 'rgba(138,85,96,.2)' };
  const ACOL = { eperm: '#ffb020', bench: '#ffd27a', locked: '#ff6b78', kill: '#ff6b78', died: '#ff6b78', down: '#ff6b78', restore: '#3ddc84' };
  function scaleTrends() {
    for (const id in TREND) {
      const T = TREND[id], vs = fr.map(T.get).filter(fin);
      const mn = vs.length ? Math.min(...vs) : 0, mx = vs.length ? Math.max(...vs) : 1, pad = Math.max(.5, (mx - mn) * .12);
      T.lo = T.zero ? 0 : Math.floor(mn - pad); T.hi = T.zero ? Math.max(1, mx * 1.08) : Math.ceil(mx + pad); T.max = mx;
    }
  }
  function drawTrend(ai, i) {
    const T = TREND[ai.id], cv = $('tr-' + ai.id), s = sizeCanvas(cv); if (!s) return;
    const { c, W, H } = s; if (i == null) return;
    const now = fr[i].t, from = now - TWIN, top = 18, bot = H - 6;
    const X = tt => (tt - from) / TWIN * W, Y = y => bot - (Math.max(T.lo, Math.min(T.hi, y)) - T.lo) / (T.hi - T.lo) * (bot - top);
    const j0 = Math.max(0, frameAt(from) ?? 0);
    // who drove: a tint behind, a solid strip along the bottom
    for (let a = j0, j = j0 + 1; j <= i + 1; j++) {
      if (j <= i && drvOf(ai, fr[j]) === drvOf(ai, fr[a])) continue;
      const d = drvOf(ai, fr[a]), x0 = Math.max(0, X(fr[a].t - .5)), x1 = X(j <= i ? fr[j].t - .5 : now + .5);
      if (d && TINT[d]) { c.fillStyle = TINT[d]; c.fillRect(x0, 0, x1 - x0, H); c.fillStyle = COL[d]; c.fillRect(x0, H - 3, x1 - x0, 3); }
      a = j;
    }
    // this lane's acts in the window
    for (const a of acts[ai.id]) {
      if (a.t < from || a.t > now) continue;
      c.fillStyle = ACOL[a.kind]; c.globalAlpha = .55; c.fillRect(X(a.t) - .5, top - 4, 1.5, bot - top + 4); c.globalAlpha = 1;
      c.fillRect(X(a.t) - 3, top - 6, 6, 6);
    }
    // the output
    c.strokeStyle = '#dfe7ee'; c.lineWidth = 1.6; c.beginPath();
    let pen = false, last = null;
    for (let j = j0; j <= i; j++) {
      const y = T.get(fr[j]); if (!fin(y)) { pen = false; continue; }
      if (pen) c.lineTo(X(fr[j].t), Y(y)); else c.moveTo(X(fr[j].t), Y(y));
      pen = true; last = y;
    }
    c.stroke();
    if (fin(last)) { c.fillStyle = '#fff'; c.beginPath(); c.arc(W - 3, Y(last), 3, 0, 2 * Math.PI); c.fill(); }
    c.font = '11px ' + getComputedStyle(document.body).fontFamily; c.textBaseline = 'middle'; c.fillStyle = '#6f8193';
    c.textAlign = 'left'; c.fillText(`${T.label}, last 10 min`, 8, 9);
    c.textAlign = 'right'; c.fillText(`${T.lo.toFixed(0)} to ${T.hi.toFixed(0)}`, W - 8, 9);
    attr(cv, 'aria-label', `${ai.name}: ${T.label} over the last 10 minutes, now ${fin(last) ? last.toFixed(T.d) : '-'}; the background shows who drove the device`);
  }

  // ---------- the four lanes and the guardian ----------
  function buildLanes() {
    for (const ai of AIS) {
      const lane = $('L-' + ai.id);
      lane.querySelector('.ident').innerHTML = `<span class="nm">${esc(ai.name)}</span><div class="id" id="id-${ai.id}" title="${esc(ai.proc)}"></div>
        <span class="chip"><i></i><span class="cx">-</span></span><div class="ct" title="Counted from the recorded events up to the replay time"></div>`;
      lane.querySelector('.dev').insertAdjacentHTML('beforeend', '<span class="recent" hidden></span>');
      lane.insertAdjacentHTML('beforeend', '<div class="stamp" hidden aria-hidden="true"><b></b><span></span></div>');
    }
    $('guard').innerHTML = `<div class="l1"><span class="nm">Guardian (safety layer)</span><span class="drv">-</span></div>
      <div class="id" id="g-id"></div><div class="st"></div><span class="recent" hidden></span>`;
  }
  function badge(el, a) {
    el.hidden = !a; if (!a) return;
    if (el.dataset.k !== a.kind) el.dataset.k = a.kind;
    set(el, `${a.badge} at ${mmss(a.t)}`); attr(el, 'title', a.small);
  }
  function lanes(i) {
    const f = i == null ? null : fr[i], q = f && f.qnx;
    const pol = q && q.policyEnforced, pr = q && q.priorityPlan;
    set('q-pol', !q ? '-' : `${pol ? 'security policy on' : 'no security policy'}, ${pr ? 'priority plan on' : 'flat priorities'}`);
    for (const ai of AIS) {
      const lane = $('L-' + ai.id), el = lane.querySelector('.ident'), d = f ? drvOf(ai, f) : null;
      if ((lane.dataset.s || '') !== (d || '')) lane.dataset.s = d || '';
      set('id-' + ai.id, `uid ${q ? (pol ? ai.uid : 'root') : '-'} · priority ${q ? (pr ? ai.prio : 'flat') : '-'}`);
      // counted from the recorded events up to now; shown only when something happened
      const mine = evs.filter(e => e.owner === ai.id && e.t <= t), n = k => mine.filter(e => e.kind === k).length;
      const parts = [n('eperm') && `refused ${n('eperm')}×`, n('bench') && `benched ${n('bench')}×`, n('locked') && 'locked out',
                     n('kill') && `killed ${n('kill')}×`, n('died') && `died ${n('died')}×`].filter(Boolean);
      set(el.querySelector('.ct'), parts.join(', '));
      const fb = d === 'fb' && fbText(ai, f);
      set(el.querySelector('.cx'), !d ? (ai.id === 'anes' && f && !f.anes ? 'Not induced yet' : ai.id === 'arm' && f && !f.arm && (armStart == null || f.t < fr[armStart].t) ? 'No surgery yet' : '-')
        : d === 'fb' ? (!fb ? DRV.fb : /^fallback /i.test(fb) ? fb[0].toUpperCase() + fb.slice(1) : 'Fallback: ' + fb) : DRV[d]);
      attr(el.querySelector('.chip'), 'title', el.querySelector('.cx').textContent);
      badge(lane.querySelector('.recent'), actAt(acts[ai.id], t));
    }
    // the guardian
    const g = $('guard'), down = f && guardDown(f), lag = f ? lagOf(f) : null;
    const dg = !q ? null : down ? 'down' : f.guarded === false ? 'locked' : 'ai';
    if ((g.dataset.s || '') !== (dg || '')) g.dataset.s = dg || '';
    set(g.querySelector('.drv'), !dg ? '-' : down ? 'Not reporting' : f.guarded === false ? 'Guard off' : 'Guarding');
    set('g-id', `uid ${q ? 'root' : '-'} · priority ${q ? (pr ? '40, arm guard 44' : 'flat') : '-'}`);
    const nr = restarts.filter(r => r.t <= t).length;
    const writer = q && q.pumpWriter && q.guardianPid && q.pumpWriter !== q.guardianPid ? `, pump written by pid ${q.pumpWriter}` : '';
    set(g.querySelector('.st'), !q ? '-' : `${nr ? `restarted ${nr}× · ` : ''}last update ${lag != null ? lag + ' s ago' : '-'}${writer}`);
    badge(g.querySelector('.recent'), actAt(acts.guard, t));
  }
  function findRestarts() {  // a new guardian pid in the frames
    const out = []; let last = null;
    for (const f of fr) {
      const p = f.qnx && f.qnx.guardianPid;
      if (!p) continue;
      if (last && p !== last) out.push({ t: f.t, from: last, to: p });
      last = p;
    }
    return out;
  }

  // ---------- stamps: one per lane, ~2.5 s of wall-clock time when the lane's act changes; none with reduced motion ----------
  const stamps = {};
  function stampTick(now) {
    if (!acts) return;
    for (const id of ['fluid', 'vent', 'anes', 'arm', 'guard']) {
      const s = stamps[id] || (stamps[id] = { el: id === 'guard' ? $('gstamp') : $('L-' + id).querySelector('.stamp'), seen: undefined, at: -1e9, queued: null, on: false });
      const a = actAt(acts[id], t), key = a ? a.kind + a.t : null;
      if (key !== s.seen) { s.seen = key; s.queued = a && !rm ? a : null; }
      if (s.queued && now - s.at >= DWELL_MS) {
        const a2 = s.queued, el = s.el; s.queued = null; s.at = now; s.on = true;
        el.dataset.k = a2.kind; el.querySelector('b').textContent = a2.big; el.querySelector('span').textContent = a2.small;
        el.classList.remove('out'); el.hidden = true; void el.offsetWidth; el.hidden = false;
      }
      if (s.on && now - s.at > STAMP_MS) s.el.classList.add('out');
      if (s.on && now - s.at > STAMP_MS + 400) { s.el.hidden = true; s.on = false; }
    }
  }

  // ---------- the log: every recorded act, grouped per second, newest first; faults divide it ----------
  const TAG = { eperm: 'EPERM', kill: 'KILL', died: 'EXIT', restore: 'BACK', locked: 'LOCK', bench: 'BENCH', rejoin: 'REJOIN', alarm: 'ALARM' };
  let log = [], logKey = '';
  function buildLog() {
    const out = [];
    for (let j = 0; j < evs.length; j++) {
      const e = evs[j];
      if (e.kind === 'fault') { const nm = e.text.replace('fault injected: ', ''); out.push({ t: e.t, kind: 'fault', html: `<b>${esc(nm)}</b> injected${FAULT[nm] ? ': ' + esc(FAULT[nm]) : ''}`, title: e.text }); continue; }
      if (!TAG[e.kind]) continue;
      if (e.kind === 'eperm') {
        const g = [e]; while (evs[j + 1] && evs[j + 1].kind === 'eperm' && evs[j + 1].t === e.t && evs[j + 1].owner === e.owner) g.push(evs[++j]);
        out.push({ t: e.t, kind: 'eperm', tag: g.length > 1 ? `EPERM ×${g.length}` : 'EPERM', html: `<b>${esc(WHO[e.owner] || '')}</b> ${esc(g.map(target).join(', '))}`, title: g.map(x => x.text).join('\n') });
        continue;
      }
      const who = e.kind === 'alarm' ? '' : WHO[e.owner] || '';
      const tx = e.kind === 'restore' ? e.text.replace(/^guardian restarted: /, '') : who ? short(e).replace(/^(arm|anesthesia|ventilator)( AI| controller)? (?=\w)/, '') : short(e);
      out.push({ t: e.t, kind: e.kind, html: (who ? `<b>${esc(who)}</b> ` : '') + esc(tx), title: e.text });
    }
    for (const r of restarts) if (!evs.some(e => e.kind === 'restore' && Math.abs(e.t - r.t) <= 3))
      out.push({ t: r.t, kind: 'restore', html: `<b>Guardian</b> back as pid ${r.to} (was ${r.from})`, title: 'a new guardian pid in the frames' });
    return out.sort((a, b) => a.t - b.t);
  }
  function ledger() {
    const list = log.filter(e => e.t <= t), key = list.length + ':' + list.filter(e => t - e.t < HIT).length;
    if (key === logKey) return; logKey = key;
    $('led').innerHTML = list.slice().reverse().map(e => e.kind === 'fault'
      ? `<li class="fault"><span class="tm">${mmss(e.t)}</span><span class="tx" title="${esc(e.title)}">${e.html}</span></li>`
      : `<li class="${t - e.t < HIT ? 'now' : ''}"><span class="tm">${mmss(e.t)}</span><span class="tg" data-k="${e.kind}">${esc(e.tag || TAG[e.kind])}</span><span class="tx" title="${esc(e.title)}">${e.html}</span></li>`).join('')
      || '<li><span class="tm"></span><span></span><span class="tx">nothing yet</span></li>';
  }
  function announce() {  // during playback: the newest kernel, watchdog or restart event, for screen readers
    if (!playing) return;
    const e = [...evs].reverse().find(x => x.t <= t && ['eperm', 'kill', 'died', 'restore'].includes(x.kind));
    if (!e || e.t === lastAnn) return;
    lastAnn = e.t; $('live').textContent = `${mmss(e.t)}, ${WHO[e.owner] || ''}: ${short(e)}`;
  }

  // ---------- header ----------
  function phase() {
    const cur = [...faults].reverse().find(x => x.t <= t);
    if (!cur) html('phase', `<b>Before the first injected fault</b><span>${faults.length ? `${esc(faults[0].name)} at ${mmss(faults[0].t)}` : 'no faults in this recording'}</span>`);
    else html('phase', `<b>${esc(FAULT[cur.name] || cur.name)}</b><span>${esc(cur.name)} injected at ${mmss(cur.t)}, ${Math.round(t - cur.t)} s ago</span>`);
    html('clock', `${mmss(t)}<small>t = ${Math.round(t)} s of ${Math.round(t1)} s</small>`);
  }

  // ---------- timeline ----------
  const G = 128;  // the lane labels' gutter
  const LANES = [...AIS.map(a => ({ name: a.name.replace(' AI', ''), st: f => drvOf(a, f) })),
                 { name: 'Guardian', st: f => !f.qnx ? null : guardDown(f) ? 'gdown' : 'gup' }];
  const LCOL = { ...COL, gup: '#1f6b45', gdown: '#ff4d5e' };
  let tlStatic = null;
  const TX = (W, tt) => G + 1 + (tt - t0) / (axisEnd - t0) * (W - G - 2);
  const geo = H => { const top = 30, pitch = Math.max(9, Math.min(15, (H - top - 14) / (LANES.length + 1))); return { ly: k => top + k * pitch, bh: pitch - 3, pitch }; };
  function drawTimelineStatic() {  // lanes, events and faults, drawn once per size into an offscreen canvas
    const cv = $('tlcv'), W = cv.clientWidth, H = cv.clientHeight, dpr = devicePixelRatio || 1;
    if (!W || !H) return;
    const off = document.createElement('canvas'); off.width = Math.round(W * dpr); off.height = Math.round(H * dpr);
    const c = off.getContext('2d'); c.setTransform(dpr, 0, 0, dpr, 0, 0);
    const { ly, bh, pitch } = geo(H);
    c.font = `${pitch < 13 ? 10 : 11}px ui-monospace, Menlo, monospace`; c.textBaseline = 'middle';
    LANES.forEach((L, k) => {
      c.fillStyle = '#8a9bab'; c.textAlign = 'right'; c.fillText(L.name, G - 8, ly(k) + bh / 2);
      c.fillStyle = '#0b1117'; c.fillRect(G, ly(k), W - G, bh);
      let a = 0;
      for (let j = 1; j <= fr.length; j++) {
        if (j < fr.length && L.st(fr[j]) === L.st(fr[a])) continue;
        const st = L.st(fr[a]);
        const end = j < fr.length ? fr[j].t : fr[fr.length - 1].t + 1;
        if (st && LCOL[st]) { c.fillStyle = LCOL[st]; c.fillRect(TX(W, fr[a].t - .5), ly(k), Math.max(1, TX(W, end - .5) - TX(W, fr[a].t - .5)), bh); }
        a = j;
      }
    });
    if (axisEnd > t1) {  // a recording that ends early: the rest of the run is hatched, nothing is drawn there
      const x = TX(W, t1 + .5); c.fillStyle = 'rgba(255,210,122,.08)'; c.fillRect(x, 30, W - x, H - 30);
      c.fillStyle = '#ffd27a'; c.textAlign = 'left'; c.fillText('no frames', x + 6, ly(LANES.length) + bh / 2);
    }
    const ey = ly(LANES.length);  // events row: kernel refusals, watchdog kills, deaths, guardian returns
    c.fillStyle = '#8a9bab'; c.textAlign = 'right'; c.fillText('Kernel, watchdog', G - 8, ey + bh / 2);
    for (const e of evs) {
      const col = e.kind === 'eperm' ? '#ffb020' : e.kind === 'kill' || e.kind === 'died' ? '#ff4d5e' : e.kind === 'restore' ? '#3ddc84' : null;
      if (col) { c.fillStyle = col; c.fillRect(TX(W, e.t) - 1.5, ey, 3, bh); }
    }
    for (const r of restarts) { c.fillStyle = '#3ddc84'; c.fillRect(TX(W, r.t) - 1.5, ey, 3, bh); }
    // the injected faults, labelled in two staggered rows; a fault the runner flagged gets an amber diamond
    faults.forEach((x, k) => {
      const px = TX(W, x.t), fl = flagged.has(x.name), y = k % 2 ? 22 : 9, right = px > W - 140;
      c.strokeStyle = fl ? 'rgba(255,176,32,.9)' : 'rgba(255,210,122,.35)'; c.lineWidth = fl ? 1.5 : 1; c.setLineDash(fl ? [] : [2, 3]);
      c.beginPath(); c.moveTo(px, y + 1); c.lineTo(px, ey + bh); c.stroke(); c.setLineDash([]); c.lineWidth = 1;
      const label = fl ? `${x.name}  ◆ runner flag` : x.name;
      c.fillStyle = fl ? '#ffb020' : '#ffd27a'; c.textAlign = right ? 'right' : 'left'; c.fillText(label, px + (right ? -3 : 3), y);
      if (fl) { c.fillStyle = '#ffb020'; c.beginPath(); c.moveTo(px, ey - 1); c.lineTo(px + 4, ey + bh / 2); c.lineTo(px, ey + bh + 1); c.lineTo(px - 4, ey + bh / 2); c.fill(); }
    });
    c.fillStyle = '#5d6e7e'; c.textAlign = 'center';  // ticks every 5 min
    for (let m = Math.ceil(t0 / 300) * 300; m <= axisEnd; m += 300) { const x = TX(W, m); c.textAlign = x > W - 20 ? 'right' : 'center'; c.fillText(mmss(m), x, H - 5); }
    tlStatic = off;
    const sc = $('scrub'); sc.style.left = G + 'px'; sc.style.right = 'auto';  // the range input covers the recorded part only
    sc.style.width = Math.max(10, TX(W, t1) - G + 1) + 'px';
  }
  function drawTimeline() {
    const cv = $('tlcv'), s = sizeCanvas(cv); if (!s) return;
    if (!tlStatic || cv.width !== tlStatic.width || cv.height !== tlStatic.height) drawTimelineStatic();
    if (!tlStatic) return;
    const { c, W, H } = s, x = TX(W, t);
    c.drawImage(tlStatic, 0, 0, W, H);
    c.fillStyle = 'rgba(6,10,15,.45)'; c.fillRect(x, 30, TX(W, t1 + .5) - x, H - 46);  // the future, dimmed
    c.strokeStyle = '#fff'; c.lineWidth = 2; c.beginPath(); c.moveTo(x, 28); c.lineTo(x, H - 14); c.stroke();
    c.fillStyle = '#fff'; c.beginPath(); c.moveTo(x - 5, 26); c.lineTo(x + 5, 26); c.lineTo(x, 32); c.fill();
  }
  function timelineLabel() {
    const counts = k => evs.filter(e => e.kind === k).length;
    return `Timeline of ${FILE}, ${mmss(t0)} to ${mmss(t1)}: ${faults.length} injected faults (${faults.map(x => `${x.name} at ${mmss(x.t)}`).join(', ')}); ` +
      `${counts('eperm')} kernel refusals, ${counts('kill')} watchdog kills, ${restarts.length} guardian restarts. Lanes show who drove each device.`;
  }

  // ---------- render loop ----------
  function render() {
    const i = frameAt(t);
    for (const v of VIT) drawVital(v, i);
    drawArm(i); devices(i); for (const ai of AIS) if (TREND[ai.id]) drawTrend(ai, i);
    lanes(i); ledger(); phase(); drawTimeline(); announce();
    const sc = $('scrub'); sc.value = Math.round(t);
    const cur = [...faults].reverse().find(x => x.t <= t);
    attr(sc, 'aria-valuetext', `${mmss(t)}, ${Math.round(t)} s` + (cur ? `, after ${cur.name}` : ''));
  }
  let prev = performance.now();
  function tick(now) {
    if (playing) { t = Math.min(t1, t + (now - prev) / 1000 * speed); if (t >= t1) setPlaying(false); }
    prev = now;
    if (dirty || t !== lastT) { render(); lastT = t; dirty = false; }
    stampTick(now);
    requestAnimationFrame(tick);
  }
  function setPlaying(v) { playing = v; $('play').textContent = v ? 'Pause' : 'Play'; }
  function seek(v) { t = Math.max(t0, Math.min(t1, v)); $('scrub').value = Math.round(t); }
  function jump(dir) {
    const list = faults.map(x => x.t);
    const to = dir > 0 ? list.find(x => x > t + .5) : [...list].reverse().find(x => x < t - .5);
    if (to != null) seek(to + 2);  // two frames after the injection: the first reaction is in them
  }

  // ---------- the runner's own verdict on the run (its .txt summary, tests/qnx_fault_run.py): shown, never hidden ----------
  async function verdict() {
    let txt;
    try { const r = await fetch(Rec.DIR + RUN + '.txt', { cache: 'no-store' }); if (!r.ok) return; txt = await r.text(); } catch (e) { return; }
    const lines = txt.split('\n'), out = [], href = Rec.DIR + RUN + '.txt';
    const link = (label, title) => `<a class="flag" href="${href}" title="${esc(title)}"><i aria-hidden="true">◆</i>${label} <u>${esc(RUN)}.txt</u></a>`;
    // a FAIL or OVER row of the reaction table: "fault  reaction  cycles  wall s  in charge  budget"
    for (const l of lines.filter(l => /\s(FAIL|OVER)$/.test(l))) {
      const c = l.trim().split(/\s{2,}/), name = c[0], verdictWord = /FAIL$/.test(l) ? 'FAIL' : 'OVER';
      flagged.set(name, l);
      out.push(link(c.length >= 6 ? `Runner flag on ${esc(name)}: “${esc(c[1])}” ${verdictWord === 'FAIL' ? 'not seen' : 'over budget'} (${esc(c[c.length - 1].replace(/\s*(FAIL|OVER)$/, ''))}, ${verdictWord}).`
        : `Runner flag on ${esc(name)} (${verdictWord}).`, l));
    }
    const host = lines.find(l => /^(VALIDITY|INVALID):/.test(l));
    if (host) out.push(link('Recorded under host load.', host));
    const inc = lines.find(l => /^INCOMPLETE:/.test(l));
    if (inc) out.push(link('Incomplete run.', inc));
    if (!txt.trim()) out.push(link("Runner's summary not written yet.", `${RUN}.txt is empty: this run may be recording right now`));
    $('flags').innerHTML = out.join('');
    tlStatic = null; dirty = true;
  }

  // ---------- load ----------
  Rec.load(FILE).then(r => {
    if (!r.frames) return pending(r.why);
    // frames up to the scenario reset are the previous run's view (stale lag and counters): the run starts after it
    const ri = r.frames.findIndex(f => typeof f.event === 'string' && /scenario reset/.test(f.event));
    fr = ri >= 0 && ri < r.frames.length - 1 ? r.frames.slice(ri + 1) : r.frames;
    if (!fr.some(f => f.bed === 'or') && !fr.some(f => f.arm || f.anes)) return pending(`not an operating-room recording (no frame of bed "or", no arm or anesthesia frames)`);
    evs = parseEvents(fr);
    faults = evs.filter(e => e.kind === 'fault').map(e => ({ t: e.t, name: e.text.replace('fault injected: ', '') }));
    restarts = findRestarts();
    acts = buildActs(); log = buildLog(); scaleTrends();
    VIT.find(v => v.id === 'lost').hi = Math.max(100, ...fr.map(f => f.lost).filter(fin));  // the trend's scale: the run's own maximum
    const surg = evs.find(e => e.kind === 'fault' && /^fault injected: surgery/.test(e.text));
    if (surg) { const j = fr.findIndex(f => f.t >= surg.t); if (j >= 0) armStart = j; }
    const bench = evs.find(e => /devices' guard .* is (on|off)/.test(e.text));
    armEnforced = bench ? / is on/.test(bench.text) : !fr.some(f => f.arm && f.arm.src === 'unguarded');
    const tf = fr.find(f => f.arm && f.arm.torn); tornAt = tf ? tf.t : null;
    t0 = fr[0].t; t1 = r.end; axisEnd = r.partial ? Math.max(Rec.END, t1) : t1;
    $('src').innerHTML = `Replaying ${Rec.label(r)}` + (RUN !== DEFAULT ? ` · <a href="theatre.html">${DEFAULT}</a>` : '');
    verdict();
    buildLanes();
    const sc = $('scrub'); sc.min = t0; sc.max = t1;
    for (const id of ['play', 'speed', 'prev', 'next', 'scrub']) $(id).disabled = false;
    if (!faults.length) { $('prev').disabled = $('next').disabled = true; }
    attr($('tlcv'), 'aria-label', timelineLabel());
    const at = QS.get('t');
    if (at !== null && at !== '' && isFinite(+at)) seek(+at);
    else {
      // the first reaction to a fault: a lane act (refusal, bench, lock-out, kill, death) or a guardian restart
      const first = Math.min(...['fluid', 'vent', 'anes', 'arm'].flatMap(k => acts[k].map(a => a.t)), ...restarts.map(x => x.t));
      seek(isFinite(first) ? first - LEAD : t0); setPlaying(!rm);
    }
    sc.addEventListener('input', () => { seek(+sc.value); });
    sc.addEventListener('keydown', e => {
      if (e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { e.preventDefault(); seek(t + (e.key === 'ArrowRight' ? 10 : -10)); }
    });
    $('play').onclick = () => { if (!playing && t >= t1) t = t0; setPlaying(!playing); };
    $('speed').onclick = e => {
      speed = speed === 8 ? 32 : speed === 32 ? 2 : 8; e.target.textContent = speed + 'x'; e.target.setAttribute('aria-label', `Playback speed ${speed}x`);
    };
    $('prev').onclick = () => jump(-1); $('next').onclick = () => jump(1);
    addEventListener('keydown', e => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const tag = e.target.tagName;
      if (e.key === ' ' && tag !== 'BUTTON' && tag !== 'A') { e.preventDefault(); $('play').click(); }
      else if (e.key === '[') jump(-1); else if (e.key === ']') jump(1);
    });
    addEventListener('resize', () => { tlStatic = null; dirty = true; });
    requestAnimationFrame(tick);
  });
})();
