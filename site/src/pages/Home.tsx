// The landing page: the claim, the 3D replay of the recording that backs it (a window with a deck), one sentence, the two recorded
// A/Bs that show what QNX changes, how a command is checked, the operating-room display, what each QNX feature does here, and how
// to verify it all yourself.
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useReducedMotion } from 'motion/react';
import { GITHUB, doc, runLog } from '../lib/rec';
import { VERIFY } from '../lib/verify';
import { warm } from '../ui/routes';
import Duo from './home/Duo';
import { ATTACKS } from './attack/data';
import orWall from './home/or-wall.webp';   // #/product/or?t=530 (or-full), rendered by scripts/render-media.sh
import './home/home.css';

// three.js is a separate chunk: the headline paints before it arrives
const Ward3D = lazy(() => import('./home/ward/Ward3D'));

const HOG = ATTACKS.findIndex(a => a.l[0] === 'twin-cpu-hog-L');   // the runaway's tab on the attacks page
const SIG = ATTACKS.findIndex(a => a.l[0] === 'open-rogue-signal');
// QNX's own page for the market (checked: it resolves, "Medical Device Foundational Software Solutions | QNX")
const QNX_MEDICAL = 'https://blackberry.qnx.com/en/industries/medical-devices';

// the QNX 8.0 features VitalLoop uses (#/qnx has each with its recorded line and source line): plain words, then the recorded result
const FEATURES: [id: string, title: string, line: string][] = [
  ['secpol', "The AI can't touch the pump", 'Each AI has its own uid and security type. The kernel refused all 4 of the attack calls.'],
  ['resmgr', 'No side door to a device', 'Only the guardian may open the pumps and the arm. The arm AI tried to open 3 devices directly; the policy refused all 3.'],
  ['p39', 'No priority grabs', 'An AI asked for priority 63. Refused, and capped at 38, below the guardian.'],
  ['plan', 'A runaway AI is stopped', 'The guardian outranks every AI, so its watchdog killed a CPU hog in 1.2 s.'],
  ['slm', 'A crashed guardian comes back', 'SLM restarts it and it restores its state from shared memory, within its 2 s budget.'],
  ['sporadic', 'An HTTP flood waits its turn', 'The dashboard’s HTTP threads get 10 ms per 50 ms. 5,782 requests in a flood, no missed deadline.'],
  ['qtd', "Tampered software won't run", 'Binaries live on a signed QNX Trusted Disk. A changed block cannot be read.'],
  ['fsencrypt', 'Records locked at rest', 'The black-box archive is encrypted. Locked, reading it is refused.'],
  ['pf', 'Closed to the network', 'The packet filter drops inbound traffic by default.'],
];

/** the sentence that darkens word by word as it scrolls through the screen */
function Say({ text }: { text: string }) {
  const el = useRef<HTMLParagraphElement>(null), reduced = useReducedMotion();
  useEffect(() => {
    const p = el.current; if (!p) return;
    const words = [...p.querySelectorAll('span')];
    const paint = () => {
      const r = p.getBoundingClientRect();
      const t = reduced ? 1 : Math.min(1, Math.max(0, (innerHeight * 0.85 - r.top) / (r.height + innerHeight * 0.35)));
      const n = Math.round(t * words.length);
      words.forEach((w, i) => w.classList.toggle('on', i < n));
    };
    paint(); addEventListener('scroll', paint, { passive: true }); addEventListener('resize', paint);
    return () => { removeEventListener('scroll', paint); removeEventListener('resize', paint); };
  }, [reduced]);
  return <p ref={el} className="hm-say-p">{text.split(' ').map((w, i) => <span key={i}>{w} </span>)}</p>;
}

// the operating room itself, live: the wall display drawn at 1600x800 in a frame and scaled to the column (phones keep the still)
function OrLive() {
  const box = useRef<HTMLDivElement>(null), [k, setK] = useState(0.7);
  useEffect(() => { const el = box.current; if (!el) return;
    const ro = new ResizeObserver(([e]) => setK(e.contentRect.width / 1600)); ro.observe(el); return () => ro.disconnect(); }, []);
  return (
    <div className="hm-win hm-or-live" ref={box}>
      <iframe src="#/product/or?embed=1" title="Operating room wall display, a recorded QNX 8.0 run replaying live" loading="lazy" width={1600} height={800}
        style={{ transform: `scale(${k})` }} />
    </div>
  );
}

