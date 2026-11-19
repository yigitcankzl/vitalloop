// The replay timeline under the wall display: who drove each device over the run (lanes read from the frames), the acts of
// the kernel and the watchdog, and the injected faults. The marker travels with the clock; a fault's marker lights when the
// clock reaches it. The lanes are scrubbed by pointer with a range input laid over them; the keyboard's slider is the
// transport's, above the lanes.
import { memo, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref } from 'react';
import { mmss } from '../../lib/rec';
import { FAULT, HIT, SHORT, type Model } from './model';

export type TimelineApi = { set: (t: number) => void };
const FONT = '500 12px "Barlow SC", "Barlow", system-ui, sans-serif';
let meas: CanvasRenderingContext2D | null = null;
// the two label rows: ROW px apart (12 px text needs 13), and at least GAP px between two labels in one row
const ROW = 13, GAP = 14;
const textW = (s: string) => { meas = meas || document.createElement('canvas').getContext('2d'); meas!.font = FONT; return meas!.measureText(s).width; };

const Lanes = memo(function Lanes({ M }: { M: Model }) {
  const pc = (tt: number) => (tt - M.t0) / (M.axisEnd - M.t0) * 100;
  return (
    <>
      {M.lanes.map(L => (
        <div className="or-lane" key={L.name}>
          {L.segs.map((s, k) => <i key={k} data-st={s.st} style={{ left: Math.max(0, pc(s.a)) + '%', width: Math.max(0, pc(s.b) - Math.max(0, pc(s.a))) + '%' }} />)}
        </div>
      ))}
      {M.axisEnd > M.t1 && <div className="or-noframes" style={{ left: pc(M.t1 + .5) + '%' }}><span>no frames</span></div>}
    </>
  );
});

