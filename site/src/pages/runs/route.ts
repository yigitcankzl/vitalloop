// Old page URLs (web/<page>.html?query#hash, as written in web/replay.html and in docs/media/fault-wall.json) -> the React routes.
// Query parameters are kept; a tab hash becomes ?tab=; a ?replay= recording path is re-based on the repository as this app sees it.
import { REPO, RUNS } from '../../lib/rec';

const ROUTE: Record<string, string> = { home: '/', attack: '/attack', devices: '/therapies', or: '/arm', theatre: '/or', monitor: '/bedside',
  twin: '/twin', sched: '/trace', faults: '/faults', replay: '/runs', station: '/station', index: '/dashboard' };

export type Target = { to?: string; href?: string };

export function target(old: string): Target {
  const m = /^(?:\.\.\/)?(?:web\/)?([a-z]+)\.html(?:\?([^#]*))?(?:#(.*))?$/.exec(old);
  if (!m || !ROUTE[m[1]]) return { href: REPO + old.replace(/^(\.\.\/)+/, '') };   // a repository file (docs/…)
  const q = new URLSearchParams(m[2] || '');
  const rp = q.get('replay');
  if (rp && /\.json$/.test(rp)) q.set('replay', RUNS + rp.split('/').pop());
  if (m[3]) q.set(m[1] === 'devices' ? 'panel' : 'tab', m[3]);
  const s = q.toString().replace(/%2F/g, '/');
  return { to: ROUTE[m[1]] + (s ? '?' + s : '') };
}
