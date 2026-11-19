// The landing page: the claim, the recording that backs it, and where to go next. Port of web/home.html.
import { Fragment, lazy, Suspense } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { runLog } from '../lib/rec';
import Duo, { T1 } from './home/Duo';
import Diagram from './home/Diagram';
import Roll, { Nums } from './home/Roll';
import './home/home.css';

// three.js is a separate chunk: the headline paints before it arrives
const Ward3D = lazy(() => import('./home/ward/Ward3D'));

const ALL = 'secure-1cpu-all-faults';

// a result: the recorded number (u: the same in other units) and what it measures, the detail (x: a second line of it), and a
// link to the log it comes from; the number rolls or fades in once, row after row
function Row({ n, u, href, t, d, x }: { n: string; u?: string; href: string; t: string; d: string; x?: string }) {
  return (
    <div><span className="hm-nt"><span><span className="hm-n"><Roll value={n} /></span>{u && <span className="hm-u">{u}</span>}</span><span className="hm-t">{t}</span></span>
      <span className="hm-d">{d}{x && <span className="hm-x">{x}</span>}</span>
      <a className="hm-log" href={href} aria-label={`log for ${n}: ${t}`}>log</a></div>
  );
}

// the QNX 8.0 mechanisms the safety case rests on (README.md, "Why QNX"), each linked to where it is shown working
const QNX: { w: string; q: string; to?: string; href?: string }[] = [
  { w: 'Kernel-enforced isolation', q: 'secpol types · EPERM', to: '/attack' },
  { w: 'Guardian outranks the AI', q: 'SCHED_FIFO · procnto -P39', to: '/twin' },
  { w: 'Crashed guardian restarted', q: 'SLM', to: '/faults' },
  { w: 'Kernel scheduler trace', q: 'tracelogger', to: '/trace' },
  { w: 'Signed binaries', q: 'QTD · ed448', href: runLog('qtd-signed-binaries') },
];

export default function Home() {
  const [q] = useSearchParams();
  const still = q.get('still') != null && q.get('still') !== '' ? +q.get('still')! : null;
  // ?still=<s>&solo=1: the two-patients panel alone, filling the window (scripts/render-media.sh renders the README GIF from it)
  if (q.get('solo')) return <Duo still={still} solo />;
  return (
    <div className={'hm' + (still != null ? ' hm-nomotion' : '')}>
      <div className="hm-hero wrap">
        <div className="hm-pitch">
          <h1 className="hm-h1"><span className="hm-line"><span>Untrusted AI runs the pumps.</span></span>{' '}
            <span className="hm-line"><span>QNX&nbsp;8.0 makes sure it can't take over.</span></span></h1>
          <div className="hm-lede-row">
            <p className="lede hm-lede">VitalLoop runs AI dosing controllers as untrusted QNX processes: a guardian bounds every command and the kernel refuses everything else.</p>
            <div className="hm-act"><Link className="btn" to="/attack?tab=1">Run the nine attacks</Link><Link to="/trace">Read the kernel trace</Link></div>
          </div>
        </div>
        <Suspense fallback={<div className="w3-hold" />}><Ward3D /></Suspense>
        <ul className="hm-qnx" aria-label="QNX 8.0 mechanisms VitalLoop uses">
          {QNX.map(c => {
            const body = <><b>{c.w}</b><code>{c.q.split(' · ').map((x, i) => <Fragment key={i}>{i ? ' · ' : ''}<span>{x}</span></Fragment>)}</code></>;
            return <li key={c.w}>{c.to ? <Link to={c.to}>{body}</Link> : <a href={c.href}>{body}</a>}</li>;
          })}
        </ul>
      </div>

      <section className="hm-blk" id="chart">
        <div className="wrap">
          <h2 className="hm-h2 h2-lg">Recorded MAP, both runs</h2>
          {/* on this page the chart is the whole recorded run, frozen at its last frame: no clock or replay of its own */}
          <Duo still={still ?? T1} solo={false} />
        </div>
      </section>

      <section className="hm-blk" id="numbers">
        <div className="wrap">
          <h2 className="hm-h2 h2-lg">Results</h2>
          <p className="hm-sub">Recorded on QNX 8.0 x86_64 in QEMU, one vCPU, 5× real time, against a Pulse patient who bleeds severely from 1:00 to 25:00.</p>
          <Nums>
            <Row n="14" href={runLog(ALL)} t="faults and attacks in one secured run" d="survives, 0% hypotension, every reaction within budget" />
            <Row n="6" href={runLog('twin-cpu-hog')} t="frames to kill a runaway CPU hog with the priority plan" u="frames = 1.2 s wall" d="flat priorities: 62% hypotensive, ends at MAP 38" />
            <Row n="5,782" href={runLog('secure-http-flood')} t="dashboard requests served in a network flood" d="none failed (1,365 refused by design), no missed deadline"
              x="the 1,365 got a 503 from the cap of 4 concurrent /history replies" />
          </Nums>
          <p className="cap hm-src">Hypotension is the share of time with MAP &lt; 65 mmHg; patient times are simulated; reaction times are host wall seconds (one frame is 0.2 s wall). Source: the results tables in README.md.</p>
        </div>
      </section>

      <section className="hm-blk" id="how">
        <div className="wrap">
          <h2 className="hm-h2 h2-lg">How it works</h2>
          <p className="hm-sub">The dosing AI is untrusted. Every command passes a guardian, a simpler fallback takes over on any fault, and QNX 8.0 enforces the isolation between them.</p>
          <Diagram />
        </div>
      </section>
    </div>
  );
}
