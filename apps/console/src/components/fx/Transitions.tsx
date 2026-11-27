/**
 * @module console/components/fx/Transitions
 * What: Screen-level motion shared by every page.
 *       - `SceneSweep`: the route transition. On each navigation a single amber scan line crosses the viewport top to
 *         bottom (720 ms, ease-travel) with a short phosphor trail, like a scope redrawing for a new channel.
 *         Not shown on the first load or for reduced motion.
 *       - `PowerOn`: wraps a "screen" (a panel drawn in the Scope material). The first time it scrolls into view in a
 *         browser session it powers on: revealed by one scan line pass with a brief brightness flare. Later visits
 *         show it immediately, so the effect never becomes a tax.
 * Why: Route changes and screens are the console's two "scene" moments; everything else uses snap/move timings.
 * Data source: none (sessionStorage remembers which screens already powered on; failures are ignored).
 */
import { motion, useInView, useReducedMotion } from 'motion/react';
import { useRef, useState, type ReactNode } from 'react';
import { EASE_TRAVEL } from '../../lib/motion';

export function SceneSweep() {
  const reduce = useReducedMotion();
  if (reduce) return null;
  return (
    <motion.div className="scene-sweep" aria-hidden initial={{ opacity: 1 }} animate={{ opacity: 0 }} transition={{ duration: 0.25, delay: 0.62 }}>
      <motion.div
        className="scene-sweep-line"
        initial={{ y: '-4vh' }}
        animate={{ y: '104vh' }}
        transition={{ duration: 0.72, ease: EASE_TRAVEL }}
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

export function PowerOn({ id, children, className }: { id: string; children: ReactNode; className?: string }) {
  const reduce = useReducedMotion();
  const ref = useRef<HTMLDivElement>(null);
  const inView = useInView(ref, { once: true, margin: '0px 0px -8% 0px' });
  const [skip] = useState(() => reduce || alreadyOn(id));
  const play = !skip && inView;
  return (
    <div ref={ref} className={`power ${className ?? ''}`}>
      <motion.div
        className="power-body"
        initial={skip ? false : { clipPath: 'inset(0 0 100% 0)', filter: 'brightness(1.9)' }}
        animate={skip || play ? { clipPath: 'inset(0 0 0% 0)', filter: 'brightness(1)' } : undefined}
        transition={{ clipPath: { duration: 0.46, ease: EASE_TRAVEL }, filter: { duration: 0.7, delay: 0.3 } }}
        onAnimationComplete={() => play && markOn(id)}
      >
        {children}
      </motion.div>
      {play && (
        <motion.span
          className="power-line"
          aria-hidden
          initial={{ top: '0%', opacity: 1 }}
          animate={{ top: '100%', opacity: 0 }}
          transition={{ top: { duration: 0.46, ease: EASE_TRAVEL }, opacity: { duration: 0.2, delay: 0.42 } }}
        />
      )}
    </div>
  );
}
