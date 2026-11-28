/**
 * @module console/pages/home/Illustrations
 * What: One small instrument glyph per headline finding (XS-01, 02, 03, 04, 05, 07, 11, 12) for the "What it catches"
 *       cards: a scope screen with a graticule and the failure drawn as traces in the console's channel language
 *       (CH1 amber = the exposure Flagsmith was told about, CH2 green = what was on screen, red = the gap/failure,
 *       blue = cache). Static: the card's PowerOn scan is the entrance, and hovering brightens the traces.
 * Why: Each failure mode is a timing story; a trace explains it faster than prose, and matches the hero's scope
 *      rather than being a separate illustration style. Every glyph carries text labels (colour is never the only
 *      signal).
 * Data source: none (illustrative).
 */
import type { ReactNode } from 'react';

const W = 160;
const H = 74;
const L = 10; // plot left
const R = 152; // plot right
const TOP = 12;
const BOT = 64;

const C = {
  claim: 'var(--trace-claim)',
  seen: 'var(--trace-seen)',
  gap: 'var(--trace-gap)',
  info: 'var(--info)',
  dim: 'rgba(150,210,185,0.38)',
  label: 'rgba(190,225,210,0.62)',
};

function Screen({ children, label }: { children: ReactNode; label: string }) {
  const vx = Array.from({ length: 9 }, (_, i) => L + (i * (R - L)) / 8);
  const hy = Array.from({ length: 5 }, (_, j) => TOP + (j * (BOT - TOP)) / 4);
  return (
    <svg className="xs-glyph" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
      <rect x="0" y="0" width={W} height={H} fill="#040706" />
      <g stroke="rgba(150,210,185,0.09)" strokeWidth="0.6">
        {vx.map((x) => (
          <line key={`v${x}`} x1={x} x2={x} y1={TOP} y2={BOT} />
        ))}
        {hy.map((y) => (
          <line key={`h${y}`} x1={L} x2={R} y1={y} y2={y} />
        ))}
      </g>
      <g
        fill="none"
        strokeWidth="1.5"
        strokeLinejoin="round"
        strokeLinecap="round"
        fontFamily="var(--font-mono)"
      >
        {children}
      </g>
    </svg>
  );
}

function Txt({
  x,
  y,
  c = C.label,
  anchor = 'start',
  children,
}: {
  x: number;
  y: number;
  c?: string;
  anchor?: 'start' | 'middle' | 'end';
  children: ReactNode;
}) {
  return (
    <text x={x} y={y} fill={c} stroke="none" fontSize="6.6" textAnchor={anchor} letterSpacing="0.2">
      {children}
    </text>
  );
}

function Cross({ x, y }: { x: number; y: number }) {
  return (
    <path
      d={`M${x - 3} ${y - 3} L${x + 3} ${y + 3} M${x + 3} ${y - 3} L${x - 3} ${y + 3}`}
      stroke={C.gap}
      strokeWidth="1.6"
    />
  );
}

