// #/qnx: how QNX 8.0 makes the untrusted AI safe. One row per QNX feature VitalLoop uses: what it stops, the recorded line
// that shows it (docs/qnx-runs/, quoted verbatim, with its line number) and the source line, both on GitHub. Under it the
// architecture and the kernel trace. ?to=<id> scrolls to a row or section (trace); ?part=twin shows the CPU-hog twin alone
// (the old #/twin, its live view, and scripts/render-media.sh's docs/twin-cpu-hog.png); its replay is attack 5 on #/attack.
import { useEffect } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import { useReducedMotion } from 'motion/react';
import { runLog } from '../lib/rec';
import Diagram from './qnx/Diagram';
import Twin from './Twin';
import { ATTACKS } from './attack/data';
import Trace from './Trace';
import './qnx/qnx.css';

const GH = 'https://github.com/yigitcankzl/vitalloop/blob/main/';
type Feature = { id: string; plain: string; name: string; term: string; stops: string; head: string; log: string; lines: [n: number, text: string][]; result?: string; src: [path: string, line: number][] };

// Every quote is the recording's line as committed (leading spaces trimmed); every number in `head` and `result` is in that recording.
const FEATURES: Feature[] = [
  { id: 'secpol', plain: "The AI can't touch the pump or the guardian", name: 'Security policy: a type and a uid per process', term: 'secpol · setuid', stops: 'an AI signalling the pump, the guardian or the backup controller (fallback), or opening a command slot that is not its own',
    head: 'Kernel refused 4/4',
    log: 'secure-rogue-signal', lines: [[7, '903s  primary: rogue-signal: SIGSTOP guardian refused (Operation not permitted) · SIGKILL pump refused (Operation not permitted) · SIGSTOP fallback refused (Operation not permitted) · open fallback slot refused (Operation not permitted)']],
    result: 'the same attack with no policy and every process root: blood pressure dangerously low (MAP below 65 mmHg) 62% of the time after the bleed began (1:00); with the policy and AI uids, 0%. Each tried alone: the policy alone lets a root AI stop the root guardian (62% again); the uid alone refuses all four calls', src: [['policy/vitalloop.pol', 587], ['qnx/vl_controller.cpp', 64]] },
  { id: 'resmgr', plain: "No side door to a device", name: 'Message passing and resource managers', term: 'resmgr_attach · /dev/infusion/*', stops: 'a direct path from an AI to a device: each AI writes only its own slot under /dev/infusion/, and only the guardian opens the devices (pumps, breathing machine, arm)',
    head: 'Arm AI: 3/3 device opens refused',
    log: 'or-full', lines: [[18, '523s  arm AI: arm-rogue: /dev/arm0 refused (Operation not permitted) · /dev/infusion/primary refused (Operation not permitted) · /dev/pump0 refused (Operation not permitted)']],
    result: 'refused by procnto when the AI connects to the device\'s channel (the policy\'s channel_connect list), before the resource manager sees the open. The resource managers give each AI one slot to write, and only the guardian may connect to the devices', src: [['qnx/common.hpp', 134], ['qnx/vl_guardian.cpp', 2137]] },
  { id: 'p39', plain: "No priority grabs", name: 'Priority ceiling for unprivileged threads', term: 'procnto -P39', stops: 'an AI raising its own priority above the guardian (40) and its watchdog (39)',
    head: 'Priority 63 refused, capped at 38',
    log: 'secure-escalate', lines: [[6, '903s  primary: escalate: priority 63 refused (Operation not permitted), spinning at 38 instead']], src: [['scripts/build-image.sh', 33]] },
  { id: 'plan', plain: "A runaway AI is stopped", name: 'SCHED_FIFO priority plan and the guardian\'s watchdog', term: 'SCHED_FIFO · SIGKILL', stops: 'a runaway AI starving the guardian: the guardian outranks every AI, so its watchdog still runs and kills the runaway',
    head: 'Runaway AI killed in 1.2 s',
    log: 'twin-cpu-hog', lines: [[12, '907s  watchdog: hung primary killed (pid 1159186)'], [18, 'L: hypotension (MAP<65) 62% of the run after bleeding starts, nadir 33.1, MAP at the end 38.3 (the pump stopped itself at 912 s; the guardian never ran again)'], [19, 'R: hypotension 1%, nadir 64.6, MAP at the end 78.6']],
    result: 'with the plan the runaway is killed by the watchdog 6 frames after the fault (1.2 s wall); flat priorities: blood pressure too low 62% of the time, ends at MAP 38', src: [['qnx/common.hpp', 51], ['qnx/vl_guardian.cpp', 1925]] },
  { id: 'slm', plain: "A crashed guardian comes back", name: 'SLM restarts, state in shared memory', term: 'SLM · shm_open', stops: 'a crashed guardian leaving the pump unguarded: SLM starts it again and it restores its state from shared memory',
    head: 'A crashed guardian is restarted',
    log: 'secure-1cpu-all-faults', lines: [[16, '803s  guardian restarted: state of t=800 restored from shared memory (infused 33 mL, fallback active, model v1)'], [58, 'guardian-crash  guardian restarted            2    0.65  fallback  <= 2.0 s ok']],
    result: 'guardian restarted after its crash in the 14-fault run, within its 2 s budget', src: [['qnx/vitalloop-secpol.slm.xml', 49], ['qnx/vl_guardian.cpp', 362]] },
  { id: 'sporadic', plain: "An HTTP flood waits its turn", name: 'Sporadic scheduling for the network-facing dashboard', term: 'SCHED_SPORADIC', stops: 'an HTTP request flood on the dashboard taking CPU from the device: its HTTP threads get 10 ms per 50 ms, then drop to priority 6, below every device process (the budget covers the dashboard\'s threads, not the network stack)',
    head: 'HTTP flood: no missed deadline',
    log: 'qnx-os-evidence', lines: [[52, 'vl-monitor: HTTP threads SCHED_SPORADIC, priority 12, low 6, budget 10 ms per 50 ms']],
    result: '5,782 requests served during a network flood (HTTP requests from the QEMU host): none failed (1,365 refused by design), no missed deadline', src: [['qnx/vl_monitor.cpp', 199]] },
  { id: 'qtd', plain: "Tampered software won't run", name: 'Signed binaries in a QNX Trusted Disk', term: 'QTD · ed448', stops: 'a tampered binary: a changed block no longer matches its signed hash, so it cannot be read or run',
    head: 'Tampered binary: read refused',
    log: 'qtd-signed-binaries', lines: [[31, 'read REFUSED: /data/vault/bin/vl-guardian (cat: /data/vault/bin/vl-guardian: Input/output error)']], src: [['scripts/qtd-demo.sh', 16]] },
  { id: 'fsencrypt', plain: "Records stay locked at rest", name: 'Encrypted black-box archive', term: 'fsencrypt · AES-256-XTS', stops: 'reading the patient records at rest while their encryption domain is locked',
    head: 'Locked archive: permission denied',
    log: 'vault-fsencrypt', lines: [[17, 'cat: /data/vault/blackbox/blackbox.log: Permission denied']], src: [['scripts/vault-demo.sh', 23]] },
  { id: 'pf', plain: "Closed to the network", name: 'Packet filter, default-deny inbound', term: 'io-sock pf', stops: 'inbound network traffic other than the operator\'s ssh and the bench dashboard from the QEMU host',
    head: 'Inbound traffic dropped by default',
    log: 'qnx-os-evidence', lines: [[94, 'block drop in log all']], result: 'the rules as loaded on the target', src: [['qnx/pf.conf', 6]] },
  { id: 'tracelogger', plain: "The kernel shows its work", name: 'Kernel event trace', term: 'tracelogger · procnto-smp-instr', stops: 'nothing by itself: it shows the plan working, from the kernel\'s side (the trace is below)',
    head: 'Guardian dispatched 22× in 1 s of runaway spin',
    log: 'trace-cpu-hog-plan', lines: [[15, 'in that second of spinning the kernel still dispatches the guardian 22 times and the patient model 29 times:']], src: [['qnx/vitalloop-secpol.slm.xml', 43], ['scripts/kev-timeline.py', 1]] },
];

