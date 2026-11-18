// The landing page: the claim, the recording that backs it, and where to go next. Port of web/home.html.
import { lazy, Suspense, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { doc, runLog } from '../lib/rec';
import Duo from './home/Duo';
import Diagram from './home/Diagram';
import Roll, { Nums } from './home/Roll';
import './home/home.css';

// three.js is a separate chunk: the headline paints before it arrives
const Ward3D = lazy(() => import('./home/ward/Ward3D'));

const ALL = 'secure-1cpu-all-faults';

// a result: the number links to its log (or its page); it rolls or fades in once, row after row
function Row({ n, href, to, t, d }: { n: string; href?: string; to?: string; t: string; d: string }) {
  const num: ReactNode = <Roll value={n} />;
  return (
    <div>{to ? <Link className="hm-n" to={to}>{num}</Link> : <a className="hm-n" href={href}>{num}</a>}
      <span className="hm-t">{t}</span><span className="hm-d">{d}</span></div>
  );
}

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
      </div>

      <section className="hm-blk" id="chart">
        <div className="wrap">
          <h2 className="hm-h2 h2-lg">The same two recordings, as a chart.</h2>
          <Duo still={still} solo={false} />
        </div>
      </section>

      <section className="hm-blk" id="numbers">
        <div className="wrap">
          <h2 className="hm-h2 h2-lg">The numbers, each linked to its log.</h2>
          <p className="hm-sub">Recorded on QNX 8.0 x86_64 in QEMU, one vCPU, 5× real time, against a Pulse patient who bleeds severely from 1:00 to 25:00. The model figure is an offline evaluation on the host.</p>
          <Nums>
            <Row n="14" href={runLog(ALL)} t="faults and attacks in one secured run" d="survives, 0% hypotension, every reaction within budget" />
            <Row n="6" href={runLog('twin-cpu-hog')} t="frames to kill a runaway CPU hog with the priority plan" d="flat priorities: 62% hypotensive, ends at MAP 38" />
            <Row n="9" to="/attack" t="attacks by the AI, each recorded twice on QNX" d="with and without the protection" />
            <Row n="5.3%" href={doc('mlp-eval.txt')} t="hypotension of the retrained model v2 on a held-out case" d="offline evaluation on the host (Pulse, no QNX); v1: 34.1%" />
            <Row n="5,782" href={runLog('secure-http-flood')} t="dashboard requests served in a network flood" d="none failed (1,365 refused by design), no missed deadline" />
          </Nums>
          <p className="cap hm-src">Hypotension is the share of time with MAP &lt; 65 mmHg; patient times are simulated; reaction times are host wall seconds (one frame is 0.2 s wall). Source: the results tables in README.md.</p>
        </div>
      </section>

      <section className="hm-blk" id="how">
        <div className="wrap">
          <h2 className="hm-h2 h2-lg">The AI is treated as untrusted. QNX makes the guardian trustworthy.</h2>
          <p className="hm-sub">The dosing brain is a learned controller: nothing inside it guarantees a sane dose. Every command passes a guardian, and a simpler
            fallback takes over on any fault (a Simplex architecture). QNX 8.0 enforces the isolation that this depends on.</p>
          <Diagram />
          <dl className="hm-gloss">
            <div><dt>secpol</dt><dd>The QNX security policy: a type per process and the rules the kernel enforces between types.</dd></div>
            <div><dt>procnto -P39</dt><dd>The kernel keeps unprivileged threads below priority 39.</dd></div>
            <div><dt>SLM</dt><dd>QNX's System Launch and Monitor, which restarts a process that dies.</dd></div>
            <div><dt>TimerTimeout</dt><dd>A kernel timeout on a blocking call.</dd></div>
            <div><dt>QTD</dt><dd>QNX Trusted Disk, a signed filesystem image the binaries are started from.</dd></div>
            <div><dt>EPERM</dt><dd>The error the kernel returns when the policy refuses a call.</dd></div>
          </dl>
        </div>
      </section>

      <section className="hm-blk" id="more">
        <div className="wrap">
          <h2 className="hm-h2 h2-lg">Go deeper.</h2>
          <ul className="hm-more">
            <li><Link to="/therapies">Six therapies</Link><span>Fluid and pressor, ventilator, anesthesia, surgical arm, insulin pump and knee exoskeleton: each AI with its own guard, through one file, <code>core/simplex.hpp</code>.</span></li>
            <li><Link to="/faults">Fault wall</Link><span>Every injected fault and attack, its reaction and its budget, linked to the log.</span></li>
            <li><Link to="/trace">Kernel trace</Link><span>The QNX scheduler, thread by thread, while a runaway AI hogs the CPU.</span></li>
            <li><a href={doc('clinical-review.md')}>Clinical review</a><span>The guardian's rules, point by point; the residual risk (ISO 14971) is graded not acceptable yet.</span></li>
            <li><a href={doc('codelab.md')}>Codelab</a><span>Build it and run an attack on QNX 8.0 in QEMU in about an hour.</span></li>
          </ul>
        </div>
      </section>
    </div>
  );
}
