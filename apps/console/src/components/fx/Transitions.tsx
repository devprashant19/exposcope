/**
 * @module console/components/fx/Transitions
 * What: Screen-level motion shared by every page.
 *       - `SceneSweep`: the route transition. On each navigation a thin amber progress line grows across the top of
 *         the viewport (the story's amber "claim" colour) and fades. Not shown on the first load or for reduced motion.
 *       - `PowerOn`: wraps a card. The first time it scrolls into view in a browser session it reveals once (a short
 *         fade and rise). Later visits show it immediately, so the effect never becomes a tax.
 * Why: Calm, normal-scrolling app pages: no scanlines or CRT flare, at most one signature motion per page.
 * Data source: none (sessionStorage remembers which screens already powered on; failures are ignored).
 */
import { motion, useInView, useReducedMotion } from 'motion/react';
import { useRef, useState, type ReactNode } from 'react';
import { EASE_OUT_EXPO, EASE_TRAVEL } from '../../lib/motion';

export function SceneSweep() {
  const reduce = useReducedMotion();
  if (reduce) return null;
  return (
    <motion.div
      className="scene-sweep"
      aria-hidden
      initial={{ opacity: 1 }}
      animate={{ opacity: 0 }}
      transition={{ duration: 0.25, delay: 0.55 }}
    >
      <motion.div
        className="scene-sweep-line"
        initial={{ scaleX: 0 }}
        animate={{ scaleX: 1 }}
        transition={{ duration: 0.6, ease: EASE_TRAVEL }}
      />
    </motion.div>
  );
}

const seenKey = (id: string) => `exposcope:power:${id}`;
function alreadyOn(id: string): boolean {
  try {
    return window.sessionStorage.getItem(seenKey(id)) === '1';
  } catch {
    return false;
  }
}
function markOn(id: string) {
  try {
    window.sessionStorage.setItem(seenKey(id), '1');
  } catch {
    /* storage unavailable: the effect simply plays again next time */
  }
}

export function PowerOn({
  id,
  children,
  className,
}: {
  id: string;
  children: ReactNode;
  className?: string;
}) {
  const reduce = useReducedMotion();
  const ref = useRef<HTMLDivElement>(null);
  const inView = useInView(ref, { once: true, margin: '0px 0px -8% 0px' });
  const [skip] = useState(() => reduce || alreadyOn(id));
  const play = !skip && inView;
  return (
    <div ref={ref} className={`power ${className ?? ''}`}>
      <motion.div
        className="power-body"
        initial={skip ? false : { opacity: 0, y: 16 }}
        animate={skip || play ? { opacity: 1, y: 0 } : undefined}
        transition={{ duration: 0.5, ease: EASE_OUT_EXPO }}
        onAnimationComplete={() => play && markOn(id)}
      >
        {children}
      </motion.div>
    </div>
  );
}
