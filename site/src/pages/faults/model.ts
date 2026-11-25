// The fault wall's data (docs/media/fault-wall.json, written by scripts/fault-wall.py) and the old page's arithmetic, ported from web/faults.html.
export type Note = { text: string; fixedIn?: string[]; link?: string };
export type Row = { fault: string; run: string; reaction: string; measured: { cycles: number | null; wall_s: number | null }; budget: string; verdict: string;
  inCharge: string | null; injectedAt: number | null; therapy: string; class: string; links: { log?: string; dashboard?: string; monitor?: string; sideBySide?: string }; note?: Note };
export type Wall = { source: string; fda: { title: string; url: string; asOf: string }; classes: { id: string; title: string; source: string; gap: string | null }[];
  rows: Row[]; faultGaps: Record<string, string>; untimed: { fault: string; runs: string[] }[];
  excluded: { run: string; rows: number; over: number; fail: number; faults: string[]; series: { title: string; rows: number; verdicts: Record<string, number>; overWall_s?: [number, number] }[] }[];
  lost: { run: string; note: string }[]; runsRead: string[] };

export const mmss = (s: number | null) => s == null ? '-' : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
export const RANK: Record<string, number> = { fail: 4, over: 3, ok: 2, unbudgeted: 1 };  // a fault's verdict: its worst judged row
export const WORD: Record<string, string> = { ok: 'within budget', over: 'over budget', fail: 'failed', unbudgeted: 'no budget', skipped: 'not exercised', comparison: 'protection off' };
export const label = (f: string) => f.startsWith('model=') ? `model ${f.slice(6)}` : f;
export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
export const noDot = (s: string) => s.replace(/\.$/, '');

// "<= 4 cycles ok" -> { v: 4, unit: 'cycles' };  "<= 2.0 s ok" -> { v: 2, unit: 's' }
export function budgetOf(b: string) { const m = /^<= ([\d.]+) (cycles|s)\b/.exec(b); return m ? { v: +m[1], unit: m[2] } : null; }

// why a run's target stopped answering, from its own rows' note, else from the run name (open-*: the image without the policy)
export function lostWhy(run: string, d: Wall) {
  const n = d.rows.find(r => r.run === run && r.note)?.note;
  if (n) return n.text.split(':')[0];
  return run.startsWith('open-') ? 'image without the security policy' : '';
}
export const lampOf = (rs: Row[]) => rs.reduce((a, r) => (RANK[r.verdict] || 0) > (RANK[a] || 0) ? r.verdict : a, 'unbudgeted');

// one reaction of a fault: fastest to slowest of its measured rows against its budget
export type Gauge = { name: string } & (
  | { kind: 'none' } | { kind: 'skipped' }
  | { kind: 'bar'; text: string; over: boolean; lo: number; hi: number; tick: number | null; ratio: number; unb: string; skip: string });
export function gauge(name: string, rs: Row[]): Gauge | null {
  const fail = rs.filter(r => r.verdict === 'fail' || r.verdict === 'over');
  const meas = rs.filter(r => r.verdict !== 'comparison' && r.measured.cycles != null);
  const b = rs.map(r => budgetOf(r.budget)).find(Boolean);
  if (!meas.length) {
    if (fail.length) return { name, kind: 'none' };
    if (rs.every(r => r.verdict === 'skipped')) return { name, kind: 'skipped' };
    return null;
  }
  const val = (r: Row) => (b && b.unit === 's' ? r.measured.wall_s : r.measured.cycles) as number;
  const unit = b ? b.unit : 'cycles';
  const vs = meas.map(val), lo = Math.min(...vs), hi = Math.max(...vs);
  const fmt = (v: number) => unit === 's' ? v.toFixed(2) : String(v);
  const range = lo === hi ? fmt(lo) : `${fmt(lo)}–${fmt(hi)}`;
  const scale = Math.max(b ? b.v : 0, hi) * 1.18 || 1;
  const nSkip = rs.filter(r => r.verdict === 'skipped').length;
  const why = (rs.find(r => r.verdict === 'unbudgeted')?.budget || '-').replace(/^none: | ok$/g, '');
  return { name, kind: 'bar', text: `${range} ${unit === 's' ? 's' : lo === hi && hi === 1 ? 'cycle' : 'cycles'}${b ? ` / ≤ ${b.v}` : ''}`, over: !!b && hi > b.v,
    lo: lo / scale * 100, hi: hi / scale * 100, tick: b ? b.v / scale * 100 : null, ratio: b ? hi / b.v : -1,
    unb: b ? '' : (why === '-' ? 'no budget set' : why), skip: nSkip ? `${plural(nSkip, 'run', 'runs')}: not exercised, backup controller already in charge` : '' };
}

export type Fault = { f: string; rows: Row[]; lamp: string; cls: string; therapies: string; gauges: Gauge[]; cmp: string[]; runs: number; worst: number };
export function faultsOf(d: Wall): Fault[] {
  return [...new Set(d.rows.map(r => r.fault))].map(f => {
    const rows = d.rows.filter(r => r.fault === f), lamp = lampOf(rows);
    const gauges = [...new Set(rows.map(r => r.reaction))].map(x => gauge(x, rows.filter(r => r.reaction === x))).filter(Boolean) as Gauge[];
    // slowest against budget: a missing reaction first, then the largest share of a budget, unbudgeted last
    const worst = gauges.reduce((a, g) => Math.max(a, g.kind === 'none' ? Infinity : g.kind === 'bar' ? g.ratio : -1), -1);
    return { f, rows, lamp, cls: rows[0].class, therapies: [...new Set(rows.map(r => r.therapy))].join(', '), gauges,
      cmp: [...new Set(rows.filter(r => r.verdict === 'comparison').map(r => r.run))], runs: new Set(rows.map(r => r.run)).size, worst };
  });
}