export default function Timeline({ M, t, flagged, api, onSeek, onFly }: { M: Model; t: number; flagged: Set<string>; api: Ref<TimelineApi>; onSeek: (v: number) => void; onFly: (v: number) => void }) {
  const track = useRef<HTMLDivElement>(null), cursor = useRef<HTMLDivElement>(null), veil = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(0), [fonts, setFonts] = useState(0), [tip, setTip] = useState<string>();
  const pc = (tt: number) => (tt - M.t0) / (M.axisEnd - M.t0) * 100;
  useLayoutEffect(() => {
    const el = track.current!; setW(el.clientWidth);
    const ro = new ResizeObserver(() => setW(el.clientWidth)); ro.observe(el);
    if (document.fonts) document.fonts.ready.then(() => setFonts(1));
    return () => ro.disconnect();
  }, []);
  // the marker and the veil over what has not happened yet follow the clock every animation frame, outside React
  useImperativeHandle(api, () => ({ set(tt: number) {
    const x = pc(tt) + '%';
    if (cursor.current) cursor.current.style.left = x;
    if (veil.current) { veil.current.style.left = x; veil.current.style.right = Math.max(0, 100 - pc(M.t1 + .5)) + '%'; }
  } }), [M]);
  useEffect(() => { (api as any).current?.set(t); }, [M]);  // eslint-disable-line

  // the fault labels: plain names (the slug is in the tooltip), on two rows, each in the first row where it fits
  const marks = useMemo(() => {
    const rowEnd = [-Infinity, -Infinity];
    return M.faults.map(x => {
      const fl = flagged.has(x.name), px = pc(x.t) / 100 * W, nm = SHORT[x.name] || x.name, label = fl ? `${nm}  ◆ runner flag` : nm;
      const tw = textW(label), right = px + 3 + tw > W - 2;
      // no room in either row (a narrow screen): the marker without its label; the tooltip still names it
      const x0 = right ? px - 3 - tw : px + 3, row = !W ? -1 : rowEnd[0] < x0 - GAP ? 0 : rowEnd[1] < x0 - GAP ? 1 : -1;
      if (row >= 0) rowEnd[row] = right ? px : x0 + tw;
      return { ...x, fl, label, x0, row, pct: pc(x.t), title: `${mmss(x.t)}: ${FAULT[x.name] || x.name} (fault injected: ${x.name})` };
    });
  }, [M, W, flagged, fonts]);  // eslint-disable-line
  // time ticks every 5 min; on a narrow track every 10, 15 or 30, so the labels never run together
  const ticks = useMemo(() => {
    const need = textW('00:00') + 8, px = (st: number) => st / (M.axisEnd - M.t0) * W;
    const every = [300, 600, 900, 1800].find(st => px(st) >= need) || 1800, out: number[] = [];
    for (let m = Math.ceil(M.t0 / every) * every; m <= M.axisEnd; m += every) out.push(m);
    return out;
  }, [M, W, fonts]);
  const cur = [...M.faults].reverse().find(x => x.t <= t);
  // a phone has no room for every label: only the fault the clock is on (or, before the first, the next one) is named
  const narrow = W > 0 && W < 500, solo = narrow ? (cur || M.faults[0]) : null;

  return (
    <div className="or-tl">
      <div className="or-tl-names" aria-hidden="true">
        {M.lanes.map(L => <span key={L.name}>{L.name}</span>)}<span>Kernel, watchdog</span>
      </div>
      <div className="or-tl-track" ref={track}>
        <div className="or-tl-flabels">
          {marks.map(m => (narrow ? solo && m.t === solo.t && m.name === solo.name : m.row >= 0) && (
            <button type="button" key={m.name + m.t} className={'or-fl' + (narrow ? ' or-solo' : '') + (m.fl ? ' or-flag' : '') + (t >= m.t ? ' or-lit' : '') + (t >= m.t && t - m.t < HIT ? ' or-now' : '')}
              style={narrow ? (m.pct > 50 ? { right: (100 - m.pct) + '%', marginRight: 4 } : { left: m.pct + '%', marginLeft: 4 }) : { left: m.x0, top: m.row * ROW }} title={m.title} aria-label={`Go to ${m.title}`} onClick={() => onFly(m.t + 2)}>{m.label}</button>
          ))}
        </div>
        <div className="or-tl-lanes" role="img" aria-label={M.label}>
          <Lanes M={M} />
          <div className="or-lane or-lane-k">
            {M.marks.map((k, j) => <i key={j} data-k={k.kind} className={t >= k.t && t - k.t < HIT ? 'or-now' : ''} style={{ left: pc(k.t) + '%' }} />)}
          </div>
          <div className="or-veil" ref={veil} />
        </div>
        {marks.map(m => <i key={m.name + m.t} className={'or-fline' + (m.fl ? ' or-flag' : '') + (t >= m.t ? ' or-lit' : '') + (t >= m.t && t - m.t < HIT ? ' or-now' : '')}
          style={{ left: m.pct + '%', top: narrow ? 4 : (m.row === 1 ? ROW : 0) + 9 }} />)}
        <div className="or-cursor" ref={cursor} />
        <input className="or-scrub" type="range" tabIndex={-1} aria-hidden="true" min={M.t0} max={M.t1} step={1} value={Math.round(t)} title={tip}
          aria-valuetext={`${mmss(t)}, ${Math.round(t)} s` + (cur ? `, after ${cur.name}` : '')} style={{ width: pc(M.t1) + '%' }}
          onChange={e => onSeek(+e.target.value)}
          onMouseMove={e => {  // the timeline's tooltip: the injected fault nearest the pointer, with its slug
            const mx = e.clientX - track.current!.getBoundingClientRect().left;
            const near = M.faults.reduce((b, x) => { const d = Math.abs(pc(x.t) / 100 * W - mx); return d < b.d ? { x, d } : b; }, { x: null as any, d: 12 }).x;
            setTip(near ? `${mmss(near.t)}: ${FAULT[near.name] || near.name} (fault injected: ${near.name})` : undefined);
          }}
          onKeyDown={e => { if (e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { e.preventDefault(); onSeek(t + (e.key === 'ArrowRight' ? 10 : -10)); } }} />
      </div>
      <div className="or-tl-axis" aria-hidden="true">
        {ticks.map(m => <span key={m} style={pc(m) > 97 ? { right: 0 } : { left: pc(m) + '%', transform: 'translateX(-50%)' }}>{mmss(m)}</span>)}
      </div>
    </div>
  );
}
