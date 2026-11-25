// The architecture, alive once when it scrolls into view: commands travel from the AIs to the guardian, bounded commands go on
// to the devices and the patient, the vitals loop back, and the direct path to /dev/pump0 is tried and bounces off with EPERM.
// The drawing is the old page's; the packets are an overlay and leave it as it was.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { animate, useInView, useReducedMotion } from 'motion/react';

const GREY = '#5f6d6c', GREEN = '#0f766e', RED = '#b8321f', BLUE = '#50605f', INK = '#0e1a1b';
// the wires, in the order the story is told
const WIRES: { id: string; d: string; stroke: string; w: number; dash?: string; marker?: string; cap?: boolean }[] = [
  { id: 'c1', d: 'M340 144 H468', stroke: GREY, w: 2, marker: 'hm-ar' },
  { id: 'c2', d: 'M340 224 H410 V190 H468', stroke: GREY, w: 2, marker: 'hm-ar' },
  { id: 'c3', d: 'M340 304 H420 V236 H468', stroke: GREY, w: 2, marker: 'hm-ar' },
  { id: 'b1', d: 'M850 123 H958', stroke: GREEN, w: 2.4, marker: 'hm-ag' },
  { id: 'b2', d: 'M850 191 H958', stroke: GREEN, w: 2.4, marker: 'hm-ag' },
  { id: 'b3', d: 'M850 259 H958', stroke: GREEN, w: 2.4, marker: 'hm-ag' },
  { id: 'd1', d: 'M1160 123 H1190 V170 H1212', stroke: GREY, w: 2 },
  { id: 'd2', d: 'M1160 191 H1212', stroke: GREY, w: 2 },
  { id: 'd3', d: 'M1160 259 H1190 V212 H1212', stroke: GREY, w: 2 },
  { id: 'v', d: 'M1293 254 V398 H200 V358', stroke: BLUE, w: 1.8, dash: '2 5', marker: 'hm-ar', cap: true },
  { id: 'x', d: 'M322 110 C 420 50, 900 50, 1040 92', stroke: RED, w: 2, dash: '6 5', marker: 'hm-arr' },
  // the fallback writes its own slot (/dev/infusion/fallback); the guardian applies it when the AI is benched (docs/qnx-design.md)
  { id: 'f', d: 'M810 304 V290', stroke: GREEN, w: 2.4, marker: 'hm-ag' },
];
// packets: wire, start and end time (s), colour, and the stretch of the wire they cover
const PK: { wire: string; t0: number; t1: number; col: string; a?: number; b?: number; fade?: boolean }[] = [
  { wire: 'c1', t0: 0, t1: .8, col: INK }, { wire: 'c2', t0: .14, t1: .94, col: INK }, { wire: 'c3', t0: .28, t1: 1.08, col: INK },
  { wire: 'b1', t0: 1.4, t1: 2.0, col: GREEN }, { wire: 'b2', t0: 1.5, t1: 2.1, col: GREEN }, { wire: 'b3', t0: 1.6, t1: 2.2, col: GREEN },
  { wire: 'd1', t0: 2.1, t1: 2.6, col: GREY }, { wire: 'd2', t0: 2.2, t1: 2.6, col: GREY }, { wire: 'd3', t0: 2.3, t1: 2.8, col: GREY },
  { wire: 'v', t0: 2.9, t1: 4.5, col: BLUE },
  { wire: 'x', t0: 4.7, t1: 5.5, col: RED, a: 0, b: .985 }, { wire: 'x', t0: 5.5, t1: 6.0, col: RED, a: .985, b: .8, fade: true },
];
const CHECK = [1.08, 1.45], HIT = [5.5, 6.1], DUR = 6.2;
const TRAIL = [0, .035, .07];
const io = (p: number) => (p < .5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2), out = (p: number) => 1 - (1 - p) ** 3;

