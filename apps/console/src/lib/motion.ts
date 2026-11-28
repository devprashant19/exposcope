/**
 * @module console/lib/motion
 * What: The console's one motion system (mirrors the CSS tokens in styles/global.css):
 *       - snap 120 ms (chips, toggles, hovers), move 240 ms (panels, tabs, lightbox), scene 720 ms (route changes,
 *         the trace handoff), data = the data's own clock (anything replaying a session);
 *       - ease-out-expo for everything that enters, ease-travel for things that move between places,
 *         ease-stamp (overshoot) for the Dossier verdict stamp only;
 *       - exits at ~65% of their enter; 30 ms stagger capped at 8 items.
 * Why: "Big" motion only reads as designed when every animation shares the same few timings, and when motion
 *      follows time in the data (an exposure fires at t = 0.1 s on screen because it did in the run).
 * Data source: none.
 */
import type { Transition, Variants } from 'motion/react';

export const EASE_OUT_EXPO = [0.16, 1, 0.3, 1] as const;
export const EASE_TRAVEL = [0.83, 0, 0.17, 1] as const;
export const EASE_STAMP = [0.34, 1.56, 0.64, 1] as const;

/** Seconds. `hover`/`micro`/`small`/`view`/`exit` are kept for older call sites. */
export const DUR = {
  snap: 0.12,
  move: 0.24,
  scene: 0.72,
  hover: 0.12,
  micro: 0.12,
  small: 0.24,
  view: 0.24,
  exit: 0.16,
  count: 1.1,
  draw: 1.0,
} as const;

/** Tight spring with no overshoot, for pointer/drag-driven motion only. */
export const SPRING: Transition = { type: 'spring', stiffness: 520, damping: 44, mass: 0.9 };

export const VIEW: Transition = { duration: DUR.move, ease: EASE_OUT_EXPO };
export const SCENE: Transition = { duration: DUR.scene, ease: EASE_TRAVEL };
export const SNAP: Transition = { duration: DUR.snap, ease: EASE_OUT_EXPO };

/** Small indicator moves (nav marker, segmented tabs). */
export const TWEEN: Transition = { duration: DUR.move, ease: EASE_OUT_EXPO };

/** Exit transition: ~65% of the enter. */
export const EXIT: Transition = { duration: DUR.exit, ease: EASE_OUT_EXPO };

/** 30 ms per item; callers cap the index at 8 (see `staggerDelay`). */
export const STAGGER = 0.03;
export const staggerDelay = (i: number, base = 0) => base + Math.min(i, 8) * STAGGER;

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

/** Clamp to [0,1] and the eases used by hand-driven (canvas / rAF) animation, so they match the CSS curves. */
export const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
export const segment = (t: number, a: number, b: number) => clamp01((t - a) / (b - a));
export const easeOutExpo = (x: number) => (x >= 1 ? 1 : 1 - Math.pow(2, -10 * x));
export const easeInOutQuint = (x: number) =>
  x < 0.5 ? 16 * x ** 5 : 1 - Math.pow(-2 * x + 2, 5) / 2;
export const easeBack = (x: number) => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
};
