/**
 * @module console/components/fx/Odometer
 * What: A rolling-digit number (Kinetic). Each digit is a column 0-9 (+ blank) that rolls from the `from` value to
 *       `value`, right-aligned, with a 60 ms stagger from left to right. Non-digit characters (commas, %, +, −)
 *       cross-fade in place.
 * Why: The hero's one big number moment: "12,480 counted" rolls down to "5,229 saw it". Rolling digits read as a
 *      measurement settling, not a decoration. Screen readers get the final value only.
 * Data source: props.
 */
import { animate, useInView, useReducedMotion } from 'motion/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { easeInOutQuint } from '../../lib/motion';

const DIGITS = '0123456789 ';
const isDigitish = (c: string) => c === ' ' || (c >= '0' && c <= '9');
const idx = (c: string) => (c === ' ' ? 10 : Number(c));

export interface OdometerProps {
  value: number;
  /** Starting value; defaults to the target (no roll, only the entrance). */
  from?: number;
  format?: (n: number) => string;
  /** Seconds for the roll (each column), default 1.1. */
  duration?: number;
  delay?: number;
  /** Change this to replay. */
  trigger?: unknown;
  /** Start only once scrolled into view (default true). */
  whenInView?: boolean;
  className?: string;
  ariaLabel?: string;
}

const defaultFormat = (n: number) => Math.round(n).toLocaleString('en-US');

export function Odometer({
  value,
  from,
  format = defaultFormat,
  duration = 1.1,
  delay = 0,
  trigger,
  whenInView = true,
  className,
  ariaLabel,
}: OdometerProps) {
  const reduce = useReducedMotion();
  const ref = useRef<HTMLSpanElement>(null);
  const inView = useInView(ref, { once: true, margin: '0px 0px -10% 0px' });
  const [p, setP] = useState(reduce ? 1 : 0);

  const { a, b } = useMemo(() => {
    const to = format(value);
    const fr = format(from ?? value);
    const len = Math.max(to.length, fr.length);
    return { a: fr.padStart(len, ' '), b: to.padStart(len, ' ') };
  }, [value, from, format]);

  useEffect(() => {
    if (reduce) {
      setP(1);
      return;
    }
    if (whenInView && !inView) return;
    setP(0);
    const ctl = animate(0, 1, {
      duration: duration + a.length * 0.06,
      delay,
      ease: 'linear',
      onUpdate: setP,
    });
    return () => ctl.stop();
  }, [reduce, inView, whenInView, trigger, duration, delay, a.length]);

  const total = duration + a.length * 0.06;
  // ease-travel (cubic-bezier .83,0,.17,1) approximated by quint in-out, which matches the CSS curve closely
  const ease = easeInOutQuint;

  return (
    <span
      ref={ref}
      className={`odo ${className ?? ''}`}
      role="img"
      aria-label={ariaLabel ?? b.trim()}
    >
      {b.split('').map((ch, i) => {
        const fromCh = a[i] ?? ' ';
        const local = Math.min(1, Math.max(0, (p * total - i * 0.06) / duration));
        const r = ease(local);
        if (isDigitish(ch) && isDigitish(fromCh)) {
          const y = idx(fromCh) + (idx(ch) - idx(fromCh)) * r;
          return (
            <span key={i} className="odo-slot" aria-hidden>
              <span className="odo-col" style={{ transform: `translateY(${-y}em)` }}>
                {DIGITS.split('').map((d) => (
                  <span key={d}>{d === ' ' ? ' ' : d}</span>
                ))}
              </span>
            </span>
          );
        }
        return (
          <span key={i} className="odo-static" aria-hidden>
            <span style={{ opacity: 1 - r }}>{fromCh === ' ' ? ' ' : fromCh}</span>
            <span style={{ opacity: r }}>{ch === ' ' ? ' ' : ch}</span>
          </span>
        );
      })}
    </span>
  );
}
