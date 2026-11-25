// #/qnx: how QNX 8.0 makes the untrusted AI safe. One row per QNX feature VitalLoop uses: what it stops, the recorded line
// that shows it (docs/qnx-runs/, quoted verbatim, with its line number) and the source line, both on GitHub. Under it the
// architecture, the CPU-hog twin and the kernel trace. ?to=<id> scrolls to a row or section (twin, trace); ?part=twin shows
// the twin alone (scripts/render-media.sh renders docs/twin-cpu-hog.png from it).
import { useEffect } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useReducedMotion } from 'motion/react';
import { runLog } from '../lib/rec';
import Diagram from './qnx/Diagram';
import Twin from './Twin';
import Trace from './Trace';
import './qnx/qnx.css';

const GH = 'https://github.com/yigitcankzl/vitalloop/blob/main/';
type Feature = { id: string; name: string; term: string; stops: string; log: string; lines: [n: number, text: string][]; result?: string; src: [path: string, line: number][] };

// Every quote is the recording's line as committed (leading spaces trimmed); every number in `result` is in that recording.
const FEATURES: Feature[] = [
  { id: 'secpol', name: 'Security policy: a type and a uid per process', term: 'secpol · setuid', stops: 'an AI signalling the pump, the guardian or the fallback, or opening a command slot that is not its own',
    log: 'secure-rogue-signal', lines: [[7, '903s  primary: rogue-signal: SIGSTOP guardian refused (Operation not permitted) · SIGKILL pump refused (Operation not permitted) · SIGSTOP fallback refused (Operation not permitted) · open fallback slot refused (Operation not permitted)']],
    result: 'the same attack without the policy: 62% hypotensive after the bleed began (1:00); with it, 0%', src: [['policy/vitalloop.pol', 587], ['qnx/vl_controller.cpp', 64]] },
  { id: 'resmgr', name: 'Message passing and resource managers', term: 'resmgr_attach · /dev/infusion/*', stops: 'a direct path from an AI to a device: each AI writes only its own slot under /dev/infusion/, and only the guardian opens the actuators',
    log: 'or-full', lines: [[18, '523s  arm AI: arm-rogue: /dev/arm0 refused (Operation not permitted) · /dev/infusion/primary refused (Operation not permitted) · /dev/pump0 refused (Operation not permitted)']],
    src: [['qnx/common.hpp', 134], ['qnx/vl_guardian.cpp', 2137]] },
  { id: 'p39', name: 'Priority ceiling for unprivileged threads', term: 'procnto -P39', stops: 'an AI raising its own priority above the guardian (40) and its watchdog (39)',
    log: 'secure-escalate', lines: [[8, '903s  primary: escalate: priority 63 refused (Operation not permitted), spinning at 38 instead']], src: [['scripts/build-image.sh', 33]] },
  { id: 'plan', name: 'SCHED_FIFO priority plan and the guardian\'s watchdog', term: 'SCHED_FIFO · SIGKILL', stops: 'a runaway AI starving the guardian: the guardian outranks every AI, so its watchdog still runs and kills the runaway',
    log: 'twin-cpu-hog', lines: [[12, '907s  watchdog: hung primary killed (pid 1159186)'], [18, 'L: hypotension (MAP<65) 62% of the run after bleeding starts, nadir 33.1, MAP at the end 38.3 (the pump stopped itself at 912 s; the guardian never ran again)'], [19, 'R: hypotension 1%, nadir 64.6, MAP at the end 78.6']],
    result: 'with the plan the runaway is killed by the watchdog 6 frames after the fault (1.2 s wall); flat priorities: 62% hypotensive, ends at MAP 38', src: [['qnx/common.hpp', 50], ['qnx/vl_guardian.cpp', 1925]] },
  { id: 'slm', name: 'SLM restarts, state in shared memory', term: 'SLM · shm_open', stops: 'a crashed guardian leaving the pump unguarded: SLM starts it again and it restores its state from shared memory',
    log: 'secure-1cpu-all-faults', lines: [[16, '803s  guardian restarted: state of t=800 restored from shared memory (infused 33 mL, fallback active, model v1)'], [58, 'guardian-crash  guardian restarted            2    0.65  fallback  <= 2.0 s ok']],
    result: 'guardian restarted after its crash in the 14-fault run, within its 2 s budget', src: [['qnx/vitalloop-secpol.slm.xml', 49], ['qnx/vl_guardian.cpp', 362]] },
  { id: 'sporadic', name: 'Sporadic scheduling for the network-facing dashboard', term: 'SCHED_SPORADIC', stops: 'a network flood on the dashboard taking CPU from the device: its HTTP threads get 10 ms per 50 ms, then drop below every device process',
    log: 'qnx-os-evidence', lines: [[52, 'vl-monitor: HTTP threads SCHED_SPORADIC, priority 12, low 6, budget 10 ms per 50 ms']],
    result: '5,782 requests served during a network flood: none failed (1,365 refused by design), no missed deadline', src: [['qnx/vl_monitor.cpp', 199]] },
  { id: 'qtd', name: 'Signed binaries in a QNX Trusted Disk', term: 'QTD · ed448', stops: 'a tampered binary: a changed block no longer matches its signed hash, so it cannot be read or run',
    log: 'qtd-signed-binaries', lines: [[31, 'read REFUSED: /data/vault/bin/vl-guardian (cat: /data/vault/bin/vl-guardian: Input/output error)']], src: [['scripts/qtd-demo.sh', 16]] },
  { id: 'fsencrypt', name: 'Encrypted black-box archive', term: 'fsencrypt · AES-256-XTS', stops: 'reading the patient records at rest while their encryption domain is locked',
    log: 'vault-fsencrypt', lines: [[17, 'cat: /data/vault/blackbox/blackbox.log: Permission denied']], src: [['scripts/vault-demo.sh', 23]] },
  { id: 'pf', name: 'Packet filter, default-deny inbound', term: 'io-sock pf', stops: 'inbound network traffic other than the operator\'s ssh and the bench dashboard from the QEMU host',
    log: 'qnx-os-evidence', lines: [[94, 'block drop in log all']], result: 'the rules as loaded on the target', src: [['qnx/pf.conf', 6]] },
  { id: 'tracelogger', name: 'Kernel event trace', term: 'tracelogger · procnto-smp-instr', stops: 'nothing by itself: it shows the plan working, from the kernel\'s side (the trace is below)',
    log: 'trace-cpu-hog-plan', lines: [[15, 'in that second of spinning the kernel still dispatches the guardian 22 times and the patient model 29 times:']], src: [['qnx/vitalloop-secpol.slm.xml', 43], ['scripts/kev-timeline.py', 1]] },
];

