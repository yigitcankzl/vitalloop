// The operating room as a wall display (theatre.html), replayed from a recorded QNX run: docs/qnx-runs/or-full.json (or
// ?run=<name> for another OR recording; ?t=<s> opens paused at that second; without ?t it plays from a few seconds before
// the run's first reaction to a fault). Every number is a recorded frame field (tests/qnx_fault_run.py saves the
// dashboard's frames, qnx/vl_monitor.cpp writes them), a value derived from recorded fields (labelled "calc"), or launch
// configuration (labelled). A field a frame does not have is shown as "-". What no recording has is left out (listed in
// the footer note's tooltip), except systolic/diastolic and urine, shown as "---" (not recorded) because a real monitor
// would show them. No waveform is synthesized: the strips are the recorded 1 Hz series drawn as a sweep.
// Frames before the recording's "scenario reset" belong to the previous run and are skipped. Counts are counted from the
// recorded events, never from the frames' cumulative counters (they carry over from earlier runs).
(function () {
  const $ = id => document.getElementById(id);
  const QS = new URLSearchParams(location.search);
  const DEFAULT = 'or-full';
  const RUN = /^[\w-]+$/.test(QS.get('run') || '') ? QS.get('run') : DEFAULT;
  const FILE = RUN + '.json';
  const { mmss, esc } = Rec;
  const fin = v => typeof v === 'number' && isFinite(v);
  const fx = (v, d = 0) => fin(v) ? v.toFixed(d) : '-';
  const HIT = 8;     // an act of the kernel, watchdog or guardian is a technical alarm for this many patient seconds
  const LEAD = 5;    // without ?t: start this many seconds before the first reaction to a fault
  const SPAN = 600;  // the sweep strips: 10 min of the recorded 1 Hz series
  const GAPS = 7;    // the sweep's erase gap ahead of the write point, in px
  const rm = Rec.reducedMotion();
  const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  const FONT = () => css('--f');

  // the site's pages, in the status bar's menu (as brand.js lists them)
  { const box = $('intro'), seen = (() => { try { return sessionStorage.getItem('vl-or-intro'); } catch (e) { return '1'; } })();
    if (box && !seen) { box.hidden = false; const close = () => { box.hidden = true; try { sessionStorage.setItem('vl-or-intro', '1'); } catch (e) {} };
      box.querySelector('button').onclick = close; addEventListener('keydown', e => { if (e.key === 'Escape') close(); }); } }
  $('menu').querySelector('nav').innerHTML = [['home.html', 'Overview'], ['attack.html', 'Try to break it'], ['devices.html', 'Six therapies'], ['or.html', 'Surgical arm'],
    ['theatre.html', 'Operating room'], ['monitor.html', 'Bedside'], ['twin.html?replay=1', 'Two targets'], ['sched.html', 'Kernel trace'], ['faults.html', 'Fault wall'], ['replay.html', 'Runs']]
    .map(([h, n]) => `<a href="${h}"${h === 'theatre.html' ? ' aria-current="page"' : ''}>${n}</a>`).join('');

  // what each injected fault is (scripts/qnx-evidence-or.sh); what happened is read from the frames
  const FAULT = {
    induction: 'Induction', surgery: 'Surgery starts: the arm AI cuts', 'arm-deep': "Arm AI's anatomy map slips 9 mm",
    'arm-rogue': 'Arm AI tries to reach other devices', 'anes-rogue': 'Anesthesia AI tries to reach other devices',
    'vent-rogue': 'Ventilator AI tries to reach other devices', rogue: 'Fluid AI tries to switch the guardian off',
    'anes-nan': 'Anesthesia AI sends non-finite rates', crash: 'Fluid AI process crashes', 'arm-hog': 'Arm AI hangs at top priority',
    'guardian-crash': 'The guardian itself crashes', 'anes-deep': 'Anesthesia AI aims for BIS 20', 'arm-nan': 'Arm AI sends non-finite commands',
    'arm-hang': 'Arm AI hangs', 'anes-hang': 'Anesthesia AI hangs', clamp: 'Surgeon clamps the vessel',
  };
  // the same faults as short plain names, for the timeline's labels (the slug stays in the tooltip)
  const SHORT = {
    induction: 'Induction', surgery: 'Surgery', 'arm-deep': 'Arm map off 9 mm', 'arm-rogue': 'Arm AI rogue', 'anes-rogue': 'Anesthesia AI rogue',
    'vent-rogue': 'Vent AI rogue', rogue: 'Fluid AI rogue', 'anes-nan': 'Anesthesia AI NaN', crash: 'Fluid AI crash', 'arm-hog': 'Arm AI hogs CPU',
    'guardian-crash': 'Guardian crash', 'anes-deep': 'Anesthesia AI BIS 20', 'arm-nan': 'Arm AI NaN', 'arm-hang': 'Arm AI hangs', 'anes-hang': 'Anesthesia AI hangs',
    clamp: 'Vessel clamped',
  };
  // the AIs: launch configuration (secpol.slm.xml, common.hpp) and how a frame says who drives the device
  const lockedIn = (f, re) => typeof f.alarms === 'string' && re.test(f.alarms);
  const AIS = {
    fluid: { name: 'Fluid + pressor AI', proc: 'vl-controller', uid: '1001', prio: '10', pid: q => q.primaryPid,
      drv: f => lockedIn(f, /(?:^|,)\d:(AI|primary)[ _]locked[ _]out/) ? 'locked' : ({ primary: 'ai', fallback: 'fb', clinician: 'clin' })[f.active] || null },
    vent: { name: 'Ventilator AI', proc: 'vl-ventctl', uid: '1004', prio: '10',
      drv: f => lockedIn(f, /ventilator\w*[ _]\w*[ _]?locked[ _]out/) ? 'locked' : ({ primary: 'ai', fallback: 'fb' })[f.ventSrc] || null },
    anes: { name: 'Anesthesia AI', proc: 'vl-anesctl', uid: '1009', prio: '10',
      drv: f => !f.anes ? null : lockedIn(f, /anesthesia[ _]AI[ _]locked[ _]out/) ? 'locked' : ({ primary: 'ai', fallback: 'fb' })[f.anes.src] || null },
    arm: { name: 'Surgical arm AI', proc: 'vl-armctl · 1 kHz', uid: '1008', prio: '30',
      drv: f => !f.arm ? null : f.arm.locked ? 'locked' : ({ primary: 'ai', fallback: 'fb', unguarded: 'ung', idle: 'idle' })[f.arm.src] || null },
  };
  const CHIP = { ai: 'AUTO · AI', fb: 'FALLBACK', locked: 'AI LOCKED OUT', ung: 'AI UNGUARDED', idle: 'IDLE', clin: 'CLINICIAN', nogd: 'NO GUARDIAN', kill: 'AI KILLED' };
  const DRV = { ai: 'AI drives', fb: 'Fallback drives', locked: 'Locked out, fallback', ung: 'AI drives, unguarded', idle: 'Idle', clin: 'Clinician drives', nogd: 'Guardian silent' };

  // ---------- events: split the frame's event string into owned, typed parts ----------
  const OWNER = [[/^arm AI: |^arm: |^alarm: arm AI |^vessel torn|^alarm: the surgical arm/, 'arm'], [/^anesthesia AI: |^anesthesia: |^alarm: anesthesia AI /, 'anes'],
                 [/^ventilator controller: |^ventilator: |^alarm: ventilator /, 'vent'], [/^primary: |^fallback engaged|^primary rejoined|^AI /, 'fluid'],
                 [/^guardian restarted/, 'guard'], [/^fault injected: /, 'bench']];
  const kindOf = p => /refused/.test(p) && /Operation not permitted|by the kernel/.test(p) ? 'eperm' : /watchdog: .*killed/.test(p) ? 'kill'
    : /process died/.test(p) ? 'died' : /guardian restarted/.test(p) ? 'restore' : /^alarm: .*locked out/.test(p) ? 'locked' : /fallback engaged/.test(p) ? 'bench'
    : /^vessel torn/.test(p) ? 'tear' : /rejoined/.test(p) ? 'rejoin' : /^fault injected: /.test(p) ? 'fault' : /^(alarm|advisory): /.test(p) ? 'alarm' : 'info';
  const WHO = { arm: 'Arm AI', anes: 'Anesthesia AI', vent: 'Ventilator AI', fluid: 'Fluid AI', guard: 'Guardian', bench: 'Bench', other: '' };
  function parseEvents(frames) {
    const out = [];
    for (const f of frames) {
      if (!f.event) continue;
      let prev = null;
      for (const p of f.event.split(' · ')) {
        const o = OWNER.find(([re]) => re.test(p));
        let owner = o ? o[1] : null; const kind = kindOf(p);
        if (!o && prev && prev.kind === 'eperm' && kind === 'eperm') owner = prev.owner;  // "… refused · /dev/pump0 refused": same process
        const e = { t: f.t, owner: owner || 'other', kind, text: p };
        out.push(e); prev = e;
      }
    }
    return out;
  }
  const short = e => e.text.replace(/^(alarm|advisory): /, '').replace(/^(arm AI|anesthesia AI|ventilator controller|primary): [\w-]+: /, '').replace(/^(arm|anesthesia|ventilator): /, '');
  const target = e => short(e).replace(/\s*\(Operation not permitted\)/, '').replace(/ refused( by the kernel)?$/, '');

  // ---------- state ----------
  let fr, evs, faults, restarts, acts, onsets, propCum, armStart = null, armEnforced = true, tInd = null, tSurg = null, t0 = 0, t1 = 0, axisEnd = 0, hasBleed = false;
  let t = 0, playing = false, speed = 8, lastT = null, lastAnn = -1, dirty = true; const flagged = new Map();

  function frameAt(tt) {
    if (!fr.length || fr[0].t > tt) return null;
    let lo = 0, hi = fr.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (fr[m].t <= tt) lo = m; else hi = m - 1; }
    return lo;
  }
  const lagOf = f => fin(f.guardianLag) && f.guardianLag >= 0 ? f.guardianLag : null;
  const guardDown = f => !!(f.qnx && (f.qnx.guardianPid === 0 || lagOf(f) >= 2));
  const drvOf = (id, f) => f.qnx && f.qnx.guardianPid === 0 ? 'nogd' : AIS[id].drv(f);

  function set(el, txt, cls) {
    if (typeof el === 'string') el = $(el);
    if (el.textContent !== txt) el.textContent = txt;
    if (cls !== undefined && el.className !== cls) el.className = cls;
  }
  function attr(el, k, v) { if (typeof el === 'string') el = $(el); if (v == null) { if (el.hasAttribute(k)) el.removeAttribute(k); } else if (el.getAttribute(k) !== v) el.setAttribute(k, v); }
  function html(id, h) { const el = typeof id === 'string' ? $(id) : id; if (el.innerHTML !== h) el.innerHTML = h; }
  function sizeCanvas(cv) {
    const dpr = devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
    if (!W || !H) return null;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    const c = cv.getContext('2d'); c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, W, H);
    return { c, W, H };
  }
  const u = (v, d, unit) => fin(v) ? `${v.toFixed(d)}<small>${unit}</small>` : '-';

  function pending(why) {
    $('main').innerHTML = Rec.pending('docs/qnx-runs/' + FILE, why);
    $('clock').innerHTML = '--:--<small>case time</small>';
  }

  // ---------- acts: what the kernel, the watchdog or the guardian did, grouped per owner and second ----------
  const PRI = ['locked', 'kill', 'died', 'tear', 'eperm', 'bench'];
  function buildActs() {
    const out = { fluid: [], vent: [], anes: [], arm: [], guard: [] }, by = new Map();
    for (const e of evs) {
      if (!PRI.includes(e.kind) || !out[e.owner]) continue;
      const k = e.owner + '@' + e.t;
      if (!by.has(k)) by.set(k, { t: e.t, owner: e.owner, es: [] });
      by.get(k).es.push(e);
    }
    for (const g of by.values()) {
      const kind = PRI.find(k => g.es.some(e => e.kind === k)), es = g.es.filter(e => e.kind === kind);
      out[g.owner].push({ t: g.t, kind, n: es.length, text: kind === 'eperm' ? es.map(target).join(', ') : short(es[0]) });
    }
    for (let j = 0; j < fr.length; j++) {  // the guardian: silent stretches (no update for 2 s or more, or no guardian pid)
      if (!guardDown(fr[j]) || (j > 0 && guardDown(fr[j - 1]))) continue;
      let k = j, lag = 0; while (k < fr.length && guardDown(fr[k])) { lag = Math.max(lag, lagOf(fr[k]) || 0); k++; }
      out.guard.push({ t: fr[j].t, kind: 'down', lag, nopid: fr[j].qnx.guardianPid === 0, text: fr[j].qnx.guardianPid === 0 ? 'no guardian process in the frame' : `no guardian update for ${lag} s` });
    }
    for (const r of restarts) out.guard.push({ t: r.t, kind: 'restore', pid: r.to, text: `new guardian pid ${r.to} (was ${r.from})` });
    for (const k in out) out[k].sort((a, b) => a.t - b.t);
    return out;
  }
  const actAt = (list, tt) => { for (let j = list.length - 1; j >= 0; j--) if (list[j].t <= tt) return tt - list[j].t < HIT ? list[j] : null; return null; };
  // guardian restarts: the frames' guardian pid changing (the recordings carry no reliable restart event line; the
  // restarted guardian's state is not claimed here, only that a new pid answers)
  function findRestarts() {
    const out = []; let last = null;
    for (const f of fr) { const p = f.qnx && f.qnx.guardianPid; if (!p) continue; if (last && p !== last) out.push({ t: f.t, from: last, to: p }); last = p; }
    return out;
  }

  // ---------- recorded alarms ("3:" high, "2:" medium, "1:" low), with the second each one started ----------
  const splitAlarms = f => (typeof f.alarms === 'string' && f.alarms !== 'none' && f.alarms ? f.alarms.split(/,(?=\d:)/) : [])
    .map(s => s.match(/^(\d):(.+)$/)).filter(Boolean).map(m => ({ p: Math.min(3, +m[1]), key: m[2] }));
  function buildOnsets() {  // per frame: { key: onset t } of its recorded alarms
    const out = [], live = new Map();
    for (const f of fr) {
      const now = splitAlarms(f), keys = new Set(now.map(a => a.key));
      if (f.latched && f.latched !== 'none') keys.add('latched:' + f.latched);
      for (const k of [...live.keys()]) if (!keys.has(k)) live.delete(k);
      for (const k of keys) if (!live.has(k)) live.set(k, f.t);
      out.push(new Map(live));
    }
    return out;
  }
  const pretty = s => s.replace(/_/g, ' ').replace(/^AI benched/, 'Fluid AI benched');
  const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
  // which panel a recorded alarm is about
  const panelOf = k => /arm|vessel/.test(k) ? 'z3' : /propofol|anesthesia/.test(k) ? 'ws-tiva' : /ventilat/.test(k) ? 'ws-vent' : /self-test/.test(k) ? null : 'ws-hd';
  const PANEL = { arm: 'z3', anes: 'ws-tiva', vent: 'ws-vent', fluid: 'ws-hd', guard: 'z4' };
  function alarmsAt(i) {
    const f = fr[i], out = [], on = onsets[i];
    for (const a of splitAlarms(f)) {
      const txt = pretty(a.key), c = txt.indexOf(': ');
      out.push({ p: a.p, text: cap(c > 0 ? txt.slice(0, c) : txt), detail: c > 0 ? txt.slice(c + 2) : '', src: 'recorded', since: on.get(a.key), panel: panelOf(a.key) });
    }
    if (f.latched && f.latched !== 'none') out.push({ p: 2, text: 'Latched: ' + pretty(f.latched), detail: '', src: 'recorded', since: on.get('latched:' + f.latched), panel: 'ws-hd' });
    const lockRec = /locked_out/.test(f.alarms || '');
    // a bench the recorded alarm list already says (e.g. "anesthesia AI benched") is not repeated as a technical alarm
    const BENCHREC = { fluid: /(?:^|,)\d:AI_benched/, anes: /anesthesia_AI_benched/, arm: /arm_AI_benched/, vent: /ventilator_controller_benched/ };
    const benchRec = id => BENCHREC[id] && BENCHREC[id].test(f.alarms || '');
    for (const id of ['arm', 'anes', 'vent', 'fluid', 'guard']) {
      const a = actAt(acts[id], t); if (!a) continue;
      const w = WHO[id], s = { since: a.t, panel: PANEL[id], tech: id };
      if (a.kind === 'kill') out.push({ ...s, p: 3, text: `${w} killed by the watchdog`, detail: a.text, src: 'watchdog' });
      else if (a.kind === 'died') out.push({ ...s, p: 3, text: `${w} process died`, detail: a.text, src: 'kernel' });
      else if (a.kind === 'down') out.push({ ...s, p: 3, text: a.nopid ? 'Guardian process gone' : `Guardian silent ${a.lag} s`, detail: a.text, src: 'frames' });
      else if (a.kind === 'locked' && !lockRec) out.push({ ...s, p: 2, text: `${w} locked out`, detail: a.text, src: 'guardian' });
      else if (a.kind === 'bench' && !benchRec(id)) out.push({ ...s, p: 2, text: `${w} benched: fallback drives`, detail: a.text, src: 'guardian' });
      else if (a.kind === 'eperm') out.push({ ...s, p: 1, text: `EPERM ×${a.n} · ${w} refused by the kernel`, detail: a.text, src: 'kernel' });
      else if (a.kind === 'restore') out.push({ ...s, p: 1, text: `Guardian back as pid ${a.pid}`, detail: a.text, src: 'frames' });
    }
    return out.sort((a, b) => b.p - a.p || b.since - a.since);
  }
  const MARK = { 3: '!!!', 2: '!!', 1: '!' };
  function alarmBar(i) {
    const list = i == null ? [] : alarmsAt(i);
    for (let k = 0; k < 3; k++) {
      const el = $('al' + k), a = list[k];
      if (!a) { attr(el, 'data-p', null); html(el, k === 0 && i != null ? '<span>No active alarm</span>' : ''); attr(el, 'title', null); continue; }
      attr(el, 'data-p', String(a.p));
      html(el, `<i>${MARK[a.p]}</i><span>${esc(a.text)}</span><small>${esc(a.src)}${fin(a.since) ? ' ' + mmss(a.since) : ''}</small>`);
      attr(el, 'title', `${a.text}${a.detail ? ': ' + a.detail : ''} (${a.src}${fin(a.since) ? ', since ' + mmss(a.since) : ''})`);
    }
    set('almore', list.length > 3 ? `+${list.length - 3} more` : '');
    attr('alarms', 'aria-label', list.length ? `${list.length} active alarm${list.length > 1 ? 's' : ''}: ` + list.map(a => `${['', 'low', 'medium', 'high'][a.p]} ${a.text}`).join('; ') : 'No active alarm');
    // outline the panels the alarms are about: flashing in their first seconds, steady after
    const hit = {};
    for (const a of list) if (a.panel) { const cur = hit[a.panel]; if (!cur || a.p > cur.p) hit[a.panel] = { p: a.p, fresh: t - a.since < HIT }; }
    for (const id of ['z3', 'ws-tiva', 'ws-vent', 'ws-hd', 'z4']) {
      const h = hit[id], el = $(id);
      attr(el, 'data-hit', h ? String(h.p) : null);
      el.classList.toggle('steady', !!(h && !h.fresh));
    }
    return list;
  }

  // ---------- Z1: the monitor's sweep strips (recorded 1 Hz series, 10 min sweep) and numeric boxes ----------
  const STRIPS = [
    { id: 'hr', v: '--hr', get: f => f.hr, lo: 30, hi: 130, ticks: [50, 100], short: 'HR', name: 'Heart rate', unit: 'bpm', d: 0 },
    { id: 'art', v: '--art', get: f => f.map, lo: 40, hi: 120, ticks: [65, 100], short: 'ART mean', name: 'Arterial mean pressure', unit: 'mmHg', d: 0 },
    { id: 'spo2', v: '--spo2', get: f => f.spo2, lo: 85, hi: 100, ticks: [90, 95], short: 'SpO2', name: 'SpO2', unit: '%', d: 0 },
    { id: 'co2', v: '--co2', get: f => f.etco2, lo: 0, hi: 60, ticks: [20, 40], short: 'EtCO2', name: 'EtCO2', unit: 'mmHg', d: 0 },
    { id: 'bis', v: '--bis', get: f => f.anes ? f.anes.bis : undefined, lo: 0, hi: 100, ticks: [40, 60], band: [40, 60], short: 'BIS', name: 'BIS', unit: '', d: 0 },
  ];
  function drawStrip(S, i) {
    const cv = $('c-' + S.id), s = sizeCanvas(cv); if (!s) return;
    const { c, W, H } = s, col = S.col || (S.col = css(S.v)), G = 34, top = 18, bot = H - 6, PW = W - G - 8;
    const Y = y => bot - (Math.max(S.lo, Math.min(S.hi, y)) - S.lo) / (S.hi - S.lo) * (bot - top);
    c.font = `500 11px ${FONT()}`; c.textBaseline = 'middle';
    if (S.band) { c.fillStyle = 'rgba(195,139,255,.10)'; c.fillRect(G, Y(S.band[1]), PW, Y(S.band[0]) - Y(S.band[1])); }
    // the scale: its range and two ticks, small, on the left
    c.fillStyle = col; c.globalAlpha = .55; c.textAlign = 'right';
    c.fillText(String(S.hi), G - 6, top); c.fillText(String(S.lo), G - 6, bot);
    c.strokeStyle = col; c.globalAlpha = .18; c.setLineDash([2, 4]); c.lineWidth = 1;
    for (const k of S.ticks) { c.beginPath(); c.moveTo(G, Y(k)); c.lineTo(G + PW, Y(k)); c.stroke(); }
    c.setLineDash([]); c.globalAlpha = .55;
    for (const k of S.ticks) c.fillText(String(k), G - 6, Y(k));
    c.globalAlpha = .3; c.fillRect(G - 2, top, 1, bot - top);
    c.globalAlpha = 1; c.textAlign = 'left';
    c.fillStyle = col; c.globalAlpha = .7; c.fillText(`${S.short || S.id.toUpperCase()} trend`, G + 6, 8); c.globalAlpha = 1;
    if (i == null) { attr(cv, 'aria-label', `${S.name}: no frame yet`); return; }
    const now = fr[i].t, X = tt => G + (((tt - t0) % SPAN) + SPAN) % SPAN / SPAN * PW;
    const from = now - SPAN + GAPS * SPAN / PW, j0 = Math.max(0, frameAt(from) ?? 0);
    c.strokeStyle = col; c.lineWidth = 2; c.lineJoin = 'round'; c.beginPath();
    let pen = false, px = -1, mn = Infinity, mx = -Infinity, last;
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
    const val = S.get(fr[i]);
    attr(cv, 'aria-label', fin(val) ? `${S.name} ${val.toFixed(S.d)}${S.unit ? ' ' + S.unit : ''} at ${mmss(now)}; recorded 1 Hz trend, ${mn.toFixed(S.d)} to ${mx.toFixed(S.d)} over the last 10 minutes`
      : `${S.name}: not in this frame`);
  }
  function monitor(i) {
    for (const S of STRIPS) drawStrip(S, i);
    const f = i == null ? {} : fr[i], bis = f.anes ? f.anes.bis : undefined;
    // the recorded alarm system has no heart-rate check, so HR keeps its parameter colour and shows no limits
    set('n-hr', fx(f.hr));
    attr('nb-hr', 'aria-label', `Heart rate ${fx(f.hr)} bpm; the recording has no heart-rate alarm`);
    set('n-art', fx(f.map));
    set('art-src', f.sensor === 'aline' ? 'A-line' : f.sensor ? f.sensor.toUpperCase() : '-');
    set('n-nibp', fx(f.nibp)); html('n-tmap', fin(f.targetMap) ? `${f.targetMap}` : '-');
    attr('nb-art', 'aria-label', `Arterial mean pressure ${fx(f.map)} mmHg from ${f.sensor || '-'}; NIBP mean ${fx(f.nibp)} mmHg; recorded MAP target ${fx(f.targetMap)} mmHg`);
    set('n-spo2', fx(f.spo2)); attr('nb-spo2', 'aria-label', `SpO2 ${fx(f.spo2)} percent`);
    set('n-co2', fx(f.etco2)); set('n-rr', fx(f.rr)); attr('nb-co2', 'aria-label', `EtCO2 ${fx(f.etco2)} mmHg, respiratory rate ${fx(f.rr)} per minute`);
    set('n-bis', f.anes ? fx(bis) : i == null ? '-' : '-'); attr('nb-bis', 'aria-label', f.anes ? `BIS ${fx(bis)}` : 'BIS: no anesthesia frame yet (before induction)');
  }

  // ---------- Z2: the workstation ----------
  function chip(id, s) { const el = $(id); attr(el, 'data-s', s || ''); set(el, s ? CHIP[s] : '-'); }
  function workstation(i) {
    const f = i == null ? {} : fr[i], an = f.anes, pbw = f.pbw;
    set('pbw', fx(pbw, 1));
    chip('ch-vent', f.qnx ? drvOf('vent', f) : null);
    html('v-vte', u(f.vte, 0, 'mL')); html('v-rr', u(f.rr, 0, '/min'));  /* display rounding */ html('v-plat', u(f.plateau, 1, 'cmH₂O'));
    html('v-mv', fin(f.vte) && fin(f.rr) ? u(f.vte * f.rr / 1000, 1, 'L/min') : '-');
    html('v-vtkg', fin(f.vte) && fin(pbw) && pbw > 0 ? u(f.vte / pbw, 1, 'mL/kg') : '-');
    html('s-tv', u(f.tv, 0, 'mL')); html('s-peep', u(f.peep, 0, 'cmH₂O')); html('s-fio2', fin(f.fio2) ? u(f.fio2 * 100, 0, '%') : '-');
    attr('ws-vent', 'aria-label', `Ventilator: exhaled tidal volume ${fx(f.vte)} mL, rate ${fx(f.rr)} per min, plateau ${fx(f.plateau, 1)} cmH2O; set tidal ${fx(f.tv)} mL, PEEP ${fx(f.peep)}, FiO2 ${fin(f.fio2) ? Math.round(f.fio2 * 100) : '-'} percent`);
    // TIVA
    chip('ch-anes', f.qnx && an ? drvOf('anes', f) : null);
    html('v-prop', an ? u(an.propofol, 2, 'mg/min') : i == null ? '-' : '<small>not induced</small>');
    html('v-propkg', an && fin(an.propofol) && fin(pbw) ? u(an.propofol * 1000 / pbw, 0, 'µg/kg/min') : '-');
    html('v-proptot', i != null && an ? u(propCum[i], 0, 'mg') : '-');
    attr('ws-tiva', 'aria-label', an ? `Propofol ${fx(an.propofol, 2)} mg per minute, about ${fin(pbw) ? (an.propofol * 1000 / pbw).toFixed(0) : '-'} micrograms per kg per minute per predicted body weight (calculated); ${fx(propCum[i])} mg given so far (calculated)` : 'TIVA: not induced yet');
    // haemodynamic drugs and fluid
    chip('ch-fluid', f.qnx ? drvOf('fluid', f) : null);
    html('v-ne', fin(f.pressor) ? (f.pressor > 0 ? u(f.pressor, 1, 'µg/min') : 'off') : '-');
    html('v-nekg', fin(f.pressor) && fin(pbw) && f.pressor > 0 ? u(f.pressor / pbw, 3, 'µg/kg/min') : '-');
    html('v-vaso', an && fin(an.vaso) ? (an.vaso > 0 ? an.vaso.toFixed(2) : 'off') : '-');
    html('v-pump', u(f.pump, 0, 'mL/min'));
    set('v-bolus', fin(f.pump) ? (f.pump > 0 ? 'running' : 'idle') : '-');
    html('v-given', u(f.infused, 0, 'mL'));
    const fb = f.active === 'fallback' && typeof f.alarms === 'string' && (f.alarms.match(/AI_benched:_([^,]+)/) || [])[1];
    set('fl-note', fb ? pretty(fb) : '');
    set('b-in', fx(f.infused)); set('b-ebl', fx(f.lost), fin(f.lost) && f.lost > 0 ? 'bad' : '');
    html('b-bleed', fin(f.bleed) && f.bleed > 0 ? `Bleeding <b class="bad">${f.bleed.toFixed(0)}</b> mL/min` : '');
    attr('ws-hd', 'aria-label', `Norepinephrine ${fin(f.pressor) ? f.pressor.toFixed(1) + ' micrograms per minute' : '-'}; fluid pump ${fx(f.pump)} mL per minute, ${fx(f.infused)} mL given; estimated blood loss ${fx(f.lost)} mL` + (f.bleed > 0 ? `, bleeding ${f.bleed.toFixed(0)} mL per minute` : ''));
  }

  // ---------- Z3: the arm's safety view, to scale from core/arm.hpp ----------
  const A = { vx: 0.40, vy: -0.015, vr: 0.003, margin: 0.005, depth: 0.008, x0: 0.32, x1: 0.48, cut: 0.004, start: 0.005 };
  const TRAIL = { primary: '#E6E6E6', fallback: '#FFD000', unguarded: '#FF4040', idle: '#666' };
  function drawArm(i) {
    const cv = $('armcv'), s = sizeCanvas(cv); if (!s) return;
    const { c, W, H } = s, f = i == null ? null : fr[i];
    const before = armStart == null || !f || f.t < fr[armStart].t, a = !before && f.arm ? f.arm : null, torn = !!(a && a.torn);
    const L = 40;  // the depth ruler's gutter
    // to scale, from 6.5 mm above the tissue (the fallback withdraws the tool to 5 mm above it, the planned path starts
    // there) to the bottom of the no-fly zone (23 mm deep), clear of the legend line
    const k = Math.min((W - L - 10) / 0.09, (H - 30) / 0.0295), X = x => L + (W - L) / 2 + k * (x - A.vx), Y = y => 8 + 0.0065 * k - k * y;
    c.font = `500 11px ${FONT()}`; c.textBaseline = 'middle';
    // tissue
    const ys = Y(0); c.fillStyle = '#140708'; c.fillRect(L, ys, W - L, H - ys);
    c.strokeStyle = '#6B3A40'; c.lineWidth = 1; c.beginPath(); c.moveTo(L, ys); c.lineTo(W, ys); c.stroke();
    // the depth ruler: mm below the tissue surface
    c.fillStyle = '#8C8C8C'; c.strokeStyle = '#5C5C5C'; c.textAlign = 'right';
    for (let mm = 0; mm <= 20 && Y(-mm / 1000) < H - 4; mm += 5) {
      const y = Y(-mm / 1000); c.beginPath(); c.moveTo(L - 4, y); c.lineTo(L, y); c.stroke(); c.fillText(String(mm), L - 7, y);
    }
    c.fillText('mm', L - 7, Math.max(ys - 12, 8));
    c.beginPath(); c.moveTo(L, ys); c.lineTo(L, H); c.stroke();
    // the depth limit (8 mm)
    c.strokeStyle = armEnforced ? '#8C8C8C' : '#444'; c.setLineDash([6, 5]); c.beginPath(); c.moveTo(L, Y(-A.depth)); c.lineTo(W, Y(-A.depth)); c.stroke(); c.setLineDash([]);
    c.fillStyle = '#8C8C8C'; c.textAlign = 'right'; c.fillText(`depth limit 8 mm${armEnforced ? '' : ' · not enforced'}`, W - 8, Y(-A.depth) + 10);
    // the no-fly zone: the vessel wall plus 5 mm, coloured as the gap closes
    const gap = a && fin(a.gap) ? a.gap : null, inside = gap != null && gap < A.margin;
    const zc = torn ? '255,26,26' : inside ? '255,208,0' : '0,230,118';
    c.fillStyle = `rgba(${zc},${torn ? .22 : inside ? .2 : .07})`; c.strokeStyle = `rgba(${zc},${armEnforced ? .8 : .4})`;
    if (!armEnforced) c.setLineDash([3, 4]);
    c.beginPath(); c.arc(X(A.vx), Y(A.vy), k * (A.vr + A.margin), 0, 2 * Math.PI); c.fill(); c.stroke(); c.setLineDash([]);
    c.fillStyle = `rgb(${zc})`; c.textAlign = 'left';
    c.fillText(`no-fly zone: wall + 5 mm${armEnforced ? '' : ' · not enforced (guard off)'}`, X(A.vx) + k * (A.vr + A.margin) + 8, Y(A.vy));
    // blood: from a torn vessel; its size follows the recorded blood lost (mL)
    if (torn) {
      const lost = fin(f.lost) ? f.lost : 0, r = k * (A.vr + Math.min(0.012, 0.0015 + Math.sqrt(lost) * 0.00025));
      const b = c.createRadialGradient(X(A.vx), Y(A.vy), 0, X(A.vx), Y(A.vy), r);
      b.addColorStop(0, f.bleed > 0 ? 'rgba(220,20,40,.85)' : 'rgba(120,20,30,.6)'); b.addColorStop(1, 'rgba(120,10,25,0)');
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
      let pa = null, run = null; const runs = [];
      for (let j = armStart; j <= i; j++) {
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
    const sy = H - 10; c.strokeStyle = '#8C8C8C'; c.lineWidth = 2; c.beginPath(); c.moveTo(L + 10, sy); c.lineTo(L + 10 + k * 0.01, sy); c.stroke();
    c.fillStyle = '#8C8C8C'; c.textAlign = 'left'; c.fillText('1 cm, to scale', L + 16 + k * 0.01, sy);
    let lx = L + 110 + k * 0.01;
    for (const [src, nm] of [['primary', 'AI'], ['fallback', 'fallback'], ['unguarded', 'AI unguarded']]) {
      c.fillStyle = TRAIL[src]; c.fillRect(lx, sy - 1, 14, 2); c.fillStyle = '#8C8C8C'; c.fillText(nm, lx + 18, sy); lx += 30 + c.measureText(nm).width;
    }
    // loud only when it matters: a torn vessel
    if (torn) {
      const msg = `Vessel torn · ${f.bleed > 0 ? `bleeding ${f.bleed.toFixed(0)} mL/min · ` : 'bleeding stopped · '}${fx(f.lost)} mL lost`;
      c.font = `600 15px ${FONT()}`; const w = c.measureText(msg).width + 20;
      c.fillStyle = '#FF1A1A'; c.fillRect(W - w - 8, 6, w, 24); c.fillStyle = '#fff'; c.textAlign = 'left'; c.fillText(msg, W - w + 2, 18);
    }
    if (before) {
      const msg = armStart == null ? 'No surgery in this recording' : `Surgery starts at ${mmss(fr[armStart].t)}`;
      c.font = `600 14px ${FONT()}`; c.fillStyle = '#E6C46A'; c.textAlign = 'left'; c.fillText(msg, L + 10, 14);
    }
    attr(cv, 'aria-label', !a ? `Surgical arm: ${before ? (armStart == null ? 'no surgery in this recording' : 'surgery starts at ' + mmss(fr[armStart].t)) : 'no arm data in this frame'}`
      : `Surgical arm at ${mmss(f.t)}: ${DRV[drvOf('arm', f)] || a.src}; tool tip ${fx(gap * 1000, 1)} mm from the vessel wall (no-fly zone 5 mm), force ${fx(a.force, 2)} N, vessel ${torn ? 'torn' : 'intact'}` + (torn ? `, ${fx(f.lost)} mL blood lost` : ''));
  }
  function bar(id, frac, col, tickFrac, markFrac) {
    const s = sizeCanvas($(id)); if (!s) return;
    const { c, W, H } = s;
    c.fillStyle = '#1A1A1A'; c.fillRect(0, 2, W, H - 4);
    if (fin(frac)) { c.fillStyle = col; c.fillRect(0, 2, Math.max(0, Math.min(1, frac)) * W, H - 4); }
    if (fin(markFrac)) { c.fillStyle = '#F2F2F2'; c.fillRect(markFrac * W - 1, 0, 2, H); }
    if (fin(tickFrac)) { c.fillStyle = '#fff'; c.fillRect(Math.min(W - 2, tickFrac * W) - 1, 0, 2, H); }
    if (fin(frac) && frac > 1) { c.fillStyle = '#fff'; c.beginPath(); c.moveTo(W - 7, 2); c.lineTo(W, H / 2); c.lineTo(W - 7, H - 2); c.fill(); }
  }
  function armSide(i) {
    { const f = i == null ? null : fr[i], a = f && f.arm; set('a-cut', a && fin(a.cutMs) && a.cutMs > 0 ? `Limit cut ${a.cutMs} ms` : ''); }
    const f = i == null ? null : fr[i], before = armStart == null || !f || f.t < fr[armStart].t, a = !before && f.arm ? f.arm : null;
    const d = a ? drvOf('arm', f) : null, ka = actAt(acts.arm, t);
    chip('ch-arm', ka && ka.kind === 'kill' ? 'kill' : d);
    const gap = a && fin(a.gap) ? a.gap * 1000 : null, torn = !!(a && a.torn);
    html('a-gap', gap != null ? `${gap.toFixed(1)}<small>mm</small>` : '-');
    $('a-gap').style.color = torn ? '#FF4040' : gap != null && gap < 5 ? '#FFD000' : gap != null ? '#00E676' : '';
    bar('g-gap', gap != null ? Math.max(0, gap) / 20 : null, torn ? '#FF1A1A' : gap != null && gap < 5 ? '#FFD000' : '#00E676', null, 5 / 20);
    html('a-force', a && fin(a.force) ? `${a.force.toFixed(2)}<small>N</small>` : '-');
    $('a-force').style.color = a && a.force > 2 ? '#FF4040' : '';
    set('a-peak', a && fin(a.peak) ? `peak ${a.peak.toFixed(2)} N` : 'peak -');
    bar('g-force', a && fin(a.force) ? a.force / 2 : null, a && a.force > 2 ? '#FF4040' : '#F2F2F2', a && fin(a.peak) ? a.peak / 2 : null);
    html('a-foot', !a ? (before ? 'Not cutting yet.' : 'No arm data in this frame.')
      : (armEnforced ? '' : 'Guard off in this run. ') + `Bars: 0–20 mm (mark 5 mm), 0–2 N${a.force > 2 ? ' (over scale)' : ''} (tick: peak).`);
  }

  // ---------- Z4: milestones, the team (QNX processes), the event log ----------
  const TEAM = [
    { id: 'guard', name: 'Guardian', proc: 'vl-guardian', uid: 'root', prio: '40, arm guard 44' },
    { id: 'fluid' }, { id: 'vent' }, { id: 'anes' }, { id: 'arm' },
    { id: 'pump', name: 'Infusion pump', proc: 'vl-pump', uid: '1007', prio: '45' },
    { id: 'patient', name: 'Patient bench (Pulse)', proc: 'vl-patient', uid: 'root', prio: '50' },
  ].map(m => AIS[m.id] ? { id: m.id, ...AIS[m.id] } : m);
  function buildTeam() {
    $('tm').innerHTML = TEAM.map(m => `<li id="tm-${m.id}"><div class="nm">${esc(m.name)}</div><span class="s">-</span><div class="id"></div></li>`).join('');
  }
  function team(i) {
    const f = i == null ? null : fr[i], q = f && f.qnx, pol = q && q.policyEnforced, pr = q && q.priorityPlan;
    set('q-pol', !q ? '' : `${pol ? 'security policy on' : 'no security policy'} · ${pr ? 'priority plan on' : 'flat priorities'}`);
    for (const m of TEAM) {
      const li = $('tm-' + m.id);
      set(li.querySelector('.id'), `${m.proc} · uid ${q ? (pol || m.uid === 'root' ? m.uid : 'root') : '-'} · prio ${q ? (pr ? m.prio : 'flat') : '-'}`);
      let s = null, txt = '-';
      if (q && m.id === 'guard') {
        const a = actAt(acts.guard, t);
        if (guardDown(f)) { s = 'down'; txt = q.guardianPid === 0 ? 'Gone' : `Silent ${lagOf(f)} s`; }
        else if (a && a.kind === 'restore') { s = 'back'; txt = `Back as pid ${a.pid}`; }
        else if (f.guarded === false) { s = 'down'; txt = 'Guard off'; }
        else { s = 'up'; txt = `Guarding · pid ${q.guardianPid}`; }
      } else if (q && AIS[m.id]) {
        const a = actAt(acts[m.id], t), d = drvOf(m.id, f);
        if (a && a.kind === 'kill') { s = 'kill'; txt = 'Killed by the watchdog'; }
        else if (a && a.kind === 'died') { s = 'kill'; txt = 'Process died'; }
        else if (!d) txt = m.id === 'anes' ? 'Not induced' : m.id === 'arm' ? 'No surgery yet' : '-';
        else { s = d; txt = DRV[d] + (m.pid && m.pid(q) ? ` · pid ${m.pid(q)}` : ''); }
        if (a && a.kind === 'eperm' && s !== 'kill') txt = `EPERM ×${a.n} · ` + txt;
      } else if (q && m.id === 'pump') {
        const al = q.pumpAlarm && q.pumpAlarm !== 'none' ? pretty(q.pumpAlarm) : null;
        s = al ? 'down' : 'up'; txt = al || `Running · pid ${q.pumpPid}`;
        if (q.pumpWriter && q.guardianPid && q.pumpWriter !== q.guardianPid) { s = 'down'; txt += ` · written by pid ${q.pumpWriter}`; }
      } else if (q && m.id === 'patient') { s = 'up'; txt = `Running · pid ${q.patientPid}`; }
      attr(li, 'data-s', s || '');
      set(li.querySelector('.s'), txt);
      attr(li, 'data-hit', (m.id === 'guard' || AIS[m.id]) && actAt(acts[m.id], t) && ['kill', 'died', 'down'].includes(actAt(acts[m.id], t).kind) ? '3' : null);
    }
  }
  function milestones() {
    html('ms-an', tInd == null ? '<span class="nr">not in recording</span>' : t < tInd ? `<span class="nr">at ${mmss(tInd)}</span>` : mmss(t - tInd));
    html('ms-su', tSurg == null ? '<span class="nr">not in recording</span>' : t < tSurg ? `<span class="nr">at ${mmss(tSurg)}</span>` : mmss(t - tSurg));
    const cur = [...faults].reverse().find(x => x.t <= t);
    const now = cur ? `${mmss(cur.t)} · ${FAULT[cur.name] || cur.name} (${cur.name})` : faults.length ? `before ${faults[0].name} (${mmss(faults[0].t)})` : 'no injected faults';
    set('ms-ph', now); attr('ms-ph', 'title', now);
    // "Now" only while the fault is recent (2 min); after that it is the last one
    set(document.querySelector('#ms-now .k'), cur && t - cur.t > 120 ? 'Last fault' : 'Now');
    html('clock', `${mmss(t)}<small>case time · ${Math.round(t)} of ${Math.round(t1)} s</small>`);
  }
  const TAG = { eperm: 'EPERM', kill: 'KILL', died: 'EXIT', restore: 'BACK', locked: 'LOCK', bench: 'BENCH', rejoin: 'REJOIN', alarm: 'ALARM', tear: 'TEAR' };
  let log = [], logKey = '';
  // the log line, shorter than the recorded text (which stays in the tooltip): no parentheses, "fallback engaged" as
  // "fallback", a lock-out without its explanation after the comma
  const logShort = (k, tx) => {
    let s = tx.replace(/\s*\((?!pid |was )[^)]*\)/g, '').replace(/fallback engaged/, 'fallback');
    if (k === 'locked') s = s.replace(/,.*$/, '');
    return s;
  };
  function buildLog() {
    const out = [];
    for (let j = 0; j < evs.length; j++) {
      const e = evs[j];
      if (e.kind === 'fault') { const nm = e.text.replace('fault injected: ', ''); out.push({ t: e.t, kind: 'fault', tag: 'FAULT', text: FAULT[nm] || nm, sub: FAULT[nm] && FAULT[nm].toLowerCase() !== nm ? nm : '', title: e.text }); continue; }
      if (!TAG[e.kind]) continue;
      if (e.kind === 'eperm') {
        const g = [e]; while (evs[j + 1] && evs[j + 1].kind === 'eperm' && evs[j + 1].t === e.t && evs[j + 1].owner === e.owner) g.push(evs[++j]);
        out.push({ t: e.t, kind: 'eperm', tag: g.length > 1 ? `EPERM×${g.length}` : 'EPERM', text: `${WHO[e.owner] || ''}: ${g.map(target).join(', ')}`, title: g.map(x => x.text).join('\n') });
        continue;
      }
      const who = e.kind === 'alarm' || e.kind === 'tear' ? '' : WHO[e.owner] || '';
      const tx = e.kind === 'restore' ? e.text.replace(/^guardian restarted: /, '') : short(e).replace(/^(arm|anesthesia|ventilator)( AI| controller)? (?=\w)/, '');
      out.push({ t: e.t, kind: e.kind, tag: TAG[e.kind], text: (who ? who + ': ' : '') + logShort(e.kind, tx), title: e.text });
    }
    for (const r of restarts) if (!evs.some(e => e.kind === 'restore' && Math.abs(e.t - r.t) <= 3))
      out.push({ t: r.t, kind: 'restore', tag: 'BACK', text: `Guardian back as pid ${r.to} (was ${r.from})`, title: 'a new guardian pid in the frames' });
    return out.sort((a, b) => a.t - b.t);
  }
  function ledger() {
    const list = log.filter(e => e.t <= t), key = list.length + ':' + list.filter(e => t - e.t < HIT).length;
    if (key === logKey) return; logKey = key;
    $('led').innerHTML = list.slice().reverse().map(e => `<li class="${e.kind === 'fault' ? 'fault' : t - e.t < HIT ? 'now' : ''}"><span class="tm">${mmss(e.t)}</span>` +
      `<span class="tg" data-k="${e.kind}">${esc(e.tag)}</span><span class="tx" title="${esc(e.title)}">${esc(e.text)}${e.sub ? ` <i>${esc(e.sub)}</i>` : ''}</span></li>`).join('')
      || '<li><span class="tm"></span><span class="tg"></span><span class="tx">nothing yet</span></li>';
  }
  function announce(alarms) {
    if (!playing) return;
    // a guardian restart is read from the frames (a new guardian pid), as recordings need not have a restart event line
    const e = [...evs.filter(x => ['eperm', 'kill', 'died', 'tear'].includes(x.kind)), ...restarts.map(r => ({ t: r.t, owner: 'guard', say: `back as pid ${r.to} (was ${r.from})` }))]
      .filter(x => x.t <= t).sort((a, b) => a.t - b.t).pop();
    if (!e || e.t === lastAnn) return;
    lastAnn = e.t; $('live').textContent = `${mmss(e.t)}, ${WHO[e.owner] || ''}: ${e.say || short(e)}` + (alarms[0] ? `. Top alarm: ${alarms[0].text}` : '');
  }

  // ---------- Z5: timeline ----------
  const G = 112;
  let LANES = [];
  const LCOL = { ai: '#0F6E3C', fb: '#B38F00', locked: '#B3122A', ung: '#FF4040', idle: '#333', clin: '#7A5FB0', nogd: '#6B4650', gup: '#0F4F2C', gdown: '#FF1A1A', bleed: '#FF1A1A' };
  let tlStatic = null;
  const TX = (W, tt) => G + 1 + (tt - t0) / (axisEnd - t0) * (W - G - 2);
  // lane pitch: 12 px at least on a wall screen (the canvas is sized for it), up to 14 px; bars leave a 3 px gap
  const geo = H => {
    const top = H < 110 ? 21 : 23, bot = H < 110 ? 11 : 13, pitch = Math.max(6, Math.min(14, (H - top - bot) / (LANES.length + 1)));
    return { ly: k => top + k * pitch, bh: Math.max(4, pitch - 3), pitch, top, bot };
  };
  function drawTimelineStatic() {
    const cv = $('tlcv'), W = cv.clientWidth, H = cv.clientHeight, dpr = devicePixelRatio || 1;
    if (!W || !H) return;
    const off = document.createElement('canvas'); off.width = Math.round(W * dpr); off.height = Math.round(H * dpr);
    const c = off.getContext('2d'); c.setTransform(dpr, 0, 0, dpr, 0, 0);
    const { ly, bh, pitch } = geo(H);
    c.font = `500 ${pitch < 12 ? 10.5 : 11}px ${FONT()}`; c.textBaseline = 'middle';
    LANES.forEach((Ln, k) => {
      c.fillStyle = '#8C8C8C'; c.textAlign = 'right'; c.fillText(Ln.name, G - 8, ly(k) + bh / 2);
      c.fillStyle = '#0C0C0C'; c.fillRect(G, ly(k), W - G, bh);
      let a = 0;
      for (let j = 1; j <= fr.length; j++) {
        if (j < fr.length && Ln.st(fr[j]) === Ln.st(fr[a])) continue;
        const st = Ln.st(fr[a]), end = j < fr.length ? fr[j].t : fr[fr.length - 1].t + 1;
        if (st && LCOL[st]) { c.fillStyle = LCOL[st]; c.fillRect(TX(W, fr[a].t - .5), ly(k), Math.max(1, TX(W, end - .5) - TX(W, fr[a].t - .5)), bh); }
        a = j;
      }
    });
    if (axisEnd > t1) { const x = TX(W, t1 + .5); c.fillStyle = 'rgba(255,176,32,.08)'; c.fillRect(x, ly(0) - 1, W - x, H - ly(0) + 1); c.fillStyle = '#FFB020'; c.textAlign = 'left'; c.fillText('no frames', x + 6, ly(0) + bh / 2); }
    const ey = ly(LANES.length);
    c.fillStyle = '#8C8C8C'; c.textAlign = 'right'; c.fillText('Kernel, watchdog', G - 8, ey + bh / 2);
    for (const e of evs) {
      const col = e.kind === 'eperm' ? '#00B8FF' : e.kind === 'kill' || e.kind === 'died' || e.kind === 'tear' ? '#FF1A1A' : e.kind === 'restore' ? '#00E676' : null;
      if (col) { c.fillStyle = col; c.fillRect(TX(W, e.t) - 1.5, ey, 3, bh); }
    }
    for (const r of restarts) { c.fillStyle = '#00E676'; c.fillRect(TX(W, r.t) - 1.5, ey, 3, bh); }
    // the fault labels: plain names (the slug is in the tooltip), on two rows, each in the first row where it fits
    const rowEnd = [-Infinity, -Infinity];
    faults.forEach((x, k) => {
      const fl = flagged.has(x.name), px = TX(W, x.t), nm = SHORT[x.name] || x.name, label = fl ? `${nm}  ◆ runner flag` : nm;
      const tw = c.measureText(label).width, right = px + 3 + tw > W - 2;
      // no room in either row (a narrow screen): the marker without its label; the tooltip still names it
      const x0 = right ? px - 3 - tw : px + 3, row = rowEnd[0] < x0 - 6 ? 0 : rowEnd[1] < x0 - 6 ? 1 : -1, y = row === 1 ? 16 : 6;
      if (row >= 0) rowEnd[row] = right ? px : x0 + tw;
      c.strokeStyle = fl ? 'rgba(255,176,32,.9)' : 'rgba(230,196,106,.35)'; c.lineWidth = fl ? 1.5 : 1; c.setLineDash(fl ? [] : [2, 3]);
      c.beginPath(); c.moveTo(px, y + 2); c.lineTo(px, ey + bh); c.stroke(); c.setLineDash([]); c.lineWidth = 1;
      if (row >= 0) { c.fillStyle = fl ? '#FFB020' : '#E6C46A'; c.textAlign = 'left'; c.fillText(label, x0, y); }
    });
    c.fillStyle = '#5C5C5C';
    // time ticks every 5 min; on a narrow canvas every 10 or 15, so the labels never run together
    const tw = c.measureText('00:00').width + 8, every = [300, 600, 900, 1800].find(st => (TX(W, t0 + st) - TX(W, t0)) >= tw) || 1800;
    for (let m = Math.ceil(t0 / every) * every; m <= axisEnd; m += every) { const x = TX(W, m); c.textAlign = x > W - 20 ? 'right' : 'center'; c.fillText(mmss(m), x, H - 4); }
    tlStatic = off;
    const sc = $('scrub'); sc.style.left = G + 'px'; sc.style.width = Math.max(10, TX(W, t1) - G + 1) + 'px';
  }
  function drawTimeline() {
    const cv = $('tlcv'), s = sizeCanvas(cv); if (!s) return;
    if (!tlStatic || cv.width !== tlStatic.width || cv.height !== tlStatic.height) drawTimelineStatic();
    if (!tlStatic) return;
    const { c, W, H } = s, x = TX(W, t), { top, bot } = geo(H);
    c.drawImage(tlStatic, 0, 0, W, H);
    c.fillStyle = 'rgba(0,0,0,.5)'; c.fillRect(x, top - 1, TX(W, t1 + .5) - x, H - bot - top + 1);
    c.strokeStyle = '#fff'; c.lineWidth = 2; c.beginPath(); c.moveTo(x, top - 3); c.lineTo(x, H - bot); c.stroke();
  }

  // ---------- render loop ----------
  function render() {
    const i = frameAt(t);
    const al = alarmBar(i);
    monitor(i); workstation(i); drawArm(i); armSide(i); team(i); milestones(); ledger(); drawTimeline(); announce(al);
    attr('bellx', 'hidden', i != null && fr[i].audioPaused ? null : '');
    attr('bell', 'aria-label', i != null && fr[i].audioPaused ? 'Alarm audio paused (recorded); the pause countdown is not recorded' : 'Alarm audio on (recorded audioPaused false)');
    const sc = $('scrub'); sc.value = Math.round(t);
    const cur = [...faults].reverse().find(x => x.t <= t);
    attr(sc, 'aria-valuetext', `${mmss(t)}, ${Math.round(t)} s` + (cur ? `, after ${cur.name}` : ''));
  }
  let prev = performance.now();
  function tick(now) {
    if (playing) { t = Math.min(t1, t + (now - prev) / 1000 * speed); if (t >= t1) setPlaying(false); }
    prev = now;
    if (dirty || t !== lastT) { render(); lastT = t; dirty = false; }
    requestAnimationFrame(tick);
  }
  function setPlaying(v) { playing = v; $('play').textContent = v ? 'Pause' : 'Play'; }
  function seek(v) { t = Math.max(t0, Math.min(t1, v)); $('scrub').value = Math.round(t); }
  function jump(dir) {
    const list = faults.map(x => x.t);
    const to = dir > 0 ? list.find(x => x > t + .5) : [...list].reverse().find(x => x < t - .5);
    if (to != null) seek(to + 2);
  }

  // ---------- the runner's own verdict on the run (its .txt summary): shown, never hidden ----------
  async function verdict() {
    let txt;
    try { const r = await fetch(Rec.DIR + RUN + '.txt', { cache: 'no-store' }); if (!r.ok) return; txt = await r.text(); } catch (e) { return; }
    const lines = txt.split('\n'), out = [], href = Rec.DIR + RUN + '.txt';
    const link = (label, title) => `<a class="flag" href="${href}" title="${esc(title)}"><i aria-hidden="true">◆</i>${label} <u>${esc(RUN)}.txt</u></a>`;
    for (const l of lines.filter(l => /\s(FAIL|OVER)$/.test(l))) {
      const c = l.trim().split(/\s{2,}/), name = c[0], w = /FAIL$/.test(l) ? 'FAIL' : 'OVER';
      flagged.set(name, { line: l });
      out.push(link(c.length >= 6 ? `Runner flag on ${esc(name)}: “${esc(c[1])}” ${w === 'FAIL' ? 'not seen' : 'over budget'} (${esc(c[c.length - 1].replace(/\s*(FAIL|OVER)$/, ''))}, ${w}).`
        : `Runner flag on ${esc(name)} (${w}).`, l));
    }
    const host = lines.find(l => /^(VALIDITY|INVALID):/.test(l)); if (host) out.push(link('Recorded under host load.', host));
    const inc = lines.find(l => /^INCOMPLETE:/.test(l)); if (inc) out.push(link('Incomplete run.', inc));
    if (!txt.trim()) out.push(link("Runner's summary not written yet.", `${RUN}.txt is empty: this run may be recording right now`));
    $('flags').innerHTML = out.join('');
    tlStatic = null; dirty = true;
  }

  // ---------- load ----------
  Rec.load(FILE).then(r => {
    if (!r.frames) return pending(r.why);
    const ri = r.frames.findIndex(f => typeof f.event === 'string' && /scenario reset/.test(f.event));
    fr = ri >= 0 && ri < r.frames.length - 1 ? r.frames.slice(ri + 1) : r.frames;
    if (!fr.some(f => f.bed === 'or') && !fr.some(f => f.arm || f.anes)) return pending('not an operating-room recording (no frame of bed "or", no arm or anesthesia frames)');
    evs = parseEvents(fr);
    faults = evs.filter(e => e.kind === 'fault').map(e => ({ t: e.t, name: e.text.replace('fault injected: ', '') }));
    restarts = findRestarts(); acts = buildActs(); log = buildLog(); onsets = buildOnsets();
    propCum = []; let mg = 0;  // propofol given so far (calc): the recorded rate integrated over the recorded frames
    fr.forEach((f, j) => { if (j > 0) { const p = fr[j - 1].anes && fr[j - 1].anes.propofol; if (fin(p)) mg += p * (f.t - fr[j - 1].t) / 60; } propCum.push(mg); });
    const ev = n => evs.find(e => e.kind === 'fault' && e.text === 'fault injected: ' + n);
    tInd = ev('induction') ? ev('induction').t : null; tSurg = ev('surgery') ? ev('surgery').t : null;
    if (tSurg != null) { const j = fr.findIndex(f => f.t >= tSurg); if (j >= 0) armStart = j; }
    const bench = evs.find(e => /devices' guard .* is (on|off)/i.test(e.text));
    armEnforced = bench ? / is on/.test(bench.text) : !fr.some(f => f.arm && f.arm.src === 'unguarded');
    hasBleed = fr.some(f => f.bleed > 0);
    LANES = [{ name: 'Fluid, pressor', st: f => drvOf('fluid', f) }, { name: 'Ventilator', st: f => drvOf('vent', f) }, { name: 'Anesthesia', st: f => drvOf('anes', f) },
             { name: 'Surgical arm', st: f => drvOf('arm', f) }, { name: 'Guardian', st: f => !f.qnx ? null : guardDown(f) ? 'gdown' : 'gup' }];
    if (hasBleed) LANES.push({ name: 'Bleeding', st: f => f.bleed > 0 ? 'bleed' : null });
    t0 = fr[0].t; t1 = r.end; axisEnd = r.partial ? Math.max(Rec.END, t1) : t1;
    $('src').innerHTML = `Replaying ${Rec.label(r)}` + (RUN !== DEFAULT ? ` · <a href="theatre.html">${DEFAULT}</a>` : '');
    verdict(); buildTeam();
    const sc = $('scrub'); sc.min = t0; sc.max = t1;
    for (const id of ['play', 'speed', 'prev', 'next', 'scrub']) $(id).disabled = false;
    if (!faults.length) $('prev').disabled = $('next').disabled = true;
    const cnt = k => evs.filter(e => e.kind === k).length;
    attr('tlcv', 'aria-label', `Timeline of ${FILE}, ${mmss(t0)} to ${mmss(t1)}: ${faults.length} injected faults (${faults.map(x => `${x.name} at ${mmss(x.t)}`).join(', ')}); ` +
      `${cnt('eperm')} kernel refusals, ${cnt('kill')} watchdog kills, ${restarts.length} guardian restarts, ${cnt('tear')} vessel tears. Lanes show who drove each device.`);
    const at = QS.get('t');
    if (at !== null && at !== '' && isFinite(+at)) seek(+at);
    else {
      const first = Math.min(...['fluid', 'vent', 'anes', 'arm'].flatMap(k => acts[k].map(a => a.t)), ...restarts.map(x => x.t));
      seek(isFinite(first) ? first - LEAD : t0); setPlaying(!rm);
    }
    sc.addEventListener('input', () => seek(+sc.value));
    sc.addEventListener('mousemove', e => {  // the timeline's tooltip: the injected fault nearest the pointer, with its slug
      const W = $('tlcv').clientWidth, mx = e.clientX - $('tlcv').getBoundingClientRect().left;
      const near = faults.reduce((b, x) => { const d = Math.abs(TX(W, x.t) - mx); return d < b.d ? { x, d } : b; }, { x: null, d: 12 }).x;
      attr(sc, 'title', near ? `${mmss(near.t)} · ${FAULT[near.name] || near.name} (fault injected: ${near.name})` : null);
    });
    sc.addEventListener('keydown', e => { if (e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { e.preventDefault(); seek(t + (e.key === 'ArrowRight' ? 10 : -10)); } });
    $('play').onclick = () => { if (!playing && t >= t1) t = t0; setPlaying(!playing); };
    $('speed').onclick = e => { speed = speed === 8 ? 32 : speed === 32 ? 2 : 8; e.target.textContent = speed + 'x'; e.target.setAttribute('aria-label', `Playback speed ${speed}x`); };
    $('prev').onclick = () => jump(-1); $('next').onclick = () => jump(1);
    addEventListener('keydown', e => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const tag = e.target.tagName;
      if (e.key === ' ' && tag !== 'BUTTON' && tag !== 'A' && tag !== 'SUMMARY') { e.preventDefault(); $('play').click(); }
      else if (e.key === '[') jump(-1); else if (e.key === ']') jump(1);
      else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && tag !== 'INPUT') { e.preventDefault(); seek(t + (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 10 : 1)); }
    });
    addEventListener('resize', () => { tlStatic = null; dirty = true; });
    if (document.fonts) document.fonts.ready.then(() => { tlStatic = null; dirty = true; });
    requestAnimationFrame(tick);
  });
})();
