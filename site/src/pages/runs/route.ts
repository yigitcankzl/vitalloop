// Old page URLs (web/<page>.html?query#hash, as written in web/replay.html and in docs/media/fault-wall.json) -> the React routes.
// Query parameters are kept; a tab hash becomes ?tab=; a ?replay= recording path is re-based on the repository as this app sees it.
import { REPO, RUNS } from '../../lib/rec';

const ROUTE: Record<string, string> = { home: '/', attack: '/attack', devices: '/product', or: '/product/arm', theatre: '/product/or', monitor: '/product/bedside',
  twin: '/qnx', sched: '/qnx', faults: '/verify', replay: '/verify/runs', station: '/attack/beds', index: '/product/bedside' };   // index: the cut engineering dashboard

export type Target = { to?: string; href?: string };

export function target(old: string): Target {
  const m = /^(?:\.\.\/)?(?:web\/)?([a-z]+)\.html(?:\?([^#]*))?(?:#(.*))?$/.exec(old);
  if (!m || !ROUTE[m[1]]) return { href: REPO + old.replace(/^(\.\.\/)+/, '') };   // a repository file (docs/…)
  const q = new URLSearchParams(m[2] || '');
  const rp = q.get('replay');
  if (rp && /\.json$/.test(rp)) {
    if (m[1] === 'index') { q.set('run', rp.split('/').pop()!.replace(/\.json$/, '')); q.delete('replay'); }   // its runs open in the bedside monitor
    else q.set('replay', RUNS + rp.split('/').pop());
  }
  if (m[3]) q.set(m[1] === 'devices' ? 'panel' : 'tab', m[3]);
  const s = q.toString().replace(/%2F/g, '/');
  return { to: ROUTE[m[1]] + (s ? '?' + s : '') };
}

/** For a row of filter buttons (its onKeyDown): the arrow keys move the focus along it, Home and End to its first and last button. */
export function rowKeys(e: { key: string; currentTarget: HTMLElement; preventDefault: () => void }) {
  const bs = [...e.currentTarget.querySelectorAll('button')], i = bs.indexOf(document.activeElement as HTMLButtonElement), n = bs.length;
  const to = e.key === 'ArrowRight' ? (i + 1) % n : e.key === 'ArrowLeft' ? (i - 1 + n) % n : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : -1;
  if (i < 0 || to < 0) return;
  e.preventDefault(); bs[to].focus(); bs[to].scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
