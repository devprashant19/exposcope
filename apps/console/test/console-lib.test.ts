/**
 * @module console/test/console-lib
 * What: Unit tests for the console's pure data mappings: X-ray state, identity timeline marks, the
 *       dilution lens, live/replay tiles, the "What this means" story (basis tags), the exposure funnel,
 *       measured-vs-threshold lines, the engineer message, and the hero demo timeline's consistency.
 * Why: Every number the console animates comes from these functions; tests pin the rules.
 * Data source: inline fixtures shaped like sessions.ndjson / audit.json.
 */
import { describe, expect, it } from 'vitest';
import type { ExperimentAudit, Session } from '../src/lib/types';
import {
  dilutionLens,
  sessionTimeline,
  tallyTiles,
  tileFromSession,
  tileFromWatchEvent,
  xrayState,
} from '../src/lib/xray';
import { buildStory, correctedEffectView } from '../src/lib/effect';
import {
  engineerMessage,
  exposureFunnel,
  filmstripFor,
  measuredVsThreshold,
  seenRateGap,
  srmContrast,
} from '../src/lib/checks';
import {
  CHAPTERS,
  HERO_DEMO,
  HERO_DURATION,
  HERO_FINAL_T,
  HERO_SEEN,
  HERO_SEEN_LIFT,
  T,
  heroFrame,
} from '../src/lib/heroTimeline';

function sess(
  id: string,
  variant: string,
  o: { exposed?: boolean; seen?: boolean; flush?: boolean; conv?: boolean } = {},
): Session {
  return {
    sessionId: id,
    runId: 'r',
    identity: { id: `xs-r-${id}`, feature: 'f', expected: variant },
    profile: 'no-scroll',
    route: '/',
    flagsSource: 'server',
    flagsFetches: [{ t: 400, url: 'u', status: 200, source: 'server' }],
    events: [
      ...(o.exposed
        ? [
            {
              event: '$flag_exposure',
              feature_name: 'f',
              identifier: 'x',
              value: variant,
              timestamp: 1500,
              sentAt: 1600,
              phase: (o.flush ? 'flush' : 'natural') as 'flush' | 'natural',
              delivered: true,
            },
          ]
        : []),
      ...(o.conv
        ? [
            {
              event: 'checkout_completed',
              feature_name: null,
              identifier: 'x',
              value: null,
              timestamp: 3000,
              sentAt: 3100,
              phase: 'natural' as const,
              delivered: true,
            },
          ]
        : []),
    ],
    visibility: [
      {
        feature: 'f',
        variant,
        firstPaint: 450,
        inViewMs: o.seen ? 800 : 0,
        maxRatio: o.seen ? 1 : 0,
        existsInDom: true,
        ...(o.seen ? { enteredAt: 1800, firstQualifyingVisMs: 2300 } : {}),
      },
    ],
    frames: [
      { t: 500, path: `frames/${id}/500.png` },
      { t: 2500, path: `frames/${id}/2500.png` },
    ],
    startedAt: 1000,
    endedAt: 5000,
    navigationStartMs: 1000,
    sdkTrace: {
      attached: true,
      calls: [{ t: 450, method: 'getExperimentFlag', feature: 'f', source: 'SERVER' }],
    },
  };
}

function exp(o: Partial<ExperimentAudit> = {}): ExperimentAudit {
  return {
    runId: 'r',
    timestamp: 't',
    experimentId: 2,
    experimentName: 'Free shipping banner',
    feature: 'f',
    score: 57,
    scoreBreakdown: [{ code: 'XS-01', weight: 0.6, rate: 0.714, penalty: 42.8 }],
    findings: [
      {
        code: 'XS-01',
        title: 'Diluted exposure',
        severity: 'high',
        feature: 'f',
        affectedSessions: ['b'],
        applicableSessions: 14,
        rate: 0.714,
        ratesByVariant: { control: 0.667, banner: 0.75 },
        evidence: {},
        explanation: 'x',
        fixHint: 'CM-1',
        locations: [
          { feature: 'f', kind: 'getExperimentFlag', file: 'src/Home.tsx', line: 33, column: 5 },
        ],
      },
    ],
    dilution: { control: 0.667, banner: 0.8 },
    correctedEffect: {
      metricName: 'm',
      measuredLift: 0.21,
      ciLow: -0.01,
      ciHigh: 0.43,
      dilutionRate: 0.8,
      correctedLift: 1.05,
      assumptions: [],
      disclaimer: '',
    },
    srm: {
      observed: { control: 1781, banner: 1793 },
      expectedShares: {},
      pValue: 0.84,
      flagsmithSrmPValue: null,
      warning: '',
    },
    metricSemantics: [
      {
        metricName: 'C',
        eventName: 'checkout_completed',
        aggregation: 'occurrence',
        direction: 'up',
        note: '',
      },
    ],
    thresholdsUsed: {
      visibleRatio: 0.5,
      visibleMs: 500,
      flickerMs: 100,
      failBelowScore: 80,
      profileWeights: { 'no-scroll': 0.4, half: 0.4, full: 0.2 },
    },
    ...o,
  };
}

