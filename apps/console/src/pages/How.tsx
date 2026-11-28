/**
 * @module console/pages/How
 * What: `/how` — an interactive explainer of how exposure goes wrong, one animated scene per Flagsmith
 *       JS SDK fact, each with a "buggy / fixed" toggle:
 *       1. exposure fired at load vs on view; 2. `getValue` records nothing; 3. cache source -> silent
 *       skip; 4. the 10 s flush and lost-on-exit.
 *       Each scene is a glass card with a set of swim lanes and a looping playhead; marks appear as the playhead
 *       passes. That playhead is the page's one signature motion (cards do not animate in); normal scrolling.
 * Why: Judges and PMs need the "why" in seconds; the toggle shows the fix changes the timeline.
 * Data source: Flagsmith JS SDK behaviour as documented in docs/findings.md (`flagsmith-core.ts`,
 *              `event-processor.ts`); scenes are illustrative timelines, not run data.
 */
import {
  animate,
  motion,
  useMotionValue,
  useReducedMotion,
  useTransform,
  type MotionValue,
} from 'motion/react';
import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { Tabs } from '../components/Tabs';
import { Prose } from '../components/Prose';
import { CodeChip } from '../components/Chips';

type Tone = 'warn' | 'seen' | 'crit' | 'info' | 'muted' | 'flush';
interface Mark {
  lane: number;
  t: number;
  tone: Tone;
  label: string;
  shape?: 'diamond' | 'dot' | 'x';
}
interface Span {
  lane: number;
  from: number;
  to: number;
  tone: Tone;
  label?: string;
}
interface Variant {
  code: string;
  marks: Mark[];
  spans: Span[];
  verdict: { counted: boolean; saw: boolean; text: string };
}
interface Scene {
  id: string;
  finding: string;
  title: string;
  fact: string;
  source: string;
  seconds: number;
  lanes: string[];
  buggy: Variant;
  fixed: Variant;
}

const TONE: Record<Tone, string> = {
  warn: 'var(--warn)',
  seen: 'var(--seen)',
  crit: 'var(--crit)',
  info: 'var(--info)',
  muted: 'rgba(255,255,255,0.4)',
  flush: 'var(--flush)',
};

