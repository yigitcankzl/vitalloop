// The fault wall: every timed fault reaction in the committed QNX runs against its budget. Port of web/faults.html.
// Data: docs/media/fault-wall.json (scripts/fault-wall.py). Every number below is read from that file.
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AnimatePresence, LayoutGroup, motion, useInView, useReducedMotion } from 'motion/react';
import { REPO, RUNS, doc } from '../lib/rec';
import { GROUPS } from './runs/data';
import { rowKeys, target } from './runs/route';
import { WORD, type Fault, type Gauge, type Note, type Row, type Wall, faultsOf, label, lampOf, lostWhy, mmss, noDot, plural } from './faults/model';
import './faults/faults.css';

const DATA = 'media/fault-wall.json';
const EASE = [.2, .7, .2, 1] as const;
const EMPTY: Record<string, string> = {
  ui: 'No fault in the committed reaction tables falls in this class. The clinician\'s console commands (orders, the PCA program, a refused malformed order) are in the event logs of secure-orders, secure-ward-pca-program and secure-clinician, but no reaction table times them.',
  hw: 'No fault in the committed reaction tables falls in this class: every run is QNX 8.0 in QEMU, with no pump hardware, battery or power supply to break.',
};
const FILTERS: [string, string, (f: Fault) => boolean][] = [
  ['all', 'All', () => true],
  ['red', 'Over budget or failed', f => f.lamp === 'fail' || f.lamp === 'over'],
  ['ok', 'Within budget', f => f.lamp === 'ok'],
  ['unbudgeted', 'No budget set', f => f.lamp === 'unbudgeted'],
];

// a row's recorded note: text, the runner fixes that apply, the document
const NoteText = ({ n, run }: { n: Note; run: string }) => (
  <><span className="fw-id">{run}</span>: {n.text}
    {n.fixedIn?.length ? <>; runner fix {n.fixedIn.map((c, i) => <Fragment key={c}>{i ? ', ' : ''}<code>{c}</code></Fragment>)}</> : null}
    {n.link ? <> (<a href={REPO + n.link}>{n.link}</a>)</> : null}</>
);
// a link of the JSON (docs/… file or web/<page>.html…): a repository file or a route of this app
const Go = ({ old, children }: { old?: string; children: React.ReactNode }) => {
  if (!old) return null;
  const t = target(old);
  return t.to ? <Link to={t.to}>{children}</Link> : <a href={t.href}>{children}</a>;
};

// A run's name opens its replay, the viewer its name opens on All runs (none for a run no page replays); its log is a link of its own.
const ALL_RUNS = new Set(GROUPS.flatMap(g => g.runs.map(r => r[0])));   // the runs All runs lists
const MAIN: Record<string, string> = Object.fromEntries(GROUPS.flatMap(g => g.runs).map(([r, , v]) => { const m = v.find(x => x[2] === 'm') || v[0]; return [r, m[2] === 'q' ? '' : m[1]]; }));
const RunName = ({ run, alt }: { run: string; alt?: string }) => (MAIN[run] || alt ? <Go old={MAIN[run] || alt}>{run}</Go> : <span className="fw-id">{run}</span>);
const RunLog = ({ run, old }: { run: string; old?: string }) => <> ({old ? <Go old={old}>log</Go> : <a href={RUNS + run + '.txt'}>log</a>})</>;

