import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { motion, useReducedMotion } from 'motion/react';
import { Suspense, useEffect, useLayoutEffect } from 'react';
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
  const { pathname, search } = useLocation();
  const still = useReducedMotion();
  const group = groupOf(pathname), sub = group && group.pages.length > 1 ? group : null;
  const q = new URLSearchParams(search), bare = q.get('solo') === '1' || q.get('embed') === '1';
  const slide = { duration: still ? 0 : .28, ease: [.2, .7, .2, 1] as [number, number, number, number] };
  const pre = (to: string) => ({ onPointerEnter: () => warm(to), onFocus: () => warm(to) });

  useLayoutEffect(() => { document.documentElement.style.setProperty('--sub', sub ? SUB : '0px'); }, [sub]);
  useEffect(() => { window.scrollTo(0, 0); document.title = titleOf(pathname); }, [pathname]);
  useEffect(() => { warmAll(); }, []);
  // on a phone the sub-tab row scrolls: bring the active tab into view
  useEffect(() => { document.querySelector('.subbar a.on')?.scrollIntoView({ inline: 'center', block: 'nearest' }); }, [pathname]);
  return (
    <>
      <a className="skip" href="#main" onClick={e => { e.preventDefault(); document.getElementById('main')?.focus(); }}>Skip to content</a>
      <header className="bar">
        <NavLink className="logo" to="/" aria-label="VitalLoop home"><Logo /><span>VitalLoop</span></NavLink>
        <nav aria-label="Sections">
          {GROUPS.map(g => {
            const to = g.pages[0][0], on = g === group;
            return (
              <NavLink key={to} to={to} className={on ? 'on' : ''} aria-current={on ? (pathname === to ? 'page' : 'true') : undefined} {...pre(to)}>
                {g.label}{on && <motion.span className="ul" layoutId="nav-ul" transition={slide} />}
              </NavLink>
            );
          })}
        </nav>
        <span className="bar-r">
          <a href={REPO + 'README.md'} target="_blank" rel="noopener">Docs</a>
          <span className="nmd">Not a medical device</span>
        </span>
      </header>
      {sub && (
        <div className="subbar">
          <nav className="tabs" aria-label={sub.label}>
            {sub.pages.map(([to, label]) => (
              <NavLink key={to} to={to} end className={({ isActive }) => (isActive ? 'on' : '')} {...pre(to)}>
                {({ isActive }) => <>{label}{isActive && <motion.span className="ul" layoutId="sub-ul" transition={slide} />}</>}
              </NavLink>
            ))}
          </nav>
        </div>
      )}
      {/* a keyed CSS fade: an exit animation around lazy routes could leave the next page at opacity 0 */}
      <main key={pathname} id="main" tabIndex={-1} className="page-in"><Suspense fallback={null}><Outlet /></Suspense></main>
      {!bare && !FULL.includes(pathname) && <Footer />}
    </>
  );
}
