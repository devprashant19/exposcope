/**
 * @module console/story/engine/helpers
 * What: Reusable scene hand-over patterns from the motion plan, as timeline builders:
 *       `revealIn` (rise + blur-in with stagger), `fadeThroughBlack` (blur + fade out), `rollSwap` (the roll-over word
 *       swap), `cornerFlyIn` (cards from the bottom-right with 3D tilt) and `blockSlideUp`.
 * Why: The same few patterns, with the same measured timings, everywhere, so the story reads as one piece.
 *      Durations are in scroll units (1 = one viewport of scroll); at a normal scroll speed 0.3 units ≈ 0.4 s.
 * Data source: none.
 */
import gsap from 'gsap';

type Targets = gsap.TweenTarget;

/** Rise + blur-in (enter). */
export function revealIn(
  tl: gsap.core.Timeline,
  targets: Targets,
  at: number,
  opts: { dur?: number; stagger?: number; y?: number; blur?: number } = {},
) {
  const { dur = 0.3, stagger = 0.06, y = 28, blur = 8 } = opts;
  tl.fromTo(
    targets,
    { autoAlpha: 0, y, filter: `blur(${blur}px)` },
    { autoAlpha: 1, y: 0, filter: 'blur(0px)', duration: dur, stagger, ease: 'expo.out' },
    at,
  );
}

/** Blur + fade out (leave). */
export function fadeOut(
  tl: gsap.core.Timeline,
  targets: Targets,
  at: number,
  opts: { dur?: number; blur?: number; y?: number } = {},
) {
  const { dur = 0.28, blur = 10, y = -16 } = opts;
  tl.to(
    targets,
    { autoAlpha: 0, y, filter: `blur(${blur}px)`, duration: dur, ease: 'power2.in' },
    at,
  );
}

/** Roll-over word swap: outgoing tips away upward, incoming rises and flattens from below (measured 0.38 s). */
export function rollSwap(
  tl: gsap.core.Timeline,
  out: Element,
  inn: Element,
  at: number,
  dur = 0.32,
) {
  tl.to(
    out,
    { rotationX: -72, yPercent: -45, autoAlpha: 0, duration: dur, ease: 'power2.inOut' },
    at,
  );
  tl.fromTo(
    inn,
    { rotationX: 76, rotationZ: -6, yPercent: 60, autoAlpha: 0.25 },
    { rotationX: 0, rotationZ: 0, yPercent: 0, autoAlpha: 1, duration: dur, ease: 'power2.inOut' },
    at,
  );
}

/** Cards fly in from the bottom-right corner with a 3D tilt (measured 0.30 s each, 0.17 s stagger). */
export function cornerFlyIn(
  tl: gsap.core.Timeline,
  cards: Element[],
  at: number,
  opts: { dur?: number; stagger?: number } = {},
) {
  const { dur = 0.32, stagger = 0.13 } = opts;
  cards.forEach((c, i) => {
    tl.fromTo(
      c,
      {
        x: '45vw',
        y: '30vh',
        rotationZ: -15,
        rotationY: -32,
        scale: 0.6,
        autoAlpha: 0,
        filter: 'blur(6px)',
      },
      {
        x: 0,
        y: 0,
        rotationZ: 0,
        rotationY: 0,
        scale: 1,
        autoAlpha: 1,
        filter: 'blur(0px)',
        duration: dur,
        ease: 'expo.out',
      },
      at + i * stagger,
    );
  });
}

/** The whole block slides up and out (used before the last scenes). */
export function blockSlideUp(tl: gsap.core.Timeline, block: Targets, at: number, dur = 0.5) {
  tl.to(block, { yPercent: -110, duration: dur, ease: 'power2.inOut' }, at);
}

/** Tween GL numbers on the shared state object. */
export function glTo(
  tl: gsap.core.Timeline,
  gl: object,
  vars: Record<string, number>,
  at: number,
  dur: number,
  ease = 'none',
) {
  tl.to(gl, { ...vars, duration: dur, ease }, at);
}

export { gsap };
