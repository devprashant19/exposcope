/**
 * @module console/lib/heroTimeline
 * What: The hero demo's single deterministic timeline. `heroFrame(t)` maps a loop time in seconds to every value
 *       the self-playing instrument shows: the address bar, skeleton/content reveal, the "$flag_exposure sent"
 *       toast, the exposed (CH1) and seen (CH2) counts, scroll progress, the overlay chip state, the scope beam,
 *       the measurement cursor + Δ bracket, the odometer roll, the lift line, the pointer and the loop crossfade.
 *       `CHAPTERS` are the seekable stages. `heroCh1` / `heroCh2` are the two scope channels in SESSION time
 *       (seconds since navigationStart, which happens at loop time `T.nav`), so the store window and the scope
 *       run on the same clock: the exposure fires at session t = 0.1 s and CH1 steps up at 0.1 s on the scope.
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
/** the gap the bracket measures: 12,480 − 5,229 = 7,251 counted, never saw it */
export const HERO_GAP = HERO_DEMO.exposed - HERO_SEEN;
/** +3.1% ÷ (1 − 0.581) = +7.4% */
export const HERO_SEEN_LIFT = HERO_DEMO.measuredLift / (1 - HERO_DEMO.dilution);

/** Loop length in seconds. */
export const HERO_DURATION = 14.4;

/** Key times (loop seconds). Session time = loop time − `nav`. */
export const T = {
  /** address bar: the URL is typed, Enter at `nav` */
  typeStart: 0.25,
  nav: 1.0,
  /** skeleton paints at nav, real content replaces it */
  reveal: 1.15,
  revealEnd: 1.75,
  /** getExperimentFlag → $flag_exposure, 0.1 s after navigationStart (before the content has even painted) */
  exposure: 1.1,
  exposedEnd: 1.45,
  toastEnd: 3.7,
  scrollStart: 3.0,
  scrollEnd: 6.6,
  /** CH2 (the population's seen count) starts rising as the banner reaches the viewport */
  seenRise: 5.0,
  qualifying: 6.6,
  seen: 7.1,
  seenCountEnd: 8.4,
  /** measurement cursor travels to the gap, bracket opens, the odometer rolls 12,480 → 5,229 */
  lift: 8.8,
  bracketOpen: 9.5,
  odoEnd: 10.3,
  fadeOut: 13.4,
} as const;

/** Scope x span in session seconds (1 s/div over 10 divisions); the beam reaches the right edge at nav + 10 s. */
export const SCOPE_X = 10;
/** where the measurement cursor parks (session seconds) and where it starts its travel */
export const CURSOR_X = 8.2;
export const CURSOR_FROM_X = 9.85;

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
  /** seconds since navigationStart (negative before the page is requested) */
  session: number;
  /** 0..1 how much of the URL is typed into the address bar */
  typed: number;
  /** true once navigationStart happened (the store viewport shows the skeleton/page) */
  navigated: boolean;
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
  /** 0..1 of the scope's x axis drawn by the beam */
  beam: number;
  /** measurement cursor: x in session seconds and 0..1 opacity */
  cursor: { x: number; opacity: number };
  /** 0..1 bracket reveal, 0..1 Δ label reveal */
  bracket: number;
  deltaLabel: number;
  /** 0..1 odometer roll from 12,480 (counted) to 5,229 (saw it) */
  odo: number;
  /** 0..1 slide-in of the outlined "58% never saw it" */
  never: number;
  /** 0..1 fade of the whole instrument at the loop seam */
  fade: number;
  /** ghost pointer visibility 0..1 and position in fractions of the store viewport */
  pointer: { opacity: number; x: number; y: number; scrolling: boolean };
  chapter: Chapter['id'];
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const progress = (t: number, a: number, b: number) => clamp01((t - a) / (b - a));
export const easeOutExpo = (x: number) => (x >= 1 ? 1 : 1 - Math.pow(2, -10 * x));
export const easeInOutCubic = (x: number) =>
  x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
