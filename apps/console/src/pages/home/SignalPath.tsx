/**
 * @module console/pages/home/SignalPath
 * What: The six pipeline steps (lib/catalog PIPELINE) drawn as one scope trace running down the page. Each step owns a
 *       segment of the trace with its own waveform (Plan = a staircase of identity buckets, Crawl = a pulse train of
 *       sessions, See = a visibility rise, Diagnose = a comparator with two levels, Fix = a damped correction,
 *       Restart = a reset to a clean level in green) and a labelled marker. The trace draws as you scroll (a clip
 *       reveal from top to bottom with a phosphor beam head), and each marker lights when the beam reaches it.
 * Why: "From an identity to a fix" reads as a signal path through the instrument instead of a stack of cards.
 *      Reduced motion: fully drawn, every marker on.
 * Data source: lib/catalog PIPELINE (static copy from docs/how-it-works.md).
 */
import { useMotionValueEvent, useReducedMotion, useScroll } from 'motion/react';
import { useRef, useState } from 'react';
import { PIPELINE } from '../../lib/catalog';

type Pt = [number, number];
const VB_W = 88;
const VB_H = 100;
const MID = 44;

function sampled(f: (u: number) => Pt, n = 24): Pt[] {
  return Array.from({ length: n + 1 }, (_, i) => f(i / n));
}

/** waveforms in a 88×100 box: x deflects around the centre line while the signal travels down */
const WAVES: Pt[][] = [
  // 01 Plan: identities bucketed evenly per variant, a staircase out and back
  [
    [MID, 0],
    [MID, 30],
    [56, 30],
    [56, 40],
    [68, 40],
    [68, 50],
    [56, 50],
    [56, 60],
    [MID, 60],
    [MID, 100],
  ],
  // 02 Crawl: one pulse per behaviour profile
  [
    [MID, 0],
    [MID, 26],
    [64, 26],
    [64, 32],
    [MID, 32],
    [MID, 40],
    [64, 40],
    [64, 46],
    [MID, 46],
    [MID, 54],
    [64, 54],
    [64, 60],
    [MID, 60],
    [MID, 100],
  ],
  // 03 See: the visibility ratio rising as the element enters the viewport
  [
    [MID, 0],
    [MID, 24],
    ...sampled((u) => [MID + 28 * (u * u * (3 - 2 * u)), 24 + u * 34]),
    [72, 66],
    ...sampled((u) => [72 - 28 * u, 66 + u * 16], 6),
    [MID, 100],
  ],
  // 04 Diagnose: claim level vs seen level, the gap between them
  [
    [MID, 0],
    [MID, 28],
    [72, 28],
    [72, 42],
    [58, 42],
    [58, 60],
    [MID, 60],
    [MID, 100],
  ],
  // 05 Fix: a damped correction back onto the line
  [
    [MID, 0],
    [MID, 28],
    ...sampled((u) => [MID + 24 * Math.exp(-3 * u) * Math.sin(u * Math.PI * 4), 28 + u * 40], 32),
    [MID, 100],
  ],
  // 06 Restart: reset, then a clean v2 level
  [
    [MID, 0],
    [MID, 28],
    [24, 28],
    [24, 44],
    [64, 44],
    [64, 100],
  ],
];

const toPath = (pts: Pt[]) =>
  pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(2)} ${y.toFixed(2)}`).join(' ');

/** x of the waveform where it first reaches depth y (the beam head position) */
function xAt(pts: Pt[], y: number): number {
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1]!;
    const [x1, y1] = pts[i]!;
    if (y1 > y0 && y >= y0 && y <= y1) return x0 + ((y - y0) / (y1 - y0)) * (x1 - x0);
    if (y1 === y0 && Math.abs(y - y0) < 0.001) return x1;
  }
  return pts[pts.length - 1]![0];
}

export function SignalPath() {
  const ref = useRef<HTMLOListElement>(null);
  const reduce = useReducedMotion();
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start 72%', 'end 62%'] });
  const [p, setP] = useState(reduce ? 1 : 0);
  useMotionValueEvent(scrollYProgress, 'change', (v) => {
    if (!reduce) setP(v);
  });
  const n = PIPELINE.length;
  const prog = reduce ? 1 : p;

  return (
    <ol ref={ref} className="xs-path">
      {PIPELINE.map((s, i) => {
        const local = Math.min(1, Math.max(0, prog * n - i));
        const wave = WAVES[i]!;
        const d = toPath(wave);
        const on = local > 0.18 || reduce;
        const headY = local * VB_H;
        const last = i === n - 1;
        return (
          <li key={s.n} className={`xs-step ${on ? 'on' : ''} ${last ? 'last' : ''}`}>
            <div className="xs-step-trace" aria-hidden>
              <svg viewBox={`0 0 ${VB_W} ${VB_H}`} preserveAspectRatio="none">
                <path d={d} className="bed" />
              </svg>
              <svg
                viewBox={`0 0 ${VB_W} ${VB_H}`}
                preserveAspectRatio="none"
                style={{ clipPath: `inset(0 0 ${(1 - local) * 100}% 0)` }}
              >
                <path d={d} className="ink" />
              </svg>
              {local > 0 && local < 1 && (
                <span
                  className="xs-beamhead"
                  style={{ left: `${(xAt(wave, headY) / VB_W) * 100}%`, top: `${local * 100}%` }}
                />
              )}
              <span className="xs-node">0{s.n}</span>
            </div>
            <div className="xs-step-body">
              <h3>
                {s.title}
                <small>step {s.n}/6</small>
              </h3>
              <p>{s.body}</p>
              <code>{s.flagsmith}</code>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
