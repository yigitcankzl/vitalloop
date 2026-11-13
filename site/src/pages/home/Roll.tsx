// A recorded number that counts up to its value once, when it scrolls into view. The text it ends on is exactly `value`.
import { useEffect, useRef } from 'react';
import { animate, useInView, useReducedMotion } from 'motion/react';

export default function Roll({ value }: { value: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const inView = useInView(ref, { once: true, amount: 1 });
  const still = useReducedMotion();
  useEffect(() => {
    const el = ref.current, m = /^([\d,]*\.?\d+)(.*)$/.exec(value);
    if (!inView || still || !el || !m) return;
    const to = parseFloat(m[1].replace(/,/g, '')), dec = (m[1].split('.')[1] || '').length;
    const c = animate(0, to, { duration: .9, ease: [.2, .7, .2, 1],
      onUpdate: v => { el.textContent = v.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec }) + m[2]; },
      onComplete: () => { el.textContent = value; } });
    return () => { c.stop(); el.textContent = value; };
  }, [inView, still, value]);
  return <span ref={ref}>{value}</span>;
}
