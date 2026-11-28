/**
 * @module console/pages/home/RollNumber
 * What: A clock-driven odometer: the same rolling digit columns as `components/fx/Odometer` (it reuses the
 *       `.odo` / `.odo-slot` / `.odo-col` styles), but the roll is a pure function of `p` (0..1) instead of its
 *       own timer, so the hero's big number can be scrubbed, paused, replayed and recorded frame-exactly with the
 *       rest of the hero timeline. Columns roll right-aligned with a left-to-right stagger; commas cross-fade.
 * Why: The hero's one Kinetic moment, "12,480 counted" rolling down to "5,229 saw it", has to sit on the same
 *      clock as the store window and the scope.
 * Data source: props (the hero timeline's demo numbers).
 */
import { easeInOutQuint } from '../../lib/motion';

const DIGITS = '0123456789 ';
const isDigitish = (c: string) => c === ' ' || (c >= '0' && c <= '9');
const idx = (c: string) => (c === ' ' ? 10 : Number(c));
const fmt = (n: number) => Math.round(n).toLocaleString('en-US');
const STAGGER = 0.09;

export function RollNumber({
  from,
  to,
  p,
  className,
}: {
  from: number;
  to: number;
  p: number;
  className?: string;
}) {
  const b0 = fmt(to);
  // once settled, drop leading blank columns (the box is right-aligned, so nothing moves)
  const a0 = p >= 1 ? b0 : fmt(from);
  const len = Math.max(a0.length, b0.length);
  const a = a0.padStart(len, ' ');
  const b = b0.padStart(len, ' ');
  const span = 1 + (len - 1) * STAGGER;
  return (
    <span className={`odo ${className ?? ''}`} aria-hidden>
      {b.split('').map((ch, i) => {
        const fromCh = a[i] ?? ' ';
        const local = Math.min(1, Math.max(0, p * span - i * STAGGER));
        const r = easeInOutQuint(local);
        if (isDigitish(ch) && isDigitish(fromCh)) {
          const y = idx(fromCh) + (idx(ch) - idx(fromCh)) * r;
          return (
            <span key={i} className="odo-slot">
              <span className="odo-col" style={{ transform: `translateY(${-y}em)` }}>
                {DIGITS.split('').map((d) => (
                  <span key={d}>{d === ' ' ? ' ' : d}</span>
                ))}
              </span>
            </span>
          );
        }
        return (
          <span key={i} className="odo-static">
            <span style={{ opacity: 1 - r }}>{fromCh === ' ' ? ' ' : fromCh}</span>
            <span style={{ opacity: r }}>{ch === ' ' ? ' ' : ch}</span>
          </span>
        );
      })}
    </span>
  );
}
