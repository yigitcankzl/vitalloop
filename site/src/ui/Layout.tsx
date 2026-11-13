import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Suspense, useEffect } from 'react';

export const NAV: [string, string][] = [['/', 'Overview'], ['/attack', 'Try to break it'], ['/therapies', 'Six therapies'], ['/arm', 'Surgical arm'],
  ['/or', 'Operating room'], ['/bedside', 'Bedside'], ['/twin', 'Two targets'], ['/trace', 'Kernel trace'], ['/faults', 'Fault wall'], ['/runs', 'Runs']];

const Logo = () => (
  <svg viewBox="0 0 32 32" aria-hidden="true"><rect x="1" y="1" width="30" height="30" rx="8" fill="#14202b" />
    <path d="M16 6.5a9.5 9.5 0 1 1-8.6 5.4" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" opacity=".55" />
    <path d="M5 17h5l2-5 3 10 2.5-7 1.5 2H27" fill="none" stroke="#3ddc84" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" /></svg>
);

export default function Layout() {
  const { pathname } = useLocation();
  const still = useReducedMotion();
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);
  return (
    <>
      <header className="bar">
        <NavLink className="logo" to="/" aria-label="VitalLoop home"><Logo />VitalLoop</NavLink>
        <nav aria-label="Pages">
          {NAV.map(([to, label]) => (
            <NavLink key={to} to={to} end={to === '/'} className={({ isActive }) => (isActive ? 'on' : '')}>
              {({ isActive }) => <>{label}{isActive && <motion.span className="ul" layoutId="nav-ul" transition={{ duration: still ? 0 : .28, ease: [.2, .7, .2, 1] }} />}</>}
            </NavLink>
          ))}
        </nav>
        <span className="nmd">Not a medical device</span>
      </header>
      <AnimatePresence mode="wait" initial={false}>
        <motion.main key={pathname} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: still ? 0 : .16 }}>
          <Suspense fallback={null}><Outlet /></Suspense>
        </motion.main>
      </AnimatePresence>
    </>
  );
}