const ghLog = (log: string, n: number) => `${GH}docs/qnx-runs/${log}.txt#L${n}`;

export default function Qnx() {
  const [q] = useSearchParams(), to = q.get('to'), reduced = useReducedMotion();
  // ?to=<id>: once the page has laid out, bring the row or section into view (the old #/twin and #/trace land here)
  useEffect(() => {
    if (!to) return;
    const id = setTimeout(() => document.getElementById(to)?.scrollIntoView({ block: 'start', behavior: reduced ? 'auto' : 'smooth' }), 250);
    return () => clearTimeout(id);
  }, [to]);   // eslint-disable-line react-hooks/exhaustive-deps
  if (q.get('part') === 'twin') return <Twin />;
  return (
    <div className="qx">
      <div className="wrap">
        <header className="ph">
          <h1>How QNX makes it safe</h1>
          <p className="lede">The AI is untrusted. The guardian that bounds it is only as good as the isolation around it, and that isolation is
            enforced by the QNX 8.0 kernel, not by the application. Each row: a QNX feature VitalLoop uses, what it stops, the line in a recorded
            run on QNX 8.0 that shows it, and the source line.</p>
          <p className="facts">All of it at once: 14 faults and attacks injected into one secured run, and the patient survives, 0% hypotension, every reaction within budget (<a href={runLog('secure-1cpu-all-faults')}>log</a>).</p>
        </header>

        <table className="qx-tbl">
          <caption className="qx-sr">QNX 8.0 features VitalLoop uses, with their recorded evidence and source lines</caption>
          <thead><tr><th scope="col">QNX feature</th><th scope="col">What it stops</th><th scope="col">Recorded on QNX 8.0</th><th scope="col">Source</th></tr></thead>
          <tbody>{FEATURES.map(f => (
            <tr key={f.id} id={f.id}>
              <th scope="row"><span className="qx-name">{f.name}</span><code className="qx-term">{f.term}</code></th>
              <td data-k="Stops">{f.stops}</td>
              <td data-k="Recorded">
                {f.lines.map(([n, text]) => (
                  <blockquote key={n} className="qx-q" cite={ghLog(f.log, n)}><code>{text}</code>
                    <a href={ghLog(f.log, n)} target="_blank" rel="noopener">{f.log}.txt line {n}</a></blockquote>
                ))}
                {f.result && <p className="qx-res">{f.result}</p>}
              </td>
              <td data-k="Source"><ul className="qx-src">{f.src.map(([p, n]) => (
                <li key={p}><a href={`${GH}${p}#L${n}`} target="_blank" rel="noopener"><code>{p}:{n}</code></a></li>))}</ul></td>
            </tr>
          ))}</tbody>
        </table>
        <p className="cap">Recorded on QNX 8.0 x86_64 in QEMU; patient times are simulated, reaction times are host wall seconds (one frame is 0.2 s wall).
          Not used, after checking: adaptive partitioning (discontinued in QNX 8.0) and HAM (deprecated; PLMS is its replacement). The attacks themselves,
          each recorded with and without its protection, are on <Link to="/attack">Attacks</Link>.</p>

        <section className="qx-how" aria-labelledby="qx-how-h">
          <h2 id="qx-how-h">How the pieces fit</h2>
          <p className="qx-sub">Every command from an AI passes the guardian; a simpler fallback takes over on any fault; the kernel refuses every other path.</p>
          <Diagram />
        </section>
      </div>
      <Twin />
      <Trace />
    </div>
  );
}
