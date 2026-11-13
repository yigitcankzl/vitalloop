// "Every therapy gets a guardian and a fallback": three therapies replayed from their recorded QNX 8.0 runs, and the table
// of all six. Port of web/devices.html. ?panel=anes|ins|knee scrolls to that panel, &t=<s> pauses it at t (patient
// seconds), &solo=1 shows that panel alone.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useReducedMotion } from 'motion/react';
import Transport from '../ui/Transport';
import './therapies/therapies.css';
import { repo } from './therapies/lib';
import Anes from './therapies/Anes';
import Insulin from './therapies/Insulin';
import Knee from './therapies/Knee';

/** head(src, body): the panel's frame; src undefined while loading, null when there is no QNX recording */
export type PanelProps = { qt: number | null; auto: boolean; onSettled: () => void; head: (src: ReactNode | null | undefined, body: ReactNode) => ReactNode };

const IDS = ['anes', 'ins', 'knee'] as const;
const Code = ({ p }: { p: string }) => <a href={repo('core/' + p)}><code>{p}</code></a>;
const toPanel = (id: string) => { document.getElementById('th-' + id)?.scrollIntoView({ block: 'start', behavior: 'instant' as ScrollBehavior }); };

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
  anes: frame('anes', 'Anesthesia: an AI titrates propofol to BIS 50', 'anesthesia_checks.cpp', ['or-anesthesia.json'],
    <>The anesthetist induces at 2:01; the AI maintains BIS 50 on propofol. From 15:01 it aims for BIS 20 (too deep); then it sends
    non-finite rates (25:01), tries to open the pump and the other therapies' slots (28:21) and stops answering (31:41). BIS comes from the
    Eleveld model on the bench, the circulation from Pulse.</>,
    <>What QNX does here: the AI is <code>vl-anesctl</code> (<code>vl-bedctl anes</code>), uid 1009, in its own security type. The policy lets it connect
    only to the vitals and its own slot in the guardian (<code>/dev/infusion/anes</code>); the kernel refused its three other opens in this run
    (<code>/dev/pump0</code> and two other slots, "Operation not permitted"). The guard runs in the guardian's frame loop, at priority 40.</>),
  ins: frame('ins', "Insulin pump: the AI's output ×4 through lunch", 'insulin_checks.cpp', ['ap-overdose.json', 'ap-overdose-unguarded.json'],
    <>The QNX run: one frame is one minute of the person's day (UVA/Padova adult#001; meals of 50, 70 and 80 g at 7:00, 12:00 and 19:00). From 10:00 the AI's
    output is multiplied by 4, a units confusion. Green: with the guard. Red, dashed: the same day with the whole guardian switched off for the comparison.</>,
    <>What QNX does here: the AI (<code>vl-insctl</code>, uid 1010, its own security type) reaches only the vitals, the person's state and its slot in the guardian; only the guardian may open the pump.</>),
  knee: frame('knee', 'Knee exoskeleton: the AI hogs the CPU mid-exercise', 'exo_checks.cpp', ['exo-plan.json', 'exo-flat.json'],
    <>The QNX run: a seated leg-extension exercise (90 to 10 degrees, 8 s a cycle) starts at 5:01; at 6:41 the AI spins at the highest priority it may
    have and sends nothing. Green: the priority plan, where the guard is a guardian thread at 44. Red, dashed: the same target with flat priorities,
    where the guard runs below the spinning AI. The knee runs in wall time and the patient at 5×, so one frame is 0.2 s of the exercise.</>,
    <>What QNX does here: the AI is <code>vl-kneectl</code>, uid 1011, at 1 kHz and priority 30, in its own security type; it may connect only to the
    knee's state and its slot in the guardian. The guard is a guardian thread at priority 44 (FIFO), above 38, the most an unprivileged process can
    take on the secured image (<code>procnto -P39</code>).</>),
};

export default function Therapies() {
  const [qs] = useSearchParams(), QP = qs.get('panel'), QT = qs.get('t');
  const solo = !!qs.get('solo') && IDS.includes(QP as any);
  const still = useReducedMotion();
  // a panel starts playing the first time it is on screen, unless the page was opened on one panel
  const auto = useRef(!QP).current && !still;
  const qt = (id: string) => QP === id && QT !== null && isFinite(+QT) ? +QT : null;
  const [n, setN] = useState(0), done = useRef(new Set<string>());
  const settle = (id: string) => useCallback(() => { if (!done.current.has(id)) { done.current.add(id); setN(done.current.size); } }, []);
  const sA = settle('anes'), sI = settle('ins'), sK = settle('knee');
  const ready = n >= 3;
  useEffect(() => {
    if (!QP || !ready) return;
    const r = requestAnimationFrame(() => toPanel(QP));  // after the plots have their height
    return () => cancelAnimationFrame(r);
  }, [QP, ready]);
  const show = (id: string) => !solo || QP === id;
  return (
    <div className={'wrap th-page' + (solo ? ' th-solo' : '')}>
      {!solo && <header className="ph">
        <h1>Every therapy gets a guardian and a fallback</h1>
        <p className="lede">When an AI fails, its guard benches it and a simple fallback takes over: the same guardian pattern runs six AI-driven therapies on QNX 8.0.
        Three are replayed below from their recordings; <Link to="/therapies?panel=all" onClick={() => toPanel('all')}>the table after them</Link> covers all six.</p>
      </header>}
      <div hidden={!show('anes')}><Anes qt={qt('anes')} auto={auto} onSettled={sA} head={HEAD.anes} /></div>
      <div hidden={!show('ins')}><Insulin qt={qt('ins')} auto={auto} onSettled={sI} head={HEAD.ins} /></div>
      <div hidden={!show('knee')}><Knee qt={qt('knee')} auto={auto} onSettled={sK} head={HEAD.knee} /></div>

      {!solo && <section className="th-all" id="th-all">
        <h2>All six therapies</h2>
        <p className="th-lead">Each of them has the same four parts:</p>
        <ul className="th-parts"><li>an untrusted controller (the "AI");</li><li>a simple, verifiable fallback;</li>
          <li>a guard that judges every command and bounds whatever drives the actuator;</li><li>an actuator that fails safe on its own when its commander goes silent.</li></ul>
        <p className="th-lead">The switching logic is one piece of code, <code>vl::Simplex</code> in <Code p="simplex.hpp" />. It decides the
        deadline, the bench, the rejoin, the lockout, the validated envelope and the clinician's takeover. Each therapy contributes only its own rules:
        what an unacceptable command is, and the envelope. Every device AI runs in its own security type with its own uid; the kernel refuses it
        everything but its inputs and its own command slot. Thresholds and models are illustrative.</p>
        <div className="th-tblwrap"><table className="tbl th-tbl">
          <thead><tr><th>Therapy</th><th>Patient model</th><th>The AI (stand-in)</th><th>The guard's rules</th><th>Fallback</th><th>On QNX</th><th>Code</th></tr></thead>
          <tbody>
            <tr><td>Fluid and blood</td><td>Pulse (hemorrhage)</td><td>MLP, v1/v2, signed updates</td><td>range, plausibility, under-dosing (hypotensive, tachycardic, mean gap), volume cap, step limit, low-response alarm</td><td>PI to the MAP order</td><td><code>vl-controller</code> uid 1001; guardian frame loop</td><td><Code p="vitalloop.hpp" /></td></tr>
            <tr className="th-sub"><td>+ norepinephrine</td><td>Pulse</td><td>from the same AI</td><td>drug library (soft 30 / hard 77 µg/min), 2 µg/min per minute, MAP ceiling, fluid first</td><td>the guardian's own step</td><td>pump channel 2</td><td><Code p="druglib.hpp" /></td></tr>
            <tr><td>Ventilator</td><td>Pulse</td><td>FiO2/PEEP on SpO2</td><td>lung-protective limits, plateau and driving pressure, no-breath and high-pressure alarms, hyperoxia ceiling, lockout</td><td>ARDSnet PEEP/FiO2 table</td><td><code>vl-ventctl</code> (<code>vl-bedctl vent</code>) uid 1004</td><td><Code p="bedside.hpp" /></td></tr>
            <tr className="th-here"><td><Link to="/therapies?panel=anes" onClick={() => toPanel('anes')}>Anesthesia (propofol)</Link></td><td>Pulse for the circulation; Eleveld PK and BIS model for depth</td><td>PI on BIS 50 with feed-forward; the anesthetist induces</td><td>drug library (200/250 µg/kg/min), step limit, no rise below BIS 40, not easing off below 40 or lightening above 60 for 30 s, awareness alarm at BIS above 60 for 60 s, hypotension interlock gated by depth; vasopressin as second line</td><td>the model's maintenance rate for Ce50</td><td><code>vl-anesctl</code> (<code>vl-bedctl anes</code>) uid 1009; guardian frame loop</td><td><Code p="anesthesia.hpp" /></td></tr>
            <tr><td><Link to="/arm">Surgical arm</Link></td><td>planar 3-joint arm, Kelvin-Voigt tissue, a vessel that tears (and starts a Pulse hemorrhage)</td><td>a 4 mm dissection; fault: a 9 mm registration error</td><td>at 1 kHz: 10 ms deadline, speed limit, depth (tissue force) limit, forbidden region of the vessel wall plus 5 mm; a bench when it keeps pushing into a limit for 50 ms</td><td>hold and withdraw at 3 mm/s</td><td><code>vl-armctl</code> uid 1008 at 1 kHz; guardian thread at priority 44</td><td><Code p="arm.hpp" /></td></tr>
            <tr className="th-here"><td><Link to="/therapies?panel=ins" onClick={() => toPanel('ins')}>Insulin pump</Link></td><td>UVA/Padova T1D (simglucose adult#001, MIT licence)</td><td>basal modulation on the CGM plus meal boluses</td><td>predictive low-glucose suspend counting the insulin on board, max basal 4×, bolus only with a meal (carbohydrate / ICR × 1.2, max 10 U), IOB cap 12 U, bench when dosing above basal while CGM &lt; 90 for 15 min</td><td>the scheduled basal</td><td><code>vl-insctl</code> (<code>vl-bedctl insulin</code>) uid 1010; guardian frame loop</td><td><Code p="insulin.hpp" /></td></tr>
            <tr className="th-here"><td><Link to="/therapies?panel=knee" onClick={() => toPanel('knee')}>Knee exoskeleton</Link></td><td>single-joint knee, gravity and damping</td><td>PD exercise 90 to 10 degrees</td><td>at 1 kHz: 10 ms deadline, 25 N m, 3 rad/s, a damped wall at 5–115 degrees, a bench when it keeps pushing into the wall for 50 ms</td><td>hold the leg (gravity compensation and damping)</td><td><code>vl-kneectl</code> uid 1011 at 1 kHz; guardian thread at priority 44</td><td><Code p="exo.hpp" /></td></tr>
          </tbody></table></div>
        <p className="th-note">All of them switch through <Code p="simplex.hpp" />. A PCA pump (fentanyl, with the respiratory interlock) completes the ward bed. Above: three of them, each replayed from its recorded QNX 8.0 run (the frames the dashboard served).</p>
        <p className="th-more">The surgical arm: its 1 kHz guard against a 9 mm registration error, side by side with the same run with the arm's guard off (the vessel tears). <Link to="/arm">Two QNX 8.0 runs, side by side</Link></p>
      </section>}
    </div>
  );
}
