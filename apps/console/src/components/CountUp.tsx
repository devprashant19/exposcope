/**
 * @module console/components/CountUp
 * What: A number that counts up (ease-out-expo) from its previous value when it enters the viewport or
 *       changes. Monospace tabular digits so the width never jitters while counting.
 * Why: Linear-style "numbers count up" motion; with prefers-reduced-motion the final value renders at once.
 * Data source: whatever value the parent passes (always real data outside the labelled hero demo).
 */
import { animate, useInView, useReducedMotion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { DUR, EASE_OUT_EXPO } from '../lib/motion';

export type CountFormat = 'int' | 'pct' | 'signed-pct' | 'score' | 'pct1';

export function formatCount(v: number, format: CountFormat): string {
  switch (format) {
    case 'pct':
      return `${Math.round(v * 100)}%`;
    case 'pct1':
      return `${(v * 100).toFixed(1)}%`;
    case 'signed-pct': {
      const r = Math.round(v * 1000) / 10;
      const abs = Math.abs(r);
      const s = abs >= 10 ? abs.toFixed(0) : abs.toFixed(1);
      return `${r < 0 ? '−' : '+'}${s}%`;
    }
    case 'score':
      return `${Math.round(v)}`;
    default:
      return Math.round(v).toLocaleString('en-US');
  }
}

export function CountUp({
  value,
  format = 'int',
  duration = DUR.count,
  className,
  from,
}: {
  value: number;
  format?: CountFormat;
  duration?: number;
  className?: string;
  from?: number;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const inView = useInView(ref, { once: true, margin: '0px 0px -5% 0px' });
  const reduce = useReducedMotion();
  const [shown, setShown] = useState(reduce ? value : (from ?? 0));
  const last = useRef(from ?? 0);

  useEffect(() => {
    if (!inView) return;
    if (reduce) {
      setShown(value);
      last.current = value;
      return;
    }
    const controls = animate(last.current, value, {
      duration,
      ease: EASE_OUT_EXPO,
      onUpdate: (v) => setShown(v),
    });
    last.current = value;
    return () => controls.stop();
  }, [value, inView, reduce, duration]);

  return (
    <span ref={ref} className={`num ${className ?? ''}`}>
      <span className="sr-only">{formatCount(value, format)}</span>
      <span aria-hidden>{formatCount(shown, format)}</span>
    </span>
  );
}
