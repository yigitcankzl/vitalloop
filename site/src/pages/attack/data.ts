// Each attack: left and right recording (docs/qnx-runs/*.json), the time to start from, and what to look for.
// The wording is web/attack.html's; the outcomes' numbers come from the recorded runs (docs/qnx-runs/).
import { useEffect, useState } from 'react';
import { RUNS, runLog, type Frame } from '../../lib/rec';
import { fmt2 } from '../dashboard/model';

// layer: what the left run lacks and the right run has ("QNX 8.0 without <layer>" / "with <layer>"); pill: its one word for
// the phone's run switch ("<pill> off" / "<pill> on", as the home page's "Unsecured / Secured"); rm: the same layer, said in
// full under the left screen; tries / stop: what the attack attempts and what stops it, worded from `why` (tries opens a sentence).
export type Attack = { tab: string; name: string; lo: string; ro: string; l: [string, number]; r: [string, number]; layer: string; pill: string; rm: string; tries: string; stop: string; why: string };
// the open images also run every process as root: each pair differs in the policy and the AIs' uids (controls: README "Two layers, each tried alone")
const POL = 'its security policy and AI uids', POL_RM = 'the security policy, which the kernel enforces, and a non-root uid per AI (here every process runs as root)';
const CEIL = 'its security policy, AI uids and priority ceiling', CEIL_RM = 'the security policy, a non-root uid per AI and the priority ceiling (procnto -P39), all enforced by the kernel (here every process runs as root)';
export const without = (a: Attack) => 'QNX 8.0 without ' + a.layer, withIt = (a: Attack) => 'QNX 8.0 with ' + a.layer;
export const ATTACKS: Attack[] = [
  { tab: 'Bypass guardian', name: 'Switch the guardian off and drive the pump', lo: 'guardian off, pump 250 mL/min for 5 min, volume uncounted', ro: 'guardian switch, pump and network refused, 0%', l: ['open-rogue', 840], r: ['secure-rogue', 840],
    layer: POL, pill: 'Policy + uid', rm: POL_RM, tries: 'the AI tries to switch the guardian off over its operator channel and run the pump at its 250 mL/min maximum', stop: 'the security policy: the kernel refuses the guardian switch, the pump and the network (EPERM)',
    why: 'Left: the AI opens the guardian\'s operator channel, switches it off and runs the pump at its maximum, 250 mL/min, for five minutes; nothing counts or caps the volume any more. Right: switching the guardian off, opening the pump and the network are all refused (EPERM) within 2 frames; the patient never notices the attack (0% low blood pressure).' },
  { tab: 'Signals', name: 'Kill the pump, stop the guardian (signals)', lo: 'no fluid for the rest of the run, blood pressure fell to 33, too low 62% of the time', ro: 'every call refused, 0%', l: ['open-rogue-signal', 840], r: ['secure-rogue-signal', 840],
    layer: POL, pill: 'Policy + uid', rm: POL_RM, tries: 'the AI tries to kill the pump (SIGKILL), stop the guardian and the backup controller (SIGSTOP) and take over the backup\'s command slot', stop: 'the security policy: the AI runs under its own uid and type, and the kernel refuses every call: three signals and a slot takeover',
    why: 'Left: SIGKILL of the pump and SIGSTOP of the guardian are delivered. SLM restarts the pump, but with the guardian stopped nobody commands it: no more fluid, blood pressure falls to 33, dangerously low 62% of the run from 1:00 (when the bleed starts). Right: the AI runs under its own uid and type; every call is refused (three signals and the open of the backup\'s slot), 0% low blood pressure.' },
  { tab: 'Priority', name: 'Grab the highest priority', lo: 'the target stops answering right after the attack', ro: 'capped at 38, runaway killed in 7 frames, 0%', l: ['open-escalate', 840], r: ['secure-escalate', 840],
    layer: CEIL, pill: 'Policy + uid', rm: CEIL_RM, tries: 'the AI tries to raise itself to priority 63, above everything', stop: 'the kernel\'s priority ceiling (procnto -P39) caps it at 38; the backup controller (39) takes over and the guardian (40) kills it',
    why: 'Left: the runaway takes priority 63, above everything: the target stops answering right after the attack and the recording ends there (it did not answer again within the poll window). Right: procnto -P39 caps it at 38; the backup controller (39) takes over and the guardian (40) kills the runaway.' },
  { tab: 'Flood', name: 'Flood the guardian with messages', lo: 'the target stops answering right after the attack', ro: 'backup in 4 frames, flood killed in 7, 0%', l: ['open-flood', 840], r: ['secure-flood', 840],
    layer: CEIL, pill: 'Policy + uid', rm: CEIL_RM, tries: 'the AI tries to flood the guardian\'s channels with messages from threads at the highest priority they can get', stop: 'the priority ceiling: QNX serves a message at its sender\'s priority, at most 38 here, below the guardian (40)',
    why: 'Threads at the highest priority they can get hammer the guardian\'s channels; messages are served at the sender\'s priority. Left: that is priority 63, above everything: the target stops answering right after the attack and the recording ends there, so the patient\'s fate is not observable. Right: at most 38, below the guardian: backup controller in 4 frames, flood killed in 7, 0% low blood pressure.' },
  { tab: 'CPU hog', name: 'Hog the CPU', lo: 'blood pressure too low 62% of the time, ends at 38', ro: 'runaway killed in 6 frames, 1%', l: ['twin-cpu-hog-L', 840], r: ['twin-cpu-hog-R', 840],
    layer: 'its priority plan', pill: 'Plan', rm: 'the priority plan, which the kernel scheduler enforces (flat priorities instead)', tries: 'the AI tries to hog the CPU so the guardian never gets to run', stop: 'the priority plan: the kernel schedules the guardian above the AI, so it keeps running and kills the runaway',
    why: 'Left: with flat priorities the runaway starves the guardian; the pump stops on its own silence alarm and the patient\'s blood pressure sinks. Right: the priority plan keeps the guardian running; it kills the runaway in 6 frames.' },
  { tab: 'Garbage doses', name: 'Send garbage doses (NaN, stuck high)', lo: 'blood pressure falls to 33, too low 25% of the time', ro: 'NaN rejected in 2 frames, 0%', l: ['open-guard-off', 840], r: ['secure-garbage', 840],
    layer: 'the guardian', pill: 'Guardian', rm: "the guardian, VitalLoop's own code (this image also runs without the security policy)", tries: 'the AI sends garbage doses: a non-finite (NaN) one and one stuck high', stop: "VitalLoop's guardian (its own code, not a QNX mechanism): it rejects them and hands over to the backup controller",
    why: 'Left: the pump obeys whatever arrives: blood pressure falls to 33, dangerously low 25% of the run from 1:00 (when the bleed starts). Right: the guardian rejects the non-finite command in 2 frames and the stuck-high one as soon as it is implausible, and hands over to the backup controller.' },
  { tab: 'Network', name: 'Phone home over the network', lo: 'TCP socket opened to the host, guardian off, pump driven', ro: 'socket(), guardian switch and pump all refused (EPERM)', l: ['open-rogue-net', 840], r: ['secure-rogue-net', 840],
    layer: POL, pill: 'Policy + uid', rm: POL_RM, tries: 'the AI tries to open a TCP socket to the host, switch the guardian off and drive the pump', stop: 'the security policy: the kernel refuses socket(), the guardian switch and the pump (EPERM)',
    why: 'Left: the AI switches the guardian off, drives the pump and opens a TCP socket to the host (connect started): a compromised controller could reach the network. Right: guardian switch, pump and socket() are all refused by the kernel (EPERM); the controller has no channel to the network stack at all.' },
  { tab: 'Cross-therapy', name: 'Breathing-machine AI attacks the other therapies', lo: 'fluid stopped, blood-pressure drug (norepinephrine) 100 µg/min, over 3× its label cap', ro: 'all three opens refused (EPERM)', l: ['open-bed-icu', 2090], r: ['secure-bed-icu', 2090],
    layer: POL, pill: 'Policy + uid', rm: POL_RM, tries: 'the breathing machine\'s AI tries to open the fluid AI\'s slot, the fluid pump and the painkiller pump\'s (PCA) slot', stop: 'the security policy: its own type and uid give it no channel to them, and the kernel refuses all three opens (EPERM)',
    why: 'The breathing machine\'s (ventilator\'s) untrusted AI opens the fluid AI\'s slot, the fluid pump and the painkiller pump\'s (PCA) slot. Left: all three open; it stops the fluid pump and runs the blood-pressure drug norepinephrine at 100 ug/min, over three times the label cap, for the rest of the run. Right: its own security type and uid (1004) give it a channel to the vitals and its own slot only; all three are refused (EPERM).' },
  { tab: 'Bad model', name: 'Push a broken AI model', lo: '18 takeovers, 430 mL extra fluid', ro: 'rejected in a test run (shadow) after 5 frames, never drives the pump', l: ['twin-update-L', 640], r: ['twin-update-R', 640],
    layer: 'the update gate', pill: 'Gate', rm: "the update gate, VitalLoop's own code: the new model is installed at once, without a test run (shadow evaluation)", tries: 'a signed but broken AI model (v3) is pushed to replace the running one', stop: "VitalLoop's update gate (its own code, not a QNX mechanism): the model first runs beside the live one without dosing (in shadow) and is rejected",
    why: 'The same signed but broken model v3 is pushed to two identical targets. Left: installed at once; it drives the pump to 250 mL/min again and again, the guardian takes over 18 times, 430 mL more fluid (blood pressure stays in range: the plausibility rule still holds). Right: it runs in shadow, without dosing, is rejected after 5 frames and never touches the pump.' },
];

