// The landing page: the claim and the 3D replay of the recording that backs it with its outcome, why QNX (the two recorded A/Bs),
// and the product (the operating-room display, governed updates, six therapies).
import { Fragment, lazy, Suspense } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { runLog } from '../lib/rec';
import { warm } from '../ui/routes';
import Duo from './home/Duo';
import { ATTACKS } from './attack/data';
import orWall from './home/or-wall.webp';   // #/product/or?t=530 (or-full), rendered by scripts/render-media.sh
import './home/home.css';

// three.js is a separate chunk: the headline paints before it arrives
const Ward3D = lazy(() => import('./home/ward/Ward3D'));

// the QNX 8.0 mechanisms the safety case rests on (README.md, "Why QNX"): each with one result already recorded and shown on the
// page it links to; plain words first, the QNX term under it
const QNX: { w: string; q: string; to?: string; href?: string }[] = [
  { w: "AI can't kill the pump", q: 'secpol · EPERM ×4', to: '/attack?tab=1' },   // secure-rogue-signal: EPERM ×4 (the hero above)
  // twin-cpu-hog: 901 s injected, 907 s killed: 6 frames, 0.2 s wall each at 5×
  { w: 'Runaway AI killed in 1.2\u00a0s', q: 'SCHED_FIFO · procnto -P39', to: '/qnx?to=plan' },
  { w: "Tampered software won't run", q: 'QTD signature · ed448', href: runLog('qtd-signed-binaries') },   // "read REFUSED: /data/vault/bin/vl-guardian"
];
// QNX's own page for the market (checked: it resolves, "Medical Device Foundational Software Solutions | QNX")
const HOG = ATTACKS.findIndex(a => a.l[0] === 'twin-cpu-hog-L');   // the runaway's tab on the attacks page
const QNX_MEDICAL = 'https://blackberry.qnx.com/en/industries/medical-devices';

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

      <section className="hm-blk hm-why-blk" aria-labelledby="hm-why-h">
        <div className="wrap">
          <h2 className="hm-h2 h2-lg" id="hm-why-h">Why QNX: same AI, same code, only the QNX setup differs</h2>
          <ul className="hm-ab">
            <li>
              <h3>Real-time priorities <span className="hm-kick">time hypotensive</span></h3>
              <p className="hm-big"><span className="hm-was">62%<small>flat priorities</small></span><i aria-hidden="true">→</i><span className="hm-now">1%<small>QNX priority plan</small></span></p>
              <p>A runaway AI hogs the CPU on two QNX 8.0 targets that differ only in priorities: <b>62% hypotension with flat priorities, 1% with the plan</b>.
                With the plan the guardian outranks every AI, so its watchdog kills the runaway 6 frames after the fault.</p>
              <p className="hm-logs"><Link to={`/attack?tab=${HOG}`}>Replay the runaway</Link><span>Log: <a href={runLog('twin-cpu-hog')}>twin-cpu-hog</a></span></p>
            </li>
            <li>
              <h3>Security policy <span className="hm-kick">time hypotensive</span></h3>
              <p className="hm-big"><span className="hm-was">62%<small>policy off</small></span><i aria-hidden="true">→</i><span className="hm-now">0%<small>QNX security policy</small></span></p>
              <p>The AI sends SIGKILL to the pump and SIGSTOP to the guardian. Without the policy <b>the patient is hypotensive 62% of the time after the
                bleed began (1:00); with it every call gets EPERM, 0%</b>.</p>
              <p className="hm-logs"><Link to="/attack?tab=1">Replay the attack</Link><span>Logs: <a href={runLog('open-rogue-signal')}>without</a>, <a href={runLog('secure-rogue-signal')}>with</a></span></p>
            </li>
            <li>
              <h3>The kernel, not the app, enforces the boundary</h3>
              <p>Each AI is its own QNX process with its own security type, uid and priority ceiling; the microkernel refuses its signals, opens and
                priority grabs, so even a compromised AI cannot switch its guardian off.</p>
              <p className="hm-logs"><Link to="/qnx">Each QNX feature, its log line and source line</Link></p>
            </li>
          </ul>
          <p className="hm-mkt">Medical devices are a QNX market: <a href={QNX_MEDICAL} target="_blank" rel="noopener">QNX for medical devices</a>.</p>
        </div>
      </section>

      <section className="hm-blk" aria-labelledby="hm-dev-h">
        <div className="wrap">
          <h2 className="hm-h2 h2-lg" id="hm-dev-h">The product</h2>
          <Link className="hm-dev" to="/product/or" onPointerEnter={() => warm('/product/or')} onFocus={() => warm('/product/or')}>
            <img src={orWall} width={960} height={485} alt="The operating-room wall display replaying the recorded QNX run or-full at 8:50: vitals, the ventilator, anesthesia, fluid and the surgical arm, the QNX processes and the kernel's refusals of the arm AI" loading="lazy" />
            <span><b>The device: an operating-room display where four AIs treat one patient and one guardian checks them all.</b>
              <span>Fluid and pressor, ventilator, anesthesia and a surgical arm share one ventilated patient; the kernel's refusals and the guardian's
                restart show up as alarms. Replayed from a QNX 8.0 recording.</span>
              <em>Open the operating room</em></span>
          </Link>
          <ul className="hm-proofs">
            <li>
              <h3>Model updates are governed</h3>
              <ol className="hm-steps" aria-label="The update's path"><li>signed</li><li title="the new model runs beside the live one without driving the pump">dry run</li><li>clinician confirms</li><li>probation</li><li>rollback</li></ol>
              <p>A tampered update is refused; a signed but broken one is rejected in its dry run after 5 frames; the fix goes live only when a clinician
                confirms it, and a promoted model that fails in use is rolled back in the same frame.</p>
              <p className="hm-logs"><Link to="/product/bedside?run=secure-model-update&from=640">Replay the update</Link>
                <span>Logs: <a href={runLog('secure-model-update')}>update</a>, <a href={runLog('secure-rollback')}>rollback</a></span></p>
            </li>
            <li>
              <h3>Six therapies, one guardian</h3>
              <p>Fluid and pressor, ventilator, anesthesia, surgical arm, insulin pump and knee exoskeleton: every AI command passes one guardian,
                and a simple fallback takes over on any fault. The patients are the Pulse Physiology Engine and the UVA/Padova type 1 diabetes model.</p>
              <p className="hm-logs"><Link to="/product">See the six therapies</Link></p>
            </li>
          </ul>
        </div>
      </section>
    </div>
  );
}
