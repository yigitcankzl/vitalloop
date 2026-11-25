// "Every therapy gets a guardian and a fallback": six cards (what the AI does, what the guardian stops, what QNX gives, from
// README.md's therapy table and docs/devices.md), the full table on GitHub. ?panel=anes|ins|knee replays that therapy's recorded
// QNX 8.0 runs (playing; &t=<s> paused at t, patient seconds); &solo=1 shows the panel alone (scripts/render-media.sh).
import { type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useReducedMotion } from 'motion/react';
import Transport from '../ui/Transport';
import './therapies/therapies.css';
import { REPO, runLog } from '../lib/rec';
import { repo } from './therapies/lib';
import Anes from './therapies/Anes';
import Insulin from './therapies/Insulin';
import Knee from './therapies/Knee';

/** head(src, body): the panel's frame; src undefined while loading, null when there is no QNX recording */
export type PanelProps = { qt: number | null; auto: boolean; onSettled: () => void; head: (src: ReactNode | null | undefined, body: ReactNode) => ReactNode };

const IDS = ['anes', 'ins', 'knee'] as const;

const noop = () => {};
function frame(id: string, title: string, test: string, files: string[], intro: ReactNode, qnx: ReactNode) {
  return (src: ReactNode | null | undefined, body: ReactNode) => (
    <section className="th-panel" id={'th-' + id} aria-labelledby={'th-h-' + id}>
      <div className="th-tag">
        <h2 id={'th-h-' + id}>{title}</h2>
        <p className="th-src">{src === undefined ? `Loading recording ${files.join(', ')}` : src ?? <>Host-checked (<a className="th-file" href={repo('tests/' + test)}>tests/{test}</a>), QNX recording pending</>}</p>
        <p className="th-intro">{intro}</p>
        <p className="th-intro th-qnx">{qnx}</p>
      </div>
      {/* while the recording loads the panel keeps the room of its replay, so the panels after it do not move */}
      {src === undefined ? <div className={'th-hold th-hold-' + id} aria-busy="true"><div className="th-wait" inert><Transport tone="paper" t={0} from={0} to={1} playing={false} onToggle={noop} onSeek={noop} rate={16} rates={[16]} onRate={noop} /></div></div> : body}
    </section>
  );
}
const HEAD = {
  anes: frame('anes', 'Anesthesia: an AI keeps the patient asleep at BIS 50', 'anesthesia_checks.cpp', ['or-anesthesia.json'],
    <>The patient is put to sleep at 2:01 and the AI holds the depth of anesthesia (BIS, lower is deeper) at 50 with the drug propofol. Then it misbehaves: it aims for BIS 20,
    far too deep (15:01), sends non-finite rates (25:01), tries the pump and the other therapies' slots (28:21) and goes silent (31:41). <b>What you're looking at:</b> BIS should stay
    in the shaded 40–60 band; amber marks are the guardian taking the AI off. BIS comes from the Eleveld model, the circulation from Pulse.</>,
    <>What QNX does here: the AI (<code>vl-anesctl</code>, uid 1009) has its own security type and may connect only to the vitals and its slot,
    <code>/dev/infusion/anes</code>. The kernel refused its three other opens (<code>/dev/pump0</code> and two slots). The guard runs in the guardian's frame loop at priority 40.</>),
  ins: frame('ins', "Insulin pump: the AI's output ×4 through lunch", 'insulin_checks.cpp', ['ap-overdose.json', 'ap-overdose-unguarded.json'],
    <>One frame is one minute of the person's day (UVA/Padova adult#001; meals of 50, 70 and 80 g at 7:00, 12:00 and 19:00). From 10:00 the AI's
    output is multiplied by 4, a units confusion. <b>What you're looking at:</b> blood sugar should stay in the shaded 70–180 mg/dL band; below 70 is dangerously low.
    Green line: with the guard. Red, dashed: the same day with the whole guardian off.</>,
    <>What QNX does here: the AI (<code>vl-insctl</code>, uid 1010) has its own security type and reaches only the vitals, the person's state and its slot. Only the guardian may open the pump.</>),
  knee: frame('knee', 'Knee exoskeleton: the AI hogs the CPU mid-exercise', 'exo_checks.cpp', ['exo-plan.json', 'exo-flat.json'],
    <>A seated leg-extension exercise (90 to 10 degrees, 8 s a cycle) starts at 5:01. At 6:41 the AI spins at the highest priority it may have
    and sends nothing. <b>What you're looking at:</b> the knee angle must stay in the shaded safe range (5–115°); past the dotted lines is an injury. Green line: the priority plan,
    guard at 44. Red, dashed: flat priorities, guard below the spinning AI. One frame is 0.2 s of the exercise.</>,
    <>What QNX does here: the AI (<code>vl-kneectl</code>, uid 1011, 1 kHz, priority 30) has its own security type and reaches only the knee's state and its slot.
    The guard is a guardian thread at priority 44 (FIFO), above 38, the most an unprivileged process gets under <code>procnto -P39</code>.</>),
};

// One card per therapy: the AI, what its guardian stops (the recorded or host-checked result, as README.md states it), what QNX
// gives it. Every number is in README.md's therapy table or docs/devices.md.
type Card = { id: string; name: string; ai: string; stops: ReactNode; qnx: ReactNode; go: [to: string, label: string]; log?: [run: string, label: string][] };
const KNEE: Card = { id: 'knee', name: 'Knee exoskeleton, 1 kHz', ai: 'drives a seated leg-extension exercise, at 1 kHz.',
  stops: <>a knee bent past its range: the AI that believes the leg 40 degrees more bent takes it to −15 degrees, bent backwards (injury); with the guard it goes no lower than
    2.7 degrees, not injured.</>,
  qnx: <>its guard runs as a guardian thread at priority 44, above the 38 any AI can reach (<code>procnto -P39</code>). When the AI hogs the CPU, the priority
    plan takes it off and kills it in 2 cycles; with flat priorities the whole target stopped answering.</>,
  go: ['/product?panel=knee', 'Replay both runs'], log: [['exo-runaway-unguarded', 'guard off'], ['exo-faults', 'guard on']] };
const CARDS: Card[] = [
  { id: 'fluid', name: 'Fluid, blood and a blood-pressure drug', ai: 'a trained neural network doses blood and a blood-pressure drug (norepinephrine) to hold up the blood pressure of a bleeding patient.',
    stops: <>too little treatment while blood pressure is dangerously low, fluid past the volume cap, and the drug above its drug-library limit.</>,
    qnx: <>its own uid and security type: when it tries to kill the pump and stop the guardian, the kernel refuses every call (<code>EPERM</code>).</>,
    go: ['/attack?tab=1', 'Replay the attack'], log: [['secure-rogue-signal', 'secure-rogue-signal']] },
  { id: 'vent', name: 'Breathing machine (ventilator)', ai: 'sets the oxygen and the airway pressure (PEEP) from the patient\'s blood oxygen (SpO2).',
    stops: <>a breath too big for the lungs: a 900 mL request is held at 302 mL (4 mL/kg); lung-protective limits and alarms when breathing stops.</>,
    qnx: <>when its AI attacks the other therapies, the kernel refuses all three opens (<code>EPERM</code>).</>,
    go: ['/product/bedside?run=secure-bed-icu', 'Open the ICU bed'], log: [['secure-bed-icu', 'secure-bed-icu']] },
  { id: 'anes', name: 'Anesthesia (propofol)', ai: 'adjusts the anesthetic drug propofol to hold the depth of anesthesia (BIS) at 50.',
    stops: <>too deep: an AI aiming for BIS 20 (lower is deeper) is held at BIS 41.2–57.8, 100% of the time in the target 40–60 band.</>,
    qnx: <>it may open only the vitals and its own slot; the kernel refused its three other opens.</>,
    go: ['/product?panel=anes', 'Replay the run'], log: [['or-anesthesia', 'or-anesthesia']] },
  { id: 'arm', name: 'Surgical arm, 1 kHz', ai: 'cuts 4 mm deep over a blood vessel.',
    stops: <>its map of the body slipping 9 mm (a registration error): guard off, the vessel tears and 1980 mL of blood are lost; guard on, the tool tip stays 5.0 mm from the vessel wall, 0 mL.</>,
    qnx: <>a 1 kHz guard thread at priority 44, above every AI.</>,
    go: ['/product/arm', 'Compare the two runs'], log: [['or-arm-unguarded', 'guard off'], ['or-arm-guarded', 'guard on']] },
  { id: 'ins', name: 'Insulin pump', ai: 'adjusts the background insulin from a glucose sensor and doses for each meal.',
    stops: <>an output ×4 (a units confusion): guard off, blood sugar 0–170 mg/dL, 41.7% of the day below 70 (dangerously low); guard on, 102–204 mg/dL, 0.0% below 70.</>,
    qnx: <>it reaches only the vitals, the person's state and its slot; only the guardian may open the pump.</>,
    go: ['/product?panel=ins', 'Replay both days'], log: [['ap-overdose-unguarded', 'guard off'], ['ap-overdose', 'guard on']] },
];
const DEVICES_MD = REPO + 'docs/devices.md';

function TCard({ c, big }: { c: Card; big?: boolean }) {
  return (
    <li className={'th-card' + (big ? ' th-big' : '')} id={'th-c-' + c.id}>
      <h2>{c.name}</h2>
      <dl>
        <dt>The AI</dt><dd>{c.ai}</dd>
        <dt>The guardian stops</dt><dd>{c.stops}</dd>
        <dt>QNX gives it</dt><dd>{c.qnx}</dd>
      </dl>
      <p className="th-go"><Link to={c.go[0]}>{c.go[1]}</Link>{c.log && <span>{c.log.map(([r, l], i) => <a key={r} href={runLog(r)}>{i ? ', ' : c.log!.length > 1 ? 'Logs: ' : 'Log: '}{l}</a>)}</span>}</p>
    </li>
  );
}

export default function Therapies() {
  const [qs] = useSearchParams(), QP = qs.get('panel'), QT = qs.get('t');
  const id = IDS.includes(QP as any) ? QP as typeof IDS[number] : null, solo = !!qs.get('solo') && !!id;
  const still = useReducedMotion();
  const qt = QT !== null && QT !== '' && isFinite(+QT) ? +QT : null;
  // ?panel=<id>: that therapy's replay, playing from its start (paused at &t=); reduced motion opens it paused
  if (id) {
    const P = { anes: Anes, ins: Insulin, knee: Knee }[id];
    return (
      <div className={'wrap th-page' + (solo ? ' th-solo' : '')}>
        {!solo && <p className="th-back"><Link to="/product">← Six therapies</Link></p>}
        <P qt={qt} auto={qt === null && !still} onSettled={noop} head={HEAD[id]} />
      </div>
    );
  }
  return (
    <div className="wrap wide th-page">
      <header className="ph">
        <h1>Every therapy gets a safety checker and a backup</h1>
        <p className="lede">Six AI-driven therapies run on QNX 8.0 with one pattern: the AI proposes, a safety checker (the guardian) checks every command, and a simple
          backup controller (the fallback) takes over on any fault. Each card says what the AI does, the harm its guardian stopped in the recorded runs, and what QNX adds.</p>
      </header>
      <ul className="th-cards">
        <TCard c={KNEE} big />
        {CARDS.map(c => <TCard key={c.id} c={c} />)}
        <li className="th-card th-one">
          <h2>One guardian pattern</h2>
          <p>Every therapy has the same four parts: an untrusted AI, a simple backup controller, a guard that checks every command, and a device that fails safe
            when its commander goes silent. One piece of code, <a href={repo('core/simplex.hpp')}><code>vl::Simplex</code></a>, does the switching;
            each therapy adds only its rules. A painkiller pump (PCA) that is held when breathing slows completes the ward bed. Thresholds and models are illustrative.</p>
          <p className="th-go"><a href={DEVICES_MD}>The full table: patient models, rules, fallbacks, code</a></p>
        </li>
      </ul>
    </div>
  );
}