function Bar({ g, i, still }: { g: Gauge; i: number; still: boolean }) {
  if (g.kind === 'none') return <div className="fw-g"><span className="fw-gn">{g.name}</span><b className="fw-gv fw-bad">no reaction seen</b></div>;
  if (g.kind === 'skipped') return <div className="fw-g"><span className="fw-gn">{g.name}</span><b className="fw-gv">not exercised</b><span className="fw-note fw-wide">fallback already in charge</span></div>;
  return <Track g={g} i={i} still={still} />;
}
// The bar grows once from zero to the slowest measured reaction when it scrolls into view; the solid part is fastest to slowest and the
// budget tick fades in at the end. A class and a CSS transition, not motion's `initial`: the rows live inside an AnimatePresence
// with initial={false}, which would suppress it.
function Track({ g, i, still }: { g: Extract<Gauge, { kind: 'bar' }>; i: number; still: boolean }) {
  const ref = useRef<HTMLDivElement>(null), seen = useInView(ref, { once: true, amount: .6 });
  const tone = g.tick == null ? ' fw-unb' : g.over ? ' fw-over' : '';
  return (
    <div className="fw-g">
      <span className="fw-gn">{g.name}</span>
      <div ref={ref} className={'fw-track' + tone + (seen || still ? ' fw-in' : '')} style={{ '--i': Math.min(i, 10) } as React.CSSProperties} aria-hidden="true">
        <span className="fw-grow" style={{ width: g.hi + '%' }}>
          <span className="fw-band" style={{ left: (g.hi ? g.lo / g.hi * 100 : 0) + '%' }} />
        </span>
        {g.tick != null && <span className="fw-tick" style={{ left: g.tick + '%' }} />}
      </div>
      <b className={'fw-gv' + (g.over ? ' fw-bad' : '')}>{g.text}</b>
      {g.unb && <span className="fw-note fw-wide">{g.unb}</span>}
      {g.skip && <span className="fw-note fw-wide">{g.skip}</span>}
    </div>
  );
}