/** ease-travel cubic-bezier(.83,0,.17,1) ≈ quint in-out */
export const easeTravel = (x: number) => (x < 0.5 ? 16 * x ** 5 : 1 - Math.pow(-2 * x + 2, 5) / 2);

const EXPOSE_AT = T.exposure - T.nav; // 0.1 s
const EXPOSE_RISE = T.exposedEnd - T.exposure;
const SEEN_FROM = T.seenRise - T.nav;
const SEEN_TO = T.seenCountEnd - T.nav;

/** CH1, the claim: every session fires $flag_exposure at session t = 0.1 s (a step, with the phosphor's rise). */
export function heroCh1(x: number): number {
  if (x < EXPOSE_AT) return 0;
  return HERO_DEMO.exposed * easeOutExpo(clamp01((x - EXPOSE_AT) / EXPOSE_RISE));
}

/**
 * CH2, the truth: sessions that held the banner ≥50% in view for ≥500 ms, cumulative. Flat until the banner can
 * reach the viewport, rising while visitors scroll it into view, then flat: the rest never scroll that far.
 */
export function heroCh2(x: number): number {
  if (x <= SEEN_FROM) return 0;
  if (x >= SEEN_TO) return HERO_SEEN;
  const u = Math.pow((x - SEEN_FROM) / (SEEN_TO - SEEN_FROM), 0.85);
  return HERO_SEEN * (u * u * (3 - 2 * u));
}

export function chapterAt(t: number): Chapter['id'] {
  let id: Chapter['id'] = 'load';
  for (const c of CHAPTERS) if (t >= c.t) id = c.id;
  return id;
}

export function heroFrame(rawT: number): HeroFrame {
  const t = Math.max(0, Math.min(HERO_DURATION, rawT));
  const session = t - T.nav;
  const reveal = easeOutExpo(progress(t, T.reveal, T.revealEnd));
  const fade = 1 - progress(t, T.fadeOut, HERO_DURATION - 0.2);
  const exposedCount = Math.round(heroCh1(session));
  const seenCount = t >= T.seenCountEnd ? HERO_SEEN : Math.round(heroCh2(session));
  const scroll = easeInOutCubic(progress(t, T.scrollStart, T.scrollEnd));
  const chip: ChipState = t >= T.seen ? 'seen' : t >= T.qualifying ? 'qualifying' : 'not-seen';
  const pointerIn =
    progress(t, T.scrollStart - 0.5, T.scrollStart) *
    (1 - progress(t, T.scrollEnd + 0.3, T.scrollEnd + 0.8));
  const travel = easeTravel(progress(t, T.lift, T.lift + 0.72));
  return {
    t,
    session,
    typed: progress(t, T.typeStart, T.nav - 0.15),
    navigated: t >= T.nav,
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
    beam: progress(t, T.nav, T.nav + SCOPE_X),
    cursor: {
      x: CURSOR_FROM_X + (CURSOR_X - CURSOR_FROM_X) * travel,
      opacity: progress(t, T.lift, T.lift + 0.12),
    },
    bracket: progress(t, T.lift + 0.72, T.bracketOpen + 0.2),
    deltaLabel: progress(t, T.bracketOpen, T.bracketOpen + 0.24),
    odo: progress(t, T.lift + 0.1, T.odoEnd),
    never: easeOutExpo(progress(t, T.odoEnd - 0.2, T.odoEnd + 0.52)),
    fade,
    pointer: {
      opacity: pointerIn,
      x: 0.62 + 0.06 * Math.sin(t * 0.9),
      y: 0.46 - 0.08 * scroll,
      scrolling: t >= T.scrollStart && t < T.scrollEnd,
    },
    chapter: chapterAt(t),
  };
}

/** Frame shown for prefers-reduced-motion (no autoplay): everything settled, before the loop fade. */
export const HERO_FINAL_T = 12.0;