export function Illustration({ code }: { code: string }) {
  switch (code) {
    case 'XS-01':
      return (
        <Screen label="CH1 exposure steps up at load; CH2 seen stays low; a red bracket marks the gap">
          <path d={`M${L} 60 H18 V20 H${R}`} stroke={C.claim} />
          <path d={`M${L} 61 H84 C 98 61, 104 46, 122 45 H${R}`} stroke={C.seen} />
          <path d="M140 21 V44" stroke={C.gap} strokeDasharray="2 2" strokeWidth="1.1" />
          <path d="M136 21 H144 M136 44 H144" stroke={C.gap} strokeWidth="1.1" />
          <Txt x={22} y={17} c={C.claim}>
            CH1 sent at load
          </Txt>
          <Txt x={130} y={35} c={C.gap} anchor="end">
            never saw it
          </Txt>
          <Txt x={22} y={71} c={C.seen}>
            CH2 seen
          </Txt>
        </Screen>
      );
    case 'XS-02':
      return (
        <Screen label="CH2 shows the variant on screen while CH1 stays flat: getValue sent no exposure">
          <path d={`M${L} 60 H34 C 44 60, 46 22, 60 22 H${R}`} stroke={C.seen} />
          <path d={`M${L} 61 H${R}`} stroke={C.claim} strokeDasharray="3 3" opacity="0.7" />
          <Cross x={36} y={61} />
          <Txt x={64} y={18} c={C.seen}>
            CH2 on screen
          </Txt>
          <Txt x={44} y={56} c={C.claim}>
            CH1 flat · getValue()
          </Txt>
        </Screen>
      );
    case 'XS-03':
      return (
        <Screen label="Rendered from the CACHE source: the exposure attempt is skipped silently until SERVER flags arrive">
          <rect x={L} y="15" width="62" height="7" fill="rgba(110,198,255,0.18)" stroke="none" />
          <rect
            x="72"
            y="15"
            width={R - 72}
            height="7"
            fill="rgba(59,227,143,0.14)"
            stroke="none"
          />
          <Txt x={13} y={20.6} c={C.info}>
            CACHE
          </Txt>
          <Txt x={75} y={20.6} c={C.seen}>
            SERVER
          </Txt>
          <path d={`M${L} 60 H30`} stroke={C.claim} />
          <path d="M30 60 V36 H40 V60" stroke={C.claim} strokeDasharray="2 2" opacity="0.65" />
          <path d={`M40 60 H${R}`} stroke={C.claim} />
          <Cross x={35} y={30} />
          <Txt x={46} y={42} c={C.gap}>
            skipped, no warning
          </Txt>
        </Screen>
      );
    case 'XS-04':
      return (
        <Screen label="Control paints first, then flips to the treatment 250 ms later">
          <path d={`M${L} 60 H22 V46 H56 V24 H${R}`} stroke={C.claim} />
          <path d="M22 66 H56" stroke={C.gap} strokeWidth="1" />
          <path d="M22 63 V69 M56 63 V69" stroke={C.gap} strokeWidth="1" />
          <Txt x={25} y={43}>
            control
          </Txt>
          <Txt x={60} y={21} c={C.claim}>
            urgent
          </Txt>
          <Txt x={60} y={68} c={C.gap}>
            250 ms flicker
          </Txt>
        </Screen>
      );
    case 'XS-05':
      return (
        <Screen label="Exposure under identity xs-run-1, conversion under ana@mail: the join fails">
          <Txt x={L} y={22} c={C.claim}>
            xs-run-1
          </Txt>
          <path d={`M44 30 H58 V18 H62 V30 H${R}`} stroke={C.claim} />
          <Txt x={L} y={52} c={C.gap}>
            ana@mail
          </Txt>
          <path d={`M44 58 H112 V46 H116 V58 H${R}`} stroke={C.gap} />
          <path
            d="M60 32 C 70 44, 100 40, 112 44"
            stroke={C.dim}
            strokeDasharray="2 3"
            strokeWidth="1"
          />
          <Cross x={88} y={41} />
          <Txt x={118} y={42} c={C.label}>
            no join
          </Txt>
        </Screen>
      );
    case 'XS-07':
      return (
        <Screen label="The exposure is queued, the tab closes at 3 seconds, the 10 second flush never runs">
          <path d={`M${L} 60 H16 V34 H52`} stroke={C.claim} />
          <path d={`M52 34 V60 H${R}`} stroke={C.dim} strokeDasharray="2 3" strokeWidth="1" />
          <path d="M52 16 V64" stroke={C.gap} strokeWidth="1.2" />
          <path d="M146 40 V64" stroke={C.dim} strokeDasharray="2 2" strokeWidth="1" />
          <Txt x={19} y={30} c={C.claim}>
            queued
          </Txt>
          <Txt x={55} y={22} c={C.gap}>
            tab closed · 3 s
          </Txt>
          <Txt x={143} y={37} anchor="end">
            flush @ 10 s
          </Txt>
        </Screen>
      );
    case 'XS-11':
      return (
        <Screen label="The same identity is exposed to control and then urgent, and gets quarantined">
          <path d={`M${L} 60 H18 V44 H70`} stroke={C.claim} />
          <path d={`M70 44 V22 H${R}`} stroke={C.gap} />
          <path d={`M70 44 H${R}`} stroke={C.claim} strokeDasharray="2 3" opacity="0.6" />
          <Txt x={22} y={40} c={C.claim}>
            control
          </Txt>
          <Txt x={74} y={18} c={C.gap}>
            urgent · same id
          </Txt>
          <Txt x={74} y={56}>
            quarantined
          </Txt>
        </Screen>
      );
    case 'XS-12':
      return (
        <Screen label="Sent Checkout_completed while the metric expects checkout_completed: zero conversions">
          <Txt x={L} y={23}>
            sent
          </Txt>
          <text x="34" y="23" fontSize="7.4" stroke="none" fill="#eaf7f1">
            <tspan fill="var(--trace-gap)">C</tspan>heckout_completed
          </text>
          <Txt x={L} y={36}>
            metric
          </Txt>
          <text x="34" y="36" fontSize="7.4" stroke="none" fill="#eaf7f1">
            <tspan fill="var(--trace-seen)">c</tspan>heckout_completed
          </text>
          <path d={`M${L} 58 H${R}`} stroke={C.seen} />
          <Txt x={L} y={53} c={C.seen}>
            conversions 0
          </Txt>
          <Txt x={R} y={70} anchor="end">
            case-sensitive join
          </Txt>
        </Screen>
      );
    default:
      return <Screen label={code}>{null}</Screen>;
  }
}