export default function Home() {
  const [q] = useSearchParams();
  const still = q.get('still') != null && q.get('still') !== '' ? +q.get('still')! : null;
  // ?still=<s>&solo=1: the two-patients panel alone, filling the window (scripts/render-media.sh renders the README GIF from it)
  if (q.get('solo')) return <Duo still={still} solo />;
  const toStage = () => document.getElementById('stage')?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  const pre = (to: string) => ({ onPointerEnter: () => warm(to), onFocus: () => warm(to) });
  return (
    <div className={'hm' + (still != null ? ' hm-still' : '')}>
      <section className="wrap hm-hero">
        <p className="hm-kicker">VitalLoop, an AI-run bedside on QNX 8.0.</p>
        <h1>Untrusted AI runs the pumps. QNX&nbsp;8.0 makes sure it can't take over.</h1>
        <p className="hm-sub">Each AI that doses a patient runs as an untrusted QNX process. A safety checker (the guardian) checks every command, and the kernel refuses everything else.</p>
        <div className="hm-cta">
          <button type="button" className="pill fill" onClick={toStage}>Watch the attack</button>
          <Link className="pill line" to="/verify" {...pre('/verify')}>See the evidence</Link>
        </div>
        <p className="hm-meta">Recorded on QNX 8.0 in QEMU · not a medical device</p>
      </section>

      <section className="wrap hm-stage" id="stage" aria-label="The recorded attack, replayed in 3D">
        <Suspense fallback={<div className={'w3-hold' + (still != null ? ' w3-still' : '')} style={still != null ? undefined : { backgroundImage: `url(${new URL('./home/ward/poster.webp', import.meta.url).href})` }} />}><Ward3D /></Suspense>
      </section>

      <section className="hm-say">
        <div className="wrap"><Say text="In the operating room four AIs treat one patient. None of them is trusted. Every command passes a safety checker, the guardian, and the QNX kernel makes sure no AI can reach around it." /></div>
      </section>

      <section className="sec hm-res" aria-labelledby="hm-res-h">
        <div className="wrap">
          <h2 id="hm-res-h">Same AI, same code. Only&nbsp;QNX's setup differs.</h2>
          <p className="lede c">Each pair is two QNX 8.0 targets running the same attack on the same virtual patient. The number is how much of the time the patient's blood pressure was dangerously low.</p>
          <div className="hm-nums">
            <div><h3>Without it</h3><b>62%</b><span>no security policy, everything runs as admin (root): the AI kills the pump and freezes its safety checker</span><b>62%</b><span>flat priorities, a runaway AI hogs the CPU</span></div>
            <div className="us"><h3>With QNX 8.0</h3><b>0%</b><span>security policy and its own user ID per AI: the kernel refuses every call</span><b>1%</b><span>priority plan: the runaway is killed</span></div>
          </div>
          <p className="cap c">Dangerously low: mean blood pressure (MAP) below 65 mmHg, counted after the bleed began (1:00). Security policy: <a href={runLog('open-rogue-signal')}>without</a>,{' '}
            <a href={runLog('secure-rogue-signal')}>with</a>. Priorities: <a href={runLog('twin-cpu-hog')}>twin-cpu-hog</a>. Both failures read 62%, lowest blood pressure 33.1: the simulated patient is deterministic, and in both runs the guardian goes silent at the attack and the fluid stops for good.{' '}
            Replay <Link to={`/attack?tab=${SIG}`}>the signal attack</Link> or <Link to={`/attack?tab=${HOG}`}>the runaway</Link>.</p>
        </div>
      </section>

      <section className="sec alt" aria-labelledby="hm-how-h">
        <div className="wrap">
          <h2 id="hm-how-h">How a command reaches the patient</h2>
          <ol className="hm-steps">
            <li><h3>The AI proposes</h3><p>An AI controller reads the patient's vital signs and asks for a dose, a breath or a cut. It runs as its own QNX process, and nothing it says is trusted.</p>
              <span className="where">Untrusted AI</span></li>
            <li><h3>The guardian checks every command</h3><p>Each command is held to the therapy's limits before it reaches the device. On any fault a simple backup controller (the fallback) takes over.</p>
              <span className="where">Our code, one pattern for six therapies</span></li>
            <li><h3>QNX enforces it</h3><p>The security policy and a uid per AI shut every other path, the priority plan keeps the guardian ahead of every AI, and SLM restarts it if it crashes.</p>
              <span className="where k">QNX 8.0: procnto and SLM</span></li>
          </ol>
          <p className="cap c"><Link to="/qnx" {...pre('/qnx')}>How QNX makes it safe</Link>, feature by feature, with the recorded line and the source line for each.</p>
        </div>
      </section>

      <section className="sec" aria-labelledby="hm-or-h">
        <div className="wrap">
          <h2 id="hm-or-h">One display, four AIs, one patient</h2>
          <p className="lede c">The operating room: four AIs (fluid and a blood-pressure drug, the breathing machine, anesthesia and a surgical arm) treat one patient. The kernel's refusals and the guardian's restart show up as alarms.</p>
          <OrLive />
          <Link className="hm-win hm-or-still" to="/product/or" {...pre('/product/or')}>
            <img src={orWall} width={960} height={463} alt="The operating-room wall display replaying the recorded QNX run or-full at 8:50: vitals, the ventilator, anesthesia, fluid and the surgical arm, the QNX processes and the kernel's refusals of the arm AI" />
          </Link>
          <p className="cap c hm-look"><b>What you're looking at:</b> top left, the patient's vital signs; the one to watch is ART, the blood pressure in red (below 65 mmHg is dangerously low).
            Alarms run along the top. The switch beside each device's name shows who drives it: it moves off <i>AI</i> when the guardian hands that device to its backup controller. The timeline marks every injected fault.</p>
          <div className="hm-cta"><Link className="pill fill" to="/product/or" {...pre('/product/or')}>Open the operating room</Link><Link className="pill line" to="/product" {...pre('/product')}>See all six therapies</Link></div>
        </div>
      </section>

      <section className="sec hm-feat" aria-labelledby="hm-feat-h">
        <div className="wrap">
          <h2 id="hm-feat-h">What QNX 8.0 does here</h2>
          <ul className="hm-grid">{FEATURES.map(([id, title, line]) => (
            <li key={id}><Link to={`/qnx?to=${id}`} {...pre('/qnx')}><h3>{title}</h3><p>{line}</p></Link></li>))}</ul>
          <div className="hm-two">
            <div>
              <h3>Model updates are governed</h3>
              <ol className="hm-path" aria-label="An update's path"><li>signed</li><li>test run, not dosing</li><li>clinician confirms</li><li>watched in use</li><li>rollback</li></ol>
              <p>A tampered update is refused. A signed but broken one runs beside the live model without dosing (in shadow) and is rejected after 5 frames. The fix goes live only when a clinician confirms it, and a promoted model that fails in use is rolled back in the same frame.</p>
              <p className="hm-more"><Link to="/product/bedside?run=secure-model-update&from=640">Replay the update</Link> · logs: <a href={runLog('secure-model-update')}>update</a>, <a href={runLog('secure-rollback')}>rollback</a></p>
            </div>
            <div>
              <h3>Six therapies, one guardian</h3>
              <p>Fluid and a blood-pressure drug, breathing machine, anesthesia, surgical arm, insulin pump and knee exoskeleton. Every AI command passes the same guardian pattern, and a simple backup controller takes over on any fault.</p>
              <p className="hm-sub2">Patients: the Pulse Physiology Engine and the UVA/Padova type 1 diabetes model.</p>
              <p className="hm-more"><Link to="/product" {...pre('/product')}>See the six therapies</Link></p>
            </div>
          </div>
          <p className="cap c">Medical devices are a QNX market: <a href={QNX_MEDICAL} target="_blank" rel="noopener">QNX for medical devices</a>.</p>
        </div>
      </section>

      <section className="sec closing hm-get" aria-labelledby="hm-get-h">
        <div className="wrap">
          <h2 id="hm-get-h">Verify it yourself</h2>
          <p className="lede c">Three commands from the repository root. No QNX target needed for the first.</p>
          <ol className="hm-steps">{VERIFY.map(([cmd, what]) => <li key={cmd}><h3>{what[0].toUpperCase() + what.slice(1)}</h3><p><code>{cmd}</code></p></li>)}</ol>
          <div className="hm-cta"><a className="pill fill" href={GITHUB}>Get the code on GitHub</a><a className="pill line" href={doc('for-judges.md')}>Read docs/for-judges.md</a></div>
        </div>
      </section>
    </div>
  );
}
