// Anesthesia: or-anesthesia.json, the anesthetic's frames from the induction (port of the 'anes' panel of web/devices.html).
import { useEffect, useMemo, useRef } from 'react';
import { END, ending, mmss, since, useRun, type Rec } from '../../lib/rec';
import { C, SRC_COL, events, frameAt, hatch, runsOf, short, srcName } from './lib';
import { Plot } from './Plot';
import { Controls, Driver, EventList, HostCheck, Legend, Readouts, Recorded, useReplay } from './parts';
import type { PanelProps } from '../Therapies';

const alarmText = (a: string) => a && a !== 'none' ? a.replace(/_/g, ' ') : '';  // the frames carry "none" when there is no alarm

function model(rec: Rec) {
  const fr = rec.frames!, an = since(fr, 'induction', 'anes')!;
  const first = an[0].t, t0 = Math.max(fr[0].t, first - 60), t1 = rec.end!, xEnd = rec.partial ? Math.max(t1, END) : t1;
  const evs = events(fr.filter(f => f.t >= t0), /anes|induction/i);
  const settled = an.filter(f => f.t >= first + 600), bis = settled.map(f => f.anes.bis).filter(isFinite);
  const benches = evs.filter(e => /fallback engaged/.test(e.text)).length, locked = evs.some(e => /locked out/.test(e.text));
  const mapMin = Math.min(...an.map(f => f.map).filter(isFinite));
  const till = rec.partial ? ` (to ${mmss(t1)}, partial)` : '';
  const inBand = bis.length ? Math.round(100 * bis.filter(b => b >= 40 && b <= 60).length / bis.length) : 0;
  const summary = `Anesthesia, recorded on QNX 8.0${till}: BIS ${bis.length ? `${Math.min(...bis).toFixed(1)} to ${Math.max(...bis).toFixed(1)} from 10 minutes after the induction, ${inBand}% of the time in 40-60` : 'not settled yet'}; ` +
    `the AI benched ${benches} times${locked ? ', then locked out' : ''}; lowest MAP ${mapMin.toFixed(0)} mmHg. ${ending(rec, 'anes-hang')}`;
  const maxP = Math.max(20, Math.ceil(Math.max(...an.map(f => f.anes.propofol).filter(isFinite)) / 5) * 5);
  const xt: [number, string][] = []; for (let m = Math.ceil(t0 / 300) * 5; m * 60 <= xEnd; m += 5) xt.push([m * 60, m + ' min']);
  const gap = rec.partial ? [hatch(t1, xEnd, `no frames after ${mmss(t1)}: QNX recording pending`)] : [];
  // labels: the scenario's faults; lines only: the guard's reactions (amber: benched or locked out, blue: rejoined)
  const marks = evs.filter(e => /fault injected|fallback engaged|locked out|rejoined|watchdog/.test(e.text) && !/kept over/.test(e.text)).map(e => ({ x: e.t, text: e.text,
    label: /fault injected/.test(e.text) ? short(e.text) : '', color: /fault injected/.test(e.text) ? C.mark : /rejoined/.test(e.text) ? C.ai : C.fb }));
  const spec = {
    x0: t0, x1: xEnd, xticks: xt, markRows: 2, marks,
    tracks: [
      { h: 200, gap: 30, lo: 0, hi: 100, ticks: [20, 40, 50, 60, 80], title: 'BIS (depth of anesthesia)', bands: [{ lo: 40, hi: 60, fill: C.band }], hatch: gap,
        lines: [{ v: 50, color: C.axis, label: 'target 50' }], series: [{ pts: an.map(f => [f.t, f.anes.bis]), color: C.bis }] },
      { h: 80, gap: 30, lo: 0, hi: maxP, ticks: [0, maxP / 2, maxP], title: 'propofol (mg/min)', hatch: gap, series: [{ pts: an.map(f => [f.t, f.anes.propofol]), color: C.prop }] },
      { h: 90, gap: 16, lo: 40, hi: 120, ticks: [40, 65, 100], title: 'MAP (mmHg)', hatch: gap, lines: [{ v: 65, color: C.axis, label: 'floor 65', below: true }],
        series: [{ pts: fr.filter(f => f.t >= t0).map(f => [f.t, f.map]), color: C.map }] },
      { h: 14, lo: 0, hi: 1, side: 'driver', hatch: gap, strip: runsOf(an, f => f.t, f => f.anes.src).map(r => ({ a: r.a, b: r.b, color: SRC_COL[r.k] || C.none })) },
    ] };
  const tip = (x: number): string[] | null => {
    if (x > t1 + 1) return [`${mmss(x)}  no frames: the recording ends at ${mmss(t1)}`];
    const f = frameAt(fr, x);
    return f && f.t >= first && f.anes ? [`${mmss(f.t)}  ${srcName(f.anes.src)}`, `BIS ${f.anes.bis.toFixed(1)}`, `propofol ${f.anes.propofol.toFixed(2)} mg/min`, `MAP ${f.map.toFixed(0)} mmHg`] : f ? [`${mmss(f.t)}  not induced yet`] : null;
  };
  // opens on the first alarm after the AI starts aiming too deep (anes-deep), else on that fault, else on the induction
  const deep = an.find(f => f.event && f.event.includes('fault injected: anes-deep'));
  const at = deep ? (an.find(f => f.t >= deep.t && alarmText(f.anes.alarm)) || deep).t : first;
  return { fr, first, t0, t1, evs, bis, inBand, benches, locked, mapMin, till, summary, spec, tip, at, ticks: marks.map(m => m.x) };
}

