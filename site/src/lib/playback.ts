// One replay clock: patient time t advances from `from` to `to` at `rate` patient-seconds per wall second while playing.
import { useCallback, useEffect, useRef, useState } from 'react';

export function usePlayback(opts: { from: number; to: number; rate?: number; autoplay?: boolean; still?: number | null }) {
  const { from, to, still } = opts;
  const [t, setT] = useState(still ?? from);
  const [playing, setPlaying] = useState(still == null && opts.autoplay !== false);
  const [rate, setRate] = useState(opts.rate ?? 20);
  const tRef = useRef(t);   // the clock itself: a seek during play must not be overwritten by the next tick
  useEffect(() => {
    if (!playing) return;
    let raf = 0, last = performance.now();
    const tick = (now: number) => {
      const next = Math.min(to, tRef.current + (now - last) / 1000 * rate); last = now;
      tRef.current = next; setT(next); if (next >= to) setPlaying(false); else raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, rate, to]);
  const seek = useCallback((x: number) => { const v = Math.max(from, Math.min(to, x)); tRef.current = v; setT(v); }, [from, to]);
  const restart = useCallback(() => { tRef.current = from; setT(from); setPlaying(true); }, [from]);
  return { t, playing, rate, setRate, seek, restart, play: () => setPlaying(true), pause: () => setPlaying(false), toggle: () => setPlaying(p => !p), done: t >= to };
}
/** the last frame at or before t (frames sorted by t); binary search */
export function frameAt<T extends { t: number }>(frames: T[], t: number): T | undefined {
  let lo = 0, hi = frames.length - 1, ans = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (frames[m].t <= t) { ans = m; lo = m + 1; } else hi = m - 1; }
  return ans < 0 ? undefined : frames[ans];
}
