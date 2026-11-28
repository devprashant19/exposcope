/**
 * @module console/pages/audit/handoff
 * What: The "trace handoff" between `/audits` and `/audits/:runId`. When a run card is opened, `startHandoff` lifts
 *       the card's phosphor trace into a fixed overlay (drawn in viewport pixels, so nothing but the path's `d`
 *       changes per frame, like a canvas). When the detail page's ink trace mounts it calls `claimHandoff`; the
 *       overlay then travels to the ink trace's live position for 720 ms (ease-travel), the amber phosphor
 *       cross-fading into evidence-blue ink, and the real ink trace is revealed as it lands. If nothing claims it
 *       within 1.6 s (slow chunk, different experiment, navigation elsewhere) the overlay fades out.
 * Why: The route is lazy and the list exits before the detail mounts (AnimatePresence mode="wait"), so Motion's
 *      `layoutId` has no element to measure from. This module carries the trace across that gap. It tracks the
 *      target every frame, so the sheet's own entrance (slide + settle) is followed instead of guessed.
 * Data source: the card's normalised trend points (see `Trace.tsx`).
 */
import { easeInOutQuint } from '../../lib/motion';

/** [x, y] padding of a trace plot inside its box, as fractions of width/height (shared with `Trace.tsx`). */
export const TRACE_PAD: [number, number] = [0.035, 0.14];

const SVGNS = 'http://www.w3.org/2000/svg';
const TRAVEL_MS = 720;
const WAIT_MS = 1600;

interface Pending {
  runId: string;
  feature: string;
  from: DOMRect;
  pts: [number, number][];
  root: SVGSVGElement;
  claim: SVGPathElement;
  claimGlow: SVGPathElement;
  ink: SVGPathElement;
  timer: number;
  raf: number;
  claimed: boolean;
}

let pending: Pending | null = null;

const reduced = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

function pathIn(
  r: { left: number; top: number; width: number; height: number },
  pts: [number, number][],
): string {
  const [px, py] = TRACE_PAD;
  const X = (nx: number) => r.left + r.width * (px + (1 - 2 * px) * nx);
  const Y = (ny: number) => r.top + r.height * (py + (1 - 2 * py) * ny);
  if (pts.length === 1) {
    const [nx, ny] = pts[0]!;
    return `M${X(nx) - r.width * 0.06},${Y(ny)} L${X(nx) + r.width * 0.06},${Y(ny)}`;
  }
  return pts
    .map(([nx, ny], i) => `${i === 0 ? 'M' : 'L'}${X(nx).toFixed(1)},${Y(ny).toFixed(1)}`)
    .join(' ');
}

function remove(p: Pending | null, fade = true) {
  if (!p) return;
  window.clearTimeout(p.timer);
  cancelAnimationFrame(p.raf);
  if (pending === p) pending = null;
  if (!fade || !p.root.animate) {
    p.root.remove();
    return;
  }
  const a = p.root.animate([{ opacity: 1 }, { opacity: 0 }], {
    duration: 140,
    easing: 'ease-out',
    fill: 'forwards',
  });
  a.onfinish = () => p.root.remove();
}

/** Lift the card trace (`plot` is its plot box) into the overlay. No-op for reduced motion. */
export function startHandoff(
  runId: string,
  feature: string,
  plot: HTMLElement,
  pts: [number, number][],
) {
  if (reduced() || pts.length === 0) return;
  remove(pending, false);
  const from = plot.getBoundingClientRect();
  const root = document.createElementNS(SVGNS, 'svg');
  root.setAttribute('aria-hidden', 'true');
  root.setAttribute('class', 'handoff-ghost');
  // inline so the overlay never depends on a page stylesheet that may be unloading
  root.setAttribute(
    'style',
    'position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:91;overflow:visible',
  );
  const mk = (stroke: string, width: number, extra = '') => {
    const p = document.createElementNS(SVGNS, 'path');
    p.setAttribute('d', pathIn(from, pts));
    p.setAttribute(
      'style',
      `fill:none;stroke:${stroke};stroke-width:${width};stroke-linecap:round;stroke-linejoin:round;${extra}`,
    );
    root.appendChild(p);
    return p;
  };
  const claimGlow = mk('#ffb020', 6, 'opacity:.55;filter:blur(3px)');
  const claim = mk('#ffb020', 2);
  const ink = mk('#ffb020', 2);
  ink.style.opacity = '0';
  document.body.appendChild(root);
  const p: Pending = {
    runId,
    feature,
    from,
    pts,
    root,
    claim,
    claimGlow,
    ink,
    timer: 0,
    raf: 0,
    claimed: false,
  };
  p.timer = window.setTimeout(() => !p.claimed && remove(p), WAIT_MS);
  pending = p;
  // the card's own trace goes dark at once so there are never two copies on screen
  plot.style.opacity = '0';
}

/**
 * Called by the detail page's ink trace on mount. Returns true when a trace is travelling to `target`;
 * `onLand` fires when it arrives (the caller reveals its own ink then).
 */
export function claimHandoff(
  runId: string,
  feature: string,
  target: HTMLElement,
  onLand: () => void,
): boolean {
  const p = pending;
  if (!p || p.claimed || p.runId !== runId || p.feature !== feature || reduced()) return false;
  p.claimed = true;
  window.clearTimeout(p.timer);
  const t0 = performance.now();
  const step = (now: number) => {
    if (!target.isConnected) {
      remove(p);
      return;
    }
    const k = Math.min(1, (now - t0) / TRAVEL_MS);
    const e = easeInOutQuint(k);
    const to = target.getBoundingClientRect();
    const r = {
      left: p.from.left + (to.left - p.from.left) * e,
      top: p.from.top + (to.top - p.from.top) * e,
      width: p.from.width + (to.width - p.from.width) * e,
      height: p.from.height + (to.height - p.from.height) * e,
    };
    const d = pathIn(r, p.pts);
    p.claim.setAttribute('d', d);
    p.claimGlow.setAttribute('d', d);
    p.ink.setAttribute('d', d);
    // phosphor -> ink: the amber fades through the second half of the trip while the blue comes up
    const ink = Math.min(1, Math.max(0, (k - 0.35) / 0.5));
    p.claim.style.opacity = String(1 - ink);
    p.claimGlow.style.opacity = String(0.55 * (1 - ink));
    p.ink.style.opacity = String(ink);
    if (k < 1) p.raf = requestAnimationFrame(step);
    else {
      onLand();
      // one frame later the real ink is painted underneath; then the overlay goes
      p.raf = requestAnimationFrame(() => remove(p));
    }
  };
  p.raf = requestAnimationFrame(step);
  return true;
}

export function handoffPending(runId: string): boolean {
  return pending !== null && pending.runId === runId;
}
