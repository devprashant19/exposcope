/**
 * @module console/story/scenes/s03-lies
 * What: S3 "Four ways an exposure lies". Two columns: text left (kicker, heading, one line, trace legend); right, four
 *       glass cards, one per common failure (XS-01 Diluted, XS-02 Missing, XS-03 Cached render, XS-07 Lost on exit). Each card carries a two-channel scope trace (amber = the exposure the
 *       SDK sent, i.e. what Flagsmith counts; green = the change actually on screen), the offending code, one sentence
 *       and the Flagsmith SDK call involved.
 *       Motion (scrubbed): heading blurs in; cards fly in from the bottom-right corner with a 3D tilt, staggered; each
 *       trace draws left to right as its card lands; the whole row drifts left as you scroll (on phones the drift walks
 *       through the cards one at a time, with a snap per card); the chapter leaves with blur + fade. The GL field is
 *       left untouched; a warm corner light (CSS) sets the section.
 * Why: Turns "counted is not seen" into four concrete, recognisable bugs in real Flagsmith SDK usage.
 * Data source: none (illustrative traces; the code mirrors the Brewbox bug-lab in apps/brewbox).
 */
import { cornerFlyIn, fadeOut, revealIn } from '../engine/helpers';
import type { StoryScene } from '../engine/types';
import './s03-lies.css';

/** Scope trace geometry (viewBox 0 0 240 96): amber channel high 16 / low 36, green channel high 58 / low 78. */
interface Trace {
  lines: { d: string; c: 'a' | 'g'; dash?: boolean }[];
  marks: { x: number; label: string; ghost?: boolean }[];
  notes: { x: number; y: number; text: string; c?: 'a' | 'g' | 'r' }[];
  crosses?: { x: number; y: number }[];
}

interface Lie {
  code: string;
  name: string;
  verdict: string;
  tone: 'a' | 'g';
  trace: Trace;
  snippet: string;
  sentence: string;
  sdk: string[];
  sdkNote: string;
}

const LIES: Lie[] = [
  {
    code: 'XS-01',
    name: 'Diluted',
    verdict: 'Counted · not seen',
    tone: 'a',
    trace: {
      lines: [
        { d: 'M0 36 H22 V16 H240', c: 'a' },
        { d: 'M0 78 H240', c: 'g', dash: true },
      ],
      marks: [{ x: 22, label: 'page load' }],
      notes: [{ x: 236, y: 72, text: 'never on screen', c: 'r' }],
    },
    snippet:
      "useEffect(() => {\n  flagsmith.getExperimentFlag(\n    'free_shipping_banner')\n}, []) // banner: 1,400px down",
    sentence:
      'Sent at page load for a banner 1,400 px below the fold. Visitors who never scroll are counted anyway.',
    sdk: ['getExperimentFlag()'],
    sdkNote: 'on mount',
  },
  {
    code: 'XS-02',
    name: 'Missing',
    verdict: 'Seen · not counted',
    tone: 'g',
    trace: {
      lines: [
        { d: 'M0 36 H240', c: 'a', dash: true },
        { d: 'M0 78 H70 V58 H240', c: 'g' },
      ],
      marks: [{ x: 70, label: 'banner visible' }],
      notes: [{ x: 236, y: 30, text: 'no event', c: 'r' }],
    },
    snippet:
      "const v = flagsmith.getValue(\n  'free_shipping_banner')\n// banner renders, no\n// $flag_exposure is sent",
    sentence:
      'getValue() and hasFeature() read the flag but never record an exposure. People see the change and are never counted.',
    sdk: ['getValue()', 'hasFeature()'],
    sdkNote: 'no exposure',
  },
  {
    code: 'XS-03',
    name: 'Cached render',
    verdict: 'Seen · skipped',
    tone: 'g',
    trace: {
      lines: [
        { d: 'M0 36 H240', c: 'a', dash: true },
        { d: 'M0 78 H24 V58 H240', c: 'g' },
      ],
      marks: [
        { x: 24, label: 'cached paint' },
        { x: 150, label: 'server flags' },
      ],
      notes: [{ x: 32, y: 30, text: 'skipped', c: 'r' }],
      crosses: [{ x: 24, y: 36 }],
    },
    snippet:
      "// source: CACHE, not SERVER\nflagsmith.getExperimentFlag(\n  'checkout_cta_copy')\n// skipped, never retried",
    sentence:
      'Read once on mount from cached flags. The SDK only records exposures from server flags, so it silently skips this one.',
    sdk: ['getExperimentFlag()'],
    sdkNote: 'before server flags',
  },
  {
    code: 'XS-07',
    name: 'Lost on exit',
    verdict: 'Seen · lost',
    tone: 'g',
    trace: {
      lines: [
        { d: 'M0 36 H24 V26', c: 'a' },
        { d: 'M24 26 H120', c: 'a', dash: true },
        { d: 'M120 26 V36 H240', c: 'a' },
        { d: 'M0 78 H24 V58 H120 V78 H240', c: 'g' },
      ],
      marks: [
        { x: 120, label: 'tab closed' },
        { x: 220, label: 'flush 10 s', ghost: true },
      ],
      notes: [{ x: 72, y: 21, text: 'buffered', c: 'a' }],
    },
    snippet:
      'flagsmith.init({ ...,\n  eventProcessorConfig: {\n    flushInterval: 10000 } })\n// no flushEvents() on exit',
    sentence:
      'Exposures wait in a 10-second buffer. Visitors who leave sooner take theirs with them.',
    sdk: ['flushEvents()'],
    sdkNote: 'not wired to exit',
  },
];