const SCENES: Scene[] = [
  {
    id: 'load-vs-view',
    finding: 'XS-01',
    title: 'Exposure fired at load vs. on view',
    fact: 'Calling `getExperimentFlag()` records `$flag_exposure` immediately. If you evaluate at mount and display further down, every visitor counts as exposed, including the ones who never scroll.',
    source: 'flagsmith-core.ts · getExperimentFlag → trackExposureEvent',
    seconds: 6,
    lanes: ['user scroll', 'banner on screen', '$flag_exposure'],
    buggy: {
      code: `// HomePage.tsx: evaluated at mount\nconst banner = flagsmith.getExperimentFlag('free_shipping_banner');\n// ...rendered 1,400 px below the fold`,
      spans: [{ lane: 0, from: 0.05, to: 0.4, tone: 'muted', label: 'reads the hero, leaves' }],
      marks: [{ lane: 2, t: 0.04, tone: 'warn', label: 'sent at load', shape: 'diamond' }],
      verdict: { counted: true, saw: false, text: 'Counted as exposed, never saw the banner.' },
    },
    fixed: {
      code: `// record exposure only when it is actually seen\nconst ref = useExposureOnView('free_shipping_banner');\n<Banner ref={ref} />`,
      spans: [
        { lane: 0, from: 0.05, to: 0.55, tone: 'muted', label: 'scrolls down' },
        { lane: 1, from: 0.55, to: 0.95, tone: 'seen', label: '≥50% for ≥500 ms' },
      ],
      marks: [{ lane: 2, t: 0.64, tone: 'seen', label: 'sent on view', shape: 'diamond' }],
      verdict: { counted: true, saw: true, text: 'Counted only once the banner was on screen.' },
    },
  },
  {
    id: 'getvalue',
    finding: 'XS-02',
    title: '`getValue` records nothing',
    fact: '`getValue()` and `hasFeature()` read the flag without calling `trackExposureEvent`. The variant renders, the user sees it, and Flagsmith never hears about it.',
    source: 'flagsmith-core.ts · getValue / hasFeature (no exposure)',
    seconds: 12,
    lanes: ['your code', 'SDK queue', 'POST /api/v1/events'],
    buggy: {
      code: `const variant = flagsmith.getValue('checkout_cta_copy');\nreturn variant === 'urgent' ? <UrgentCta /> : <Cta />;`,
      spans: [],
      marks: [
        { lane: 0, t: 0.08, tone: 'muted', label: 'getValue()', shape: 'dot' },
        { lane: 1, t: 0.12, tone: 'crit', label: 'nothing queued', shape: 'x' },
        { lane: 2, t: 0.84, tone: 'crit', label: 'batch has no exposure', shape: 'x' },
      ],
      verdict: { counted: false, saw: true, text: 'Saw the variant, missing from results.' },
    },
    fixed: {
      code: `const flag = flagsmith.getExperimentFlag('checkout_cta_copy');\n// getExperimentFlag also calls trackExposureEvent`,
      spans: [{ lane: 1, from: 0.12, to: 0.84, tone: 'warn', label: 'queued, waiting for flush' }],
      marks: [
        { lane: 0, t: 0.08, tone: 'muted', label: 'getExperimentFlag()', shape: 'dot' },
        { lane: 1, t: 0.12, tone: 'warn', label: 'trackExposureEvent', shape: 'diamond' },
        { lane: 2, t: 0.84, tone: 'seen', label: 'delivered · 202', shape: 'diamond' },
      ],
      verdict: { counted: true, saw: true, text: 'Exposure queued and delivered.' },
    },
  },
  {
    id: 'cache',
    finding: 'XS-03',
    title: 'Cache source → silent skip',
    fact: '`getExperimentFlag()` only records when `loadingState.source === SERVER`. Render from cached or default flags and the exposure is skipped without a warning.',
    source: 'flagsmith-core.ts · getExperimentFlag source guard',
    seconds: 3,
    lanes: ['SDK source', 'render', 'exposure'],
    buggy: {
      code: `useEffect(() => {\n  // runs on mount, source is still CACHE\n  setV(flagsmith.getExperimentFlag('checkout_cta_copy'));\n}, []);`,
      spans: [
        { lane: 0, from: 0, to: 0.45, tone: 'info', label: 'CACHE' },
        { lane: 0, from: 0.45, to: 1, tone: 'seen', label: 'SERVER' },
      ],
      marks: [
        { lane: 1, t: 0.1, tone: 'muted', label: 'painted from cache', shape: 'dot' },
        { lane: 2, t: 0.11, tone: 'crit', label: 'skipped silently', shape: 'x' },
      ],
      verdict: { counted: false, saw: true, text: 'Saw it, no exposure was ever recorded.' },
    },
    fixed: {
      code: `flagsmith.init({ onChange: (_, { isFromServer }) => {\n  if (isFromServer) setV(flagsmith.getExperimentFlag('checkout_cta_copy'));\n}});`,
      spans: [
        { lane: 0, from: 0, to: 0.45, tone: 'info', label: 'CACHE' },
        { lane: 0, from: 0.45, to: 1, tone: 'seen', label: 'SERVER' },
      ],
      marks: [
        { lane: 1, t: 0.47, tone: 'muted', label: 'render after SERVER', shape: 'dot' },
        { lane: 2, t: 0.48, tone: 'seen', label: 'recorded', shape: 'diamond' },
      ],
      verdict: { counted: true, saw: true, text: 'Exposure recorded once server flags arrive.' },
    },
  },
  {
    id: 'flush',
    finding: 'XS-07',
    title: 'The 10 s flush and lost-on-exit',
    fact: 'The SDK batches events and flushes every 10 s (`DEFAULT_FLUSH_INTERVAL = 10000`) with no unload flush. A visitor who leaves after 3 s takes the queued exposure with them.',
    source: 'event-processor.ts · DEFAULT_FLUSH_INTERVAL = 10000',
    seconds: 12,
    lanes: ['tab', 'SDK queue', 'POST /api/v1/events'],
    buggy: {
      code: `flagsmith.init({ environmentID, cacheFlags: true });\n// no pagehide / visibilitychange handler`,
      spans: [
        { lane: 0, from: 0, to: 0.25, tone: 'muted', label: 'open 3 s' },
        { lane: 1, from: 0.03, to: 0.25, tone: 'warn', label: 'queued' },
      ],
      marks: [
        { lane: 0, t: 0.25, tone: 'crit', label: 'closed', shape: 'x' },
        { lane: 1, t: 0.25, tone: 'crit', label: 'queue lost', shape: 'x' },
        { lane: 2, t: 0.83, tone: 'muted', label: 'flush @10 s never runs', shape: 'dot' },
      ],
      verdict: {
        counted: false,
        saw: true,
        text: 'Saw it for 3 s; the exposure never left the browser.',
      },
    },
    fixed: {
      code: `flagsmith.init({ ..., fetch: (u, o) => fetch(u, { ...o, keepalive: true }) });\naddEventListener('pagehide', () => flagsmith.flushEvents());\ndocument.addEventListener('visibilitychange', flushIfHidden);`,
      spans: [
        { lane: 0, from: 0, to: 0.25, tone: 'muted', label: 'open 3 s' },
        { lane: 1, from: 0.03, to: 0.25, tone: 'warn', label: 'queued' },
      ],
      marks: [
        { lane: 0, t: 0.25, tone: 'muted', label: 'pagehide', shape: 'dot' },
        { lane: 2, t: 0.26, tone: 'flush', label: 'keepalive flush · 202', shape: 'diamond' },
      ],
      verdict: { counted: true, saw: true, text: 'Flushed on exit with keepalive.' },
    },
  },
];