// every row of one fault, with its log and replays
function Detail({ f, d }: { f: Fault; d: Wall }) {
  return (
    <div className="fw-detail">
      <p className="fw-dh">{f.therapies}, {d.classes.find(c => c.id === f.cls)?.title || ''}</p>
      <div className="fw-tblw">
        <table className="tbl fw-tbl">
          <thead><tr><th>Run</th><th className="fw-r">Injected</th><th>Reaction</th><th className="fw-r">Cycles</th><th className="fw-r">Wall s</th><th>Budget</th><th>Verdict</th><th>Open</th></tr></thead>
          <tbody>
            {f.rows.map((r: Row, i) => (
              <Fragment key={i}>
                <tr className={r.note ? 'fw-hasnote' : ''}>
                  <td className="fw-run"><RunName run={r.run} alt={r.links.monitor || r.links.dashboard} /></td><td className="fw-r" data-l="injected">{mmss(r.injectedAt)}</td><td>{r.reaction}</td>
                  <td className="fw-r" data-l="cycles">{r.measured.cycles ?? '–'}</td><td className="fw-r" data-l="wall s">{r.measured.wall_s == null ? '–' : r.measured.wall_s.toFixed(2)}</td>
                  <td>{r.budget}</td><td><span className={'fw-v fw-v-' + r.verdict}>{WORD[r.verdict]}</span></td>
                  <td className="fw-go"><Go old={r.links.log}>Log</Go><Go old={r.links.dashboard}>Replay</Go><Go old={r.links.monitor}>Monitor</Go><Go old={r.links.sideBySide}>Side by side</Go></td>
                </tr>
                {r.note && <tr className="fw-noterow"><td colSpan={8}><div className="fw-rn"><NoteText n={r.note} run={r.run} /></div></td></tr>}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function FaultRow({ f, d, i, open, toggle, still, flash }: { f: Fault; d: Wall; i: number; open: boolean; toggle: () => void; still: boolean; flash?: boolean }) {
  const seen = new Set<string>();
  const notes = f.rows.filter(r => r.note && !seen.has(r.run + r.note.text) && seen.add(r.run + r.note.text));
  const off = d.excluded.filter(e => e.over && e.faults.includes(f.f));
  const count = `${plural(f.rows.length, 'reaction', 'reactions')} in ${plural(f.runs, 'run', 'runs')}`;
  return (
    <motion.li className={'fw-row fw-' + f.lamp + (open ? ' fw-open' : '') + (flash ? ' fw-flash' : '')} id={'fw-' + f.f} layout="position"
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: still ? 0 : .34, ease: EASE }}>
      <div className="fw-main">
        <button type="button" className="fw-head" aria-expanded={open} onClick={toggle}
          aria-label={`${label(f.f)}: ${WORD[f.lamp]}, ${count}. ${open ? 'Close' : 'Open'} the runs.`}>
          <span className="fw-name">{label(f.f)}</span>
          <span className="fw-th">{f.therapies}</span>
          <span className="fw-count link-btn">{count}<i className="fw-chev" aria-hidden="true" /></span>
        </button>
        <div className="fw-rx">
          {f.gauges.map(g => <Bar key={g.name} g={g} i={i} still={still} />)}
          {f.cmp.length > 0 && <p className="fw-note">Without the protection ({f.cmp.join(', ')}): no reaction.</p>}
          {d.faultGaps[f.f] && <p className="fw-note fw-bad">Open gap: {noDot(d.faultGaps[f.f])}</p>}
          {off.map(e => <p key={e.run} className="fw-note fw-bad">Plus {e.over} of {e.rows} over budget in {e.run}.txt, an earlier hand-collected series not on this wall (see Reds and gaps)</p>)}
          {notes.map(r => r.note!.text.length > 110
            ? <details key={r.run} className="fw-tn"><summary>Why <span className="fw-id">{r.run}</span> reads as it does</summary><div><NoteText n={r.note!} run={r.run} /></div></details>
            : <p key={r.run} className="fw-tn"><NoteText n={r.note!} run={r.run} /></p>)}
        </div>
        <span className="fw-vd">{WORD[f.lamp]}</span>
      </div>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div className="fw-fold" initial={still ? false : { height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={still ? undefined : { height: 0, opacity: 0 }}
            transition={{ duration: .32, ease: EASE }}>
            <Detail f={f} d={d} />
          </motion.div>
        )}
      </AnimatePresence>
    </motion.li>
  );
}

function Tail({ d }: { d: Wall }) {
  const reds = d.rows.filter(r => r.verdict === 'fail' || r.verdict === 'over');
  const s2 = (v: number) => v.toFixed(2);
  const run = (r: string) => RUNS + r + '.txt';
  return (
    <>
      <section className="fw-tail" aria-labelledby="fw-h-reds">
        <h2 id="fw-h-reds">Reds and gaps</h2>
        <ul className="fw-list">
          {reds.length ? reds.map((r, i) => (
            <li key={i} className="fw-red"><span className="fw-id">{label(r.fault)}</span> in <RunName run={r.run} alt={r.links.monitor || r.links.dashboard} /><RunLog run={r.run} old={r.links.log} />: {r.reaction}, {r.budget}
              {d.faultGaps[r.fault] ? <> (open gap in <a href={doc('known-gaps.md')}>known gaps</a>: {d.faultGaps[r.fault]})</> : null}
              {r.note && <div className="fw-rn"><NoteText n={r.note} run={r.run} /></div>}</li>
          )) : <li>No reaction on the wall over budget or missing.</li>}
          {d.lost.map(l => <li key={l.run} className="fw-red"><RunName run={l.run} /><RunLog run={l.run} />{lostWhy(l.run, d) ? ` (${lostWhy(l.run, d)})` : ''}: {l.note}; no reaction table</li>)}
          {/* the hand-collected series that are not on the wall, one line per series with a red in it */}
          {d.excluded.filter(e => e.over || e.fail).map(e => {
            const bad = e.series.filter(s => s.verdicts.over || s.verdicts.fail);
            const lo = Math.min(...bad.filter(s => s.overWall_s).map(s => s.overWall_s![0])), hi = Math.max(...bad.filter(s => s.overWall_s).map(s => s.overWall_s![1]));
            return (
              <li key={e.run} className="fw-red"><span className="fw-id">{e.faults.join(', ')}</span> in <a href={run(e.run)}>{e.run}.txt</a>: {e.over} of {e.rows} over
                budget{isFinite(lo) ? ` (${lo === hi ? s2(lo) : `${s2(lo)}–${s2(hi)}`} s)` : ''}{e.fail ? `, ${e.fail} failed` : ''}. Not on the wall: a hand-collected
                series on earlier images, superseded by the runner's tables on the wall; the file explains each.
                <details className="fw-more fw-series"><summary>Which series</summary>Over budget
                in: {bad.map((s, i) => <Fragment key={i}>{i ? '; ' : ''}<q>{s.title}</q> {(s.verdicts.over || 0) + (s.verdicts.fail || 0)} of {s.rows}</Fragment>)}.</details></li>
            );
          })}
        </ul>
        <p className="fw-after">All open gaps, including the ones without a red row here: <a href={doc('known-gaps.md')}>docs/known-gaps.md</a>.</p>
      </section>
      <section className="fw-tail" aria-labelledby="fw-h-untimed">
        <h2 id="fw-h-untimed">Injected, not timed</h2>
        <p>Bench faults and patient events in the committed runs' event logs that no reaction table times (the runner has no reaction or budget for them), so they have no row; their outcome is in each log.</p>
        <details className="fw-more"><summary>{plural(d.untimed.length, 'fault or event', 'faults and events')}, with their runs</summary>
          <ul className="fw-list">{d.untimed.map(u => <li key={u.fault}><span className="fw-id">{u.fault}</span>: {u.runs.map((r, i) => <Fragment key={r}>{i ? ', ' : ''}<RunName run={r} /><RunLog run={r} /></Fragment>)}</li>)}</ul></details>
      </section>
      <section className="fw-tail" aria-labelledby="fw-h-src">
        <h2 id="fw-h-src">Source</h2>
        <p>{d.source}. Runs read: {d.runsRead.length} committed logs; recordings not yet committed are not shown. Times are simulated control cycles (one frame
          per patient second at 5× speed) or host wall-clock seconds, as each budget is set.</p>
        <details className="fw-more"><summary>Read but not on the wall: {d.excluded.length} logs without the runner's reaction table</summary>
          <ul className="fw-list fw-files">{d.excluded.map(e => (
            <li key={e.run}><a href={run(e.run)}>{e.run}.txt</a>: {e.rows
              ? `${e.rows} reaction rows (${e.over} over, ${e.fail} failed) in a hand-collected series without the runner's table${e.over || e.fail ? '; its reds are under Reds and gaps' : ''}`
              : 'no reaction rows'}</li>))}</ul></details>
      </section>
    </>
  );
}

export default function Faults() {
  const still = !!useReducedMotion();
  const [d, setD] = useState<Wall>();
  const [err, setErr] = useState('');
  const [sp, setSp] = useSearchParams();
  const [filter, setFilter] = useState('all');
  const [sort, setSort] = useState<'class' | 'slow'>('class');
  const [flash, setFlash] = useState('');
  const [shut, setShut] = useState<Set<string>>(() => new Set(['software', 'alarm', 'ai', 'patient']));
  const jumped = useRef(false);

  useEffect(() => {
    let on = true;
    fetch(doc(DATA), { cache: 'no-store' }).then(r => { if (!r.ok) throw new Error(r.status + ' ' + r.statusText); return r.json(); })
      .then(j => on && setD(j)).catch(e => on && setErr(e.message));
    return () => { on = false; };
  }, []);
  const faults = useMemo(() => d ? faultsOf(d) : [], [d]);
  const q = sp.get('fault');
  const openF = q && faults.some(f => f.f === q) ? q : null;
  const toggle = (f: string) => setSp(p => { const n = new URLSearchParams(p); if (openF === f) n.delete('fault'); else n.set('fault', f); return n; }, { replace: true, preventScrollReset: true });
  // a link that names a fault (?fault=) lands on it, once
  useEffect(() => {
    if (!openF || jumped.current) return; jumped.current = true;
    const t = setTimeout(() => document.getElementById('fw-' + openF)?.scrollIntoView({ block: 'start', behavior: still ? 'auto' : 'smooth' }), 80);
    return () => clearTimeout(t);
  }, [openF, still]);
  useEffect(() => { if (d && !q) jumped.current = true; }, [d, q]);

  if (err) return (
    <div className="wrap fw-page"><header className="ph"><h1>Every timed fault, judged against its reaction budget</h1></header>
      <p className="fw-msg" role="alert">Could not load <code>docs/{DATA}</code> ({err}). Serve the repository root and generate the file with <code>scripts/fault-wall.py</code>. Nothing is drawn in its place.</p></div>
  );

  const rows = d?.rows || [];
  const n = (v: string) => rows.filter(r => r.verdict === v).length;
  const judged = n('ok') + n('over') + n('fail');
  const runs = new Set(rows.map(r => r.run)).size;
  // reaction rows in committed logs that are not on the wall (hand-collected series without the runner's table)
  const offOver = (d?.excluded || []).filter(e => e.over || e.fail).reduce((a, e) => a + e.over, 0);
  const pass = FILTERS.find(x => x[0] === filter)![2];
  // the headline's failed count leads to the fault: shown, opened, scrolled to and marked for a moment
  const failF = faults.find(f => f.lamp === 'fail');
  const goFail = (f: string) => {
    setFilter('all'); setFlash(f);
    setSp(p => { const q = new URLSearchParams(p); q.set('fault', f); return q; }, { replace: true, preventScrollReset: true });
    // after the row's runs have unfolded (.32 s), so the scroll lands where the row ends up
    setTimeout(() => document.getElementById('fw-' + f)?.scrollIntoView({ block: 'start', behavior: still ? 'auto' : 'smooth' }), 420);
    setTimeout(() => setFlash(''), 2600);
  };
  // Security and attacks first; a class no fault falls in is not a section of its own
  const classes = d?.classes || [], has = (id: string) => faults.some(f => f.cls === id);
  const order = [...classes.filter(c => c.id === 'security'), ...classes.filter(c => c.id !== 'security')].filter(c => has(c.id));
  const empty = classes.filter(c => !has(c.id));
  const names = (cs: typeof classes) => { const t = cs.map(c => c.title); return t.length > 1 ? t.slice(0, -1).join(', ') + ' and ' + t[t.length - 1] : t[0] || ''; };
  const fdaHas = classes.filter(c => c.source === 'fda' && has(c.id)), fdaNone = classes.filter(c => c.source === 'fda' && !has(c.id)).length;
  const fdaNames = `${names(fdaHas)}${fdaNone ? ` (and the ${plural(fdaNone, 'class', 'classes')} with no faults)` : ''}`;
  const ourNames = names(classes.filter(c => c.source !== 'fda'));
  const shown = faults.filter(pass);
  const move = { duration: still ? 0 : .34, ease: EASE };
  const spring = still ? { duration: 0 } : { type: 'spring' as const, stiffness: 520, damping: 34 };
  const row = (f: Fault, i: number) => <FaultRow key={f.f} f={f} d={d!} i={i} open={openF === f.f} toggle={() => toggle(f.f)} still={still} flash={flash === f.f} />;

  return (
    <div className={'wrap fw-page' + (d ? '' : ' fw-loading')}>
      <header className="ph">
        <h1>Every timed fault, judged against its reaction budget</h1>
        <p className="lede">One row per fault in the committed QNX 8.0 runs: each reaction's bar runs to what was measured (control cycles or
          seconds), fastest to slowest across its runs, against the budget line. Open a fault for each run, its log and its replay.</p>
      </header>
      <Verify />

      <div className="fw-sum" aria-live="polite">
        {!d ? <p className="fw-sum-main" role="status">Loading recording fault-wall.json</p> : <>
          <p className="fw-sum-main">
            <span><b className="num">{n('ok')}/{judged}</b> within budget, of the reactions that have one</span>
            <span><b className={'num' + (n('over') ? ' fw-bad' : '')}>{n('over')}</b> over budget</span>
            <span>{failF
              ? <button type="button" className="link-btn fw-tofail" onClick={() => goFail(failF.f)}><b className="num fw-bad">{n('fail')}</b> failed (no reaction seen): <span className="fw-id">{faults.filter(f => f.lamp === 'fail').map(f => label(f.f)).join(', ')}</span></button>
              : <><b className="num">{n('fail')}</b> failed (no reaction seen)</>}</span>
            <span><b className="num">{rows.length}</b> recorded reactions, {plural(faults.length, 'fault type', 'fault types')}, {plural(runs, 'run', 'runs')}</span>
          </p>
          <p className="fw-sum-rest">{runs} of the {ALL_RUNS.size} recorded runs on <Link to="/verify/runs">All runs</Link> have timed fault reactions on this wall.
            Also on the wall: {plural(n('unbudgeted'), 'reaction', 'reactions')} without a budget, {n('skipped')} not exercised, {n('comparison')} from comparison runs.</p>
        </>}
      </div>

      {d && <>
        <div className="fw-ctl">
          <div className="tabs fw-tabs" role="group" aria-label="Show" onKeyDown={rowKeys}>
            {FILTERS.map(([k, name, fn]) => (
              <button key={k} type="button" className={filter === k ? 'on' : ''} aria-pressed={filter === k} onClick={() => setFilter(k)}>
                {name} <span>· {plural(faults.filter(fn).length, 'fault', 'faults')}</span>{filter === k && <motion.i className="fw-ul" layoutId="fw-ul" transition={spring} />}
              </button>
            ))}
          </div>
          <div className="tabs fw-tabs" role="group" aria-label="Order" onKeyDown={rowKeys}>
            {([['class', 'By failure class'], ['slow', 'Slowest against its budget first']] as const).map(([k, name]) => (
              <button key={k} type="button" className={sort === k ? 'on' : ''} aria-pressed={sort === k} onClick={() => setSort(k)}>
                {name}{sort === k && <motion.i className="fw-ul" layoutId="fw-ul2" transition={spring} />}
              </button>
            ))}
          </div>
        </div>
        <p className="fw-key">
          <span><i className="fw-k fw-k-ok" />fastest to slowest measured reaction</span>
          <span><i className="fw-k fw-k-tick" />the budget</span>
          <span><i className="fw-k fw-k-over" />over budget</span>
          <span><i className="fw-k fw-k-unb" />measured, no budget set</span>
          <span>Numbers: control cycles, or seconds where shown with two decimals.</span>
        </p>

        <LayoutGroup>
          {sort === 'slow' ? (
            <motion.section className="fw-cls" layout="position" transition={move}>
              <ul className="fw-rows">
                <AnimatePresence initial={false} mode="popLayout">{[...shown].sort((a, b) => b.worst - a.worst).map(row)}</AnimatePresence>
              </ul>
              {!shown.length && <p className="fw-empty">No fault on the wall is in this group.</p>}
            </motion.section>
          ) : order.map(c => {
            const all = faults.filter(f => f.cls === c.id), fs = shown.filter(f => f.cls === c.id);
            if (!fs.length) return null;
            // folded: every class but Security and attacks, until opened (a filter, or a link to one of its faults, opens it)
            const open = filter !== 'all' || !shut.has(c.id) || (!!openF && all.some(f => f.f === openF)) || all.some(f => f.f === flash);
            const worst = lampOf(rows.filter(r => r.class === c.id));
            return (
              <motion.section key={c.id} className={'fw-cls' + (open ? '' : ' fw-shut')} aria-labelledby={'fw-h-' + c.id} layout="position" transition={move}>
                <header className="fw-ch">
                  <h2 id={'fw-h-' + c.id}>{filter === 'all'
                    ? <button type="button" className="fw-chb" aria-expanded={open} onClick={() => setShut(p => { const n = new Set(p); if (n.has(c.id)) n.delete(c.id); else n.add(c.id); return n; })}>
                        {c.title}<i className="fw-chev" aria-hidden="true" /></button>
                    : c.title}</h2>
                  {!open && <p className={'fw-chv fw-' + worst}>{plural(all.length, 'fault', 'faults')}: {(['fail', 'over', 'ok', 'unbudgeted'] as const)
                    .map(k => [k, all.filter(f => f.lamp === k).length] as const).filter(([, n]) => n).map(([k, n]) => `${n} ${WORD[k]}`).join(', ')}</p>}
                  <p>{c.source === 'fda' ? 'Grouped from the FDA\'s categories' : 'Not an FDA category'}{all.length ? `, ${plural(rows.filter(r => r.class === c.id).length, 'reaction', 'reactions')}` : ''}</p>
                  {c.gap && <p className="fw-bad">Open gap: <a href={doc('known-gaps.md')}>{noDot(c.gap)}</a></p>}
                </header>
                {open && <ul className="fw-rows"><AnimatePresence initial={false} mode="popLayout">{fs.map(row)}</AnimatePresence></ul>}
              </motion.section>
            );
          })}
        </LayoutGroup>
        {/* the classes no fault of these runs falls in: one line at the end, each one's reason folded */}
        {sort === 'class' && filter === 'all' && empty.length > 0 && (
          <details className="fw-more fw-none"><summary>{plural(empty.length, 'FDA class', 'FDA classes')} with no faults in these runs: {empty.map(c => c.title).join('; ')}</summary>
            <ul className="fw-list">{empty.map(c => <li key={c.id}><b>{c.title}.</b> {EMPTY[c.id] || 'No fault in the committed reaction tables falls in this class.'}</li>)}</ul></details>)}

        {/* off the wall: reactions over budget in committed logs without the runner's table; a note, not a headline number */}
        {offOver ? <p className="fw-off">Note: {plural(offOver, 'reaction', 'reactions')} over budget in an earlier hand-collected series, on earlier images, are not on this wall;
          the runner's tables above supersede it. They are listed under <button type="button" className="link-btn" onClick={() => document.getElementById('fw-h-reds')?.scrollIntoView({ behavior: still ? 'auto' : 'smooth' })}>Reds and gaps</button>.</p> : null}
        <p className="fw-fda">{fdaNames} are grouped from the FDA's categories in <a href={d.fda.url}>{d.fda.title}</a> (content current as
          of {d.fda.asOf}). A fault filed under one is in the <b>same failure class</b> as a reported problem; it is not a reproduction of a reported event.{' '}
          {ourNames} are our own classes. VitalLoop ran in QEMU with a simulated patient.</p>
        <Tail d={d} />
      </>}
    </div>
  );
}

// README.md's "Verify in 2 minutes": the three commands, from the repository root
const CMDS: [string, string][] = [
  ['scripts/demo.sh', 'replay the recorded QNX runs in a browser, no QNX needed'],
  ['cmake -B build -DCMAKE_BUILD_TYPE=Release && cmake --build build -j && ctest --test-dir build', 'host checks for every therapy, about 1 min'],
  ['python3 tests/claims_check.py', 'the headline numbers against the recordings they cite'],
];
function Verify() {
  return (
    <section className="fw-verify" aria-labelledby="fw-verify-h">
      <h2 id="fw-verify-h">Verify in 2 minutes</h2>
      <ol>{CMDS.map(([c, what]) => <li key={c}><code>{c}</code><span>{what}</span></li>)}</ol>
      <p className="cap"><a href={REPO + 'tests/claims_check.py'}><code>tests/claims_check.py</code></a> matches every headline number in the README, the
        submission docs and this site against the line of the recording it cites, and fails if one no longer matches; CI runs it.{' '}
        <code>scripts/demo.sh qnx</code> boots the secured QNX 8.0 image in QEMU instead and opens the live dashboard. Each judging criterion, mapped to
        code lines and evidence: <a href={doc('for-judges.md')}>docs/for-judges.md</a>.</p>
    </section>
  );
}