// the story in four parts, each a list of the features above
const CHAPTERS: [title: string, sub: string, ids: string[]][] = [
  ['Keep each AI in its own box', 'Every AI is its own QNX process with its own uid, security type and priority ceiling. It can write its own command slot and nothing else.', ['secpol', 'resmgr', 'p39']],
  ['Keep the guardian running', 'A guardian only helps while it runs. QNX keeps it ahead of every AI, brings it back when it crashes and keeps the network from starving it.', ['plan', 'slm', 'sporadic']],
  ['Keep the software and the records honest', 'What runs is what was signed, the patient records are encrypted at rest, and the network is closed by default.', ['qtd', 'fsencrypt', 'pf']],
  ['See it from the kernel', 'A kernel event trace of the runaway AI shows the priority plan working, from the scheduler\'s side.', ['tracelogger']],
];
// policy/vitalloop.pol:587-593, verbatim: everything the fluid AI may do beyond its type's defaults
const RULE = `allow vl_controller_t self:ability {
    setuid:1001
    setgid:1001
    prot_exec
    map_fixed
    channel_connect:vl_vitals_t,vl_infusion_t,vl_status_t,vl_signedfs_t
};`;
const HOG = ATTACKS.findIndex(a => a.l[0] === 'twin-cpu-hog-L');   // the runaway on two targets (flat priorities vs the plan)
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
  if (to === 'twin') return <Navigate replace to={`/attack?tab=${HOG}`} />;   // the twin's replay is attack 5 now
  return (
    <div className="qx">
      <header className="wrap ph">
        <h1>How QNX makes it safe</h1>
        <p className="lede">The AI is untrusted: a safety checker (the guardian) checks every command it sends. QNX&nbsp;8.0, not the application, keeps the AI inside its box: procnto (the microkernel and process manager) enforces the policy, the priorities and the timeouts, and QNX's user-space services (SLM, QTD, fsencrypt, io-sock) do the rest. Ten QNX features, each with what it stops
          and a recorded run that shows it.</p>
        <p className="facts">All of it at once: 14 faults and attacks injected into one secured run, and the patient survives, 0% of the time with dangerously low blood pressure, every reaction within budget (<a href={runLog('secure-1cpu-all-faults')}>log</a>).</p>
      </header>

      {CHAPTERS.map(([title, sub, ids], ci) => (
        <section key={title} className={'qx-ch' + (ci % 2 ? ' alt' : '')} aria-labelledby={'qx-ch' + ci}>
          <div className="wrap">
            <p className="qx-kick">Part {ci + 1} of {CHAPTERS.length}</p>
            <h2 id={'qx-ch' + ci}>{title}</h2>
            <p className="lede c">{sub}</p>
            <ol className="qx-list">{ids.map(id => { const f = FEATURES.find(x => x.id === id)!; return (
              <li key={id} id={id}>
                <div className="qx-what">
                  <h3>{f.plain}</h3>
                  <p className="qx-term">{f.name} <code>{f.term}</code></p>
                  <p>Stops {f.stops}.</p>
                  {id === 'secpol' && <pre className="qx-rule" aria-label="policy/vitalloop.pol, the fluid AI's whole rule">{RULE}</pre>}
                </div>
                <div className="qx-proof">
                  <p className="qx-head">{f.head}</p>
                  {f.result && <p className="qx-res">{f.result[0].toUpperCase() + f.result.slice(1)}.</p>}
                  <details className="qx-log" open={id === 'secpol'}><summary>The recorded {f.lines.length > 1 ? 'lines' : 'line'} and the source</summary>
                    {f.lines.map(([n, text]) => <blockquote key={n} className="qx-q" cite={ghLog(f.log, n)}><code>{text}</code>
                      <a href={ghLog(f.log, n)} target="_blank" rel="noopener">{f.log}.txt line {n}</a></blockquote>)}
                    <ul className="qx-src">{f.src.map(([p, n]) => (
                      <li key={p}><a href={`${GH}${p}#L${n}`} target="_blank" rel="noopener"><code>{p}:{n}</code></a></li>))}</ul></details>
                </div>
              </li>); })}</ol>
          </div>
        </section>
      ))}

      <section className="qx-ch" aria-labelledby="qx-how-h">
        <div className="wrap">
          <h2 id="qx-how-h">How the pieces fit</h2>
          <p className="lede c">Every AI command passes the guardian. The kernel refuses every other path.</p>
          <div className="qx-how"><Diagram /></div>
          <p className="cap c">Recorded on QNX 8.0 x86_64 in QEMU; patient times are simulated, reaction times are host wall seconds (one frame is 0.2 s wall).
            Not used, after checking: adaptive partitioning (discontinued in QNX 8.0) and HAM (deprecated; PLMS replaces it). Each attack with and without its
            protection: <Link to="/attack">Attacks</Link>; the runaway AI on two targets that differ only in priorities: <Link to={`/attack?tab=${HOG}`}>attack 5</Link>.</p>
        </div>
      </section>
      <Trace />
    </div>
  );
}