export default function Diagram() {
  const svg = useRef<SVGSVGElement>(null);
  const seen = useInView(svg, { once: true, amount: .55 });
  const still = useReducedMotion();
  const [idle, setIdle] = useState(true);
  const run = useRef<{ stop: () => void } | null>(null);

  const frame = useCallback((now: number) => {
    const el = svg.current; if (!el) return;
    PK.forEach((p, i) => {
      const path = el.querySelector<SVGPathElement>(`[data-w="${p.wire}"]`)!, len = path.getTotalLength();
      const raw = (now - p.t0) / (p.t1 - p.t0), act = raw > 0 && raw < 1;
      TRAIL.forEach((lag, j) => {
        const c = el.querySelector<SVGCircleElement>(`[data-p="${i}-${j}"]`)!;
        const q = Math.max(0, Math.min(1, raw - lag / (p.t1 - p.t0) * (p.fade ? 0 : 1)));
        const e = p.fade ? out(q) : p.wire === 'x' ? q * q : io(q);
        const pt = path.getPointAtLength(len * ((p.a ?? 0) + ((p.b ?? 1) - (p.a ?? 0)) * e));
        c.setAttribute('cx', String(pt.x)); c.setAttribute('cy', String(pt.y));
        c.setAttribute('opacity', String(act ? [1, .45, .2][j] * (p.fade ? 1 - q : 1) : 0));
      });
    });
    // the guardian checks: its outline thickens for a moment
    const k = (now - CHECK[0]) / (CHECK[1] - CHECK[0]), g = el.querySelector('[data-g]')!;
    g.setAttribute('stroke-width', String(k > 0 && k < 1 ? 1.5 + 3 * Math.sin(Math.PI * k) : 1.5));
    // the refusal: the EPERM label stamps and the pump's outline goes red for a moment
    const h = (now - HIT[0]) / (HIT[1] - HIT[0]), hit = h > 0 && h < 1;
    (el.querySelector('[data-eperm]') as SVGGElement).style.transform = hit ? `scale(${1 + .16 * (1 - out(h))})` : '';
    el.querySelector('[data-eperm] rect')!.setAttribute('fill', hit && h < .45 ? '#f5cbc2' : '#fbebe7');
    const pump = el.querySelector('[data-pump]')!;
    pump.setAttribute('stroke', hit ? RED : '#c2cfcd'); pump.setAttribute('stroke-width', hit ? '2.5' : '1.5');
  }, []);
  const play = useCallback(() => {
    run.current?.stop(); setIdle(false);
    run.current = animate(0, DUR, { duration: DUR, ease: 'linear', onUpdate: frame, onComplete: () => { frame(DUR + 1); setIdle(true); } });
  }, [frame]);
  useEffect(() => { if (seen && !still) play(); }, [seen, still, play]);
  useEffect(() => () => run.current?.stop(), []);

  return (
    <>
      <div className="hm-diagram" tabIndex={0} role="region" aria-label="Architecture diagram, scrolls sideways on a narrow screen">
        <svg ref={svg} viewBox="0 0 1400 430" role="img" aria-labelledby="hm-dg-t">
          <title id="hm-dg-t">Untrusted AI controllers send commands to the guardian, which drives the fluid pump, the breathing machine and the painkiller pump; a backup controller's commands take over when an AI is taken off; QNX refuses any direct path from the AI to a device.</title>
          <defs>
            {[['hm-ar', GREY], ['hm-ag', GREEN], ['hm-arr', RED]].map(([id, fill]) =>
              <marker key={id} id={id} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill={fill} /></marker>)}
          </defs>
          {/* QNX frame */}
          <rect x="8" y="8" width="1384" height="414" rx="16" fill="#f6f9f8" stroke="#c2cfcd" strokeWidth="1" />
          <text x="30" y="40" className="hm-dt" style={{ fontSize: 19 }}>QNX 8.0</text>
          <text x="112" y="40" className="hm-dm">procnto enforces: secpol type and uid per process, -P39, SCHED_FIFO priority plan, TimerTimeout. User-space services: SLM restarts, signed images (QTD)</text>
          {/* untrusted AI */}
          <rect x="30" y="66" width="330" height="290" rx="12" fill="none" stroke="#50605f" strokeDasharray="5 5" />
          <text x="50" y="94" className="hm-dt" style={{ fontSize: 16, fill: '#50605f' }}>Untrusted, priority ≤ 38</text>
          <rect className="hm-bx" x="50" y="110" width="290" height="68" rx="9" /><text className="hm-dt" x="68" y="140">Fluid AI (neural network)</text><text className="hm-dm" x="68" y="163">uid 1001, signed updates, tested before use<title>shadow-gated: a new model runs beside the live one before it may drive</title></text>
          <rect className="hm-bx" x="50" y="190" width="290" height="68" rx="9" /><text className="hm-dt" x="68" y="220">Ventilator AI</text><text className="hm-dm" x="68" y="243">uid 1004</text>
          <rect className="hm-bx" x="50" y="270" width="290" height="68" rx="9" /><text className="hm-dt" x="68" y="300">Painkiller (PCA) AI</text><text className="hm-dm" x="68" y="323">uid 1005</text>
          {/* guardian */}
          <rect data-g x="470" y="96" width="380" height="190" rx="14" fill="#ddf3ef" stroke={GREEN} strokeWidth="1.5" />
          <text x="494" y="132" className="hm-dt" style={{ fontSize: 24, fill: '#3d6609' }}>Guardian</text>
          <text className="hm-dm" x="600" y="132">vl-guardian, priority 40, FIFO</text>
          <text className="hm-ds" x="494" y="164">checks every command, every frame</text>
          <text className="hm-ds" x="494" y="188">limits: volume cap, Vt 4-8 mL/kg, PCA basal ≤ order</text>
          <text className="hm-ds" x="494" y="212">stale or replayed command ignored, a hung AI taken off</text>
          <text className="hm-ds" x="494" y="236">state in shared memory: survives a restart</text>
          <text className="hm-ds" x="494" y="260">hash-chained black box, slog2</text>
          <rect className="hm-bx" x="470" y="304" width="380" height="54" rx="9" /><text className="hm-dt" x="490" y="338" style={{ fontSize: 16 }}>Backup controller</text><text className="hm-dm" x="660" y="337">priority 39, uid 1002</text>
          <text x="866" y="324" className="hm-ds" style={{ fill: '#3d6609', fontWeight: 500, fontSize: 14 }}>its commands take over</text>
          <text x="866" y="343" className="hm-ds" style={{ fill: '#3d6609', fontWeight: 500, fontSize: 14 }}>when the AI is taken off</text>
          {/* devices */}
          <rect data-pump className="hm-bx" x="960" y="96" width="200" height="54" rx="9" /><text className="hm-dt" x="980" y="130" style={{ fontSize: 17 }}>Fluid pump</text>
          <rect className="hm-bx" x="960" y="164" width="200" height="54" rx="9" /><text className="hm-dt" x="980" y="198" style={{ fontSize: 17 }}>Ventilator</text>
          <rect className="hm-bx" x="960" y="232" width="200" height="54" rx="9" /><text className="hm-dt" x="980" y="266" style={{ fontSize: 17 }}>Painkiller pump</text>
          <rect x="1214" y="128" width="158" height="126" rx="12" fill="#fff" stroke={INK} strokeWidth="1.5" />
          <text x="1293" y="176" textAnchor="middle" className="hm-dt">Virtual</text>
          <text x="1293" y="200" textAnchor="middle" className="hm-dt">patient</text>
          <text x="1293" y="226" textAnchor="middle" className="hm-dm">Pulse engine</text>
          {/* wires */}
          {WIRES.map(w => <path key={w.id} data-w={w.id} d={w.d} stroke={w.stroke} strokeWidth={w.w} fill="none" strokeDasharray={w.dash}
            strokeLinecap={w.cap ? 'round' : undefined} markerEnd={w.marker ? `url(#${w.marker})` : undefined} />)}
          <text className="hm-ds" x="372" y="134">commands</text>
          <text x="870" y="112" className="hm-ds" style={{ fill: '#3d6609', fontWeight: 500, fontSize: 14 }}>bounded</text>
          <text x="560" y="392" className="hm-ds" style={{ fill: BLUE, fontWeight: 500 }}>vitals: blood pressure, heart rate, oxygen, breathing (read-only to the AI)</text>
          {/* refused direct path */}
          <g data-eperm className="hm-eperm">
            <rect x="520" y="52" width="380" height="28" rx="5" fill="#fbebe7" stroke={RED} />
            <text x="710" y="71" textAnchor="middle" className="hm-dcode">open /dev/pump0, signals, prio 63: EPERM</text>
          </g>
          {/* packets (hidden until the diagram plays) */}
          <g aria-hidden="true">{PK.map((p, i) => TRAIL.map((_, j) => <circle key={`${i}-${j}`} data-p={`${i}-${j}`} r={8 - j * 1.6} fill={p.col} stroke="#fff" strokeWidth={j ? 0 : 1.5} opacity="0" />))}</g>
        </svg>
      </div>
      <p className="cap hm-dg-note"><span className="hm-dg-scroll">Scroll the diagram sideways. </span>Drawn for the ICU bed (<code>qnx/vitalloop-secpol.slm.xml</code>). The operating room, the insulin pump and the knee run the same
        pattern with their own AIs, uids and slots (<Link to="/product">six therapies</Link>).{' '}
        {!still && <button type="button" className="link-btn hm-again" onClick={play} disabled={!idle}>Play the diagram again</button>}</p>
    </>
  );
}
