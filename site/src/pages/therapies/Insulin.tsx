// Insulin pump: ap-overdose.json (with the guard) against ap-overdose-unguarded.json (the whole guardian off), one frame per
// minute of the person's day (port of the 'ins' panel of web/devices.html).
import { useEffect, useMemo, useRef } from 'react';
import { useRun, type Frame, type Rec } from '../../lib/rec';
import { C, SRC_COL, events, frameAt, hatch, hhmm, runsOf, short, srcName } from './lib';
import { Plot } from './Plot';
import { Controls, Driver, EventList, HostCheck, Legend, Readouts, Recorded, Result, ticksOf, useReplay, type ResRow } from './parts';
import type { PanelProps } from '../Therapies';

type Day = Rec & { day: Frame[] | null; dayEnd?: Frame };
// The person's day: one frame per minute of it (vl-t1d advances one minute per frame and stops at minute 1440), the frame
// where each minute first appears. The first frames may still show the previous run's last minute (the minute then runs
// backwards): they are dropped; frames repeating a minute (after the day's end, after a stall or a guardian restart) are not
// counted again.
function dayOf(fr: Frame[]) {
  let ins = fr.filter(f => f.ins && f.ins.min > 0 && f.ins.min <= 1440);
  const back = ins.findIndex((f, i) => i < 10 && ins[i + 1] && ins[i + 1].ins.min < f.ins.min);
  if (back >= 0) ins = ins.slice(back + 1);
  const out: Frame[] = [];
  for (const f of ins) if (!out.length || f.ins.min > out[out.length - 1].ins.min) out.push(f);
  return out;
}
// each recording must be the run it is shown as: the guarded day with the guard on, the comparison with the guardian off
function asDay(rec: Rec, off: boolean): Day {
  const r: Day = { ...rec, day: null };  // a copy: the cached recording is shared with the other pages
  if (!r.frames) return r;
  r.day = dayOf(r.frames);
  const isOff = r.day.some(f => f.guarded === false || f.ins.src === 'unguarded');
  if (!r.day.length) r.why = 'no insulin-pump frames in it';
  else if (off !== isOff) r.why = off ? 'its frames show the guardian on (guarded: true), not the comparison run' : 'its frames show the guardian off, not the guarded run';
  if (r.why) r.frames = r.day = null;
  else { r.dayEnd = r.day![r.day!.length - 1]; r.partial = r.dayEnd.ins.min < 1439 /* a whole day ends in minute 23:59 */; r.end = r.dayEnd.t; r.cover = `partial: the day to ${hhmm(r.dayEnd.ins.min)} of 24:00`; }
  return r;
}
const sumOf = (x: Frame[]) => { const bg = x.map(f => f.ins.bg).filter(isFinite); return bg.length ? { min: Math.min(...bg), tir: bg.filter(v => v >= 70 && v <= 180).length / bg.length, low: bg.filter(v => v < 54).length / bg.length } : null; };
const upTo = (r: Day) => r.partial ? ` (to ${hhmm(r.dayEnd!.ins.min)}, partial)` : '';
const RMAX = 6;

