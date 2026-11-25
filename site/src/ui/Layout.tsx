import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { motion, useReducedMotion } from 'motion/react';
import { Suspense, useEffect, useLayoutEffect, useRef } from 'react';
import { REPO } from '../lib/rec';
import { FULL, GROUPS, groupOf, titleOf, warm, warmAll } from './routes';
import Footer from './Footer';

const Logo = () => (
  <svg viewBox="0 0 32 32" aria-hidden="true"><rect x="1" y="1" width="30" height="30" rx="8" fill="#14202b" />
    <path d="M16 6.5a9.5 9.5 0 1 1-8.6 5.4" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" opacity=".55" />
    <path d="M5 17h5l2-5 3 10 2.5-7 1.5 2H27" fill="none" stroke="#3ddc84" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" /></svg>
);
const SUB = '36px';   // the sub-tab row; pages read it as var(--sub)

export default function Layout() {
  const loc = useLocation(), search = loc.search;
  const pathname = loc.pathname.toLowerCase().replace(/(.)\/$/, '$1');   // the router matches /Attack and /runs/ too
  const still = useReducedMotion();
  const group = groupOf(pathname), sub = group && group.pages.length > 1 ? group : null;
  const q = new URLSearchParams(search), bare = q.get('solo') === '1' || q.get('embed') === '1';
  const slide = { duration: still ? 0 : .28, ease: [.2, .7, .2, 1] as [number, number, number, number] };
  const pre = (to: string) => ({ onPointerEnter: () => warm(to), onFocus: () => warm(to) });

  // The row stays mounted and its height (--sub, a registered length) eases over .2s, so the page under it slides instead of jumping 36px.
  // While it closes it still shows the group that was open. The first paint does not animate.
  const last = useRef(sub); if (sub) last.current = sub;
  const row = sub || last.current;
  useLayoutEffect(() => { document.documentElement.style.setProperty('--sub', sub && !bare ? SUB : '0px'); }, [sub, bare]);
  useEffect(() => { const id = requestAnimationFrame(() => document.documentElement.classList.add('sub-ease')); return () => cancelAnimationFrame(id); }, []);
  useEffect(() => { window.scrollTo({ top: 0, behavior: 'instant' }); document.title = titleOf(pathname); }, [pathname]);
  useEffect(() => { warmAll(); }, []);
  // on a phone both rows scroll sideways: bring the active link into view (horizontally only: scrollIntoView would cancel
  // the scroll to the top), and while a row has more to its right, its edge fades (data-more) as the hint that it scrolls
  useEffect(() => {
    const rows = [...document.querySelectorAll<HTMLElement>('.bar nav, .subbar .tabs')];
    for (const row of rows) { const on = row.querySelector<HTMLElement>('a.on');
      if (on) row.scrollLeft += on.getBoundingClientRect().left - row.getBoundingClientRect().left - (row.clientWidth - on.offsetWidth) / 2; }
    const mark = () => rows.forEach(r => {   // 'l', 'r' or 'lr': the sides with more of the row beyond them
      const more = (r.scrollLeft > 2 ? 'l' : '') + (r.scrollLeft + r.clientWidth < r.scrollWidth - 2 ? 'r' : '');
      if (more) r.dataset.more = more; else delete r.dataset.more; });
    mark();
    const ro = new ResizeObserver(mark); rows.forEach(r => { ro.observe(r); r.addEventListener('scroll', mark, { passive: true }); });
    return () => { ro.disconnect(); rows.forEach(r => r.removeEventListener('scroll', mark)); };
  }, [pathname, sub]);
  return (
    <>
      <a className="skip" href="#main" onClick={e => { e.preventDefault(); document.getElementById('main')?.focus(); }}>Skip to content</a>
      {!bare && <>
      <header className="bar">
        <NavLink className="logo" to="/" aria-label="VitalLoop home"><Logo /><span>VitalLoop</span></NavLink>
        <nav aria-label="Sections">
          {GROUPS.map(g => {
            const to = g.pages[0][0], on = g === group;
            return (
              <NavLink key={to} to={to} className={on ? 'on' : ''} aria-current={on ? (pathname === to ? 'page' : 'true') : undefined} {...pre(to)}>
                <span className="nl">{g.label}</span><span className="ns">{g.short}</span>{on && <motion.span className="ul" layoutId="nav-ul" transition={slide} />}
              </NavLink>
            );
          })}
        </nav>
        <span className="bar-r">
          <a href={REPO + 'README.md'} target="_blank" rel="noopener">Docs</a>
          {FULL.includes(pathname) && <span className="nmd">Not a medical device</span>}
        </span>
      </header>
      <div className="subbar" inert={!sub} aria-hidden={!sub || undefined}>
        {row && (
          <nav key={row.label} className="tabs" aria-label={`${row.label} pages`}>
            {row.pages.map(([to, label]) => (
              <NavLink key={to} to={to} end className={({ isActive }) => (isActive ? 'on' : '')} {...pre(to)}>
                {({ isActive }) => <>{label}{isActive && <motion.span className="ul" layoutId={`sub-ul-${row.label}`} transition={slide} />}</>}
              </NavLink>
            ))}
          </nav>
        )}
      </div>
      </>}
      {/* a keyed CSS fade: an exit animation around lazy routes could leave the next page at opacity 0 */}
      <main key={pathname} id="main" tabIndex={-1} className="page-in"><Suspense fallback={null}><Outlet /></Suspense></main>
      {/* the two pages without a footer say it in the top bar; where the bar has no room for it (a phone), under the page */}
      {!bare && FULL.includes(pathname) && <p className="nmd-foot">Not a medical device. <a href={REPO + 'README.md'} target="_blank" rel="noopener">Docs</a></p>}
      {!bare && !FULL.includes(pathname) && <Footer />}
    </>
  );
}