function MarkView({ m, progress }: { m: Mark; progress: MotionValue<number> }) {
  const opacity = useTransform(progress, [m.t - 0.005, m.t + 0.01], [0, 1]);
  const scale = useTransform(progress, [m.t - 0.005, m.t + 0.04], [0.4, 1]);
  const color = TONE[m.tone];
  return (
    <motion.div
      className={`h-mark ${m.t > 0.66 ? 'flip' : ''}`}
      style={{ left: `${m.t * 100}%`, opacity }}
    >
      <motion.span
        className={`h-glyph ${m.shape ?? 'dot'}`}
        style={{ scale, background: m.shape === 'x' ? 'transparent' : color, color }}
      >
        {m.shape === 'x' ? <X size={12} strokeWidth={3} aria-hidden /> : null}
      </motion.span>
      <span className="h-label" style={{ color: m.tone === 'muted' ? 'var(--text-2)' : color }}>
        {m.label}
      </span>
    </motion.div>
  );
}

function SpanView({ s, progress }: { s: Span; progress: MotionValue<number> }) {
  const scaleX = useTransform(progress, [s.from, s.to], [0, 1]);
  return (
    <div
      className="h-span"
      style={{ left: `${s.from * 100}%`, width: `${(s.to - s.from) * 100}%` }}
    >
      <motion.span className="h-span-fill" style={{ scaleX, background: TONE[s.tone] }} />
      {s.label && <span className="h-span-label">{s.label}</span>}
    </div>
  );
}

function SceneView({ scene, index }: { scene: Scene; index: number }) {
  const reduce = useReducedMotion();
  const [mode, setMode] = useState<'buggy' | 'fixed'>('buggy');
  const progress = useMotionValue(reduce ? 1 : 0);
  const head = useTransform(progress, (v) => `${v * 100}%`);
  const v = scene[mode];

  useEffect(() => {
    if (reduce) {
      progress.set(1);
      return;
    }
    progress.set(0);
    const controls = animate(progress, [0, 1, 1], {
      duration: 4.2,
      times: [0, 0.82, 1],
      ease: 'linear',
      repeat: Infinity,
      repeatDelay: 0.4,
    });
    return () => controls.stop();
  }, [mode, reduce, progress]);

  return (
    <section className="glass scene" aria-labelledby={`${scene.id}-title`}>
      <div className="scene-copy">
        <div className="scene-tag">
          <span className="scene-n">Fact {index + 1}</span>
          <CodeChip code={scene.finding} />
        </div>
        <h2 id={`${scene.id}-title`} className="scene-title">
          <Prose text={scene.title} />
        </h2>
        <p className="scene-fact">
          <Prose text={scene.fact} />
        </p>
        <Tabs
          role="group"
          ariaLabel={`${scene.title}: show buggy or fixed`}
          value={mode}
          onChange={(m) => setMode(m as 'buggy' | 'fixed')}
          items={[
            { id: 'buggy', label: 'Buggy' },
            { id: 'fixed', label: 'Fixed' },
          ]}
        />
        <pre className="code scene-code">{v.code}</pre>
        <p className="scene-src">
          Source: <span className="mono">{scene.source}</span>
        </p>
      </div>
      <div className="scene-viz">
        <div className="stage" role="img" aria-label={`${scene.title}, ${mode}: ${v.verdict.text}`}>
          <div className="h-lanes">
            {scene.lanes.map((lane, li) => (
              <div key={lane} className="lane">
                <span className="lane-label">{lane}</span>
                <div className="lane-track">
                  {v.spans
                    .filter((s) => s.lane === li)
                    .map((s, i) => (
                      <SpanView key={`${mode}-${i}`} s={s} progress={progress} />
                    ))}
                  {v.marks
                    .filter((m) => m.lane === li)
                    .map((m, i) => (
                      <MarkView key={`${mode}-${i}`} m={m} progress={progress} />
                    ))}
                </div>
              </div>
            ))}
            <div className="h-axis">
              <span className="lane-label" />
              <div className="lane-track">
                {[0, 0.25, 0.5, 0.75, 1].map((t) => (
                  <span key={t} style={{ left: `${t * 100}%` }}>
                    {(t * scene.seconds).toFixed(scene.seconds < 5 ? 1 : 0)} s
                  </span>
                ))}
              </div>
            </div>
            <div className="h-head-wrap" aria-hidden>
              <motion.div className="h-head" style={{ left: head }} />
            </div>
          </div>
        </div>
        <div className="verdict-row">
          <span className={`chip ${v.verdict.counted ? 'chip-warn' : 'chip-crit'}`}>
            <span className="dot" aria-hidden />
            Flagsmith counted: {v.verdict.counted ? 'yes' : 'no'}
          </span>
          <span className={`chip ${v.verdict.saw ? 'chip-seen' : 'chip-ghost'}`}>
            <span className="dot" aria-hidden />
            User saw it: {v.verdict.saw ? 'yes' : 'no'}
          </span>
          <span className="verdict-text">{v.verdict.text}</span>
        </div>
      </div>
    </section>
  );
}