function model(RG: Day, RU: Day) {
  const gi = RG.day || [], ui = RU.day || [];
  const main = gi.length ? gi : ui, all = gi.concat(ui);
  const t0 = Math.min(...[gi, ui].filter(x => x.length).map(x => x[0].t)), t1 = Math.max(...[gi, ui].filter(x => x.length).map(x => x[x.length - 1].t));
  // the panel's clock is the frame time t; the x axis is the minute of the day of the frame at t
  const xToT = (m: number) => main.reduce((b, f) => Math.abs(f.ins.min - m) < Math.abs(b.ins.min - m) ? f : b, main[0]).t;
  const sg = sumOf(gi), su = sumOf(ui);
  const summary = 'Insulin pump, recorded on QNX 8.0. ' + ([[sg, RG, 'With the guard'], [su, RU, 'Guardian off']] as const).map(([s, r, n]) =>
    s ? `${n}: ${(s.low * 100).toFixed(1)}% of the day below 54 mg/dL, lowest blood glucose ${s.min.toFixed(0)} mg/dL, ${Math.round(s.tir * 100)}% of the day in 70–180${upTo(r)}.` : `${n}: QNX recording pending.`).join(' ');
  const evFr = gi.length ? RG.frames! : RU.frames!, evEnd = main[main.length - 1].t;  // events of the day (not after its last minute)
  const evs = events(evFr.filter(f => f.t <= evEnd), /^insulin: (?!insulin (suspended|resumed))|ins-|meal/);  // suspends: the shaded periods
  const minOfT = (tt: number) => { const f = frameAt(main, tt); return f ? f.ins.min as number : 0; };
  const bgMax = Math.max(250, Math.ceil(Math.max(...all.map(f => f.ins.bg).filter(isFinite)) / 50) * 50);
  const susp = runsOf(gi, f => f.ins.min, f => f.ins.susp ? 1 : null);
  const xt: [number, string][] = []; for (let h = 0; h <= 24; h += 3) xt.push([h * 60, hhmm(h * 60)]);
  const gapOf = (r: Day, who: string) => r.day && r.partial ? [hatch(r.dayEnd!.ins.min, 1440, `${who}: no frames after ${hhmm(r.dayEnd!.ins.min)}: QNX recording pending`)] : [];
  const marks: any[] = ([[420, 'breakfast 50 g'], [720, 'lunch 70 g'], [1140, 'dinner 80 g']] as const).map(([m, l]) => ({ x: m, label: l, color: C.mark }))
    .concat(evs.filter(e => /fault injected|fallback engaged|locked out/.test(e.text)).map(e => ({ x: minOfT(e.t), text: e.text,
      label: /injected/.test(e.text) ? (/ins-overdose/.test(e.text) ? 'AI output ×4' : short(e.text)) : '', color: /injected/.test(e.text) ? C.low : C.fb })) as any);
  // where a partial day's frames end: the hatched stretch of the tracks says so (no label above the plot)
  const spec = {
    x0: 0, x1: 1440, xticks: xt, markRows: 2, marks,
    tracks: [
      { h: 230, lo: -8, hi: bgMax, ticks: [0, 54, 70, 180, bgMax], title: 'blood glucose (mg/dL, bench truth)', bands: [{ lo: 70, hi: 180, fill: C.band }],
        hatch: gi.length ? gapOf(RG, 'guarded') : gapOf(RU, 'guardian off'),
        lines: [{ v: 70, color: C.warn, label: '70', dash: [2, 3] }, { v: 54, color: C.low, label: '54', below: true, dash: [2, 3] }],
        series: [{ pts: ui.map(f => [f.ins.min, f.ins.bg]), color: C.u, dash: [6, 4] }, { pts: gi.map(f => [f.ins.min, f.ins.bg]), color: C.g }] },
      { h: 90, lo: 0, hi: RMAX, ticks: [0, 2, 4, 6], title: 'insulin rate, with the guard (U/h)', spans: susp.map(r => ({ a: r.a, b: r.b, fill: 'rgba(184,110,0,.30)' })),
        hatch: gapOf(RG, 'guarded'),
        series: [{ pts: gi.map(f => [f.ins.min, Math.min(f.ins.rate * 60, RMAX + 1)]), color: C.prop, w: 1 }],
        caps: gi.filter(f => f.ins.rate * 60 > RMAX).map(f => ({ x: f.ins.min, label: `${f.ins.rate.toFixed(1)} U`, color: C.prop })) },
      { h: 14, lo: 0, hi: 1, side: 'driver', hatch: gapOf(RG, 'guarded'), strip: runsOf(gi, f => f.ins.min, f => f.ins.src).map(r => ({ a: r.a, b: r.b, color: SRC_COL[r.k] || C.none })) },
    ] };
  // the frame of a day at minute m (null past its last recorded minute)
  const atMin = (fr: Frame[], m: number) => fr.length && m <= fr[fr.length - 1].ins.min + .5 ? fr.reduce((b, f) => Math.abs(f.ins.min - m) < Math.abs(b.ins.min - m) ? f : b, fr[0]) : null;
  const tip = (m: number): string[] => {
    const g = atMin(gi, m), u = atMin(ui, m), out = [hhmm(Math.round(m))];
    if (g) out.push(`guarded BG ${g.ins.bg.toFixed(0)}, ${(g.ins.rate * 60).toFixed(2)} U/h${g.ins.susp ? ', suspended' : ''}`); else if (gi.length) out.push('guarded: no frame');
    if (u) out.push(`guardian off BG ${u.ins.bg.toFixed(0)}`); else if (ui.length) out.push('guardian off: no frame');
    return out;
  };
  // opens on the guard's first reaction after the fault (its bench), else on the fault
  const react = evs.find(e => /fallback engaged|locked out/.test(e.text)) || evs.find(e => /fault injected/.test(e.text));
  return { RG, RU, gi, ui, t0, t1, xToT, sg, su, summary, evs, minOfT, spec, tip, at: react ? react.t : null, ticks: ticksOf(marks) };
}
type M = ReturnType<typeof model>;

