// #/dashboard: the engineering dashboard, full page. Port of web/index.html.
//   ?replay=<run>            a recorded run (docs/qnx-runs/<run>.json; the old '../docs/qnx-runs/<run>.json' form is accepted)
//   &from=<s>                frames before s are there at once (the trends show them), playback starts there
//   &x=<n>                   frames a second (default 20)
//   &pause=1 or ?still=<s>   the run as it stood at from (or s), not playing
//   &embed=1                 the compact layout the Attack and Station pages use
//   ?live=<base url>         a live target's /history and /events (?live=1: this origin); &bench=TOKEN its bench token
// Without ?live the page plays a recording: ?replay if given, else the secured image's all-faults run (the header names it).
import { useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { LiveDashboard, ReplayDashboard } from './dashboard/DashboardView';

const DEFRUN = 'secure-1cpu-all-faults';
export default function Dashboard() {
  const [q, setQ] = useSearchParams();
  const live = q.get('live'), bench = q.get('bench');
  useEffect(() => {   // the bench token is kept for this tab and taken out of the address
    if (!bench) return;
    sessionStorage.setItem('vlBench', bench);
    const n = new URLSearchParams(q); n.delete('bench'); setQ(n, { replace: true });
  }, [bench]);   // eslint-disable-line react-hooks/exhaustive-deps
  const embed = q.get('embed') === '1';
  const wrap = (el: React.ReactNode) => (embed ? <div style={{ maxWidth: 1100, margin: '0 auto', padding: 16 }}>{el}</div> : el);
  if (live !== null) return wrap(<LiveDashboard base={live === '1' || live === '' ? '' : live.replace(/\/$/, '')} embed={embed} />);
  const run = ((q.get('replay') || DEFRUN).match(/([^/]+?)(\.json)?$/) || [])[1] || DEFRUN;
  const stillAt = q.get('still'), paused = q.get('pause') === '1' || (stillAt !== null && isFinite(+stillAt));
  const from = stillAt !== null && isFinite(+stillAt) ? +stillAt : +(q.get('from') || 0) || 0;
  return wrap(<ReplayDashboard key={run + from + paused} replay={run} from={from} x={+(q.get('x') || 20) || 20} still={paused} embed={embed} />);
}
