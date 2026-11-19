// The one transport bar of the site: Play/Pause, speed, a scrub track with event marks, the clock, optional jump points.
// Controlled: the page owns the clock (lib/playback.ts usePlayback or its own). Put it as the first row inside a .screen
// (tone="screen", default) or above a light chart (tone="paper").
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { animate, motion, useMotionValue, useReducedMotion, useTransform } from 'motion/react';
import { mmss } from '../lib/rec';
import './transport.css';

export type Mark = { t: number; label?: string; tone?: 'bad' | 'ok' | 'warn' };
export type TransportProps = {
  t: number; from: number; to: number; playing: boolean;
  onToggle: () => void; onSeek: (t: number) => void;
  rate?: number; rates?: number[]; onRate?: (r: number) => void;   // one button that cycles through rates, shown as "4×"
  rateUnit?: string;                                               // what one × is, per second of replay (its tooltip); default patient seconds
  marks?: Mark[];                                                  // ticks on the track
  jumps?: Mark[];                                                  // labelled jump points under the bar ("6:41 the map slips")
  onRestart?: () => void;
  fmt?: (t: number) => string;                                     // clock format, default m:ss
  tone?: 'screen' | 'paper'; right?: ReactNode; label?: string;
  under?: ReactNode;                                               // a page's own minimap or band, directly under the rail inside the track (pointer-events none)
  trackHeight?: number;                                            // px height of the track area, default 32 (56 with `under`)
};

export default function Transport(p: TransportProps) {
  const fmt = p.fmt || mmss, span = Math.max(1, p.to - p.from), pct = (x: number) => `${Math.max(0, Math.min(1, (x - p.from) / span)) * 100}%`;
  const track = useRef<HTMLDivElement>(null);
  const at = (e: { clientX: number }) => { const r = track.current!.getBoundingClientRect(); return p.from + Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * span; };
  const next = () => { const rs = p.rates!; p.onRate!(rs[(rs.indexOf(p.rate!) + 1) % rs.length]); };

  // The knob tracks the clock directly while it plays or is dragged, and travels on a spring when the time jumps
  // (a click on the track, a jump point, a key, or the page seeking while paused).
  const still = useReducedMotion();
  const [held, setHeld] = useState(false);
  const frac = Math.max(0, Math.min(1, (p.t - p.from) / span));
  const unit = (v: number) => Math.max(0, Math.min(1, v));   // the knob and the fill never leave the rail, whatever the spring does
  const pos = useMotionValue(frac), left = useTransform(pos, v => `${unit(v) * 100}%`), fill = useTransform(pos, unit);
  const drag = useRef(false), springUntil = useRef(0), anim = useRef<{ stop: () => void } | null>(null), first = useRef(true);
  const jump = () => { springUntil.current = performance.now() + 320; };
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    const spring = !still && !drag.current && (!p.playing || performance.now() < springUntil.current);
    anim.current?.stop(); anim.current = null;
    if (spring && Math.abs(frac - pos.get()) > .004) anim.current = animate(pos, frac, { type: 'spring', stiffness: 520, damping: 46 });
    else pos.set(frac);
  }, [frac, p.playing, still]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => anim.current?.stop(), []);
  const seek = (x: number) => p.onSeek(Math.max(p.from, Math.min(p.to, x)));
  const key = (e: KeyboardEvent) => {
    const step = e.shiftKey ? 60 : 5;
    const to = e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? p.t - step : e.key === 'ArrowRight' || e.key === 'ArrowUp' ? p.t + step
      : e.key === 'PageDown' ? p.t - 60 : e.key === 'PageUp' ? p.t + 60 : e.key === 'Home' ? p.from : e.key === 'End' ? p.to : null;
    if (to == null) return;
    e.preventDefault(); jump(); seek(to);
  };
  const release = () => { drag.current = false; setHeld(false); };
  return (
    <div className={`tp tp-${p.tone || 'screen'}`}>
      <div className="tp-row">
        {/* at the end every page's toggle starts the replay again, so the button says so */}
        <button type="button" className="btn tp-play" onClick={p.onToggle}>{p.playing ? 'Pause' : p.t >= p.to && p.to > p.from ? 'Replay' : 'Play'}</button>
        {p.onRestart && <button type="button" className="btn ghost" onClick={() => { jump(); p.onRestart!(); }}>Restart</button>}
        {p.rates && p.onRate && <button type="button" className="btn ghost tp-rate" onClick={next} title={`${p.rate} ${p.rateUnit || 'patient seconds'} per second; click to change`} aria-label={`Speed ${p.rate}×: ${p.rate} ${p.rateUnit || 'patient seconds'} per second, change`}>{p.rate}×</button>}
        <div className={`tp-track${held ? ' held' : ''}${p.under ? ' tp-has-under' : ''}`} ref={track} style={p.trackHeight ? { height: p.trackHeight } : undefined}
          onPointerDown={e => { if (e.button) return; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); setHeld(true); jump(); p.onSeek(at(e)); }}
          onPointerMove={e => { if (held && e.buttons & 1) { drag.current = true; p.onSeek(at(e)); } }}
          onPointerUp={release} onPointerCancel={release} onLostPointerCapture={release}>
          <div className="tp-rail"><motion.div className="tp-fill" style={{ scaleX: fill }} /></div>
          {p.marks?.map((m, i) => <i key={i} className={`tp-mark ${m.tone || ''}`} style={{ left: pct(m.t) }} title={m.label ? `${fmt(m.t)} ${m.label}` : undefined} />)}
          <input type="range" className="tp-range" aria-label={p.label || 'Replay time'} min={p.from} max={p.to} step={1} value={Math.round(p.t)}
            aria-valuetext={`${fmt(p.t)} of ${fmt(p.to)}`} onChange={e => { if (!held) p.onSeek(+e.target.value); }} onKeyDown={key} />
          <motion.span className="tp-knob" style={{ left }} />
          {p.under && <div className="tp-under">{p.under}</div>}
        </div>
        <span className="tp-time num">{fmt(p.t)} / {fmt(p.to)}</span>
        {p.right}
      </div>
      {p.jumps && p.jumps.length > 0 && (
        <div className="tp-jumps">
          {p.jumps.map((j, i) => <button type="button" key={i} className={`tp-jump ${j.tone || ''}`} onClick={() => { jump(); p.onSeek(j.t); }}><b className="num">{fmt(j.t)}</b> {j.label}</button>)}
        </div>
      )}
    </div>
  );
}
