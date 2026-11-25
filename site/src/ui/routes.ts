// The site map: one lazy chunk per view, the five pages (a page's views are its tabs, a segmented row under the bar), the old
// routes that moved, and the document title of every route.
import { createElement, lazy, useState, type ComponentType } from 'react';

type Loader = () => Promise<{ default: ComponentType<any> }>;
const LOAD: Record<string, Loader> = {
  '/': () => import('../pages/Home'), '/qnx': () => import('../pages/Qnx'),
  '/attack': () => import('../pages/Attack'), '/attack/beds': () => import('../pages/Station'),
  '/product': () => import('../pages/Therapies'), '/product/or': () => import('../pages/OperatingRoom'),
  '/product/arm': () => import('../pages/Arm'), '/product/bedside': () => import('../pages/Bedside'),
  '/verify': () => import('../pages/Faults'), '/verify/runs': () => import('../pages/Runs'),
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

export type Group = { label: string; nav: string; short: string; pages: [path: string, label: string][] };   // nav: the bar's label; short: on a phone
export const GROUPS: Group[] = [
  { label: 'Overview', nav: 'Overview', short: 'Home', pages: [['/', 'Overview']] },
  { label: 'How QNX makes it safe', nav: 'How QNX helps', short: 'QNX', pages: [['/qnx', 'How QNX makes it safe']] },
  { label: 'Attacks', nav: 'Attacks', short: 'Attacks', pages: [['/attack', 'Nine attacks'], ['/attack/beds', 'Two beds']] },
  { label: 'The product', nav: 'Product', short: 'Product', pages: [['/product', 'Six therapies'], ['/product/or', 'Operating room'], ['/product/arm', 'Surgical arm'], ['/product/bedside', 'Bedside monitor']] },
  { label: 'Verify', nav: 'Verify', short: 'Verify', pages: [['/verify', 'Fault wall'], ['/verify/runs', 'All runs']] },
];
/** the twelve-page site's routes and the cut engineering view (README, docs and media link to them): each opens its new place, its query kept */
export const MOVED: Record<string, string> = {
  '/twin': '/qnx?part=twin', '/trace': '/qnx?to=trace', '/station': '/attack/beds', '/therapies': '/product', '/or': '/product/or',
  '/arm': '/product/arm', '/bedside': '/product/bedside', '/faults': '/verify', '/runs': '/verify/runs', '/dashboard': '/product/bedside',
  '/verify/engineering': '/product/bedside',   // the engineering dashboard was cut: the bedside monitor replays the same recordings
};
export const groupOf = (pathname: string) => GROUPS.find(g => g.pages.some(([p]) => p === pathname));

export const HOME_TITLE = 'VitalLoop: untrusted AI at the bedside, made safe by QNX 8.0';
const TITLES: Record<string, string> = {
  '/qnx': 'How QNX makes it safe', '/attack': 'Nine attacks', '/attack/beds': 'Two beds', '/product': 'Six therapies', '/product/or': 'Operating room',
  '/product/arm': 'Surgical arm', '/product/bedside': 'Bedside monitor', '/verify': 'Fault wall', '/verify/runs': 'All runs',
};
export const titleOf = (pathname: string) => pathname === '/' ? HOME_TITLE : `${TITLES[pathname] || 'Page not found'} | VitalLoop`;
/** full-viewport device displays: no footer under them */
export const FULL = ['/product/or'];
