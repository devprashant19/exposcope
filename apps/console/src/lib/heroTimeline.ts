/**
 * @module console/lib/heroTimeline
 * What: The hero demo's single deterministic timeline. `heroFrame(t)` maps a time in seconds to every
 *       value the self-playing window shows: skeleton/content reveal, the "$flag_exposure sent" toast,
 *       the exposed counter, scroll progress, the X-ray chip state, the seen counter and share, the lift
 *       line, the cursor, and the loop crossfade. `CHAPTERS` are the seekable stages.
 * Why: One pure function keeps the autoplay, seeking, reduced-motion final frame and the exported video
 *      frame-identical, and lets tests assert the numbers stay mutually consistent (seen = 41.9% of
 *      exposed, shown as 42%) wherever they are shown as final.
 * Data source: SCRIPTED DEMO DATA (labelled "demo data" in the UI): 12,480 exposed, 41.9% seen,
 *              +3.1% measured -> +3.1% / (1 - 0.581) ≈ +7.4%.
 */

export const HERO_DEMO = {
  exposed: 12480,
  seenShare: 0.419,
  measuredLift: 0.031,
  dilution: 0.581,
} as const;

/** seen count shown as final: round(12,480 × 0.419) = 5,229 → 41.9% → "42%" */
export const HERO_SEEN = Math.round(HERO_DEMO.exposed * HERO_DEMO.seenShare);
/** +3.1% ÷ (1 − 0.581) = +7.4% */
export const HERO_SEEN_LIFT = HERO_DEMO.measuredLift / (1 - HERO_DEMO.dilution);

/** Loop length in seconds. */
export const HERO_DURATION = 14.4;

/** Key times (s). */
export const T = {
  reveal: 0.45,
  revealEnd: 1.1,
  exposure: 1.1,
  exposedEnd: 2.6,
  toastEnd: 3.9,
  scrollStart: 3.0,
  scrollEnd: 6.6,
  qualifying: 6.6,
  seen: 7.1,
  seenCountEnd: 8.4,
  lift: 8.8,
  fadeOut: 13.4,
} as const;

export interface Chapter {
  id: 'load' | 'exposure' | 'scroll' | 'seen' | 'lift';
  label: string;
  t: number;
}

export const CHAPTERS: Chapter[] = [
  { id: 'load', label: 'Load', t: 0 },
  { id: 'exposure', label: 'Exposure fired', t: T.exposure },
  { id: 'scroll', label: 'Scroll', t: T.scrollStart },
  { id: 'seen', label: 'Seen', t: T.qualifying },
  { id: 'lift', label: 'The real lift', t: T.lift },
];

export type ChipState = 'not-seen' | 'qualifying' | 'seen';

export interface HeroFrame {
  t: number;
  /** 0..1 skeleton opacity (1 = skeleton fully shown) */
  skeleton: number;
  /** 0..1 store content opacity (includes the loop crossfade) */
  content: number;
  toast: boolean;
  exposedCount: number;
  /** 0..1 of the way from top to the banner target */
  scroll: number;
  chip: ChipState;
  /** 0..1 pulse progress right after "seen" (for the ring pulse) */
  pulse: number;
  seenCount: number;
  /** seenCount / exposed, as shown next to the counter */
  seenShare: number;
  /** true once seenCount has landed on its final value */
  seenFinal: boolean;
  lift: 'flagsmith' | 'seen';
  /** cursor visibility 0..1 and position in fractions of the store viewport */
  cursor: { opacity: number; x: number; y: number; scrolling: boolean };
  chapter: Chapter['id'];
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const progress = (t: number, a: number, b: number) => clamp01((t - a) / (b - a));
export const easeOutExpo = (x: number) => (x >= 1 ? 1 : 1 - Math.pow(2, -10 * x));
export const easeInOutCubic = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);

export function chapterAt(t: number): Chapter['id'] {
  let id: Chapter['id'] = 'load';
  for (const c of CHAPTERS) if (t >= c.t) id = c.id;
  return id;
}

export function heroFrame(rawT: number): HeroFrame {
  const t = Math.max(0, Math.min(HERO_DURATION, rawT));
  const reveal = easeOutExpo(progress(t, T.reveal, T.revealEnd));
  const fade = 1 - progress(t, T.fadeOut, HERO_DURATION - 0.2);
  const exposedCount = Math.round(HERO_DEMO.exposed * easeOutExpo(progress(t, T.exposure, T.exposedEnd)));
  const seenP = easeOutExpo(progress(t, T.seen, T.seenCountEnd));
  const seenCount = t >= T.seenCountEnd ? HERO_SEEN : Math.round(HERO_SEEN * seenP);
  const scroll = easeInOutCubic(progress(t, T.scrollStart, T.scrollEnd));
  const chip: ChipState = t >= T.seen ? 'seen' : t >= T.qualifying ? 'qualifying' : 'not-seen';
  const cursorIn = progress(t, T.scrollStart - 0.5, T.scrollStart) * (1 - progress(t, T.scrollEnd + 0.3, T.scrollEnd + 0.8));
  return {
    t,
    skeleton: 1 - reveal,
    content: reveal * fade,
    toast: t >= T.exposure && t < T.toastEnd,
    exposedCount,
    scroll,
    chip,
    pulse: progress(t, T.seen, T.seen + 0.9),
    seenCount,
    seenShare: exposedCount > 0 ? seenCount / HERO_DEMO.exposed : 0,
    seenFinal: t >= T.seenCountEnd,
    lift: t >= T.lift ? 'seen' : 'flagsmith',
    cursor: {
      opacity: cursorIn,
      x: 0.62 + 0.06 * Math.sin(t * 0.9),
      y: 0.46 - 0.08 * scroll,
      scrolling: t >= T.scrollStart && t < T.scrollEnd,
    },
    chapter: chapterAt(t),
  };
}

/** Frame shown for prefers-reduced-motion (no autoplay): everything settled, before the loop fade. */
export const HERO_FINAL_T = 12.0;