const SESSIONS = [
  sess('a', 'banner', { exposed: true, seen: true, conv: true }),
  sess('b', 'banner', { exposed: true }),
  sess('c', 'control', { seen: true }),
  sess('d', 'control', {}),
];

describe('x-ray mapping', () => {
  it('classifies sessions by exposed × seen', () => {
    expect(SESSIONS.map((s) => xrayState(s))).toEqual([
      'seen-exposed',
      'exposed-not-seen',
      'seen-not-exposed',
      'neither',
    ]);
  });

  it('builds ordered timeline marks relative to navigation start', () => {
    const tl = sessionTimeline(SESSIONS[0]!);
    expect(tl.marks.map((m) => m.kind)).toEqual([
      'fetch',
      'paint',
      'sdk',
      'exposure-natural',
      'conversion',
      'visible',
    ]);
    expect(tl.marks.find((m) => m.kind === 'exposure-natural')!.t).toBe(500);
    expect(tl.visibleSpan).toEqual({ from: 1800, to: 2600 });
    expect(
      sessionTimeline(sess('f', 'banner', { exposed: true, flush: true })).marks.some(
        (m) => m.kind === 'exposure-flush',
      ),
    ).toBe(true);
  });

  it('computes the raw per-variant dilution lens, control first', () => {
    const lens = dilutionLens(SESSIONS, 'f');
    expect(lens.map((r) => r.variant)).toEqual(['control', 'banner']);
    expect(lens[1]).toMatchObject({
      sessions: 2,
      exposed: 2,
      seen: 1,
      exposedNotSeen: 1,
      rawDilution: 0.5,
    });
    expect(lens[0]).toMatchObject({ exposed: 0, seenNotExposed: 1 });
  });

  it('maps sessions and watch events to the same tile shape and tallies agreement', () => {
    const tiles = SESSIONS.map(tileFromSession);
    expect(tallyTiles(tiles)).toMatchObject({
      total: 4,
      seenExposed: 1,
      exposedNotSeen: 1,
      seenNotExposed: 1,
      neither: 1,
      agreement: 50,
    });
    const t = tileFromWatchEvent(
      {
        completed: 1,
        total: 2,
        identity: 'xs-1',
        feature: 'f',
        expected: 'banner',
        profile: 'half',
        source: 'server',
        exposed: true,
        maxRatio: 0.9,
      },
      0,
    );
    expect(t.state).toBe('seen-exposed'); // older watch servers: >= 50% ratio counts as seen
    expect(
      tileFromWatchEvent(
        {
          completed: 1,
          total: 2,
          identity: 'x',
          feature: 'f',
          expected: 'b',
          profile: 'half',
          source: 's',
          exposed: true,
          maxRatio: 0.9,
          seen: false,
        },
        1,
      ).state,
    ).toBe('exposed-not-seen');
  });
});