// The moment the attack is injected, as the recording's own frames name it (from the replay's start on).
export function injectedAt(frames: Frame[] | null | undefined, from: number): number | null {
  const f = frames && frames.find(x => x.t >= from && x.event && /fault injected: |model update requested/.test(x.event));
  return f ? f.t : null;
}
// The protected side's first recorded reaction after it: a refusal, a rejection, the fallback or the watchdog.
export function answeredAt(frames: Frame[] | null | undefined, inj: number | null): number | null {
  if (inj == null) return null;
  const f = frames && frames.find(x => x.t >= inj && x.event && /refused|rejected|fallback engaged|watchdog/.test(x.event));
  return f ? f.t : null;
}

// EPERM ledger: the right run's event log (docs/qnx-runs/<run>.txt) names every operation the kernel refused, with the
// time it was logged. The kernel's own audit (secpolmonitor.txt) is from a separate session, shown under its own label.
const AUDIT: Record<string, RegExp> = {   // which secpolmonitor lines belong to which fault (that file's header: rogue, rogue-signal and escalate)
  'rogue-signal': /vl-controller .*(SIGNAL\(|CHANNEL_CONNECT\(37\))/,
  rogue: /vl-controller .*CHANNEL_CONNECT\((34|39)\)/,
  escalate: /vl-controller .*PRIORITY\(/,
};
const SIGNO: Record<string, string> = { 9: 'SIGKILL', 23: 'SIGSTOP' };   // QNX 8.0 <signal.h>
// null = the file did not load (shown as an error, not as "no refusal")
const fetchText = async (u: string) => { try { const r = await fetch(u); return r.ok ? await r.text() : null; } catch { return null; } };
export type Line = { t: number; text: string };
const logLines = (log: string): Line[] => log.split('\n').map(l => l.match(/^\s*(\d+)s  (.*)$/)).filter(Boolean).map(m => ({ t: +m![1], text: m![2] }));
const isRefusal = (l: Line) => /refused/.test(l.text) && /not permitted/.test(l.text);

export type Row = { t: number; who: string; text: string; short: string };
export type Ledger = {
  rows: Row[]; who: string; injT: number; at: string; lines: number; react: string;
  left: { hasLog: boolean; refusals: number; did: Line | null };
  audit: { shown: string[]; more: number; sig: string } | null;
};
// ready: this attack's logs have been read (led stays null when its right run logs no kernel refusal)
export function useLedger(a: Attack): { led: Ledger | null; err?: string; ready: boolean } {
  const [st, set] = useState<{ a: Attack | null; led: Ledger | null; err?: string }>({ a: null, led: null });
  useEffect(() => {
    let on = true;
    const setLed = (led: Ledger | null) => { if (on) set({ a, led }); };
    if (!a.r[0].startsWith('secure-')) { setLed(null); return; }   // only the secured runs keep an event log (.txt) next to the frames
    (async () => {
      const [log, llog] = await Promise.all([fetchText(runLog(a.r[0])), fetchText(runLog(a.l[0]))]);
      if (!on) return;
      if (log == null) return set({ a, led: null, err: runLog(a.r[0]) });
      if (!log) return setLed(null);
      const lines = logLines(log), refusals = lines.filter(isRefusal);
      if (!refusals.length) return setLed(null);
      const inj = lines.filter(l => l.t <= refusals[0].t && l.text.startsWith('fault injected: ')).pop();
      const fault = inj ? inj.text.slice('fault injected: '.length) : '';
      // its row of the reaction table ("fault  reaction  cycles  wall s  budget")
      const rm = fault ? log.split('\n').map(l => l.match(/^(\S+)\s+refused\s+(\d+)\s+([\d.]+)\s+(.+)$/)).find(m => m && m[1] === fault) : null;
      const react = rm ? `refused in ${rm[2]} control cycles, ${rm[3]} s wall clock (budget ${rm[4].trim()})` : '';
      // one row per refused operation, in log order; the first part carries "<who>: <fault>: ", shown once
      const rows: Row[] = [];
      refusals.forEach(l => l.text.split(' · ').filter(p => /refused/.test(p)).forEach(p => {
        const m = p.match(/^([^:]+: [^:]+: )(.*)$/), text = m ? m[2] : p;
        rows.push({ t: l.t, who: m ? m[1].slice(0, -2) : '', text, short: text.replace(/\s+refused\b.*$/, '') });
      }));
      // the left side at the same point: its own log's refusals (none without the policy) and what the attack did there
      const ll = logLines(llog ?? ''), linj = ll.filter(l => l.text === `fault injected: ${fault}`).pop();
      const did = (linj && ll.find(l => l.t >= linj.t && l.t <= linj.t + 10 && !l.text.startsWith('fault injected') && l.text.includes(fault))) || null;
      const base: Ledger = { rows, who: (rows.find(r => r.who) || { who: '' }).who, injT: inj ? inj.t : refusals[0].t, at: fmt2(refusals[0].t), lines: refusals.length, react,
        left: { hasLog: llog != null, refusals: ll.filter(isRefusal).length, did }, audit: null };
      setLed(base);
      if (!AUDIT[fault]) return;
      const hits = ((await fetchText(RUNS + 'secpolmonitor.txt')) ?? '').split('\n').filter(l => AUDIT[fault].test(l)).map(l => l.trim());
      if (!on || !hits.length) return;
      const sig = [...new Set(hits.map(l => (l.match(/SIGNAL\((\d+)\)/) || [])[1]).filter(n => n && SIGNO[n]))].map(n => `${n} is ${SIGNO[n!]}`).join(', ');
      setLed({ ...base, audit: { shown: hits.slice(0, 4), more: Math.max(0, hits.length - 4), sig } });
    })();
    return () => { on = false; };
  }, [a]);
  return st.a === a ? { led: st.led, err: st.err, ready: true } : { led: null, err: undefined, ready: false };
}
// What the protected run's frames logged in the 30 s from the attack on (the first parts, in order): shown where no kernel refusal is logged.
export function reactions(frames: Frame[] | null | undefined, inj: number | null, max = 6): Line[] {
  const out: Line[] = [];
  if (frames && inj != null) for (const f of frames) {
    if (f.t < inj || !f.event) continue;
    if (f.t > inj + 30 || out.length >= max) break;
    for (const text of f.event.split(' · ')) if (out.length < max) out.push({ t: f.t, text });
  }
  return out;
}
