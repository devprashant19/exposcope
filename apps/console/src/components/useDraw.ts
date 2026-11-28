/**
 * @module console/components/useDraw
 * What: `useDraw(target)` returns a motion value for SVG `pathLength` that draws from 0 to `target`
 *       with ease-out-expo once `active` is true (e.g. when in view). Reduced motion: jumps to target.
 * Why: Drawing score rings, sparklines and connectors through a motion value (style.pathLength) keeps
 *      the animation on the compositor-friendly path and sidesteps a framer-motion/@types/react typing
 *      clash on `animate={{ pathLength }}` for SVG elements.
 * Data source: none.
 */
import { animate, useMotionValue, useReducedMotion, type MotionValue } from 'motion/react';
import { useEffect } from 'react';
import { EASE_OUT_EXPO } from '../lib/motion';

export function useDraw(
  target: number,
  {
    active = true,
    duration = 1,
    delay = 0,
    repeat = false,
  }: { active?: boolean; duration?: number; delay?: number; repeat?: boolean } = {},
): MotionValue<number> {
  const reduce = useReducedMotion();
  const mv = useMotionValue(reduce ? target : 0);
  useEffect(() => {
    if (reduce) {
      mv.set(target);
      return;
    }
    if (!active) return;
    const controls = repeat
      ? animate(mv, [0, target, target], {
          duration,
          delay,
          times: [0, 0.6, 1],
          repeat: Infinity,
          repeatDelay: 0.6,
          ease: 'easeInOut',
        })
      : animate(mv, target, { duration, delay, ease: EASE_OUT_EXPO });
    return () => controls.stop();
  }, [target, active, duration, delay, repeat, reduce, mv]);
  return mv;
}
