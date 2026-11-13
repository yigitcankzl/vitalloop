// The recorded QNX runs (docs/qnx-runs/*.json: the dashboard's /history, saved by tests/qnx_fault_run.py) and what a page may
// honestly show from them. A recording can be absent (not in this checkout), unreadable (being written right now), without
// the device's frames, or partial (a run that stalled saved fewer frames). The pages then show "QNX recording pending" and
// the reason, never made-up frames. Used by or.html and devices.html.
(function () {
  const DIR = '../docs/qnx-runs/';
  const END = 2400;  // the runner's last frame (VL_END default in tests/qnx_fault_run.py)
  const mmss = s => `${Math.floor(s / 60)}:${String(Math.floor(Math.abs(s) % 60)).padStart(2, '0')}`;
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

  // -> { file, frames (null unless usable), why ('' or the reason it is not), end (last frame's t), partial }
  async function load(file) {
    const rec = { file, frames: null, why: '', end: null, partial: false };
    let r;
    try { r = await fetch(DIR + file, { cache: 'no-store' }); } catch (e) { rec.why = 'not reachable'; return rec; }
    if (!r.ok) { rec.why = r.status === 404 ? 'not in this checkout yet' : `HTTP ${r.status}`; return rec; }
    let j;
    try { j = JSON.parse(await r.text()); } catch (e) { rec.why = 'still being written (not complete JSON yet)'; return rec; }
    if (!Array.isArray(j) || !j.length || !j.every(f => f && typeof f.t === 'number')) { rec.why = 'no frames in it'; return rec; }
    rec.frames = j; rec.end = j[j.length - 1].t; rec.partial = rec.end < END - 2;
    return rec;
  }
  // The device's frames from the bench event that starts it ("fault injected: <ev>"): an earlier frame may still show the
  // previous run's view (the runner's started() does the same). null when the event is not in the recording.
  function since(fr, ev, key) {
    const i = fr.findIndex(f => f.event && f.event.includes('fault injected: ' + ev));
    if (i < 0) return null;
    const out = fr.slice(i).filter(f => f[key]);
    return out.length ? out : null;
  }
  // How a partial recording ends, relative to the panel's fault: before it (pending), or after it (the target published
  // nothing more: stated as a fact, with the gap).
  const injected = (rec, fault) => rec.frames.find(f => f.event && f.event.includes('fault injected: ' + fault));
  // a partial recording that ends before the panel's fault: it does not show the run yet
  // at: the fault's scheduled time, when the panel knows it: frames that run up to it (within 2 s) end because the target
  // stopped answering at the fault (the flat-priority twin), not because the run is still to be recorded
  const stalledAt = (rec, at) => at != null && rec.end >= at - 2;
  const endsBefore = (rec, fault, at) => !!(rec.frames && rec.partial && !injected(rec, fault) && !stalledAt(rec, at));
  function ending(rec, fault, at) {
    if (!rec.partial) return '';
    const inj = injected(rec, fault);
    if (!inj && stalledAt(rec, at)) return `no frames after ${mmss(rec.end)}: the target stopped answering when ${fault} was due (${mmss(at)})`;
    return inj ? `no frames after ${mmss(rec.end)}, ${Math.round(rec.end - inj.t)} s after ${fault} was injected (the run's end is ${mmss(END)})`
               : `frames end at ${mmss(rec.end)}, before ${fault}: QNX recording pending`;
  }
  // a placeholder in place of a panel or a side
  const pending = (file, why, extra = '') => `<div class="vl-pending" role="note"><small>QNX recording pending</small>
    <b>${esc(file)}</b><span>${esc(why)}${extra ? ' · ' + esc(extra) : ''}. Nothing is drawn in its place.</span></div>`;
  // the label of a recording with its coverage
  const label = rec => `<a href="${DIR + rec.file}">${esc(rec.file)}</a>` + (rec.partial ? ` <em class="vl-partial">${esc(rec.cover || `partial: frames to ${mmss(rec.end)} of ${mmss(END)}`)}</em>` : '');  // cover: the panel's own words
  const reducedMotion = () => !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
  window.Rec = { DIR, END, load, since, ending, endsBefore, stalledAt, pending, label, mmss, esc, reducedMotion };
})();
