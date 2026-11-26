/**
 * @module console/lib/motion
 * What: Shared motion tokens: ease-out-expo, durations, the tight no-bounce spring, and list stagger.
 * Why: Linear-style motion is a system, not per-component taste: 120-150 ms hovers, <= 350 ms view
 *      transitions, springs only for direct manipulation (drag/scrub), ~30 ms per item stagger, exits ~65% of enters.
 * Data source: none.
 */
import type { Transition, Variants } from 'motion/react';

export const EASE_OUT_EXPO = [0.16, 1, 0.3, 1] as const;

/** Durations by distance/complexity: 120 ms micro, 200 ms small moves, 320 ms view transitions. Exits run at ~65% of enters. */
export const DUR = { hover: 0.14, micro: 0.12, small: 0.2, view: 0.32, exit: 0.2, count: 1.1, draw: 1.0 } as const;

/** Tight spring with no overshoot, for pointer/drag-driven motion only. */
export const SPRING: Transition = { type: 'spring', stiffness: 520, damping: 44, mass: 0.9 };

export const VIEW: Transition = { duration: DUR.view, ease: EASE_OUT_EXPO };

/** Small indicator moves (nav pill, segmented tabs). */
export const TWEEN: Transition = { duration: DUR.small, ease: EASE_OUT_EXPO };

/** Exit transition: faster than enter. */
export const EXIT: Transition = { duration: DUR.exit, ease: EASE_OUT_EXPO };

/** 30 ms per item list stagger. */
export const STAGGER = 0.03;

export const listParent: Variants = {
  hidden: {},
  show: { transition: { staggerChildren: STAGGER } },
};

export const listItem: Variants = {
  hidden: { opacity: 0, y: 8 },
  show: { opacity: 1, y: 0, transition: VIEW },
};

export const pageVariants: Variants = {
  initial: { opacity: 0, y: 10 },
  enter: { opacity: 1, y: 0, transition: VIEW },
};
