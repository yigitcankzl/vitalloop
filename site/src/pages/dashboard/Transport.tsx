// The replay clock's control on the light pages (Attack, Station): play / pause, restart and a scrub track from the
// replay's start to the end of the run, with the moments the recording itself names. One clock drives both screens.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { motion, useReducedMotion, useSpring, useTransform } from 'motion/react';
import { fmt2 } from './model';

export type TMark = { t: number; label: string; tone?: 'bad' | 'ok' | 'dim' };
export function Transport({ t, from, to, playing, done, onToggle, onRestart, onSeek, marks = [], note }: {
  t: number; from: number; to: number; playing: boolean; done: boolean; onToggle: () => void; onRestart: () => void; onSeek: (t: number) => void; marks?: TMark[]; note?: ReactNode;
}) {
  const still = useReducedMotion(), track = useRef<HTMLDivElement>(null), [w, setW] = useState(0);
  useLayoutEffect(() => { const el = track.current!, m = () => setW(el.clientWidth); m(); const ro = new ResizeObserver(m); ro.observe(el); return () => ro.disconnect(); }, []);
  const frac = Math.max(0, Math.min(1, (t - from) / Math.max(1, to - from)));
  const sp = useSpring(frac, { stiffness: 900, damping: 60, mass: .6 });
  useEffect(() => { if (still) sp.jump(frac); else sp.set(frac); }, [frac, still, sp]);
  const x = useTransform(sp, v => v * w);
  const at = (e: React.PointerEvent) => { const r = track.current!.getBoundingClientRect(); onSeek(from + Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * (to - from)); };
  const key = (e: React.KeyboardEvent) => {
    const d = e.key === 'ArrowRight' ? 5 : e.key === 'ArrowLeft' ? -5 : e.key === 'PageUp' ? 60 : e.key === 'PageDown' ? -60 : 0;
    if (d) { e.preventDefault(); onSeek(t + d); } else if (e.key === 'Home') { e.preventDefault(); onSeek(from); } else if (e.key === 'End') { e.preventDefault(); onSeek(to); }
  };
  // marks that fall close together take a row each, so their labels do not overlap
  let lastPx = -1e9, row = 0, rows = 0;
  const shown = marks.filter(m => m.t >= from && m.t <= to).sort((a, b) => a.t - b.t).map(m => {
    const f = (m.t - from) / Math.max(1, to - from), px = f * w;
    row = px - lastPx < 150 ? row + 1 : 0; if (!row) lastPx = px; rows = Math.max(rows, row);
    return { ...m, f, row };
  });
  return (
    <div className="db-tp" style={{ ['--db-tp-h' as any]: 42 + rows * 17 + 'px' }}>
      <button type="button" className="btn db-tp-play" onClick={done ? onRestart : onToggle}>{done ? 'Replay' : playing ? 'Pause' : 'Play'}</button>
      <button type="button" className="btn ghost" onClick={onRestart}>Restart</button>
      <span className="db-tp-clock"><b className="num">{fmt2(t)}</b> of {fmt2(to)}</span>
      <div className="db-tp-track" ref={track} role="slider" tabIndex={0} aria-label="Replay time" aria-valuemin={from} aria-valuemax={to} aria-valuenow={Math.round(t)} aria-valuetext={fmt2(t)}
        onKeyDown={key} onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); at(e); }} onPointerMove={e => { if (e.buttons & 1) at(e); }}>
        <span className="db-tp-rail" />
        <motion.span className="db-tp-fill" style={{ scaleX: sp }} />
        {shown.map((m, i) => (
          <span key={i} className={'db-tp-mark db-tp-' + (m.tone || 'dim') + (t >= m.t ? ' db-tp-past' : '')} style={{ left: `${m.f * 100}%`, paddingTop: 16 + m.row * 17 }}><i style={{ height: 16 + m.row * 17 }} />{m.label}</span>
        ))}
        <motion.span className="db-tp-knob" style={{ x }} />
      </div>
      {note && <span className="db-tp-note">{note}</span>}
    </div>
  );
}