function ScopeTrace({ id, trace }: { id: string; trace: Trace }) {
  const clip = `lies-clip-${id}`;
  return (
    <svg
      className="lies-trace"
      viewBox="0 0 240 96"
      role="img"
      aria-label="Scope trace: exposure sent (amber) against change on screen (green)"
    >
      <defs>
        <clipPath id={clip}>
          <rect className="lies-clip" x="0" y="0" width="240" height="96" />
        </clipPath>
      </defs>
      <line className="lies-rail" x1="0" x2="240" y1="36" y2="36" />
      <line className="lies-rail" x1="0" x2="240" y1="78" y2="78" />
      <text className="lies-ch lies-ch-a" x="0" y="9">
        exposed
      </text>
      <text className="lies-ch lies-ch-g" x="0" y="51">
        seen
      </text>
      <g clipPath={`url(#${clip})`}>
        {trace.marks.map((m) => (
          <g key={m.label} className={m.ghost ? 'lies-mark is-ghost' : 'lies-mark'}>
            <line x1={m.x} x2={m.x} y1="12" y2="84" />
            <text x={m.x} y="94" textAnchor={m.x > 200 ? 'end' : m.x < 30 ? 'start' : 'middle'}>
              {m.label}
            </text>
          </g>
        ))}
        {trace.lines.map((l, i) => (
          <path
            key={i}
            d={l.d}
            className={`lies-line lies-line-${l.c} ${l.dash ? 'is-dash' : ''}`}
          />
        ))}
        {trace.crosses?.map((c) => (
          <path
            key={`${c.x}-${c.y}`}
            className="lies-cross"
            d={`M${c.x - 4} ${c.y - 4} l8 8 M${c.x + 4} ${c.y - 4} l-8 8`}
          />
        ))}
        {trace.notes.map((n) => (
          <text
            key={n.text}
            className={`lies-note lies-note-${n.c ?? 'r'}`}
            x={n.x}
            y={n.y}
            textAnchor={n.x > 200 ? 'end' : 'start'}
          >
            {n.text}
          </text>
        ))}
      </g>
    </svg>
  );
}

