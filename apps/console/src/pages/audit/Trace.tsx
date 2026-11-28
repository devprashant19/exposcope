/**
 * @module console/pages/audit/Trace
 * What: The run's score history drawn two ways from the same geometry:
 *       - `PhosphorTrace`: on an Audits card, one amber line in a quiet dark well, the 80 pass line dashed, this run
 *         as the bright point.
 *       - `InkTrace`: at the top of the audit's case file, the same history in amber with every run as a point. When the
 *         user arrives from a card, the card's trace travels here (see `handoff.ts`) and this one is revealed as it
 *         lands; arriving directly, it draws itself once.
 *       Both map points into their box with the same fractional padding (`TRACE_PAD`), so the travelling trace keeps
 *       its shape while it changes size.
 * Why: The list and the case file are the same measurement in two materials; the trace is the thing that carries
 *      over between them.
 * Data source: `RunsResponse.trend[feature]` (per-feature score history from `GET /api/runs`).
 */
import { motion, useReducedMotion } from 'motion/react';
import { useLayoutEffect, useRef, useState } from 'react';
import { shortDate } from '../../lib/format';
import { EASE_OUT_EXPO } from '../../lib/motion';
import type { TrendPoint } from '../../lib/types';
import { claimHandoff, TRACE_PAD } from './handoff';

/** Normalised (0..1) points: x evenly spaced, y = 1 − score/100 (0–100 domain, so every card shares one scale). */
export function normPoints(series: TrendPoint[]): [number, number][] {
  const n = series.length;
  return series.map((p, i) => [
    n === 1 ? 0.5 : i / (n - 1),
    1 - Math.max(0, Math.min(100, p.score)) / 100,
  ]);
}

/** Point in the plot as a percentage of the box (both axes). */
export function plotPct([nx, ny]: [number, number]): [number, number] {
  const [px, py] = TRACE_PAD;
  return [(px + (1 - 2 * px) * nx) * 100, (py + (1 - 2 * py) * ny) * 100];
}

export function tracePath(pts: [number, number][]): string {
  if (pts.length === 1) {
    const [x, y] = plotPct(pts[0]!);
    return `M${(x - 6).toFixed(2)},${y.toFixed(2)} L${(x + 6).toFixed(2)},${y.toFixed(2)}`;
  }
  return pts
    .map((p, i) => {
      const [x, y] = plotPct(p);
      return `${i === 0 ? 'M' : 'L'}${x.toFixed(2)},${y.toFixed(2)}`;
    })
    .join(' ');
}

export const PASS_Y_PCT = plotPct([0, 0.2])[1];

export function traceSummary(feature: string, series: TrendPoint[]): string {
  return `${feature} score history over ${series.length} run${series.length === 1 ? '' : 's'}: ${series.map((p) => `${p.runId} ${p.score}`).join(', ')}`;
}

export function PhosphorTrace({
  series,
  runId,
  feature,
}: {
  series: TrendPoint[];
  runId: string;
  feature: string;
}) {
  const pts = normPoints(series);
  const hi = Math.max(
    0,
    series.findIndex((p) => p.runId === runId),
  );
  const [hx, hy] = pts.length ? plotPct(pts[hi]!) : [50, 50];
  return (
    <div className="ph-trace" data-trace-plot>
      <span className="ph-pass" style={{ top: `${PASS_Y_PCT}%` }} aria-hidden>
        <i>80</i>
      </span>
      {pts.length > 0 && (
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
          <path className="glow" d={tracePath(pts)} />
          <path className="core" d={tracePath(pts)} />
        </svg>
      )}
      {pts.length > 0 && (
        <span className="ph-now" style={{ left: `${hx}%`, top: `${hy}%` }} aria-hidden />
      )}
      <span className="sr-only">{traceSummary(feature, series)}</span>
    </div>
  );
}

/**
 * The case sheet's ink trace. Claims a pending handoff for (runId, feature) on mount: if one is travelling here,
 * the ink stays hidden until the travelling trace lands, otherwise the line draws itself once.
 */
export function InkTrace({
  series,
  runId,
  feature,
}: {
  series: TrendPoint[];
  runId: string;
  feature: string;
}) {
  const reduce = useReducedMotion();
  const ref = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<'draw' | 'await' | 'landed'>('draw');
  const pts = normPoints(series);
  const hi = Math.max(
    0,
    series.findIndex((p) => p.runId === runId),
  );
  useLayoutEffect(() => {
    if (!ref.current || pts.length === 0) return;
    if (claimHandoff(runId, feature, ref.current, () => setMode('landed'))) setMode('await');
    // only on first mount for this run/feature: a travelling trace is claimed once
  }, [runId, feature]);
  if (pts.length === 0) return null;
  const [hx, hy] = plotPct(pts[hi]!);
  const cur = series[hi]!;
  return (
    <figure className="ink-trace" aria-label={traceSummary(feature, series)}>
      <figcaption className="ink-trace-cap">
        <span className="label">
          Score history · <span className="mono">{feature}</span> · {series.length} run
          {series.length === 1 ? '' : 's'}
        </span>
        <span className="label">
          this run <b className="mono">{cur.score}</b> · {shortDate(cur.generatedAt)}
        </span>
      </figcaption>
      <div ref={ref} className="ink-plot" style={{ opacity: mode === 'await' ? 0 : 1 }}>
        <span className="ink-pass" style={{ top: `${PASS_Y_PCT}%` }} aria-hidden>
          <i>80 pass</i>
        </span>
        {/* the ink is revealed left to right (clip), not dashed: a dash draw breaks on a non-scaling stroke */}
        <motion.svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          aria-hidden
          initial={reduce || mode !== 'draw' ? false : { clipPath: 'inset(-10% 100% -10% 0)' }}
          animate={{ clipPath: 'inset(-10% 0% -10% 0)' }}
          transition={{ duration: 0.9, delay: 0.35, ease: EASE_OUT_EXPO }}
        >
          <path d={tracePath(pts)} />
        </motion.svg>
        {pts.map((p, i) => {
          const [x, y] = plotPct(p);
          return (
            <span
              key={series[i]!.runId}
              className={`ink-pt${i === hi ? ' on' : ''}`}
              style={{ left: `${x}%`, top: `${y}%` }}
              aria-hidden
            />
          );
        })}
        <span className="ink-now" style={{ left: `${hx}%`, top: `${hy}%` }} aria-hidden />
      </div>
    </figure>
  );
}
