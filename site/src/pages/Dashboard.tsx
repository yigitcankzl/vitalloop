// #/verify/engineering: the engineering dashboard, full page. Port of web/index.html.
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
import { GROUPS } from './runs/data';
import { RUN_LIST } from './bedside/model';

// every recording the site knows (as the bedside monitor does): a name that is none of them is said, never shown as pending
const KNOWN = new Set([...RUN_LIST.map(r => r[0]), ...GROUPS.flatMap(g => g.runs.map(r => r[0]))]);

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
  // What is shown and the way back to the list of runs: in the screen's own header row (one line above an ?embed=1 panel).
  const page = (what: ReactNode, el: (lead: ReactNode) => ReactNode, tp = false) => {
    const lead = <><Link to="/verify/runs">All runs</Link>{what}</>;
    return (
      <div className={'db-page' + (tp ? ' db-hastp' : '') + (embed ? ' db-pembed' : '')}>
        <h1 className="db-vh">Engineering view: the dashboard</h1>
        {embed && <p className="db-ph"><Link to="/verify/runs">All runs</Link><span>{what}</span></p>}
        {embed ? <div style={{ maxWidth: 1100, margin: '0 auto', padding: 16 }}>{el(null)}</div> : el(lead)}
      </div>
    );
  };
  if (live !== null) {
    const base = live === '1' || live === '' ? '' : live.replace(/\/$/, '');
    return page(<>live target <b>{base || location.host}</b></>, lead => <LiveDashboard base={base} embed={embed} lead={lead} />);
  }
  const run = ((q.get('replay') || DEFRUN).match(/([^/]+?)(\.json)?$/) || [])[1] || DEFRUN;
  if (!KNOWN.has(run)) return (
    <div className="db-page">
      <h1 className="db-vh">Engineering view: the dashboard</h1>
      <div className="screen db-none" role="alert"><strong>No recording named {run}</strong><span>See <Link to="/verify/runs">all recorded runs</Link>.</span></div>
    </div>
  );
  const stillAt = q.get('still'), paused = q.get('pause') === '1' || (stillAt !== null && isFinite(+stillAt));
  const fq = q.get('from');
  const from = stillAt !== null && isFinite(+stillAt) ? +stillAt : fq !== null && fq !== '' && isFinite(+fq) ? +fq : undefined;
  return page(<>recorded run <b>{run}</b></>, lead =>
    <ReplayDashboard key={run + from + paused} replay={run} from={from} x={+(q.get('x') || 20) || 20} still={paused} embed={embed} transport lead={lead} />, true);
}
