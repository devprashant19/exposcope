/**
 * @module console/pages/home/Illustrations
 * What: Tiny looping SVG scenes, one per headline finding (XS-01, 02, 03, 04, 05, 07, 11, 12), used on
 *       the "What it catches" cards.
 * Why: Each failure mode is a timing story; a two-second loop explains it faster than prose. With
 *      prefers-reduced-motion each scene renders its single most explanatory frame, static.
 * Data source: none (illustrative).
 */
import { motion, useReducedMotion } from 'motion/react';
import type { ReactNode } from 'react';
import { useDraw } from '../../components/useDraw';

const W = 160;
const H = 84;
const loop = (duration: number, delay = 0) => ({ duration, repeat: Infinity, ease: 'easeInOut' as const, delay, repeatDelay: 0.6 });

function Frame({ children, label }: { children: ReactNode; label: string }) {
  return (
    <svg width="100%" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} style={{ display: 'block', maxHeight: 96 }}>
      <rect x="0.5" y="0.5" width={W - 1} height={H - 1} rx="10" fill="#090c12" stroke="rgba(255,255,255,0.07)" />
      {children}
    </svg>
  );
}

const amber = 'var(--warn)';
const green = 'var(--seen)';
const red = 'var(--crit)';
const ink = 'rgba(255,255,255,0.14)';
const ink2 = 'rgba(255,255,255,0.32)';

function Pulse({ cx, cy, color, reduce, delay = 0 }: { cx: number; cy: number; color: string; reduce: boolean; delay?: number }) {
  return (
    <>
      <circle cx={cx} cy={cy} r={4} fill={color} />
      {!reduce && (
        <motion.circle
          cx={cx}
          cy={cy}
          r={4}
          fill="none"
          stroke={color}
          strokeWidth={1.5}
          initial={{ scale: 1, opacity: 0.9 }}
          animate={{ scale: 3, opacity: 0 }}
          transition={loop(1.6, delay)}
          style={{ transformOrigin: `${cx}px ${cy}px` }}
        />
      )}
    </>
  );
}

function Connector() {
  const draw = useDraw(1, { repeat: true, duration: 2 });
  return <motion.path d="M74 27 C 96 27, 70 57, 86 57" fill="none" stroke={ink2} strokeWidth={1.2} style={{ pathLength: draw }} />;
}

