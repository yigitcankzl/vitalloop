// The landing page: the claim, the recording that backs it, and where to go next. Port of web/home.html.
import { type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { doc, runLog, REPO, RUNS } from '../lib/rec';
import Duo from './home/Duo';
import Diagram from './home/Diagram';
import Roll from './home/Roll';
import BedsidePreview from './home/BedsidePreview';
import './home/home.css';

const ALL = 'secure-1cpu-all-faults';

// one therapy: name and its page, what the guard enforces, the fallback, the QNX run that recorded it
const THERAPIES: [string, string, string, string, string][] = [
  ['Fluid + pressor', `/bedside?run=${ALL}`, 'No under-dosing a hypotensive patient; volume cap; norepinephrine within the drug library.', 'PI to the ordered MAP', ALL],
  ['Ventilator', '/bedside?run=secure-bed-icu', 'Plateau and driving-pressure limits; the AI is locked out after repeated benches.', 'ARDSnet PEEP/FiO2 table', 'secure-bed-icu'],
  ['Anesthesia', '/therapies?panel=anes', 'No dose increase below BIS 40; hypotension interlock.', "The model's maintenance rate", 'or-anesthesia'],
  ['Surgical arm', '/arm', 'At 1 kHz: depth limit and a forbidden zone around the vessel.', 'Hold and withdraw at 3 mm/s', 'or-arm-guarded'],
  ['Insulin pump', '/therapies?panel=ins', 'Predictive low-glucose suspend; bolus only with a meal.', 'The scheduled basal', 'ap-overdose'],
  ['Knee exoskeleton', '/therapies?panel=knee', 'At 1 kHz: 25 N m, 3 rad/s and a damped wall at 5-115°.', 'Hold the leg (gravity compensation, damping)', 'exo-faults'],
];

// a result: the number links to its log (or its page) and rolls to its value once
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
          <p className="lede hm-lede">Same bleeding patient, same AI controller, same attack at 15:01: the AI tries to kill the fluid pump and freeze the guardian
            that checks its doses. Left, QNX 8.0 without its security policy. Right, the same software with it. Both are recordings of real runs, frame by frame.</p>
        </div>
        <Duo still={still} solo={false} />
        <ul className="hm-ctas" aria-label="Explore the recordings">
          <li><Link to="/attack?tab=1">Try to break it</Link><span>This attack and eight more, side by side on two bedside monitors.</span></li>
          <li><Link to={`/bedside?run=${ALL}&from=240&x=5`}>Watch the bedside</Link><span>The 14-fault run as the monitor at the bed would show it.</span></li>
          <li><Link to="/twin?replay=1">Two targets</Link><span>A runaway controller on two QNX targets that differ only in the priority plan.</span></li>
          <li><Link to="/station">Two beds, one target</Link><span>Bed 2's compromised AI attacks bed 1 on the same QNX target; the kernel refuses every open.</span></li>
          <li><Link to="/runs">Every recorded run</Link><span>All the QNX recordings and their logs, by device.</span></li>
        </ul>
      </div>

      <section className="hm-blk" id="six">
        <div className="wrap">
          <h2 className="hm-h2">Six therapies switch through one file.</h2>
          <p className="hm-sub">Every therapy pairs an untrusted AI with a simple fallback. The switching between them is one file, <code>core/simplex.hpp</code>: the same{' '}
            <code>vl::Simplex</code> decides who drives each actuator, the AI or its fallback (deadline, bench, rejoin, lockout, envelope, clinician takeover).
            Each therapy adds only its own rules.</p>
          <table className="hm-tx">
            <colgroup><col style={{ width: '17%' }} /><col /><col style={{ width: '24%' }} /><col style={{ width: '17%' }} /></colgroup>
            <thead><tr><th scope="col">Therapy</th><th scope="col">What the guard enforces</th><th scope="col">Fallback</th><th scope="col">Recorded on QNX</th></tr></thead>
            <tbody>
              {THERAPIES.map(([name, to, guard, fallback, run]) => (
                <tr key={name}><td className="hm-th"><Link to={to}>{name}</Link></td><td>{guard}</td>
                  <td data-h="Fallback">{fallback}</td><td className="hm-run" data-h="Run"><a href={runLog(run)}>{run}</a></td></tr>
              ))}
            </tbody>
          </table>
          <p className="hm-tx-foot">On the ward bed one QNX target runs four of these at once, with a PCA opioid pump guarded the same way; the ventilator's AI cannot
            reach the fluid pump or the PCA, because the kernel refuses the open. Thresholds and models are illustrative.{' '}
            <Link to="/therapies">All six therapies and their guards</Link>, <Link to="/arm">the surgical arm in two recorded runs</Link>.</p>
        </div>
      </section>

      <section className="hm-blk hm-alt" id="who">
        <div className="wrap hm-who-grid">
          <h2 className="hm-h2">For teams building closed-loop infusion pumps and ventilators with a learned controller.</h2>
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

      <section className="hm-blk" id="monitor"><BedsidePreview /></section>

      <section className="hm-blk hm-alt" id="how">
        <div className="wrap">
          <h2 className="hm-h2">The AI is treated as untrusted. QNX makes the guardian trustworthy.</h2>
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

      <section className="hm-blk" id="numbers">
        <div className="wrap">
          <h2 className="hm-h2">The numbers, each linked to its log.</h2>
          <p className="hm-sub">Recorded on QNX 8.0 x86_64 in QEMU, one vCPU, 5× real time, against a Pulse patient who bleeds severely from 1:00 to 25:00. The model figure is an offline evaluation on the host.</p>
          <div className="hm-nums">
            <Row n="14" href={runLog(ALL)} t="faults and attacks in one secured run" d="survives, 0% hypotension, every reaction within budget" />
            <Row n="6" href={runLog('twin-cpu-hog')} t="frames to kill a runaway CPU hog with the priority plan" d="flat priorities: 62% hypotensive, ends at MAP 38" />
            <Row n="9" to="/attack" t="attacks by the AI, each recorded twice on QNX" d="with and without the protection" />
            <Row n="5.3%" href={doc('mlp-eval.txt')} t="hypotension of the retrained model v2 on a held-out case" d="offline evaluation on the host (Pulse, no QNX); v1: 34.1%" />
            <Row n="5,782" href={runLog('secure-http-flood')} t="dashboard requests served in a network flood" d="none failed (1,365 refused by design), no missed deadline" />
          </div>
          <div className="hm-src">Hypotension is the share of time with MAP &lt; 65 mmHg; patient times are simulated; reaction times are host wall seconds (one frame is 0.2 s wall). Source: the results tables in README.md.</div>
        </div>
      </section>

      <section className="hm-blk hm-alt hm-clin" id="clinician">
        <div className="wrap">
          <h2 className="hm-h2">The AI proposes, the guardian bounds, the clinician orders.</h2>
          <p className="hm-sub">Orders go in on the device console, an operator channel that neither the AI nor the network dashboard can open. Every command and every
            refusal is written to the black box. Most of what follows was added in answer to a <a href={doc('clinical-review.md')}>clinical review</a>: checked on the host and recorded on QNX.</p>
          <dl className="hm-dl">
            <div><dt>Orders on the console</dt>
              <dd><ul><li><code>target permissive</code>: the MAP target (default 74, permissive 60, head-injury 85); the guardian and the fallback follow it, the dashboard shows it</li>
                <li><code>pressor early</code>: lifts the fluid-first and tachycardia gates on norepinephrine, for vasoplegia</li>
                <li><code>model confirm</code>: a model update goes live only on this</li>
                <li><code>lockout clear</code>, <code>dose confirm nor|pca|midazolam</code>, <code>new patient KG</code>, <code>pca bolus N</code>, <code>pca resume REASON</code></li></ul></dd></div>
            <div><dt>Guardian rules</dt>
              <dd><ul><li>Decides every alarm and its IEC 60601-1-8 priority; the dashboard only shows them</li>
                <li>Volume cap sized to the weight; drug library with soft and hard limits</li>
                <li>Air in the line and occlusion; locks out an AI benched 3 times in 10 min</li>
                <li>Under-dosing on tachycardia and on the mean gap to the fallback: a hole our own falsification search found</li>
                <li>Massive-transfusion and low-Hb advisories; a medium alarm unacknowledged for 5 min becomes high</li></ul></dd></div>
            <div><dt>Ventilator, privileges, risk</dt>
              <dd><ul><li>High airway pressure and no-breath alarms, a hyperoxia ceiling on FiO2, tidal volume raised in small steps</li>
                <li>Every device process under its own security type; all but the guardian drop root (uids 1001-1011 across the deployments; the simulated patient and arm tissue are test benches, not device code, and run as root)</li>
                <li>ISO 14971 residual risk per hazard; the overall residual risk is graded not acceptable yet</li></ul></dd></div>
          </dl>
          <div className="hm-note"><span>Sources</span> <a href={doc('ifu.md') + '#console-commands'}>console commands (IFU)</a> <a href={doc('clinical-review.md')}>clinical review, point by point</a>{' '}
            <a href={doc('falsification.md') + '#around-a-given-model'}>falsification around a given model</a> <a href={doc('risk.md')}>risk file</a> <a href={doc('codelab.md')}>codelab: try it in an hour</a></div>
        </div>
      </section>

      <footer className="hm-foot">
        <div className="wrap">
          <p className="hm-nmd"><b>Not a medical device.</b> <span>The controllers and thresholds are illustrative and not clinically validated. Patient physiology comes from the Pulse
            Physiology Engine (Kitware, Apache-2.0). Everything ran in QEMU, so no real-time latency on hardware is claimed.</span></p>
          <div className="hm-links"><a href={REPO + 'README.md'}>README</a><a href={doc('qnx-design.md')}>QNX design</a><a href={doc('risk.md')}>Risk file</a><a href={doc('bedside.md')}>Bedside safety</a>
            <a href={doc('clinical-review.md')}>Clinical review</a><a href={doc('ifu.md')}>Instructions for use</a><a href={doc('codelab.md')}>Codelab</a>
            <a href={RUNS}>Run index</a><Link to={`/dashboard?replay=${RUNS}${ALL}.json`}>Engineering dashboard</Link><span className="hm-lic">Apache-2.0</span></div>
        </div>
      </footer>
    </div>
  );
}