describe('story + effect', () => {
  it('tags weighted, raw and estimate numbers and never states the corrected lift as a result', () => {
    const lines = buildStory(exp(), dilutionLens(SESSIONS, 'f'));
    const nums = lines.flatMap((l) => l.parts).filter((p) => p.kind === 'num');
    expect(nums.find((p) => p.kind === 'num' && p.note === 'weighted')).toMatchObject({
      value: 0.8,
    });
    expect(nums.find((p) => p.kind === 'num' && p.note === 'raw')).toMatchObject({ value: 0.714 });
    expect(nums.find((p) => p.kind === 'num' && p.note === 'estimate')!.kind).toBe('num');
    const text = lines
      .flatMap((l) => l.parts)
      .map((p) => (p.kind === 'text' ? p.text : '#'))
      .join('');
    expect(text).toContain('not significance-tested');
    expect(text).toContain('roughly');
    expect(correctedEffectView(exp().correctedEffect!).high).toBeCloseTo(2.15, 5);
  });

  it('describes a clean experiment as trustworthy', () => {
    const lines = buildStory(
      exp({ findings: [], score: 100, correctedEffect: undefined }),
      dilutionLens(SESSIONS, 'f'),
    );
    expect(lines[0]!.tone).toBe('good');
  });
});

describe('checks', () => {
  it('builds the funnel with Flagsmith counts beside it and a crawl seen-rate gap', () => {
    const f = exposureFunnel(
      exp({
        crossCheck: {
          crawlSentByVariant: {},
          flagsmithCountedByVariant: { banner: 1793, control: 1781 },
        },
      }),
      SESSIONS,
    );
    expect(f[1]!.stages.map((s) => s.count)).toEqual([2, 2, 2, 1, 1]);
    expect(f[1]!.flagsmithCounted).toBe(1793);
    expect(seenRateGap(exp(), f)).toEqual({ gap: null, source: 'crawl' }); // control sent no exposure
  });

  it('explains the SRM contrast, threshold line, engineer message and filmstrip', () => {
    expect(srmContrast(exp()).hiddenByBalance).toBe(true);
    const f = exp().findings[0]!;
    expect(measuredVsThreshold(f, exp())).toBe(
      'Measured 71% (1/14) of exposed sessions never visible ≥50% for ≥500 ms · fails above 0%',
    );
    const msg = engineerMessage(f, exp(), 'buglab-b1', SESSIONS);
    expect(msg).toContain('[Exposcope] XS-01 Diluted exposure in `f`');
    expect(msg).toContain('src/Home.tsx:33');
    expect(msg).toContain('exposcope fix f --run buglab-b1');
    const strip = filmstripFor(f, SESSIONS)!;
    expect(strip.frames).toHaveLength(2);
    expect(strip.caption).toBe('t=0.5 s $flag_exposure sent · f never visible');
  });
});

describe('hero demo timeline', () => {
  it('keeps the demo numbers mutually consistent', () => {
    expect(HERO_SEEN).toBe(5229);
    expect(Math.round((HERO_SEEN / HERO_DEMO.exposed) * 100)).toBe(42);
    expect(HERO_SEEN_LIFT).toBeCloseTo(0.074, 3);
  });

  it('plays the stages in order and lands on final values', () => {
    const f0 = heroFrame(0);
    expect(f0).toMatchObject({
      skeleton: 1,
      exposedCount: 0,
      seenCount: 0,
      chip: 'not-seen',
      lift: 'flagsmith',
      toast: false,
    });
    expect(heroFrame(T.exposure + 0.2).toast).toBe(true);
    expect(heroFrame(T.qualifying + 0.1).chip).toBe('qualifying');
    expect(heroFrame(T.seen + 0.05).chip).toBe('seen');
    const final = heroFrame(HERO_FINAL_T);
    expect(final).toMatchObject({
      exposedCount: 12480,
      seenCount: 5229,
      seenFinal: true,
      lift: 'seen',
      chip: 'seen',
      scroll: 1,
    });
    expect(Math.round(final.seenShare * 100)).toBe(42);
    // seen never exceeds exposed, and the share shown is always seen / exposed
    for (let t = 0; t <= HERO_DURATION; t += 0.05) {
      const f = heroFrame(t);
      expect(f.seenCount).toBeLessThanOrEqual(f.exposedCount);
      if (f.seenFinal) expect(f.seenCount).toBe(HERO_SEEN);
    }
    expect(CHAPTERS.map((c) => c.t)).toEqual([...CHAPTERS.map((c) => c.t)].sort((a, b) => a - b));
    expect(heroFrame(HERO_DURATION - 0.01).content).toBeLessThan(0.1); // loop crossfade
  });
});