// one run's row of the result strip
const head = (s: ReturnType<typeof sumOf>, r: Day, label: string, tone: 'ok' | 'bad'): ResRow => s ? { label, cells: [
  { n: `${(s.low * 100).toFixed(1)}%`, tone, text: 'of the day below 54 mg/dL' },
  { n: `${s.min.toFixed(0)} mg/dL`, text: 'lowest blood glucose' + (s.min < .5 ? ", the model's floor (simglucose holds glucose at 0)" + (tone === 'bad' ? ', guardian off' : '') : '') },
  { n: `${Math.round(s.tir * 100)}%`, text: `of the day in 70–180${upTo(r)}` },
] } : { label, pending: <> (<code>{r.file}</code>: {r.why})</> };
const bgc = (v: number) => v < 54 ? 'bad' : v < 70 ? 'warn' : v > 180 ? 'warn' : 'ok';

// constant, so the handover marker is measured only when the driver changes
const SEAT_AI = <>AI<em>vl-insctl, uid 1010</em></>, SEAT_FB = <>backup<em>the scheduled basal</em></>;
function Replay({ m, qt, auto }: { m: M; qt: number | null; auto: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const r = useReplay({ t0: m.t0, t1: m.t1, at: m.at, qt, auto, ref });
  const { gi, ui, RG, RU } = m, min = m.minOfT(r.t);
  // a side whose day ended earlier than the clock shows nothing, not its last frame
  const fg = gi.length && r.t <= gi[gi.length - 1].t + 1 ? frameAt(gi, r.t) : null, fu = ui.length && r.t <= ui[ui.length - 1].t + 1 ? frameAt(ui, r.t) : null;
  const gI = fg && fg.ins, uI = fu && fu.ins, none = (x: Day) => x.day ? 'no frames' : 'pending';
  return (
    <div ref={ref}>
      <Result rows={[head(m.sg, RG, 'With the guard, on QNX 8.0', 'ok'), head(m.su, RU, 'Guardian off (comparison)', 'bad')]} />
      {/* the transport runs on the chart's axis: the minute of the day, to 24:00 */}
      <Controls r={r} marks={m.ticks} axis={{ t: min, from: m.minOfT(m.t0), to: 1440, fmt: hhmm, seek: x => r.seek(m.xToT(x)) }} />
      <div className="th-body">
        <div className="th-chart">
          <Plot spec={m.spec} cursor={min} tip={m.tip} onSeek={x => r.jump(m.xToT(x))} summary={m.summary} />
          <Legend items={[['line', C.g, 'blood sugar, with the guard'], ['dash', C.u, 'blood sugar, guardian off'], ['box', 'rgba(11,122,75,.3)', '70–180 mg/dL'], ['dot', C.warn, '70'], ['dot', C.low, '54'],
            ['line', C.prop, 'insulin rate, with the guard (U/h; boluses in U)'], ['box', 'rgba(184,110,0,.45)', 'suspended'], ['vm', C.fb, 'AI taken off']]} />
        </div>
        <div className="th-side">
          <div className="screen th-dev">
            <Driver id="ins" src={gI ? gI.src : null} susp={!!(gI && gI.susp)} none={none(RG)} what="With the guard, insulin is driven by"
              ai={SEAT_AI} fb={SEAT_FB} />
            <Readouts rows={[
              ['Time of day', hhmm(min)], ['Insulin rate (guard)', gI ? (gI.rate * 60).toFixed(2) + ' U/h' : '-', gI && gI.susp ? 'warn' : 'pump'],
              ['Blood sugar, with the guard', gI ? gI.bg.toFixed(0) + ' mg/dL' : none(RG), gI ? bgc(gI.bg) : ''], ['Blood sugar, guardian off', uI ? uI.bg.toFixed(0) + ' mg/dL' : none(RU), uI ? bgc(uI.bg) : ''],
              ['Insulin on board (guard)', gI ? gI.iob.toFixed(2) + ' U' : '-', '', true],
            ]} />
          </div>
          <EventList evs={m.evs} t={r.t} fmt={e => hhmm(m.minOfT(e.t))} />
        </div>
      </div>
    </div>
  );
}

export default function Insulin({ qt, auto, onSettled, head }: PanelProps) {
  const a = useRun('ap-overdose.json'), b = useRun('ap-overdose-unguarded.json');
  useEffect(() => { if (a && b) onSettled(); }, [a, b]);
  const st = useMemo(() => {
    if (!a || !b) return null;
    const RG = asDay(a, false), RU = asDay(b, true);
    return { RG, RU, m: RG.day || RU.day ? model(RG, RU) : null };
  }, [a, b]);
  return head(!st ? undefined : st.m ? <Recorded recs={[st.RG, st.RU].filter(r => r.day)} /> : null,
    !st ? null : st.m ? <Replay m={st.m} qt={qt} auto={auto} />
      : <HostCheck h={{ check: "Check: the AI's output ×4 (a units confusion) through lunch.", without: 'BG 0 mg/dL', with: 'BG no lower than 99 mg/dL', also: "the AI's normal day is 98% in 70–180" }} recs={[st.RG, st.RU]} />);
}
