// The site map: one lazy chunk per page, the five navigation groups, and the document title of every route.
import { createElement, lazy, useState, type ComponentType } from 'react';

type Loader = () => Promise<{ default: ComponentType<any> }>;
const LOAD: Record<string, Loader> = {
  '/': () => import('../pages/Home'), '/attack': () => import('../pages/Attack'), '/twin': () => import('../pages/Twin'),
  '/station': () => import('../pages/Station'), '/therapies': () => import('../pages/Therapies'), '/or': () => import('../pages/OperatingRoom'),
  '/arm': () => import('../pages/Arm'), '/bedside': () => import('../pages/Bedside'), '/dashboard': () => import('../pages/Dashboard'),
  '/trace': () => import('../pages/Trace'), '/faults': () => import('../pages/Faults'), '/runs': () => import('../pages/Runs'),
};
// A warmed page is kept here as a plain component. A lazy() wrapper that has never rendered suspends on its first render even
// when its chunk is already in memory, and Suspense then commits the empty fallback for a few hundred milliseconds.
const READY = new Map<string, ComponentType<any>>();
const get = (path: string) => LOAD[path]().then(m => { READY.set(path, m.default); return m; });
// a page that fails to compile does not take the others down
const LAZY: Record<string, ComponentType<any>> = Object.fromEntries(Object.keys(LOAD).map(path => [path, lazy(() => get(path))]));
export const PATHS = Object.keys(LOAD);
/** the element of a route: the warmed component at once, the lazy one (under Layout's Suspense) only when the chunk is not here yet */
export function RoutePage({ path }: { path: string }) {
  const [Page] = useState<ComponentType<any>>(() => READY.get(path) || LAZY[path]);   // decided once per mount: a later warm() must not remount the page
  return createElement(Page);
}

/** fetch a page's chunk before it is asked for (hover or focus of its link, and all of them once the first page is idle) */
export const warm = (path: string) => { if (LOAD[path] && !READY.has(path)) get(path).catch(() => {}); };
export function warmAll() {
  const run = () => PATHS.forEach(warm);
  const ric = (window as any).requestIdleCallback as undefined | ((f: () => void, o?: { timeout: number }) => number);
  if (ric) ric(run, { timeout: 4000 }); else setTimeout(run, 1200);
}

export type Group = { label: string; pages: [path: string, label: string][] };
export const GROUPS: Group[] = [
  { label: 'Overview', pages: [['/', 'Overview']] },
  { label: 'Attacks', pages: [['/attack', 'Nine attacks'], ['/twin', 'Priority plan on and off'], ['/station', 'Two beds']] },
  { label: 'Therapies', pages: [['/therapies', 'All six'], ['/or', 'Operating room'], ['/arm', 'Surgical arm'], ['/bedside', 'Bedside monitor'], ['/dashboard', 'Engineering view']] },
  { label: 'Kernel', pages: [['/trace', 'Scheduler trace']] },
  { label: 'Evidence', pages: [['/faults', 'Fault wall'], ['/runs', 'All runs']] },
];
export const groupOf = (pathname: string) => GROUPS.find(g => g.pages.some(([p]) => p === pathname));

export const HOME_TITLE = 'VitalLoop: untrusted AI at the bedside, made safe by QNX 8.0';
const TITLES: Record<string, string> = {
  '/attack': 'Nine attacks', '/twin': 'Priority plan on and off', '/station': 'Two beds', '/therapies': 'Six therapies', '/or': 'Operating room',
  '/arm': 'Surgical arm', '/bedside': 'Bedside monitor', '/dashboard': 'Engineering view', '/trace': 'Kernel trace', '/faults': 'Fault wall', '/runs': 'All runs',
};
export const titleOf = (pathname: string) => pathname === '/' ? HOME_TITLE : `${TITLES[pathname] || 'Page not found'} | VitalLoop`;
/** full-viewport device displays: no footer under them */
export const FULL = ['/or', '/dashboard'];
