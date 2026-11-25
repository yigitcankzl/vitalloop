import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { Suspense, useEffect, useLayoutEffect, useState } from 'react';
import { GITHUB, REPO } from '../lib/rec';
import { FULL, GROUPS, groupOf, titleOf, warm, warmAll } from './routes';
import Footer from './Footer';

export const Logo = () => (
  <svg viewBox="0 0 32 32" aria-hidden="true"><rect x="1" y="1" width="30" height="30" rx="9" fill="#0e1a1b" />
    <path d="M5 17h5l2-5 3 10 2.5-7 1.5 2H27" fill="none" stroke="#14b8a6" strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round" /></svg>
);
const SUB = '68px';   // the sub-page row (16 px above a 46 px .seg, and air under it); pages read it as var(--sub)
const NAV = GROUPS.filter(g => g.pages[0][0] !== '/');

export default function Layout() {
  const loc = useLocation(), search = loc.search;
  const pathname = loc.pathname.toLowerCase().replace(/(.)\/$/, '$1');   // the router matches /Attack and /runs/ too
  const group = groupOf(pathname), sub = group && group.pages.length > 1 ? group : null;
  const q = new URLSearchParams(search), bare = q.get('solo') === '1' || q.get('embed') === '1';
  const pre = (to: string) => ({ onPointerEnter: () => warm(to), onFocus: () => warm(to) });
  const [scrolled, setScrolled] = useState(false);

  useLayoutEffect(() => { document.documentElement.style.setProperty('--sub', sub && !bare ? SUB : '0px'); }, [sub, bare]);
  useLayoutEffect(() => { if (bare) document.documentElement.style.setProperty('--bar', '0px'); else document.documentElement.style.removeProperty('--bar'); }, [bare]);
  useEffect(() => { window.scrollTo({ top: 0, behavior: 'instant' }); document.title = titleOf(pathname); }, [pathname]);
  useEffect(() => { warmAll(); }, []);
  // on a phone the page row scrolls sideways: bring the current page into view (horizontally only, so the scroll to the top stays)
  useEffect(() => {
    const row = document.querySelector<HTMLElement>('.subnav .seg'), on = row?.querySelector<HTMLElement>('.on');
    if (row && on) row.scrollLeft += on.getBoundingClientRect().left - row.getBoundingClientRect().left - (row.clientWidth - on.offsetWidth) / 2;
  }, [pathname]);
  useEffect(() => { const f = () => setScrolled(scrollY > 8); f(); addEventListener('scroll', f, { passive: true }); return () => removeEventListener('scroll', f); }, []);
  return (
    <>
      <a className="skip" href="#main" onClick={e => { e.preventDefault(); document.getElementById('main')?.focus(); }}>Skip to content</a>
      {!bare && <>
      <header className={'bar' + (scrolled || pathname !== '/' ? ' scrolled' : '')}>
        <div className="wrap">
          <NavLink className="brand" to="/" aria-label="VitalLoop home" {...pre('/')}><Logo />VitalLoop</NavLink>
          <nav className="links" aria-label="Pages">
            {NAV.map(g => {
              const to = g.pages[0][0], on = g === group;
              return <NavLink key={to} to={to} className={on ? 'on' : ''} aria-current={on ? (pathname === to ? 'page' : 'true') : undefined} {...pre(to)}>
                <span className="nl">{g.nav}</span><span className="ns">{g.short}</span></NavLink>;
            })}
          </nav>
          <a className="pill fill sm" href={GITHUB}>View the code</a>
        </div>
      </header>
      {sub && <nav className="subnav" aria-label={`${sub.label} pages`}>
        <div className="seg">{sub.pages.map(([to, label]) => (
          <NavLink key={to} to={to} end className={({ isActive }) => (isActive ? 'on' : '')} {...pre(to)}>{label}</NavLink>
        ))}</div>
      </nav>}
      </>}
      {/* a keyed CSS fade: an exit animation around lazy routes could leave the next page at opacity 0 */}
      <main key={pathname} id="main" tabIndex={-1} className={"page-in" + (bare || FULL.includes(pathname) ? " flush" : "")}><Suspense fallback={null}><Outlet /></Suspense></main>
      {!bare && FULL.includes(pathname) && <p className="nmd-foot">Not a medical device. <a href={REPO + 'README.md'} target="_blank" rel="noopener">Docs</a></p>}
      {!bare && !FULL.includes(pathname) && <Footer />}
    </>
  );
}
