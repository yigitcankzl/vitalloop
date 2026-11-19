// Every recorded QNX run, by device, with the page that replays it, its log and its frames. Port of web/replay.html.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from 'motion/react';
import { RUNS, runLog } from '../lib/rec';
import { GROUPS } from './runs/data';
import { rowKeys, target } from './runs/route';
import './runs/runs.css';

const TOTAL = GROUPS.reduce((a, g) => a + g.runs.length, 0);
const SLUGS = GROUPS.map(g => g.h.toLowerCase().replace(/[^a-z0-9]+/g, '-'));

// a viewer of the old page: a route in this app, or a repository file
function Go({ old, className, title, children }: { old: string; className?: string; title?: string; children: React.ReactNode }) {
  const t = target(old);
  return t.to ? <Link className={className} title={title} to={t.to}>{children}</Link> : <a className={className} title={title} href={t.href}>{children}</a>;
}

export default function Runs() {
  const still = useReducedMotion();
  // the filter lives in the address (?device=, ?q=; replaced, not pushed), so Back from a run returns to the filtered list
  const [sp, setSp] = useSearchParams();
  const q = sp.get('q') || '', dev = SLUGS.indexOf(sp.get('device') || '');   // -1: every device
  const put = (k: string, v: string) => setSp(p => { const n = new URLSearchParams(p); if (v) n.set(k, v); else n.delete(k); return n; }, { replace: true, preventScrollReset: true });
  const setQ = (v: string) => put('q', v), setDev = (i: number) => put('device', i < 0 ? '' : SLUGS[i]);
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = useMemo(() => GROUPS.map((g, i) => ({ g, i,
    runs: dev >= 0 && dev !== i ? [] : g.runs.filter(([r, d, v]) => { const hay = (r + ' ' + d + ' ' + v.map(x => x[0]).join(' ')).toLowerCase(); return words.every(w => hay.includes(w)); }),
  })), [q, dev]);
  const n = shown.reduce((a, s) => a + s.runs.length, 0);
  const filtered = words.length > 0 || dev >= 0;
  // filter motion: what leaves fades in .12 s, what arrives fades in after it, rows that stay slide to their new place
  const spring = still ? { duration: 0 } : { type: 'spring' as const, stiffness: 520, damping: 34 };
  const fade = { initial: { opacity: 0 }, animate: { opacity: 1, transition: { duration: still ? 0 : .18, delay: still ? 0 : .1 } }, exit: { opacity: 0, transition: { duration: still ? 0 : .12 } } };
  // the device tabs scroll sideways when they do not fit: their right edge fades while there is more to the right
  const devs = useRef<HTMLDivElement>(null), [more, setMore] = useState(false);
  useEffect(() => {
    const el = devs.current!, fit = () => setMore(el.scrollWidth - el.clientWidth - el.scrollLeft > 4);
    fit(); const ro = new ResizeObserver(fit); ro.observe(el); el.addEventListener('scroll', fit, { passive: true });
    return () => { ro.disconnect(); el.removeEventListener('scroll', fit); };
  }, []);
  const slide = { layout: { duration: still ? 0 : .32, ease: [.2, .7, .2, 1] as const } };

  return (
    <div className="wrap rn-page">
      <header className="ph">
        <div className="rn-top">
          <h1>Every recorded QNX run</h1>
          <label className="rn-find">
            <span>Find a run</span>
            <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="rogue, apnea, hog, 1500 s" spellCheck={false} />
          </label>
        </div>
        <p className="lede">{TOTAL} runs recorded on QNX 8.0 in QEMU. Each has its log and its frames; most replay in the browser.</p>
      </header>

      <div className="rn-ctl">
        <div className={'tabs rn-devs' + (more ? ' rn-more' : '')} ref={devs} role="group" aria-label="Device" onKeyDown={rowKeys}>
          <button type="button" className={dev < 0 ? 'on' : ''} aria-pressed={dev < 0} onClick={() => setDev(-1)}>
            All <span>{TOTAL}</span>{dev < 0 && <motion.i className="rn-ul" layoutId="rn-ul" transition={spring} />}
          </button>
          {GROUPS.map((g, i) => (
            <button key={g.h} type="button" className={dev === i ? 'on' : ''} aria-pressed={dev === i} onClick={() => setDev(i)}>
              {g.h} <span>{g.runs.length}</span>{dev === i && <motion.i className="rn-ul" layoutId="rn-ul" transition={spring} />}
            </button>
          ))}
        </div>
      </div>
      <p className="cap rn-n" aria-live="polite">{filtered ? `${n} of ${TOTAL} recordings shown. ` : ''}A run's name opens its replay of the frames the dashboard
        on QNX served (gaps where the host stalled); a run no page replays opens its frames as JSON. No QNX target is needed.</p>

      {/* a group is keyed by its heading alone: a filter that keeps it leaves it in place (it slides up if groups above it went); only groups that leave or arrive fade */}
      <LayoutGroup>
        <AnimatePresence initial={false} mode="popLayout">
          {shown.filter(s => s.runs.length).map(({ g, runs }) => (
            <motion.section key={g.h} className="rn-grp" layout="position" {...fade} transition={slide}>
              <h2>{g.h}<span>{runs.length === g.runs.length ? `${g.runs.length} runs` : `${runs.length} of ${g.runs.length} runs`}</span></h2>
              <p className="rn-gp">{g.p}</p>
              <ul className="rn-rows">
                <AnimatePresence initial={false} mode="popLayout">
                  {runs.map(([r, d, v, log]) => {
                    const views = [...v].sort((a, b) => +(b[2] === 'm') - +(a[2] === 'm'));   // the main replay first
                    const [main, ...rest] = views, json = main[2] === 'q';
                    return (
                      <motion.li key={r} className="rn-row" layout="position" {...fade} transition={slide}>
                        <Go old={main[1]} className="rn-name" title={json ? 'No page replays this run: its frames (JSON)' : `Open in: ${main[0]}`}>{r}</Go>
                        <p className="rn-desc">{d}</p>
                        <div className="rn-open">
                          {rest.filter(x => x[2] !== 'q').map(([l, h]) => <Go key={l} old={h}>{l}</Go>)}
                          <a href={runLog(log || r)} title={(log || r) + '.txt'}>Log</a>
                          <a href={RUNS + r + '.json'} title={r + '.json'}>Frames (JSON)</a>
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

      <p className="rn-foot">Logs without frames (kernel and OS evidence, PLMS, QTD, the kernel traces) are in
        the <a href={RUNS + 'README.md'}>run index</a>, with every run's image and schedule.</p>
      <details className="rn-dev"><summary>For developers</summary>
        <p className="rn-foot">Recordings are in <code>docs/qnx-runs/</code>. To run this page locally, serve the repository root (e.g. <code>python3 -m http.server</code>)
          and open <code>web/app/index.html</code>, or run <code>npm run dev</code> in <code>site/</code>; add <code>&amp;x=60</code> to a bedside monitor
          or dashboard link to play faster.</p></details>
    </div>
  );
}