// constant, so the handover marker is measured only when the driver changes
const SEAT_AI = <>AI<em>vl-anesctl, uid 1009</em></>, SEAT_FB = <>fallback<em>the model's maintenance rate</em></>;
function Replay({ m, qt, auto }: { m: ReturnType<typeof model>; qt: number | null; auto: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const r = useReplay({ t0: m.t0, t1: m.t1, at: m.at, qt, auto, ref });
  const f = frameAt(m.fr, r.t), a = f && f.t >= m.first && f.anes, al = a ? alarmText(a.alarm) : '';
  return (
    <div ref={ref}>
      <dl className="th-heads">
        <div><dt>BIS from 10 min after the induction{m.till}</dt><dd>{m.bis.length ? <><b className="num">{Math.min(...m.bis).toFixed(1)}-{Math.max(...m.bis).toFixed(1)}</b><span>{m.inBand}% of the time in 40-60</span></> : <b className="th-pend">not reached in this recording</b>}</dd></div>
        <div><dt>The guard{m.till}</dt><dd><b className="num">{m.benches}x</b><span>AI benched{m.locked ? ', then locked out' : ''}</span></dd></div>
        <div><dt>Lowest MAP after the induction{m.till}</dt><dd><b className="num">{m.mapMin.toFixed(0)} mmHg</b><span>floor 65</span></dd></div>
      </dl>
      <Controls r={r} text={`${mmss(r.t)} / ${mmss(m.t1)}`} ticks={m.ticks} />
      <div className="th-body">
        <div className="th-chart">
          <Plot spec={m.spec} cursor={r.t} tip={m.tip} onSeek={r.jump} summary={m.summary} />
          <Legend items={[['line', C.bis, 'BIS'], ['box', 'rgba(11,122,75,.3)', '40-60 band'], ['dash', C.axis, 'target 50 / MAP floor 65'], ['line', C.prop, 'propofol (mg/min)'],
            ['line', C.map, 'MAP'], ['box', C.ai, 'AI drives'], ['box', C.fb, 'fallback drives'], ['vm', C.fb, 'AI benched'], ['vm', C.ai, 'AI rejoined']]} />
        </div>
        <div className="th-side">
          <div className="screen th-dev">
            <Driver id="anes" src={a ? a.src : null} none="not induced yet" what="Propofol driven by"
              ai={SEAT_AI} fb={SEAT_FB} />
            <Readouts rows={a ? [
              ['BIS', a.bis.toFixed(1), a.bis < 40 || a.bis > 60 ? 'warn' : 'ok'], ['Propofol', a.propofol.toFixed(2) + ' mg/min', 'pump'],
              ['MAP', f!.map.toFixed(0) + ' mmHg', f!.map < 65 ? 'bad' : 'ok'], ['Vasopressin', a.vaso > 0 ? a.vaso.toFixed(2) + ' µg/min' : 'off'],
              ['Anesthesia alarm', al || 'none', al ? 'warn' : '', true],
            ] : [['BIS', '-'], ['Propofol', '-'], ['MAP', '-'], ['Vasopressin', '-'], ['Anesthesia alarm', '-', '', true]]} />
          </div>
          <EventList evs={m.evs} t={r.t} fmt={e => mmss(e.t)} />
        </div>
      </div>
    </div>
  );
}

export default function Anes({ qt, auto, onSettled, head }: PanelProps) {
  const loaded = useRun('or-anesthesia.json');
  useEffect(() => { if (loaded) onSettled(); }, [loaded]);
  const st = useMemo(() => {
    if (!loaded) return null;
    const rec = { ...loaded };  // the cached recording is shared with the other pages: never changed here
    const an = rec.frames && since(rec.frames, 'induction', 'anes');
    if (!an) { if (rec.frames && !rec.why) rec.why = "no anesthesia frames after the bench's 'fault injected: induction'"; return { rec, m: null }; }
    return { rec, m: model(rec) };
  }, [loaded]);
  return head(!st ? undefined : st.m ? <Recorded recs={[st.rec]} /> : null,
    !st ? null : st.m ? <Replay m={st.m} qt={qt} auto={auto} />
      : <HostCheck h={{ check: 'Check: the AI aims for BIS 20 (too deep).', without: 'BIS 27', with: 'BIS no lower than 38.6', also: 'benched, back in the 40-60 band' }} recs={[st.rec]} />);
}
