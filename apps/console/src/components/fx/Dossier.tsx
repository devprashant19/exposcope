/**
 * @module console/components/fx/Dossier
 * What: The audit page's evidence primitives, printed on the story's dark glass:
 *       - `Desk` + `Paper`: a glass card (the "sheet") with an optional header line (case number, run, code). It fades
 *         in once (no tilt), so the verdict stamp stays the page's one signature motion.
 *       - `PenMark`: a hand-drawn pen stroke (circle, underline, strike or arrow) drawn around its children once they
 *         scroll into view, with an optional handwritten note. The path wobbles from a seed, so it is never a
 *         perfect ellipse and is stable between renders.
 *       - `Highlight`: a highlighter wipe behind a key number, once in view.
 *       - `Stamp`: the verdict stamp. Slams in with an overshoot when `show` turns true; `onLand` fires on impact so
 *         the parent sheet can `thud()`.
 * Why: An audit is evidence someone will forward. The amber pen, the highlighter and the red/green stamp make a finding
 *      read as checked by a person, and every one of them marks something true (the banner below the fold, the measured number, the
 *      verdict), never decoration.
 * Data source: props.
 */
import { motion, useInView, useReducedMotion } from 'motion/react';
import { useMemo, useRef, type CSSProperties, type ReactNode } from 'react';
import { EASE_OUT_EXPO, EASE_STAMP } from '../../lib/motion';

export function Desk({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={`desk ${className ?? ''}`}>{children}</div>;
}

export function Paper({
  caseNo,
  meta,
  children,
  className,
  delay = 0,
  as = 'article',
}: {
  caseNo?: ReactNode;
  meta?: ReactNode;
  children: ReactNode;
  className?: string;
  delay?: number;
  as?: 'article' | 'section' | 'div';
}) {
  const reduce = useReducedMotion();
  const Comp = motion[as];
  return (
    <Comp
      className={`paper ${className ?? ''}`}
      initial={reduce ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.5, ease: EASE_OUT_EXPO, delay }}
    >
      {(caseNo || meta) && (
        <header className="paper-head">
          <span>{caseNo}</span>
          <span>{meta}</span>
        </header>
      )}
      {children}
    </Comp>
  );
}

/** Seeded PRNG so a pen stroke is irregular but identical on every render. */
function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function penPath(kind: PenKind, seed: number): string {
  const r = rng(seed);
  const j = (n: number) => (r() - 0.5) * n;
  if (kind === 'underline')
    return `M2,${86 + j(4)} C30,${80 + j(6)} 70,${90 + j(6)} 98,${82 + j(4)}`;
  if (kind === 'strike') return `M0,${52 + j(6)} C35,${46 + j(6)} 65,${56 + j(6)} 100,${48 + j(6)}`;
  if (kind === 'arrow')
    return `M4,${20 + j(6)} C30,${30 + j(8)} 60,${60 + j(8)} 92,${84 + j(4)} M80,${86 + j(3)} L93,${85 + j(2)} L90,${72 + j(3)}`;
  // circle: an open loop that overshoots its start, like a real pen
  const p = (a: number, rx: number, ry: number) => {
    const x = 50 + Math.cos(a) * (rx + j(5));
    const y = 50 + Math.sin(a) * (ry + j(6));
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  };
  const start = -2.6 + j(0.4);
  const pts: string[] = [];
  for (let k = 0; k <= 9; k++) pts.push(p(start + (k / 9) * Math.PI * 2.18, 49, 46));
  return `M${pts[0]} C${pts[1]} ${pts[2]} ${pts[3]} S${pts[5]} ${pts[6]} S${pts[8]} ${pts[9]}`;
}

type PenKind = 'circle' | 'underline' | 'strike' | 'arrow';