function LiesLayer() {
  return (
    <div className="lies">
      <header className="lies-text">
        <p className="s-label">Where the count goes wrong</p>
        <h2 className="s-display lies-title">
          Four ways an
          <br />
          exposure lies
        </h2>
        <p className="lies-lede">
          Flagsmith counts whoever the SDK reports. These four bugs bend that count without a single
          error.
        </p>
        <ul className="lies-legend" aria-label="How to read the traces">
          <li>
            <i className="lg-a" />
            <span>
              <b>Exposed</b> the SDK sent <code className="s-code">$flag_exposure</code>, so
              Flagsmith counts the visitor
            </span>
          </li>
          <li>
            <i className="lg-g" />
            <span>
              <b>Seen</b> the change was actually on screen
            </span>
          </li>
        </ul>
      </header>
      <div className="lies-track">
        <ol className="lies-row">
          {LIES.map((l) => (
            <li key={l.code} className="s-glass lies-card">
              <div className="lies-card-top">
                <span className="lies-code">{l.code}</span>
                <span className={`lies-verdict tone-${l.tone}`}>{l.verdict}</span>
              </div>
              <h3 className="s-display lies-name">{l.name}</h3>
              <ScopeTrace id={l.code} trace={l.trace} />
              <pre className="lies-snippet">
                <code>{l.snippet}</code>
              </pre>
              <p className="lies-sentence">{l.sentence}</p>
              <p className="lies-sdk">
                <span className="lies-sdk-k">Flagsmith SDK</span>
                {l.sdk.map((s) => (
                  <code key={s}>{s}</code>
                ))}
                <span className="lies-sdk-n">{l.sdkNote}</span>
              </p>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

const isPhone = () => typeof window !== 'undefined' && window.innerWidth <= 720;

// Timeline, in units from the chapter start (length 1.8): entrance done by ~0.76, then the drift, then the leave
const LEN = 1.8;
const T_HEAD = 0.02;
const T_CARDS = 0.1;
const STAGGER = 0.08;
const T_DRIFT = 0.8;
const DRIFT_LEN = 0.7;
const T_LEAVE = 1.56;

export const liesScene: StoryScene = {
  id: 'lies',
  title: 'Four ways an exposure lies',
  length: LEN,
  // desktop: a rest at each end of the drift (cards 1-3, then 2-4); phones: one rest per card as the drift walks the row
  get rests() {
    if (!isPhone()) return [(T_DRIFT + 0.02) / LEN, (T_DRIFT + DRIFT_LEN - 0.02) / LEN];
    // inverse of the drift's power1.inOut ease, so each rest lands with one card exactly in view
    const inv = (p: number) => (p < 0.5 ? Math.sqrt(p / 2) : 1 - Math.sqrt((1 - p) / 2));
    return [0, 1, 2, 3].map((i) => (T_DRIFT + DRIFT_LEN * inv(i / 3)) / LEN);
  },
  Layer: LiesLayer,
  build: ({ tl, at, q }) => {
    revealIn(tl, q('.lies-text > *'), at + T_HEAD, { dur: 0.34, blur: 14, y: 22, stagger: 0.05 });
    cornerFlyIn(tl, q('.lies-card'), at + T_CARDS, { dur: 0.3, stagger: STAGGER });
    // each trace draws left to right as its card lands
    q('.lies-clip').forEach((r, i) => {
      tl.fromTo(
        r,
        { attr: { width: 0 } },
        { attr: { width: 240 }, duration: 0.3, ease: 'power1.inOut' },
        at + T_CARDS + 0.12 + i * STAGGER,
      );
    });
    // the row drifts left; CSS turns --drift 0..1 into exactly the overflow of the row past its column
    tl.fromTo(
      q('.lies-row'),
      { '--drift': 0 },
      { '--drift': 1, duration: DRIFT_LEN, ease: 'power1.inOut' },
      at + T_DRIFT,
    );
    fadeOut(tl, q('.lies-text, .lies-track'), at + T_LEAVE, { dur: 0.22, blur: 12, y: -12 });
  },
};