export function HowPage() {
  return (
    <div className="container page how">
      <header className="app-head">
        <span className="eyebrow">How it breaks</span>
        <h1 className="app-title">Four SDK facts that quietly bias results.</h1>
        <p className="app-lede">
          None of these throw an error. Each one changes who Flagsmith counts as exposed. Toggle{' '}
          <strong>Buggy</strong> and <strong>Fixed</strong> to see the timeline change.
        </p>
      </header>
      <div className="scenes">
        {SCENES.map((s, i) => (
          <SceneView key={s.id} scene={s} index={i} />
        ))}
      </div>
      <style>{`
        .scenes { display: grid; gap: var(--space-card); }
        .scene-copy { display: grid; gap: 20px; align-content: start; min-width: 0; }
        .scene-tag { display: flex; align-items: center; gap: 12px; }
        .scene-n { font-size: 15px; font-weight: 500; color: var(--text-3); }
        .scene-title { margin: 0; font: 400 clamp(24px, 2.2vw, 30px)/1.2 var(--font-ui); letter-spacing: -0.015em; color: var(--text); }
        .scene-fact { margin: 0; font-size: 17px; line-height: 1.65; color: var(--text-2); }
        .scene-code { white-space: pre-wrap; }
        .scene-copy .segmented { justify-self: start; }
        .scene-src { margin: 0; font-size: 14px; color: var(--text-3); }
        .scene-src .mono { font-size: 13px; color: var(--text-2); }
        .scene-viz { display: grid; gap: 20px; min-width: 0; }
        .h-lanes { position: relative; padding: 24px 0 12px; }
        .h-lanes .lane { height: 64px; }
        .h-lanes .lane:first-child { border-top: 0; }
        .lane-track { position: relative; }
        .h-mark { position: absolute; top: 50%; transform: translate(-6px, -50%); display: flex; align-items: center; gap: 8px; white-space: nowrap; z-index: 2; }
        .h-mark.flip { flex-direction: row-reverse; transform: translate(calc(-100% + 6px), -50%); }
        .h-glyph { display: grid; place-items: center; width: 12px; height: 12px; border-radius: 50%; font-size: 12px; font-weight: 700; line-height: 1; }
        .h-glyph.diamond { border-radius: 2px; transform: rotate(45deg); width: 11px; height: 11px; }
        .h-glyph.x { width: 14px; height: 14px; }
        .h-label { font-size: 13.5px; font-weight: 500; background: rgba(13, 9, 8, 0.92); padding: 2px 8px; border-radius: 999px; }
        .h-span { position: absolute; top: 50%; height: 8px; margin-top: -4px; }
        .h-span-fill { position: absolute; inset: 0; border-radius: 4px; transform-origin: left; opacity: 0.6; }
        .h-span-label { position: absolute; top: -22px; left: 0; font-size: 13px; color: var(--text-2); white-space: nowrap; }
        .h-axis { display: flex; height: 28px; }
        .h-axis .lane-track { flex: 1; margin-right: 20px; }
        .h-axis .lane-track span { position: absolute; top: 6px; transform: translateX(-50%); font-family: var(--font-mono); font-size: 12px; color: var(--text-3); white-space: nowrap; }
        .h-axis .lane-track span:first-child { transform: none; }
        .h-axis .lane-track span:last-child { transform: translateX(-100%); }
        .h-head-wrap { position: absolute; top: 24px; bottom: 28px; left: 150px; right: 20px; pointer-events: none; }
        .h-lanes .lane-label { width: 150px; overflow-wrap: anywhere; padding-right: 12px; }
        .h-head { position: absolute; top: 0; bottom: 0; width: 2px; margin-left: -1px; border-radius: 2px; background: linear-gradient(180deg, transparent, rgba(255, 176, 32, 0.9), transparent); }
        .verdict-row { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
        .verdict-text { font-size: 15px; color: var(--text-2); }
        @media (max-width: 560px) { .h-lanes .lane-label { width: 88px; font-size: 13px; } .h-head-wrap { left: 88px; } .h-label { font-size: 12.5px; } }
      `}</style>
    </div>
  );
}