export function PenMark({
  children,
  kind = 'circle',
  seed = 7,
  delay = 0,
  note,
  noteSide = 'right',
  color = 'var(--accent)',
  className,
  style,
}: {
  children: ReactNode;
  kind?: PenKind;
  seed?: number;
  delay?: number;
  note?: ReactNode;
  noteSide?: 'right' | 'left' | 'below';
  color?: string;
  className?: string;
  style?: CSSProperties;
}) {
  const reduce = useReducedMotion();
  const ref = useRef<HTMLSpanElement>(null);
  const inView = useInView(ref, { once: true, margin: '0px 0px -12% 0px' });
  const d = useMemo(() => penPath(kind, seed), [kind, seed]);
  const on = reduce || inView;
  return (
    <span ref={ref} className={`pen pen-${kind} ${className ?? ''}`} style={style}>
      {children}
      <svg className="pen-svg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
        <motion.path
          d={d}
          stroke={color}
          pathLength={1}
          strokeDasharray="1 1"
          initial={reduce ? false : { strokeDashoffset: 1, opacity: 0 }}
          animate={on ? { strokeDashoffset: 0, opacity: 1 } : { strokeDashoffset: 1, opacity: 0 }}
          transition={{ duration: kind === 'circle' ? 0.9 : 0.5, delay, ease: [0.65, 0, 0.35, 1] }}
        />
      </svg>
      {note && (
        <motion.span
          className={`pen-note pen-note-${noteSide}`}
          style={{ color }}
          initial={reduce ? false : { opacity: 0, y: 4 }}
          animate={on ? { opacity: 1, y: 0 } : { opacity: 0, y: 4 }}
          transition={{
            duration: 0.32,
            delay: delay + (kind === 'circle' ? 0.85 : 0.45),
            ease: EASE_OUT_EXPO,
          }}
        >
          {note}
        </motion.span>
      )}
    </span>
  );
}

export function Highlight({
  children,
  delay = 0,
  className,
}: {
  children: ReactNode;
  delay?: number;
  className?: string;
}) {
  const reduce = useReducedMotion();
  const ref = useRef<HTMLSpanElement>(null);
  const inView = useInView(ref, { once: true, margin: '0px 0px -10% 0px' });
  return (
    <motion.span
      ref={ref}
      className={`hl ${className ?? ''}`}
      initial={reduce ? false : { backgroundSize: '0% 100%' }}
      animate={reduce || inView ? { backgroundSize: '100% 100%' } : { backgroundSize: '0% 100%' }}
      transition={{ duration: 0.7, delay, ease: [0.65, 0, 0.35, 1] }}
    >
      {children}
    </motion.span>
  );
}

export function Stamp({
  show,
  tone = 'crit',
  children,
  sub,
  onLand,
  className,
  rotate = -9,
}: {
  show: boolean;
  tone?: 'crit' | 'ok';
  children: ReactNode;
  sub?: ReactNode;
  onLand?: () => void;
  className?: string;
  rotate?: number;
}) {
  const reduce = useReducedMotion();
  return (
    <motion.div
      className={`stamp stamp-${tone} ${className ?? ''}`}
      role="status"
      aria-hidden={!show}
      initial={reduce ? false : { opacity: 0, scale: 2.5, rotate: rotate - 7 }}
      animate={
        show ? { opacity: 1, scale: 1, rotate } : { opacity: 0, scale: 2.5, rotate: rotate - 7 }
      }
      transition={show ? { duration: 0.42, ease: EASE_STAMP } : { duration: 0 }}
      onAnimationComplete={() => show && onLand?.()}
    >
      {children}
      {sub && <small>{sub}</small>}
    </motion.div>
  );
}

/** A short physical "thud" on an element (the paper the stamp hit). No-op for reduced motion. */
export function thud(el: HTMLElement | null) {
  if (!el || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || !el.animate) return;
  el.animate(
    [
      { transform: 'translate(0,0)' },
      { transform: 'translate(2px,3px) rotate(0.35deg)' },
      { transform: 'translate(-2px,-1px) rotate(-0.2deg)' },
      { transform: 'translate(0,0)' },
    ],
    { duration: 300, easing: 'ease-out', composite: 'add' },
  );
}
