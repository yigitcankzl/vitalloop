// A word or a number that changes: the old one leaves upward as the new one arrives from below (the site's one swap).
// on=false (paused, reduced motion, fast playback): the text changes with no movement. Shared by /arm, /twin and /therapies.
import type { ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';

export function Swap({ k, on, children }: { k: string | number; on: boolean; children: ReactNode }) {
  return (
    <span style={{ position: 'relative', display: 'inline-block' }}>
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span key={k} style={{ display: 'inline-block' }}
          initial={on ? { opacity: 0, y: 8 } : false}
          animate={{ opacity: 1, y: 0, transition: on ? { duration: .18, delay: .08 } : { duration: 0 } }}
          exit={{ opacity: 0, y: on ? -8 : 0, transition: { duration: on ? .12 : 0 } }}>{children}</motion.span>
      </AnimatePresence>
    </span>
  );
}
