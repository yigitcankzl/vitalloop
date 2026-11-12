// The operating room as a wall display (theatre.html), replayed from a recorded QNX run: docs/qnx-runs/or-full.json (or
// ?run=<name> for another OR recording; ?t=<s> opens paused at that second). Every number and event is a recorded frame
// (tests/qnx_fault_run.py saves the dashboard's frames, qnx/vl_monitor.cpp writes them); a field a frame does not have
// is shown as "-". uid and priority are the launch configuration (the SLM file and qnx/common.hpp, as on monitor.html),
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
  const HIT = 8;  // a card shows its latest kernel/watchdog event for this many patient seconds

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
    { id: 'fluid', name: 'Fluid and pressor AI', proc: 'vl-controller', uid: '1001', prio: '10 (≤38)',
      pid: f => f.qnx ? f.qnx.primaryPid : undefined, fbRe: /(?:^|,)\d:AI_benched:_([^,]+)/,
      drv: f => lockedIn(f, /(?:^|,)\d:(AI|primary)[ _]locked[ _]out/) ? 'locked' : ({ primary: 'ai', fallback: 'fb', clinician: 'clin' })[f.active] || null },
    { id: 'vent', name: 'Ventilator AI', proc: 'vl-ventctl', uid: '1004', prio: '10 (≤38)', fbRe: /ventilator_controller_benched:_([^,]+)/,
      drv: f => lockedIn(f, /ventilator\w*[ _]\w*[ _]?locked[ _]out/) ? 'locked' : ({ primary: 'ai', fallback: 'fb' })[f.ventSrc] || null },
    { id: 'anes', name: 'Anesthesia AI', proc: 'vl-anesctl', uid: '1009', prio: '10 (≤38)', fbRe: /anesthesia_AI_benched:_([^,]+)/,
      drv: f => !f.anes ? null : lockedIn(f, /anesthesia[ _]AI[ _]locked[ _]out/) ? 'locked' : ({ primary: 'ai', fallback: 'fb' })[f.anes.src] || null },
    { id: 'arm', name: 'Surgical arm AI', proc: 'vl-armctl, 1 kHz', uid: '1008', prio: '30 (≤38)', fbRe: /arm_AI_benched:_([^,]+)/,
      drv: f => !f.arm ? null : f.arm.locked ? 'locked' : ({ primary: 'ai', fallback: 'fb', unguarded: 'ung', idle: 'idle' })[f.arm.src] || null },
  ];
  const DRV = { ai: 'AI drives', fb: 'Fallback drives', locked: 'Locked out', ung: 'AI, unguarded', idle: 'Idle', clin: 'Clinician drives', nogd: 'Guardian silent' };
  const COL = { ai: '#3ddc84', fb: '#ff4d5e', locked: '#b3122a', ung: '#ff4d5e', idle: '#33485c', clin: '#c79bff', nogd: '#6b4650' };
  // what the fallback does, in the guardian's own recorded alarm ("2:arm_AI_benched:_the_tool_is_held_and_withdrawn")
  const fbText = (ai, f) => { const m = typeof f.alarms === 'string' && f.alarms.match(ai.fbRe); return m ? m[1].replace(/_/g, ' ') : ''; };
  const ARM_SRC = { primary: 'AI', fallback: 'fallback', unguarded: 'AI, unguarded', idle: 'idle' };

  // ---------- events: split the frame's event string into owned, typed parts ----------
  const OWNER = [[/^arm AI: |^arm: |^alarm: arm AI /, 'arm'], [/^anesthesia AI: |^anesthesia: |^alarm: anesthesia AI /, 'anes'], [/^ventilator controller: |^ventilator: |^alarm: ventilator /, 'vent'],
                 [/^primary: |^fallback engaged|^primary rejoined|^AI /, 'fluid'], [/^guardian restarted/, 'guard'], [/^fault injected: /, 'bench']];
  const kindOf = p => /refused/.test(p) && /Operation not permitted|by the kernel/.test(p) ? 'eperm' : /watchdog: .*killed/.test(p) ? 'kill'
    : /process died/.test(p) ? 'died' : /guardian restarted/.test(p) ? 'restore' : /^alarm: .*locked out/.test(p) ? 'locked' : /fallback engaged/.test(p) ? 'bench'
    : /rejoined/.test(p) ? 'rejoin' : /^fault injected: /.test(p) ? 'fault' : 'info';
  const WHO = { arm: 'arm AI', anes: 'anesthesia AI', vent: 'ventilator AI', fluid: 'fluid AI', guard: 'guardian', bench: 'bench' };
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
  // a refusal as a short line: what was refused, and the errno the kernel returned ("Operation not permitted" is EPERM)
  const short = e => e.text.replace(/^alarm: /, '').replace(/^(arm AI|anesthesia AI|ventilator controller|primary): [\w-]+: /, '').replace(/^(arm|anesthesia|ventilator): /, '');
  const epermHtml = e => esc(short(e).replace(/\s*\(Operation not permitted\)/, '')) + (/Operation not permitted/.test(e.text) ? ' <em>EPERM</em>' : '');

  // ---------- state ----------
  let rec, fr, evs, faults, restarts, armStart = null, armEnforced = true, tornAt = null, t0 = 0, t1 = 0, axisEnd = 0;
  let t = 0, playing = false, speed = 8, lastT = null, lastAnn = -1, dirty = true;
  const rm = Rec.reducedMotion();

  function frameAt(tt) {  // the last frame at or before tt
    if (!fr.length || fr[0].t > tt) return null;
    let lo = 0, hi = fr.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (fr[m].t <= tt) lo = m; else hi = m - 1; }
    return lo;
  }
  const guardDown = f => !!(f.qnx && (f.qnx.guardianPid === 0 || (fin(f.guardianLag) && f.guardianLag >= 2)));
  const drvOf = (ai, f) => f.qnx && f.qnx.guardianPid === 0 ? 'nogd' : ai.drv(f);

  // ---------- page states ----------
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
  function sizeCanvas(cv) {
    const dpr = devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
    if (!W || !H) return null;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    const c = cv.getContext('2d'); c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, W, H);
    return { c, W, H };
  }

  // ---------- vitals ----------
  const VIT = [
    { id: 'map', get: f => f.map, lo: 30, hi: 130, d: 0, unit: 'mmHg', name: 'MAP', col: '#ff5a6a', ref: 65, alert: v => v < 65 },
    { id: 'hr', get: f => f.hr, lo: 30, hi: 150, d: 0, unit: '', name: 'Heart rate', col: '#3ddc84' },
    { id: 'spo2', get: f => f.spo2, lo: 80, hi: 100, d: 0, unit: '%', name: 'SpO2', col: '#3fd0f5', alert: v => v < 90 },
    { id: 'co2', get: f => f.etco2, lo: 20, hi: 60, d: 0, unit: 'mmHg', name: 'EtCO2', col: '#ffd23f' },
    { id: 'bis', get: f => f.anes ? f.anes.bis : undefined, lo: 0, hi: 100, d: 0, unit: '', name: 'BIS', col: '#9fe7fb', band: [40, 60] },
    { id: 'lost', get: f => f.lost, lo: 0, hi: 100, d: 0, unit: '', name: 'Blood lost (mL)', col: '#ff8f9b' },
  ];
  const WIN = 300;  // the trend's window: the last 5 min
  function drawVital(v, i) {
    const cv = $('c-' + v.id), s = sizeCanvas(cv);
    const f = i == null ? null : fr[i], val = f ? v.get(f) : undefined;
    const el = $('v-' + v.id);
    el.innerHTML = fin(val) ? `${val.toFixed(v.d)}${v.unit ? `<small>${v.unit}</small>` : ''}` : '-';
    el.parentElement.classList.toggle('alert', !!(fin(val) && v.alert && v.alert(val)));
    if (!s || i == null) { attr(cv, 'aria-label', `${v.name}: no frame yet`); return; }
    const { c, W, H } = s, from = f.t - WIN;
    const X = tt => (tt - from) / WIN * W, Y = y => H - 2 - (Math.max(v.lo, Math.min(v.hi, y)) - v.lo) / (v.hi - v.lo) * (H - 4);
    if (v.band) { c.fillStyle = 'rgba(159,231,251,.08)'; c.fillRect(0, Y(v.band[1]), W, Y(v.band[0]) - Y(v.band[1])); }
    if (v.ref) { c.strokeStyle = 'rgba(255,90,106,.35)'; c.setLineDash([3, 3]); c.beginPath(); c.moveTo(0, Y(v.ref)); c.lineTo(W, Y(v.ref)); c.stroke(); c.setLineDash([]); }
    c.strokeStyle = v.col; c.lineWidth = 1.6; c.beginPath();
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
    const opts = { enforced: armEnforced, compact: cv.clientWidth < 560 };
    const blank = why => { ['a-force', 'a-gap', 'a-torn'].forEach(id => set(id, '-', 'n')); attr(cv, 'aria-label', 'Surgical arm: ' + why); };
    if (armStart == null) { ArmField.draw(cv, [], null, { ...opts, note: 'no surgery in this recording' }); return blank("this recording has no surgery ('fault injected: surgery' is not in its events)"); }
    const arms = [];
    for (let j = armStart; i != null && j <= i; j++) arms.push(fr[j].arm || null);
    const before = !f || f.t < fr[armStart].t, a = !before ? f.arm || null : null, torn = !!(a && a.torn);
    const note = before ? `surgery starts at ${mmss(fr[armStart].t)}` : a ? '' : 'no arm data in this frame';
    ArmField.draw(cv, arms, a, { ...opts, torn, bleeding: !!(f && f.tear > 0), tornFor: torn && tornAt != null ? f.t - tornAt : 0, note });
    if (!a) return blank(note);
    $('a-force').innerHTML = fin(a.force) ? `${a.force.toFixed(2)}<small>N</small>` : '-';
    $('a-force').className = 'n' + (a.force > 2 ? ' bad' : '');
    $('a-gap').innerHTML = fin(a.gap) ? `${(a.gap * 1000).toFixed(1)}<small>mm</small>` : '-';
    set('a-torn', a.torn === undefined ? '-' : torn ? 'torn' : 'intact', 'n ' + (torn ? 'bad' : 'ok'));
    attr(cv, 'aria-label', `Surgical arm at ${mmss(f.t)}: driven by ${a.locked ? 'nobody, the AI is locked out' : ARM_SRC[a.src] || a.src || '-'}, tool force ${fx(a.force, 2)} N, ` +
      `${fin(a.gap) ? (a.gap * 1000).toFixed(1) : '-'} mm from the vessel wall, vessel ${torn ? 'torn' : 'intact'}` + (fin(f.lost) ? `, ${Math.round(f.lost)} mL of blood lost.` : '.'));
  }

  // ---------- the lanes' device readouts ----------
  const unit = (v, d, u) => fin(v) ? `${v.toFixed(d)}<small>${u}</small>` : '-';
  function html(id, h) { const el = $(id); if (el.innerHTML !== h) el.innerHTML = h; }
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
    set('d-aal', an && an.alarm ? (an.alarm === 'none' ? 'none' : an.alarm.replace(/_/g, ' ')) : '-', 'n sm' + (an && an.alarm && an.alarm !== 'none' ? ' bad' : ''));
    set('s-map', fin(f.targetMap) ? `mmHg, target ${f.targetMap}` : 'mmHg');
    set('s-spo2', fin(f.fio2) ? `% on FiO2 ${Math.round(f.fio2 * 100)} %` : '%');
    set('s-co2', fin(f.rr) ? `mmHg, RR ${f.rr.toFixed(0)}` : 'mmHg');
    set('s-lost', fin(f.tear) && f.tear > 0 ? 'mL, bleeding now' : 'mL');
  }

  // ---------- the four lanes and the guardian ----------
  function buildLanes() {
    for (const ai of AIS) $('L-' + ai.id).querySelector('.ident').innerHTML = `<span class="nm">${esc(ai.name)}</span><div class="id" id="id-${ai.id}"></div>
      <span class="chip"><i></i><span class="cx">-</span></span><div class="ct"></div><div class="stamp" role="status"><strong></strong><div></div></div>`;
    $('guard').innerHTML = `<div class="l1"><span class="nm">Guardian (safety layer)</span><span class="drv">-</span></div>
      <div class="id" id="g-id"></div><div class="st"></div><div class="stamp"><strong></strong><div></div></div>`;
  }
  const lastHit = {};
  function hitCard(el, flashEl, key, k, title, h) {
    el.classList.toggle('hit', !!key);
    if (!key) { lastHit[el.id] = null; return; }
    if (el.dataset.k !== k) el.dataset.k = k;
    set(el.querySelector('.stamp strong'), title);
    const d = el.querySelector('.stamp div'); if (d.innerHTML !== h) d.innerHTML = h;
    if (lastHit[el.id] !== key) {
      if (lastHit[el.id] !== undefined && playing && !rm) { flashEl.classList.remove('flash'); void flashEl.offsetWidth; flashEl.classList.add('flash'); }
      lastHit[el.id] = key;
    }
  }
  const TITLE = { eperm: 'Refused by the kernel', kill: 'Killed by the watchdog', died: 'Process died', bench: 'Benched by the guardian', locked: 'Locked out by the guardian' };
  const CHIP_HIT = { eperm: 'Refused by the kernel', kill: 'Killed by the watchdog', died: 'Process died' };
  function lanes(i) {
    const f = i == null ? null : fr[i], q = f && f.qnx, past = evs.filter(e => e.t <= t);
    const pol = q && q.policyEnforced, pr = q && q.priorityPlan;
    set('q-pol', !q ? '-' : `${pol ? 'security policy on' : 'no security policy'}, ${pr ? 'priority plan on' : 'flat priorities'}`);
    for (const ai of AIS) {
      const lane = $('L-' + ai.id), el = lane.querySelector('.ident'), d = f ? drvOf(ai, f) : null;
      if ((lane.dataset.s || '') !== (d || '')) lane.dataset.s = d || '';
      const pid = ai.pid && f ? ai.pid(f) : undefined;
      html('id-' + ai.id, `${esc(ai.proc)} · uid <b>${q ? (pol ? ai.uid : 'root') : '-'}</b> · prio <b>${q ? (pr ? ai.prio : 'flat') : '-'}</b>` +
        (ai.pid ? ` · pid <b>${pid === undefined || !q ? '-' : pid === 0 ? 'none' : pid}</b>` : ''));
      const mine = past.filter(e => e.owner === ai.id), n = k => mine.filter(e => e.kind === k).length;
      set(el.querySelector('.ct'), `so far: refused ${n('eperm')}x, benched ${n('bench')}x, killed ${n('kill')}x` + (n('died') ? `, died ${n('died')}x` : ''));
      // the latest kernel, watchdog or guardian verdict on this AI, while it is recent
      const last = [...mine].reverse().find(e => TITLE[e.kind] && t - e.t < HIT);
      const chip = el.querySelector('.chip'), fb = d === 'fb' && fbText(ai, f);
      const word = last && CHIP_HIT[last.kind] ? CHIP_HIT[last.kind] : !d ? (ai.id === 'anes' && f && !f.anes ? 'Not induced yet' : ai.id === 'arm' && f && !f.arm && (armStart == null || f.t < fr[armStart].t) ? 'No surgery yet' : '-')
        : d === 'fb' ? (fb ? 'Fallback: ' + fb : DRV.fb) : DRV[d];
      set(chip.querySelector('.cx'), word);
      const h = last && CHIP_HIT[last.kind] ? last.kind : '';
      if ((chip.dataset.h || '') !== h) chip.dataset.h = h;
      if (!last) { hitCard(el, lane, null); continue; }
      const same = mine.filter(e => e.t === last.t && e.kind === last.kind);
      hitCard(el, lane, last.t + last.kind, last.kind, `${TITLE[last.kind]} at ${mmss(last.t)}`,
        same.map(e => `<div>${last.kind === 'eperm' ? epermHtml(e) : esc(short(e))}</div>`).join(''));
    }
    // the guardian
    const g = $('guard'), down = f && guardDown(f);
    const dg = !q ? null : down ? 'down' : f.guarded === false ? 'locked' : 'ai';
    if ((g.dataset.s || '') !== (dg || '')) g.dataset.s = dg || '';
    set(g.querySelector('.drv'), !dg ? '-' : down ? 'Not reporting' : f.guarded === false ? 'Guard off' : 'Guarding');
    html('g-id', `vl-guardian · uid <b>${q ? 'root' : '-'}</b> · prio <b>${q ? (pr ? '40, arm guard 44' : 'flat') : '-'}</b> · pid <b>${q ? (q.guardianPid || 'none') : '-'}</b>`);
    const nr = restarts.filter(r => r.t <= t).length;
    const writer = q && q.pumpWriter && q.guardianPid && q.pumpWriter !== q.guardianPid ? `, pump written by pid ${q.pumpWriter}` : '';
    set(g.querySelector('.st'), !q ? '-' : `restarted ${nr}x so far · last update ${fin(f.guardianLag) ? f.guardianLag + ' s' : '-'} ago${writer}`);
    const rs = [...restarts].reverse().find(r => r.t <= t && t - r.t < 30);
    if (down) hitCard(g, g, 'down' + (rs ? rs.t : ''), 'down', `No guardian update for ${fx(f.guardianLag)} s`, `<div>last guardian pid ${esc(String(lastPidBefore(i) || '-'))}</div>`);
    else if (rs) {
      const st = evs.find(e => e.kind === 'restore' && Math.abs(e.t - rs.t) <= 3);
      hitCard(g, g, 'r' + rs.t, 'restore', `Back at ${mmss(rs.t)} as pid ${rs.to} (was ${rs.from})`,
        st ? `<div>${esc(st.text.replace(/^guardian restarted: /, ''))}</div>` : '<div>a new guardian pid in the frames; no restore line in the events for this restart</div>');
    } else hitCard(g, g, null);
  }
  function lastPidBefore(i) { for (let j = i; j >= 0; j--) if (fr[j].qnx && fr[j].qnx.guardianPid) return fr[j].qnx.guardianPid; return null; }
  // the run's guardian restarts: a new guardian pid in the frames
  function findRestarts() {
    const out = []; let last = null;
    for (const f of fr) {
      const p = f.qnx && f.qnx.guardianPid;
      if (!p) continue;
      if (last && p !== last) out.push({ t: f.t, from: last, to: p });
      last = p;
    }
    return out;
  }
  const LEDGER = new Set(['eperm', 'kill', 'died', 'restore', 'bench', 'locked', 'rejoin', 'fault']);
  let ledKey = '';
  function ledger() {
    const list = evs.filter(e => e.t <= t && LEDGER.has(e.kind));
    for (const r of restarts) if (r.t <= t && !evs.some(e => e.kind === 'restore' && Math.abs(e.t - r.t) <= 3)) list.push({ t: r.t, owner: 'guard', kind: 'restore', text: `guardian back as pid ${r.to} (was ${r.from})` });
    list.sort((a, b) => a.t - b.t);
    const show = list.slice(-10), key = show.map(e => e.t + e.kind + (t - e.t < HIT)).join('|');
    if (key === ledKey) return; ledKey = key;
    $('led').innerHTML = show.reverse().map(e => `<li class="${e.kind}${t - e.t < HIT ? ' now' : ''}"><span>${mmss(e.t)}</span><span>${
      e.kind === 'fault' ? esc(e.text) : `${esc(WHO[e.owner] || e.owner)}: ${esc(e.kind === 'eperm' ? short(e).replace(/\s*\(Operation not permitted\)/, '') : short(e))}`}</span></li>`).join('')
      || '<li><span></span><span>nothing yet</span></li>';
  }
  function announce() {  // during playback: the newest kernel, watchdog or restart event, for screen readers
    if (!playing) return;
    const e = [...evs].reverse().find(x => x.t <= t && ['eperm', 'kill', 'died', 'restore'].includes(x.kind));
    if (!e || e.t === lastAnn) return;
    lastAnn = e.t; $('live').textContent = `${mmss(e.t)}, ${WHO[e.owner] || e.owner}: ${short(e)}`;
  }

  // ---------- header ----------
  function phase() {
    const cur = [...faults].reverse().find(x => x.t <= t);
    if (!cur) $('phase').innerHTML = `<b>Before the first injected fault</b><span>${faults.length ? `${esc(faults[0].name)} at ${mmss(faults[0].t)}` : 'no faults in this recording'}</span>`;
    else $('phase').innerHTML = `<b>${esc(FAULT[cur.name] || cur.name)}</b><span>${esc(cur.name)} injected at ${mmss(cur.t)}, ${Math.round(t - cur.t)} s ago</span>`;
    $('clock').innerHTML = `${mmss(t)}<small>t = ${Math.round(t)} s of ${Math.round(t1)} s</small>`;
  }

  // ---------- timeline ----------
  const G = 128;  // the lane labels' gutter
  const LANES = [...AIS.map(a => ({ name: a.name.replace(' AI', ''), st: f => drvOf(a, f) })),
                 { name: 'Guardian', st: f => !f.qnx ? null : guardDown(f) ? 'gdown' : 'gup' }];
  const LCOL = { ...COL, gup: '#1f6b45', gdown: '#ff4d5e' };
  let tlStatic = null;
  const TX = (W, tt) => G + 1 + (tt - t0) / (axisEnd - t0) * (W - G - 2);
  function drawTimelineStatic() {  // lanes, events and faults, drawn once per size into an offscreen canvas
    const cv = $('tlcv'), W = cv.clientWidth, H = cv.clientHeight, dpr = devicePixelRatio || 1;
    if (!W || !H) return;
    const off = document.createElement('canvas'); off.width = Math.round(W * dpr); off.height = Math.round(H * dpr);
    const c = off.getContext('2d'); c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.font = '11px ui-monospace, Menlo, monospace'; c.textBaseline = 'middle';
    const ly = k => 34 + k * 15;
    // lanes: who drove each device, frame by frame
    LANES.forEach((L, k) => {
      c.fillStyle = '#8a9bab'; c.textAlign = 'right'; c.fillText(L.name, G - 8, ly(k) + 6);
      c.fillStyle = '#0b1117'; c.fillRect(G, ly(k), W - G, 12);
      let a = 0;
      for (let j = 1; j <= fr.length; j++) {
        if (j < fr.length && L.st(fr[j]) === L.st(fr[a])) continue;
        const st = L.st(fr[a]);
        const end = j < fr.length ? fr[j].t : fr[fr.length - 1].t + 1;
        if (st && LCOL[st]) { c.fillStyle = LCOL[st]; c.fillRect(TX(W, fr[a].t - .5), ly(k), Math.max(1, TX(W, end - .5) - TX(W, fr[a].t - .5)), 12); }
        a = j;
      }
    });
    // a recording that ends early: the rest of the run is hatched, nothing is drawn there
    if (axisEnd > t1) {
      const x = TX(W, t1 + .5); c.fillStyle = 'rgba(255,210,122,.08)'; c.fillRect(x, 30, W - x, H - 30);
      c.fillStyle = '#ffd27a'; c.textAlign = 'left'; c.fillText('no frames', x + 6, ly(LANES.length) + 6);
    }
    // events row: kernel refusals, watchdog kills, deaths, guardian returns
    const ey = ly(LANES.length);
    c.fillStyle = '#8a9bab'; c.textAlign = 'right'; c.fillText('Kernel, watchdog', G - 8, ey + 6);
    for (const e of evs) {
      const col = e.kind === 'eperm' ? '#ffb020' : e.kind === 'kill' || e.kind === 'died' ? '#ff4d5e' : e.kind === 'restore' ? '#3ddc84' : null;
      if (col) { c.fillStyle = col; c.fillRect(TX(W, e.t) - 1.5, ey, 3, 12); }
    }
    for (const r of restarts) { c.fillStyle = '#3ddc84'; c.fillRect(TX(W, r.t) - 1.5, ey, 3, 12); }
    // the injected faults, labelled in two staggered rows
    faults.forEach((x, k) => {
      const px = TX(W, x.t);
      c.strokeStyle = 'rgba(255,210,122,.35)'; c.setLineDash([2, 3]); c.beginPath(); c.moveTo(px, k % 2 ? 22 : 9); c.lineTo(px, ey + 12); c.stroke(); c.setLineDash([]);
      c.fillStyle = '#ffd27a'; c.textAlign = px > W - 80 ? 'right' : 'left'; c.fillText(x.name, px + (px > W - 80 ? -3 : 3), k % 2 ? 22 : 9);
    });
    // minute ticks
    c.fillStyle = '#5d6e7e'; c.textAlign = 'center';
    for (let m = Math.ceil(t0 / 300) * 300; m <= axisEnd; m += 300) { const x = TX(W, m); c.textAlign = x > W - 20 ? 'right' : 'center'; c.fillText(mmss(m), x, H - 5); }
    tlStatic = off;
    // the range input covers the recorded part of the axis only
    const sc = $('scrub'); sc.style.left = G + 'px'; sc.style.right = 'auto';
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
    drawArm(i); devices(i); lanes(i); ledger(); phase(); drawTimeline(); announce();
    const sc = $('scrub'); sc.value = Math.round(t);
    attr(sc, 'aria-valuetext', `${mmss(t)}, ${Math.round(t)} s` + (([...faults].reverse().find(x => x.t <= t) || {}).name ? `, after ${[...faults].reverse().find(x => x.t <= t).name}` : ''));
  }
  let prev = performance.now();
  function tick(now) {
    if (playing) { t = Math.min(t1, t + (now - prev) / 1000 * speed); if (t >= t1) setPlaying(false); }
    prev = now;
    if (dirty || t !== lastT) { render(); lastT = t; dirty = false; }
    requestAnimationFrame(tick);
  }
  function setPlaying(v) { playing = v; $('play').textContent = v ? 'Pause' : 'Play'; }
  function seek(v) { t = Math.max(t0, Math.min(t1, v)); $('scrub').value = Math.round(t); }  // the input at once: a key pressed before the next frame steps from here
  function jump(dir) {
    const list = faults.map(x => x.t);
    const to = dir > 0 ? list.find(x => x > t + .5) : [...list].reverse().find(x => x < t - .5);
    if (to != null) seek(to + 2);  // two frames after the injection: the first reaction is in them
  }

  // ---------- the runner's own verdict on the run (its .txt summary, tests/qnx_fault_run.py): shown, never hidden ----------
  async function verdict() {
    let txt;
    try { const r = await fetch(Rec.DIR + RUN + '.txt', { cache: 'no-store' }); if (!r.ok) return; txt = await r.text(); } catch (e) { return; }
    const lines = txt.split('\n'), out = [];
    const host = lines.find(l => /^(VALIDITY|INVALID):/.test(l));
    if (host) out.push(['', 'Recorded under host load', host]);
    const fails = lines.filter(l => /\s(FAIL|OVER)$/.test(l));
    if (fails.length) out.push(['bad', `Runner flagged ${fails.length} reaction${fails.length > 1 ? 's' : ''}: ${[...new Set(fails.map(l => l.split(/\s+/)[0]))].join(', ')}`, fails.join('\n')]);
    const inc = lines.find(l => /^INCOMPLETE:/.test(l));
    if (inc) out.push(['', 'Incomplete run', inc]);
    if (!txt.trim()) out.push(['', "Runner's summary not written yet", `${RUN}.txt is empty: this run may be recording right now`]);
    $('badges').innerHTML = out.map(([c, label, title]) => `<a class="badge ${c}" href="${Rec.DIR + RUN}.txt" title="${esc(title)}" aria-label="${esc(label + ': ' + title)}">${esc(label)}</a>`).join('');
  }

  // ---------- load ----------
  Rec.load(FILE).then(r => {
    rec = r;
    if (!r.frames) return pending(r.why);
    fr = r.frames;
    if (!fr.some(f => f.bed === 'or') && !fr.some(f => f.arm || f.anes)) return pending(`not an operating-room recording (no frame of bed "or", no arm or anesthesia frames)`);
    evs = parseEvents(fr);
    faults = evs.filter(e => e.kind === 'fault').map(e => ({ t: e.t, name: e.text.replace('fault injected: ', '') }));
    restarts = findRestarts();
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
    if (at !== null && isFinite(+at)) seek(+at);
    else { t = t0; setPlaying(!rm); }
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
