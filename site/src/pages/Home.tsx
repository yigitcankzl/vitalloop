// The landing page: the claim and the 3D replay of the recording that backs it, then the three proofs, why QNX, and the other four pages.
import { Fragment, lazy, Suspense } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { runLog } from '../lib/rec';
import { warm } from '../ui/routes';
import Duo from './home/Duo';
import './home/home.css';

// three.js is a separate chunk: the headline paints before it arrives
const Ward3D = lazy(() => import('./home/ward/Ward3D'));

// the QNX 8.0 mechanisms the safety case rests on (README.md, "Why QNX"): each with one result already recorded and shown on the
// page it links to, the QNX term under it
const QNX: { w: string; q: string; to?: string; href?: string }[] = [
  { w: '4 of 4 attack calls refused', q: 'secpol · EPERM', to: '/attack' },   // secure-rogue-signal: EPERM ×4 (the chart below)
  // twin-cpu-hog: 901 s injected, 907 s killed: 6 frames, 0.2 s wall each at 5×
  { w: 'Runaway AI killed in 1.2\u00a0s', q: 'SCHED_FIFO · procnto -P39', to: '/qnx?to=plan' },
  { w: 'Guardian ran 22× in 1 s of CPU hog', q: 'tracelogger', to: '/qnx?to=trace' },   // trace-cpu-hog-plan: dispatches_in_window.guardian 22
  { w: 'Tampered binary refused', q: 'QTD signature · ed448', href: runLog('qtd-signed-binaries') },   // "read REFUSED: /data/vault/bin/vl-guardian"
];

const PAGES: [string, string, string][] = [
  ['/qnx', 'How QNX makes it safe', 'Each QNX 8.0 feature, what it stops, the recorded line and the source line'],
  ['/attack', 'Attacks', 'Nine attacks by the AI, each recorded with and without its protection, and two beds on one target'],
  ['/product', 'The product', 'Six therapies, the operating room, the surgical arm and the bedside monitor, replayed from QNX runs'],
  ['/verify', 'Verify', 'Every timed fault against its budget, every recorded run, and how to check it all in 2 minutes'],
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
            <div className="hm-act"><Link className="btn" to="/attack?tab=1">Run the 9 attacks</Link><Link className="hm-refusals" to="/attack?tab=1&to=refused">See the 4 refusals</Link></div>
          </div>
        </div>
        <Suspense fallback={<div className={'w3-hold' + (still != null ? ' w3-still' : '')} style={still != null ? undefined : { backgroundImage: `url(${new URL('./home/ward/poster.webp', import.meta.url).href})` }} />}><Ward3D /></Suspense>
        <ul className="hm-qnx" aria-label="QNX 8.0 mechanisms VitalLoop uses">
          {QNX.map(c => {
            const body = <><b>{c.w}</b><code>{c.q.split(' · ').map((x, i) => <Fragment key={i}>{i ? ' · ' : ''}<span>{x}</span></Fragment>)}</code></>;
            return <li key={c.w}>{c.to ? <Link to={c.to}>{body}</Link> : <a href={c.href}>{body}</a>}</li>;
          })}
        </ul>
      </div>

      <section className="hm-blk" aria-labelledby="hm-proofs-h">
        <div className="wrap">
          <h2 className="hm-h2 h2-lg" id="hm-proofs-h">AI is entering medical devices. A wrong, hung or hostile AI must not reach the patient.</h2>
          <p className="hm-sub">VitalLoop is AI-run device software on QNX 8.0, tested on virtual patients. Three things it shows, each recorded on QNX:</p>
          <ol className="hm-proofs">
            <li>
              <h3>The patient outcome, with and without QNX</h3>
              <p>The AI sends SIGKILL to the pump and SIGSTOP to the guardian. Without the security policy the patient is hypotensive <b>62%</b> of the time
                after the bleed began (1:00); with it every call gets EPERM: <b>0%</b>.</p>
              <p>The same runaway AI on two targets that differ only in priorities: <b>62%</b> hypotension with flat priorities, <b>1%</b> with the priority plan.</p>
              <p className="hm-logs"><Link to="/attack?tab=1">Replay the attack</Link><Link to="/qnx?to=twin">Replay the runaway</Link>
                <span>Logs: <a href={runLog('open-rogue-signal')}>without</a>, <a href={runLog('secure-rogue-signal')}>with</a>, <a href={runLog('twin-cpu-hog')}>twin</a></span></p>
            </li>
            <li>
              <h3>Model updates are governed</h3>
              <ol className="hm-steps" aria-label="The update's path"><li>signed</li><li>shadow</li><li>clinician confirms</li><li>probation</li><li>rollback</li></ol>
              <p>A tampered update is refused; a signed but broken one is rejected in shadow after 5 frames; the fix goes live only when a clinician
                confirms it, and a promoted model that fails in use is rolled back in the same frame.</p>
              <p className="hm-logs"><Link to="/product/bedside?run=secure-model-update&from=640">Replay the update</Link>
                <span>Logs: <a href={runLog('secure-model-update')}>update</a>, <a href={runLog('secure-rollback')}>rollback</a></span></p>
            </li>
            <li>
              <h3>Six therapies, one guardian</h3>
              <p>Fluid and pressor, ventilator, anesthesia, surgical arm, insulin pump and knee exoskeleton: every AI command passes one Simplex guardian,
                and a simple fallback takes over on any fault. The patients are the Pulse Physiology Engine and the UVA/Padova type 1 diabetes model.</p>
              <p className="hm-logs"><Link to="/product">See the six therapies</Link><Link to="/product/or">The operating room</Link></p>
            </li>
          </ol>
        </div>
      </section>

      <section className="hm-blk" aria-labelledby="hm-why-h">
        <div className="wrap">
          <h2 className="hm-h2 h2-lg" id="hm-why-h">Why QNX</h2>
          <dl className="hm-why">
            <div><dt>Medical devices are a QNX market</dt><dd>QNX offers an OS for medical devices, and VitalLoop's six therapies are such devices: infusion pumps, a ventilator, an anesthesia pump, a surgical robot, an insulin pump and an exoskeleton.</dd></div>
            <div><dt>AI is entering those devices</dt><dd>A learned controller can be wrong in states it never saw in training, and it will be updated in the field.</dd></div>
            <div><dt>The kernel, not the app, enforces the boundary</dt><dd>Each AI is its own QNX process with its own security type, uid and priority ceiling;
              the microkernel refuses its signals, opens and priority grabs, so even a compromised AI cannot switch its guardian off.</dd></div>
          </dl>
        </div>
      </section>

      <nav className="hm-blk" aria-labelledby="hm-next-h">
        <div className="wrap">
          <h2 className="hm-h2 h2-lg" id="hm-next-h">Where to look next</h2>
          <ul className="hm-pages">
            {PAGES.map(([to, t, d]) => <li key={to}><Link to={to} onPointerEnter={() => warm(to)} onFocus={() => warm(to)}><b>{t}</b><span>{d}</span></Link></li>)}
          </ul>
        </div>
      </nav>
    </div>
  );
}