export function Illustration({ code }: { code: string }) {
  const reduce = Boolean(useReducedMotion());
  switch (code) {
    case 'XS-01':
      return (
        <Frame label="Exposure fires at load while the banner stays below the fold">
          <rect x="44" y="10" width="72" height="64" rx="5" fill="none" stroke={ink2} />
          <text x="48" y="20" fontSize="6" fill="rgba(255,255,255,0.4)" fontFamily="var(--font-mono)">viewport</text>
          <rect x="50" y="26" width="60" height="8" rx="2" fill={ink} />
          <rect x="50" y="38" width="44" height="8" rx="2" fill={ink} />
          <motion.rect
            x="50"
            width="60"
            height="10"
            rx="3"
            fill="none"
            stroke={amber}
            strokeDasharray="3 2"
            initial={{ y: 92 }}
            animate={reduce ? { y: 92 } : { y: [92, 78, 92] }}
            transition={loop(3)}
          />
          <Pulse cx={134} cy={22} color={amber} reduce={reduce} />
          <text x="124" y="40" fontSize="6.5" fill={amber} fontFamily="var(--font-mono)">sent</text>
        </Frame>
      );
    case 'XS-02':
      return (
        <Frame label="Variant is visible but getValue sends no exposure">
          <rect x="18" y="22" width="64" height="40" rx="5" fill="rgba(61,220,151,0.10)" stroke={green} />
          <text x="26" y="45" fontSize="8" fill={green} fontFamily="var(--font-mono)">visible</text>
          <motion.circle
            cx={0}
            cy={42}
            r={4}
            fill={ink2}
            initial={{ x: 90, opacity: 0 }}
            animate={reduce ? { x: 112, opacity: 0.5 } : { x: [90, 120, 120], opacity: [0, 0.8, 0] }}
            transition={loop(2)}
          />
          <line x1="128" y1="34" x2="144" y2="50" stroke={red} strokeWidth="2" strokeLinecap="round" />
          <line x1="144" y1="34" x2="128" y2="50" stroke={red} strokeWidth="2" strokeLinecap="round" />
          <text x="98" y="70" fontSize="6.5" fill="rgba(255,255,255,0.5)" fontFamily="var(--font-mono)">getValue()</text>
        </Frame>
      );
    case 'XS-03':
      return (
        <Frame label="Render from cache silently skips the exposure">
          <rect x="16" y="28" width="46" height="26" rx="6" fill="rgba(90,169,255,0.12)" stroke="var(--info)" />
          <text x="24" y="44" fontSize="8" fill="var(--info)" fontFamily="var(--font-mono)">CACHE</text>
          <motion.g initial={{ opacity: 1 }} animate={reduce ? { opacity: 0.35 } : { opacity: [1, 1, 0.15, 1] }} transition={loop(2.6)}>
            <circle cx="96" cy="41" r="5" fill={amber} />
            <text x="106" y="44" fontSize="7" fill={amber} fontFamily="var(--font-mono)">exposure</text>
          </motion.g>
          <path d="M66 41 H86" stroke={ink2} strokeDasharray="2 3" />
          <text x="76" y="68" fontSize="6.5" fill="rgba(255,255,255,0.5)" fontFamily="var(--font-mono)">skipped, no warning</text>
        </Frame>
      );
    case 'XS-04':
      return (
        <Frame label="Control paints first, then flips to the treatment">
          <motion.rect
            x="40"
            y="22"
            width="80"
            height="40"
            rx="6"
            initial={{ fill: 'rgba(255,255,255,0.12)' }}
            animate={reduce ? {} : { fill: ['rgba(255,255,255,0.12)', 'rgba(255,255,255,0.12)', 'rgba(139,151,255,0.35)', 'rgba(139,151,255,0.35)'] }}
            transition={{ duration: 2.4, repeat: Infinity, times: [0, 0.35, 0.4, 1] }}
          />
          <motion.text
            x="58"
            y="46"
            fontSize="8"
            fontFamily="var(--font-mono)"
            fill="#fff"
            initial={{ opacity: 1 }}
            animate={reduce ? {} : { opacity: [1, 1, 0, 0] }}
            transition={{ duration: 2.4, repeat: Infinity, times: [0, 0.35, 0.4, 1] }}
          >
            control
          </motion.text>
          <motion.text
            x="62"
            y="46"
            fontSize="8"
            fontFamily="var(--font-mono)"
            fill="#fff"
            initial={{ opacity: 0 }}
            animate={reduce ? { opacity: 0 } : { opacity: [0, 0, 1, 1] }}
            transition={{ duration: 2.4, repeat: Infinity, times: [0, 0.35, 0.4, 1] }}
          >
            urgent
          </motion.text>
          <text x="54" y="74" fontSize="6.5" fill={amber} fontFamily="var(--font-mono)">250 ms flicker</text>
        </Frame>
      );
    case 'XS-05':
      return (
        <Frame label="Conversion is sent under a different identity than the exposure">
          <rect x="12" y="18" width="62" height="18" rx="9" fill={ink} />
          <text x="22" y="30" fontSize="7.5" fill="#fff" fontFamily="var(--font-mono)">xs-run-1</text>
          <rect x="86" y="48" width="62" height="18" rx="9" fill="rgba(255,92,122,0.16)" stroke={red} />
          <text x="94" y="60" fontSize="7.5" fill={red} fontFamily="var(--font-mono)">ana@mail</text>
          <Connector />
          <text x="16" y="62" fontSize="6.5" fill="rgba(255,255,255,0.5)" fontFamily="var(--font-mono)">join fails</text>
        </Frame>
      );
    case 'XS-07':
      return (
        <Frame label="The tab closes at 3 seconds, before the 10 second flush">
          <rect x="14" y="30" width="132" height="6" rx="3" fill={ink} />
          <motion.rect
            x="14"
            y="30"
            height="6"
            rx="3"
            fill={amber}
            initial={{ width: 0 }}
            animate={reduce ? { width: 40 } : { width: [0, 40, 40] }}
            transition={loop(2.4)}
          />
          <line x1="54" y1="22" x2="54" y2="44" stroke={red} strokeWidth="1.5" />
          <text x="40" y="18" fontSize="6.5" fill={red} fontFamily="var(--font-mono)">tab closed</text>
          <line x1="146" y1="24" x2="146" y2="42" stroke={ink2} />
          <text x="118" y="54" fontSize="6.5" fill="rgba(255,255,255,0.5)" fontFamily="var(--font-mono)">flush @10s</text>
          <motion.circle cx={30} r={3.5} fill={amber} initial={{ cy: 33, opacity: 1 }} animate={reduce ? {} : { cy: [33, 33, 74], opacity: [1, 1, 0] }} transition={loop(2.4)} />
          <motion.circle cx={42} r={3.5} fill={amber} initial={{ cy: 33, opacity: 1 }} animate={reduce ? {} : { cy: [33, 33, 74], opacity: [1, 1, 0] }} transition={loop(2.4, 0.1)} />
        </Frame>
      );
    case 'XS-11':
      return (
        <Frame label="The same identity is exposed to two variants">
          <rect x="16" y="32" width="56" height="20" rx="10" fill={ink} />
          <text x="25" y="45" fontSize="7.5" fill="#fff" fontFamily="var(--font-mono)">xs-run-7</text>
          <motion.g initial={{ opacity: 1 }} animate={reduce ? {} : { opacity: [1, 1, 0, 0, 1] }} transition={{ duration: 2.4, repeat: Infinity }}>
            <rect x="90" y="32" width="54" height="20" rx="6" fill="rgba(255,255,255,0.1)" />
            <text x="100" y="45" fontSize="7.5" fill="#fff" fontFamily="var(--font-mono)">control</text>
          </motion.g>
          <motion.g initial={{ opacity: 0 }} animate={reduce ? { opacity: 0 } : { opacity: [0, 0, 1, 1, 0] }} transition={{ duration: 2.4, repeat: Infinity }}>
            <rect x="90" y="32" width="54" height="20" rx="6" fill="rgba(255,92,122,0.16)" stroke={red} />
            <text x="102" y="45" fontSize="7.5" fill={red} fontFamily="var(--font-mono)">urgent</text>
          </motion.g>
          <path d="M72 42 H 88" stroke={ink2} />
          <text x="44" y="70" fontSize="6.5" fill="rgba(255,255,255,0.5)" fontFamily="var(--font-mono)">quarantined from results</text>
        </Frame>
      );
    case 'XS-12':
      return (
        <Frame label="Event name case differs from the metric definition">
          <text x="14" y="32" fontSize="8.5" fill="rgba(255,255,255,0.75)" fontFamily="var(--font-mono)">sent:</text>
          <text x="46" y="32" fontSize="8.5" fill="#fff" fontFamily="var(--font-mono)">
            <motion.tspan fill={red} initial={{ opacity: 1 }} animate={reduce ? {} : { opacity: [1, 0.3, 1] }} transition={loop(1.4)}>
              C
            </motion.tspan>
            heckout_completed
          </text>
          <text x="14" y="54" fontSize="8.5" fill="rgba(255,255,255,0.75)" fontFamily="var(--font-mono)">metric:</text>
          <text x="52" y="54" fontSize="8.5" fill="#fff" fontFamily="var(--font-mono)">
            <tspan fill={green}>c</tspan>heckout_completed
          </text>
          <text x="14" y="72" fontSize="6.5" fill="rgba(255,255,255,0.5)" fontFamily="var(--font-mono)">case-sensitive join · 0 conversions</text>
        </Frame>
      );
    default:
      return <Frame label={code}>{null}</Frame>;
  }
}
