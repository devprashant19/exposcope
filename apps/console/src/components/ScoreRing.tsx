/**
 * @module console/components/ScoreRing
 * What: Exposure Integrity Score ring (0-100) whose arc draws in and whose number counts up; the `dial`
 *       variant adds tick marks and a "/ 100" caption for the audit detail header.
 * Why: The score is the single headline number per experiment, so it gets a figure, not a chart.
 *      Colour is status (>=80 green, >=50 amber, else red) and is always paired with the number. Track and tick
 *      colours read `--ring-track` / `--ring-tick` (dark-screen defaults) so the dial also prints on Dossier paper.
 * Data source: `ExperimentAudit.score` / `AuditRunOutput.overallScore`.
 */
import { motion, useReducedMotion } from 'motion/react';
import { CountUp } from './CountUp';
import { scoreColor } from '../lib/format';
import { useDraw } from './useDraw';

export function ScoreRing({
  score,
  size = 56,
  stroke = 5,
  label,
  layoutId,
  dial = false,
}: {
  score: number;
  size?: number;
  stroke?: number;
  label?: string;
  layoutId?: string;
  dial?: boolean;
}) {
  const reduce = useReducedMotion();
  const r = (size - stroke) / 2 - (dial ? 10 : 0);
  const c = size / 2;
  const frac = Math.max(0, Math.min(100, score)) / 100;
  const color = scoreColor(score);
  const draw = useDraw(Math.max(0.001, frac), { duration: 1.0, delay: 0.08 });
  const tickCount = 48;
  const ticks = dial
    ? Array.from({ length: tickCount }, (_, i) => {
        const a = (i / tickCount) * Math.PI * 2 - Math.PI / 2;
        const r1 = size / 2 - 1;
        const r2 = size / 2 - (i % 6 === 0 ? 7 : 4);
        return {
          x1: c + r1 * Math.cos(a),
          y1: c + r1 * Math.sin(a),
          x2: c + r2 * Math.cos(a),
          y2: c + r2 * Math.sin(a),
          on: i / tickCount < frac,
          i,
        };
      })
    : [];
  const numSize = Math.round(size * (dial ? 0.28 : 0.32));
  return (
    <motion.div
      layoutId={layoutId}
      style={{ width: size, height: size, position: 'relative', flex: 'none' }}
      role="img"
      aria-label={`${label ?? 'Exposure Integrity Score'}: ${score} out of 100`}
    >
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        aria-hidden
        style={{ display: 'block' }}
      >
        {ticks.map((t) => (
          <motion.line
            key={t.i}
            x1={t.x1}
            y1={t.y1}
            x2={t.x2}
            y2={t.y2}
            stroke={t.on ? color : 'var(--ring-tick, rgba(255,255,255,0.12))'}
            strokeWidth={1.5}
            strokeLinecap="round"
            initial={reduce ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: reduce ? 0 : 0.1 + t.i * 0.01, duration: 0.18 }}
          />
        ))}
        <circle
          cx={c}
          cy={c}
          r={r}
          fill="none"
          stroke="var(--ring-track, rgba(255,255,255,0.08))"
          strokeWidth={stroke}
        />
        <motion.circle
          cx={c}
          cy={c}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          transform={`rotate(-90 ${c} ${c})`}
          style={{ pathLength: draw }}
        />
      </svg>
      <div
        style={{
          position: 'absolute',
          inset: 0,
          display: 'grid',
          placeItems: 'center',
          textAlign: 'center',
          lineHeight: 1,
        }}
      >
        <div>
          <span style={{ fontSize: numSize, fontWeight: 600, color: 'var(--text)' }}>
            <CountUp value={score} format="score" duration={1.0} />
          </span>
          {dial && (
            <div
              className="mono"
              style={{
                marginTop: 6,
                fontSize: Math.max(10, Math.round(size * 0.07)),
                color: 'var(--text-3)',
              }}
            >
              / 100
            </div>
          )}
        </div>
      </div>
    </motion.div>
  );
}
