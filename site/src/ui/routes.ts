// The site map: one lazy chunk per page, the five navigation groups, and the document title of every route.
import { lazy, type ComponentType, type LazyExoticComponent } from 'react';

type Loader = () => Promise<{ default: ComponentType<any> }>;
const LOAD: Record<string, Loader> = {
  '/': () => import('../pages/Home'), '/attack': () => import('../pages/Attack'), '/twin': () => import('../pages/Twin'),
  '/station': () => import('../pages/Station'), '/therapies': () => import('../pages/Therapies'), '/or': () => import('../pages/OperatingRoom'),
  '/arm': () => import('../pages/Arm'), '/bedside': () => import('../pages/Bedside'), '/dashboard': () => import('../pages/Dashboard'),
  '/trace': () => import('../pages/Trace'), '/faults': () => import('../pages/Faults'), '/runs': () => import('../pages/Runs'),
};
// a page that fails to compile does not take the others down
export const PAGES: [string, LazyExoticComponent<ComponentType<any>>][] = Object.entries(LOAD).map(([path, load]) => [path, lazy(load)]);

/** fetch a page's chunk before it is asked for (hover or focus of its link, and all of them once the first page is idle) */
export const warm = (path: string) => { LOAD[path]?.().catch(() => {}); };
export function warmAll() {
  const run = () => Object.keys(LOAD).forEach(warm);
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
