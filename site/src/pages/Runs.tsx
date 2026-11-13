// Every recorded QNX run, by device, with the page that replays it, its log and its frames. Port of web/replay.html.
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from 'motion/react';
import { RUNS, runLog } from '../lib/rec';
import { GROUPS, type Viewer } from './runs/data';
import { target } from './runs/route';
import './runs/runs.css';

const TOTAL = GROUPS.reduce((a, g) => a + g.runs.length, 0);

// a viewer of the old page: a route in this app, or a repository file
function Go({ old, className, children }: { old: string; className?: string; children: React.ReactNode }) {
  const t = target(old);
  return t.to ? <Link className={className} to={t.to}>{children}</Link> : <a className={className} href={t.href}>{children}</a>;
}

export default function Runs() {
  const still = useReducedMotion();
  const [q, setQ] = useState('');
  const [dev, setDev] = useState(-1);   // -1: every device
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = useMemo(() => GROUPS.map((g, i) => ({ g, i,
    runs: dev >= 0 && dev !== i ? [] : g.runs.filter(([r, d, v]) => { const hay = (r + ' ' + d + ' ' + v.map(x => x[0]).join(' ')).toLowerCase(); return words.every(w => hay.includes(w)); }),
  })), [q, dev]);
  const n = shown.reduce((a, s) => a + s.runs.length, 0);
  const filtered = words.length > 0 || dev >= 0;
  const move = { duration: still ? 0 : .32, ease: [.2, .7, .2, 1] as const };

  return (
    <div className="wrap rn-page">
      <header className="rn-head">
        <h1>Every recorded QNX run</h1>
        <p className="lede">Every run recorded on QNX 8.0 in QEMU with its frames, grouped by device. Most open in a page that replays the frames the
          dashboard on QNX served (with gaps where the host stalled); a few that no page replays link their frames as JSON. Each has its log. No QNX target
          needed. <b>{TOTAL} recordings</b> in <code>docs/qnx-runs/</code>.</p>
      </header>

      <div className="rn-ctl">
        <div className="rn-devs" role="group" aria-label="Device">
          <button type="button" className={dev < 0 ? 'rn-dev rn-on' : 'rn-dev'} aria-pressed={dev < 0} onClick={() => setDev(-1)}>
            All <span>{TOTAL}</span>{dev < 0 && <motion.i className="rn-ul" layoutId="rn-ul" transition={move} />}
          </button>
          {GROUPS.map((g, i) => (
            <button key={g.h} type="button" className={dev === i ? 'rn-dev rn-on' : 'rn-dev'} aria-pressed={dev === i} onClick={() => setDev(i)}>
              {g.h} <span>{g.runs.length}</span>{dev === i && <motion.i className="rn-ul" layoutId="rn-ul" transition={move} />}
            </button>
          ))}
        </div>
        <label className="rn-find">
          <span>Find a run</span>
          <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="rogue, apnea, hog, 1500 s" spellCheck={false} />
        </label>
        <p className="rn-n" aria-live="polite">{filtered ? `${n} of ${TOTAL} recordings shown` : `${TOTAL} recordings`}</p>
      </div>

      <LayoutGroup>
        <AnimatePresence initial={false} mode="popLayout">
          {shown.filter(s => s.runs.length).map(({ g, runs }) => (
            <motion.section key={g.h} className="rn-grp" layout="position" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={move}>
              <h2>{g.h}<span>{runs.length === g.runs.length ? `${g.runs.length} runs` : `${runs.length} of ${g.runs.length} runs`}</span></h2>
              <p className="rn-gp">{g.p}</p>
              <ul className="rn-rows">
                <AnimatePresence initial={false} mode="popLayout">
                  {runs.map(([r, d, v, log]) => {
                    const views = [...v].sort((a, b) => +(b[2] === 'm') - +(a[2] === 'm'));
                    const hasFrames = v.some((x: Viewer) => x[2] === 'q');
                    return (
                      <motion.li key={r} className="rn-row" layout="position" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={move}>
                        <Go old={v[0][1]} className="rn-name">{r}</Go>
                        <p className="rn-desc">{d}</p>
                        <div className="rn-open">
                          {views.filter(x => x[2] !== 'q').map(([l, h, c]) => <Go key={l} old={h} className={c === 'm' ? 'btn rn-btn' : 'btn ghost rn-btn'}>{l}</Go>)}
                          <span className="rn-files">
                            <a href={runLog(log || r)}>{log || r}.txt</a>
                            <a href={RUNS + r + '.json'} title={hasFrames ? 'No page replays this run: its frames' : 'The frames this run saved'}>{r}.json</a>
                          </span>
                        </div>
                      </motion.li>
                    );
                  })}
                </AnimatePresence>
              </ul>
            </motion.section>
          ))}
        </AnimatePresence>
      </LayoutGroup>
      {n === 0 && <p className="rn-none">No recording matches. Every run is listed when the filter is empty.</p>}

      <p className="rn-foot">The logs that have no frames (kernel and OS evidence, PLMS, QTD, the kernel traces) are listed with
        every run's image and schedule in the <a href={RUNS + 'README.md'}>run index</a>. To run this page locally, serve the repository root
        (e.g. <code>python3 -m http.server</code>) and open <code>web/app/index.html</code>, or run <code>npm run dev</code> in <code>site/</code>;
        add <code>&amp;x=60</code> to a bedside monitor or dashboard link to play faster.</p>
    </div>
  );
}
