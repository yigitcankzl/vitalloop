// #/dashboard: the engineering dashboard, full page. Port of web/index.html.
//   ?replay=<run>            a recorded run (docs/qnx-runs/<run>.json; the old '../docs/qnx-runs/<run>.json' form is accepted)
//   &from=<s>                frames before s are there at once (the trends show them), playback starts there
//                            (without it: at the recording's first frame)
//   &x=<n>                   frames a second (default 20)
//   &pause=1 or ?still=<s>   the run as it stood at from (or s), not playing
//   &embed=1                 the compact layout the Attack and Station pages use
//   ?live=<base url>         a live target's /history and /events (?live=1: this origin); &bench=TOKEN its bench token
// Without ?live the page plays a recording: ?replay if given, else the secured image's all-faults run (the header names it).
import { useEffect, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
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
  // the page's own line above the screen: what is shown, and the way back to the list of runs
  const page = (what: ReactNode, el: ReactNode, tp = false) => (
    <div className={'db-page' + (tp ? ' db-hastp' : '')}>
      <h1 className="db-vh">Engineering dashboard</h1>
      <p className="db-ph"><Link to="/runs">All runs</Link><span>{what}</span></p>
      {embed ? <div style={{ maxWidth: 1100, margin: '0 auto', padding: 16 }}>{el}</div> : el}
    </div>
  );
  if (live !== null) {
    const base = live === '1' || live === '' ? '' : live.replace(/\/$/, '');
    return page(<>live target <b>{base || location.host}</b></>, <LiveDashboard base={base} embed={embed} />);
  }
  const run = ((q.get('replay') || DEFRUN).match(/([^/]+?)(\.json)?$/) || [])[1] || DEFRUN;
  const stillAt = q.get('still'), paused = q.get('pause') === '1' || (stillAt !== null && isFinite(+stillAt));
  const fq = q.get('from');
  const from = stillAt !== null && isFinite(+stillAt) ? +stillAt : fq !== null && fq !== '' && isFinite(+fq) ? +fq : undefined;
  return page(<>recorded run <b>{run}</b>, replayed on the engineering dashboard</>,
    <ReplayDashboard key={run + from + paused} replay={run} from={from} x={+(q.get('x') || 20) || 20} still={paused} embed={embed} transport />, true);
}
