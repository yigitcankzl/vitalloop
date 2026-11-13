// The landing page: the claim, the recording that backs it, and where to go next. Port of web/home.html.
import { type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { doc, runLog } from '../lib/rec';
import Duo from './home/Duo';
import Diagram from './home/Diagram';
import Roll, { Nums } from './home/Roll';
import BedsidePreview from './home/BedsidePreview';
import './home/home.css';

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
        <Duo still={still} solo={false} />
        <nav className="hm-next" aria-label="More recordings"><Link to="/or">Operating room</Link><Link to="/faults">Fault wall</Link><Link to="/runs">All 62 runs</Link></nav>
      </div>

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
          <dl className="hm-dl">
            <div><dt>Untrusted AI</dt>
              <dd>Each controller is its own process with its own security type and uid. It can read the vitals and write its own command slot, nothing else.</dd>
              <dd><ul><li>Priority capped at 38 by <code>procnto -P39</code></li><li>Model updates need an ed25519 signature, then run in shadow before promotion</li></ul></dd></div>
            <div><dt>Guardian</dt>
              <dd>Judges every command against the patient's state and the therapy limits, and hands over to the fallback on any fault: crash, hang, NaN, implausible dose.</dd>
              <dd><ul><li>Fresh commands only: a stale or replayed dose is ignored</li><li>Restarted by SLM with its state restored from shared memory</li></ul></dd></div>
            <div><dt>QNX isolation</dt>
              <dd>What makes the guardian trustworthy. The AI's pump access, guardian switch, signals, priority 63 and sockets are refused by the kernel with <code>EPERM</code>.</dd>
              <dd><ul><li>SCHED_FIFO priority plan with priority inheritance</li><li>TimerTimeout on every vitals read and pump command</li></ul></dd></div>
          </dl>
        </div>
      </section>

      <section className="hm-blk" id="monitor"><BedsidePreview /></section>

      {/* two short statements side by side, each with its way in */}
      <section className="hm-blk">
        <div className="wrap hm-pair">
        <div id="six">
          <h2 className="hm-h2 h2-lg">Six therapies switch through one file.</h2>
          <p className="hm-sub">Every therapy pairs an untrusted AI with a simple fallback, and the switching between them is one file, <code>core/simplex.hpp</code>: the same{' '}
            <code>vl::Simplex</code> decides who drives each actuator, the AI or its fallback (deadline, bench, rejoin, lockout, envelope, clinician takeover).
            Each therapy adds only its own rules; thresholds and models are illustrative.</p>
          <p className="hm-go"><Link to="/therapies">All six therapies and their guards</Link></p>
        </div>
        <div id="clinician">
          <h2 className="hm-h2 h2-lg">The AI proposes, the guardian bounds, the clinician orders.</h2>
          <p className="hm-sub">Orders go in on the device console, an operator channel that neither the AI nor the network dashboard can open. Every command and every
            refusal is written to the black box.</p>
          <p className="hm-body">There the clinician sets the MAP target (default 74, permissive 60, head-injury 85), confirms a model update before it goes live and clears a lockout.
            Most of the guardian's rules were added in answer to a clinical review, checked on the host and recorded on QNX; the overall residual risk (ISO 14971) is graded not acceptable yet.</p>
          <p className="hm-go"><a href={doc('ifu.md') + '#console-commands'}>Console commands in the instructions for use</a><a href={doc('clinical-review.md')}>The clinical review, point by point</a></p>
          <p className="cap hm-note">Also: <a href={doc('falsification.md') + '#around-a-given-model'}>falsification around a given model</a>, <a href={doc('risk.md')}>risk file</a>, <a href={doc('codelab.md')}>codelab: try it in an hour</a></p>
        </div>
        </div>
      </section>

      <section className="hm-blk" id="who">
        <div className="wrap hm-who-grid">
          <h2 className="hm-h2 h2-lg">For teams building closed-loop infusion pumps and ventilators with a learned controller.</h2>
          <ul className="hm-who-list">
            <li><h3>Prove the AI cannot override the safety layer</h3>
              <p>Each attack runs against the device software on the RTOS it would ship on, with and without the protection, and leaves a log a reviewer can read.</p></li>
            <li><h3>Ship model updates without opening a hole</h3>
              <p>A signed model runs in shadow and on probation before it drives a pump, the kind of evidence a predetermined change control plan (PCCP) asks for.</p></li>
            <li><h3>Start before any hardware exists</h3>
              <p>A virtual patient (the open Pulse engine) and QNX 8.0 in QEMU. QNX already ships in medical devices and has a safety-certified variant;
                these runs use the standard QNX SDP 8.0 in QEMU, not that variant.</p></li>
          </ul>
        </div>
      </section>
    </div>
  );
}
