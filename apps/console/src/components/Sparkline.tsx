/**
 * @module console/components/Sparkline
 * What: SVG score sparkline (fixed 0–100 domain) with a nearest-point hover/focus readout and an
 *       optional highlighted point (the current run). Draws in with pathLength on first view.
 * Why: Replaces the ASCII block sparkline. Follows the dataviz rules: 2px line, round caps, end/highlight
 *      dot with a 2px surface ring, a recessive hairline at the 80 pass threshold, hit area larger than
 *      the mark, values reachable without hover via aria-label.
 * Data source: `RunsResponse.trend[feature]` (per-feature score history from `GET /api/runs`).
 */
import { motion, useInView } from 'motion/react';
import { useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { useDraw } from './useDraw';

export interface SparkPoint {
  label: string;
  value: number;
}

export function Sparkline({
  points,
  highlight,
  width = 160,
  height = 40,
  label = 'Score history',
  surface = 'var(--panel)',
}: {
  points: SparkPoint[];
  highlight?: number;
  width?: number;
  height?: number;
  label?: string;
  surface?: string;
}) {
  const id = useId();
  const [hover, setHover] = useState<number | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const inView = useInView(wrapRef, { once: true });
  const draw = useDraw(1, { active: inView, duration: 0.9 });
  const pad = 5;
  const coords = useMemo(
    () =>
      points.map((p, i) => ({
        x: points.length === 1 ? width / 2 : pad + (i / (points.length - 1)) * (width - pad * 2),
        y: pad + (1 - Math.max(0, Math.min(100, p.value)) / 100) * (height - pad * 2),
      })),
    [points, width, height],
  );
  if (points.length === 0) return null;
  const d = coords
    .map((c, i) => `${i === 0 ? 'M' : 'L'}${c.x.toFixed(1)},${c.y.toFixed(1)}`)
    .join(' ');
  const passY = pad + 0.2 * (height - pad * 2);
  const hi = highlight ?? points.length - 1;
  const active = hover ?? null;

  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * width;
    let best = 0;
    coords.forEach((c, i) => {
      if (Math.abs(c.x - x) < Math.abs(coords[best]!.x - x)) best = i;
    });
    setHover(best);
  };
  const onKey = (e: KeyboardEvent<SVGSVGElement>) => {
    if (e.key === 'ArrowRight') setHover((h) => Math.min(points.length - 1, (h ?? hi) + 1));
    if (e.key === 'ArrowLeft') setHover((h) => Math.max(0, (h ?? hi) - 1));
  };
  const summary = `${label}: ${points.map((p) => `${p.label} ${p.value}`).join(', ')}`;

  return (
    <div ref={wrapRef} style={{ position: 'relative', width, height }}>
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={summary}
        tabIndex={0}
        onPointerMove={onMove}
        onPointerLeave={() => setHover(null)}
        onFocus={() => setHover(hi)}
        onBlur={() => setHover(null)}
        onKeyDown={onKey}
        style={{ display: 'block', overflow: 'visible', cursor: 'crosshair' }}
      >
        <title id={`${id}-t`}>{summary}</title>
        <line
          x1={pad}
          x2={width - pad}
          y1={passY}
          y2={passY}
          stroke="rgba(255,255,255,0.07)"
          strokeWidth={1}
        />
        <motion.path
          d={d}
          fill="none"
          stroke="var(--accent)"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          style={{ pathLength: draw }}
        />
        {active !== null && (
          <line
            x1={coords[active]!.x}
            x2={coords[active]!.x}
            y1={2}
            y2={height - 2}
            stroke="rgba(255,255,255,0.18)"
            strokeWidth={1}
          />
        )}
        {coords.map((c, i) =>
          i === hi || i === active ? (
            <circle
              key={i}
              cx={c.x}
              cy={c.y}
              r={4}
              fill={i === hi ? 'var(--text)' : 'var(--accent)'}
              stroke={surface}
              strokeWidth={2}
            />
          ) : null,
        )}
      </svg>
      {active !== null && (
        <div
          className="tooltip"
          style={{
            left: Math.min(Math.max(coords[active]!.x - 70, -20), width - 120),
            bottom: height + 6,
            minWidth: 130,
          }}
        >
          <div className="num" style={{ color: 'var(--text)', fontSize: 13, fontWeight: 600 }}>
            {points[active]!.value}
            <span className="faint">/100</span>
          </div>
          <div className="mono" style={{ fontSize: 12 }}>
            {points[active]!.label}
          </div>
        </div>
      )}
    </div>
  );
}
