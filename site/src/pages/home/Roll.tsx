// The results numbers play once, row after row (60 ms apart), when the list scrolls into view (they are plain text until then). Integers count up to
// their recorded value; a value with a decimal or a unit only fades in, so no decimal that was never recorded is shown.
// The text each one ends on is exactly `value`.
import { createContext, useContext, useEffect, useRef, type ReactNode } from 'react';
import { animate, useInView, useReducedMotion } from 'motion/react';

const Go = createContext(false);

export function Nums({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const go = useInView(ref, { once: true, margin: '0px 0px -40px 0px' });   // as the first row comes in, before the numbers are read
  return <div className="hm-nums" ref={ref}><Go.Provider value={go}>{children}</Go.Provider></div>;
}

export default function Roll({ value }: { value: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const go = useContext(Go), still = useReducedMotion();
  useEffect(() => {
    const el = ref.current;
    if (!go || still || !el) return;
    const row = el.closest('.hm-nums > div'), delay = (row ? [...row.parentElement!.children].indexOf(row) : 0) * .06;
    const fade = animate(el, { opacity: [0, 1] }, { duration: .2, delay, ease: 'easeOut' });
    if (!/^[\d,]+$/.test(value)) return () => fade.stop();
    const c = animate(0, +value.replace(/,/g, ''), { duration: .6, delay, ease: [.2, .7, .2, 1],
      onUpdate: v => { el.textContent = Math.round(v).toLocaleString('en-US'); },
      onComplete: () => { el.textContent = value; } });
    return () => { fade.stop(); c.stop(); el.textContent = value; };
  }, [go, still, value]);
  return <span ref={ref}>{value}</span>;
}
