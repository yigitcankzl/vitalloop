// The recorded QNX runs (docs/qnx-runs/*.json: the dashboard's /history, saved by tests/qnx_fault_run.py) and what a page may
// honestly show from them. A recording can be absent, unreadable, without the device's frames, or partial (a run that stalled
// saved fewer frames). Pages then say "QNX recording pending" and the reason, never made-up frames. Port of web/rec.js.
import { useEffect, useState } from 'react';

// dev: the Vite server maps /docs to the repository; built: web/app/index.html sits two levels below the repository root
export const REPO = import.meta.env.DEV ? '/' : '../../';
export const GITHUB = 'https://github.com/yigitcankzl/vitalloop';
export const RUNS = REPO + 'docs/qnx-runs/';
export const doc = (p: string) => REPO + 'docs/' + p;          // doc('risk.md'), doc('media/apnea.gif')
export const runLog = (name: string) => RUNS + name + '.txt';  // the run's log
export const END = 2400;  // the runner's last frame (VL_END default in tests/qnx_fault_run.py)

export type Frame = { t: number; event?: string; [k: string]: any };
export type Rec = { file: string; frames: Frame[] | null; why: string; end: number | null; partial: boolean; cover?: string };

export const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(Math.abs(s) % 60)).padStart(2, '0')}`;

const cache = new Map<string, Promise<Rec>>();
/** file: 'secure-rogue-signal.json'. Never throws; frames is null (with why) when the recording cannot be shown. */
export function load(file: string): Promise<Rec> {
  if (!cache.has(file)) cache.set(file, (async () => {
    const rec: Rec = { file, frames: null, why: '', end: null, partial: false };
    let r: Response;
    try { r = await fetch(RUNS + file); } catch { rec.why = 'not reachable'; return rec; }
    if (!r.ok) { rec.why = r.status === 404 ? 'not in this checkout yet' : `HTTP ${r.status}`; return rec; }
    let j: any;
    try { j = JSON.parse(await r.text()); } catch { rec.why = 'still being written (not complete JSON yet)'; return rec; }
    if (!Array.isArray(j) || !j.length || !j.every((f: any) => f && typeof f.t === 'number')) { rec.why = 'no frames in it'; return rec; }
    rec.frames = j; rec.end = j[j.length - 1].t; rec.partial = rec.end! < END - 2;
    return rec;
  })());
  return cache.get(file)!;
}
/** useRun('secure-rogue-signal.json') -> undefined while loading, then the Rec */
export function useRun(file: string | null | undefined): Rec | undefined {
  const [rec, set] = useState<Rec>();
  useEffect(() => { let on = true; set(undefined); if (file) load(file).then(r => on && set(r)); return () => { on = false; }; }, [file]);
  return rec;
}
// The device's frames from the bench event that starts it ("fault injected: <ev>"); null when the event is not in the recording.
export function since(fr: Frame[], ev: string, key: string): Frame[] | null {
  const i = fr.findIndex(f => f.event && f.event.includes('fault injected: ' + ev));
  if (i < 0) return null;
  const out = fr.slice(i).filter(f => f[key]);
  return out.length ? out : null;
}
const injected = (rec: Rec, fault: string) => rec.frames!.find(f => f.event && f.event.includes('fault injected: ' + fault));
// frames that run up to the fault's scheduled time (within 2 s) end because the target stopped answering at the fault
export const stalledAt = (rec: Rec, at?: number | null) => at != null && rec.end! >= at - 2;
export const endsBefore = (rec: Rec, fault: string, at?: number | null) => !!(rec.frames && rec.partial && !injected(rec, fault) && !stalledAt(rec, at));
export function ending(rec: Rec, fault: string, at?: number | null): string {
  if (!rec.partial) return '';
  const inj = injected(rec, fault);
  if (!inj && stalledAt(rec, at)) return `no frames after ${mmss(rec.end!)}: the target stopped answering when ${fault} was due (${mmss(at!)})`;
  return inj ? `no frames after ${mmss(rec.end!)}, ${Math.round(rec.end! - inj.t)} s after ${fault} was injected (the run's end is ${mmss(END)})`
             : `frames end at ${mmss(rec.end!)}, before ${fault}: QNX recording pending`;
}
/** events repeat their source ("anesthesia: anesthesia …"); show it once */
export const cleanEvent = (s: string) => s.replace(/(^|· )(\w+): (?=\2 )/gi, '$1');
