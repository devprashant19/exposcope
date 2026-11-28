import { describe, expect, it } from 'vitest';
import { xs01Diluted } from '../src/detect/xs01-diluted.js';
import { xs02Missing } from '../src/detect/xs02-missing.js';
import { xs03Cache } from '../src/detect/xs03-cache.js';
import { xs04Flicker } from '../src/detect/xs04-flicker.js';
import type { ExperimentContext, Session, Thresholds } from '../src/model.js';

const EXP: ExperimentContext = {
  experimentId: 1,
  experimentName: 'Banner test',
  feature: 'free_shipping_banner',
  status: 'running',
  variants: ['control', 'banner'],
  expectedWeights: { control: 50, banner: 50 },
  metrics: [
    {
      id: 1,
      name: 'Checkout',
      eventName: 'checkout_completed',
      aggregation: 'occurrence',
      direction: 'up',
    },
  ],
  route: '/',
};

const THRESHOLDS: Thresholds = {
  visibleRatio: 0.5,
  visibleMs: 500,
  flickerMs: 100,
  failBelowScore: 80,
  profileWeights: { 'no-scroll': 0.4, half: 0.4, full: 0.2 },
};

function baseSession(overrides: Partial<Session> = {}): Session {
  return {
    sessionId: overrides.sessionId ?? 's1',
    runId: 'r1',
    identity: {
      id: 'xs-r1-1',
      feature: 'free_shipping_banner',
      expected: 'banner',
      enrolled: true,
    },
    profile: 'no-scroll',
    route: '/',
    flagsSource: 'server',
    flagsFetches: [
      {
        t: 150,
        url: 'http://localhost:8000/api/v1/identities/?identifier=xs-r1-1',
        status: 200,
        source: 'server',
        flags: {
          free_shipping_banner: {
            enabled: true,
            value: 'banner',
            variant: 'banner',
            experiment: { id: 1, inExperiment: true },
          },
        },
      },
    ],
    events: [],
    visibility: [],
    frames: [],
    console: [],
    startedAt: 1000,
    endedAt: 7000,
    navigationStartMs: 1000,
    ...overrides,
  };
}

describe('detectors XS-01..XS-04 (positive and negative fixtures)', () => {
  it('XS-01 positive (3 fixtures) & negative (3 fixtures + full-scroll guard)', () => {
    const pos1 = baseSession({
      sessionId: 'p1',
      events: [
        {
          event: '$flag_exposure',
          feature_name: 'free_shipping_banner',
          identifier: 'xs-r1-1',
          value: 'banner',
          traits: null,
          metadata: null,
          timestamp: 1200,
          sentAt: 1300,
          phase: 'natural',
          delivered: true,
        },
      ],
      visibility: [
        {
          feature: 'free_shipping_banner',
          variant: 'banner',
          inViewMs: 0,
          maxRatio: 0,
          existsInDom: true,
        },
      ],
    });
    const pos2 = baseSession({
      ...pos1,
      sessionId: 'p2',
      profile: 'half',
      visibility: [
        {
          feature: 'free_shipping_banner',
          variant: 'banner',
          inViewMs: 200,
          maxRatio: 0.6,
          existsInDom: true,
        },
      ],
    });
    const pos3 = baseSession({
      ...pos1,
      sessionId: 'p3',
      visibility: [
        {
          feature: 'free_shipping_banner',
          variant: 'banner',
          inViewMs: 1000,
          maxRatio: 0.3,
          existsInDom: true,
        },
      ],
    });
    const fullVisible = baseSession({
      sessionId: 'full1',
      profile: 'full',
      events: pos1.events,
      visibility: [
        {
          feature: 'free_shipping_banner',
          variant: 'banner',
          inViewMs: 2000,
          maxRatio: 1,
          existsInDom: true,
          firstQualifyingVisMs: 2500,
        },
      ],
    });

    expect(
      xs01Diluted.evaluate([pos1, pos2, pos3, fullVisible], EXP, THRESHOLDS)?.affectedSessions,
    ).toEqual(['p1', 'p2', 'p3']);

    // Negative cases: 1) visible on load, 2) full profile guard, 3) no exposure fired
    const negVisible = baseSession({
      sessionId: 'n1',
      events: pos1.events,
      visibility: [
        {
          feature: 'free_shipping_banner',
          variant: 'banner',
          inViewMs: 1500,
          maxRatio: 1,
          existsInDom: true,
          firstQualifyingVisMs: 600,
        },
      ],
    });
    const negFullGuard = baseSession({
      sessionId: 'n2',
      profile: 'full',
      events: pos1.events,
      visibility: [
        {
          feature: 'free_shipping_banner',
          variant: 'banner',
          inViewMs: 0,
          maxRatio: 0,
          existsInDom: true,
        },
      ],
    });
    const negNoExposure = baseSession({
      sessionId: 'n3',
      events: [],
      visibility: [
        {
          feature: 'free_shipping_banner',
          variant: 'banner',
          inViewMs: 0,
          maxRatio: 0,
          existsInDom: true,
        },
      ],
    });
    expect(
      xs01Diluted.evaluate([negVisible, negFullGuard, negNoExposure], EXP, THRESHOLDS),
    ).toBeNull();
  });

  it('XS-02 positive (3 fixtures) & negative (3 fixtures incl. not-enrolled guard)', () => {
    const pos = (id: string, profile: Session['profile']) =>
      baseSession({
        sessionId: id,
        profile,
        events: [],
        visibility: [
          {
            feature: 'free_shipping_banner',
            variant: 'banner',
            inViewMs: 1200,
            maxRatio: 1,
            existsInDom: true,
            firstQualifyingVisMs: 700,
          },
        ],
      });
    expect(
      xs02Missing.evaluate(
        [pos('m1', 'mobile'), pos('m2', 'full'), pos('m3', 'half')],
        EXP,
        THRESHOLDS,
      )?.affectedSessions,
    ).toEqual(['m1', 'm2', 'm3']);

    // Negatives: 1) exposed properly, 2) not enrolled, 3) blocker profile excluded
    const negExposed = baseSession({
      sessionId: 'ok1',
      events: [
        {
          event: '$flag_exposure',
          feature_name: 'free_shipping_banner',
          identifier: 'xs-r1-1',
          value: 'banner',
          traits: null,
          metadata: null,
          timestamp: 1700,
          sentAt: 1800,
          phase: 'natural',
          delivered: true,
        },
      ],
      visibility: [
        {
          feature: 'free_shipping_banner',
          variant: 'banner',
          inViewMs: 1200,
          maxRatio: 1,
          existsInDom: true,
          firstQualifyingVisMs: 700,
        },
      ],
    });
    const negNotEnrolled = baseSession({
      sessionId: 'not-enr',
      flagsFetches: [
        {
          t: 150,
          url: '',
          status: 200,
          source: 'server',
          flags: {
            free_shipping_banner: {
              enabled: true,
              value: 'control',
              variant: 'control',
              experiment: { id: 1, inExperiment: false },
            },
          },
        },
      ],
      visibility: [
        {
          feature: 'free_shipping_banner',
          variant: 'control',
          inViewMs: 1200,
          maxRatio: 1,
          existsInDom: true,
          firstQualifyingVisMs: 700,
        },
      ],
    });
    const negBlocker = baseSession({
      sessionId: 'blk',
      profile: 'blocker',
      visibility: [
        {
          feature: 'free_shipping_banner',
          variant: 'banner',
          inViewMs: 1200,
          maxRatio: 1,
          existsInDom: true,
          firstQualifyingVisMs: 700,
        },
      ],
    });
    expect(
      xs02Missing.evaluate([negExposed, negNotEnrolled, negBlocker], EXP, THRESHOLDS),
    ).toBeNull();
  });

  it('XS-03 positive (3 fixtures) & negative (3 fixtures)', () => {
    const posCacheNoExp = baseSession({
      sessionId: 'c1',
      flagsSource: 'cache',
      hadCachedFlagsAtLoad: true,
      flagsFetches: [{ t: 2500, url: '', status: 200, source: 'server', flags: {} }],
      visibility: [
        {
          feature: 'free_shipping_banner',
          variant: 'banner',
          firstPaint: 20,
          inViewMs: 1000,
          maxRatio: 1,
          existsInDom: true,
        },
      ],
    });
    const posDefaultNoExp = baseSession({
      sessionId: 'c2',
      flagsSource: 'default',
      hadCachedFlagsAtLoad: true,
      flagsFetches: [],
      visibility: [
        {
          feature: 'free_shipping_banner',
          variant: 'banner',
          firstPaint: 15,
          inViewMs: 1000,
          maxRatio: 1,
          existsInDom: true,
        },
      ],
    });
    // Tracer evidence: getExperimentFlag called while the SDK source was NONE → silently skipped
    const posTracedEarlyCall = baseSession({
      sessionId: 'c3',
      flagsSource: 'server',
      flagsFetches: [{ t: 300, url: '', status: 200, source: 'server', flags: {} }],
      sdkTrace: {
        attached: true,
        calls: [
          { t: 40, method: 'getExperimentFlag', feature: 'free_shipping_banner', source: 'NONE' },
        ],
      },
      visibility: [
        {
          feature: 'free_shipping_banner',
          variant: 'banner',
          firstPaint: 350,
          inViewMs: 1000,
          maxRatio: 1,
          existsInDom: true,
        },
      ],
    });
    expect(
      xs03Cache.evaluate([posCacheNoExp, posDefaultNoExp, posTracedEarlyCall], EXP, THRESHOLDS)
        ?.affectedSessions,
    ).toEqual(['c1', 'c2', 'c3']);

    // A late-but-recorded exposure is not XS-03 (same identity, same variant, no bias)
    const negDelayedButRecorded = baseSession({
      sessionId: 'n4',
      flagsSource: 'cache',
      hadCachedFlagsAtLoad: true,
      flagsFetches: [{ t: 2500, url: '', status: 200, source: 'server', flags: {} }],
      events: [
        {
          event: '$flag_exposure',
          feature_name: 'free_shipping_banner',
          identifier: 'xs-r1-1',
          value: 'banner',
          traits: null,
          metadata: null,
          timestamp: 3600,
          sentAt: 3700,
          phase: 'natural',
          delivered: true,
        },
      ],
      visibility: [
        {
          feature: 'free_shipping_banner',
          variant: 'banner',
          firstPaint: 20,
          inViewMs: 1000,
          maxRatio: 1,
          existsInDom: true,
        },
      ],
    });
    expect(xs03Cache.evaluate([negDelayedButRecorded], EXP, THRESHOLDS)).toBeNull();

    const negServerImmediate = baseSession({
      sessionId: 's1',
      flagsSource: 'server',
      flagsFetches: [{ t: 100, url: '', status: 200, source: 'server', flags: {} }],
      events: [
        {
          event: '$flag_exposure',
          feature_name: 'free_shipping_banner',
          identifier: 'xs-r1-1',
          value: 'banner',
          traits: null,
          metadata: null,
          timestamp: 1200,
          sentAt: 1300,
          phase: 'natural',
          delivered: true,
        },
      ],
      visibility: [
        {
          feature: 'free_shipping_banner',
          variant: 'banner',
          firstPaint: 160,
          inViewMs: 1000,
          maxRatio: 1,
          existsInDom: true,
        },
      ],
    });
    const negCacheFastServer = baseSession({
      sessionId: 's2',
      flagsSource: 'server',
      hadCachedFlagsAtLoad: true,
      flagsFetches: [{ t: 80, url: '', status: 200, source: 'server', flags: {} }],
      events: [
        {
          event: '$flag_exposure',
          feature_name: 'free_shipping_banner',
          identifier: 'xs-r1-1',
          value: 'banner',
          traits: null,
          metadata: null,
          timestamp: 1200,
          sentAt: 1300,
          phase: 'natural',
          delivered: true,
        },
      ],
      visibility: [
        {
          feature: 'free_shipping_banner',
          variant: 'banner',
          firstPaint: 120,
          inViewMs: 1000,
          maxRatio: 1,
          existsInDom: true,
        },
      ],
    });
    const negNotInDom = baseSession({
      sessionId: 's3',
      flagsSource: 'cache',
      visibility: [],
    });
    expect(
      xs03Cache.evaluate([negServerImmediate, negCacheFastServer, negNotInDom], EXP, THRESHOLDS),
    ).toBeNull();
  });

  it('XS-04 positive (3 fixtures) & negative (3 fixtures incl. user action guard)', () => {
    const flk = (id: string, dt: number) =>
      baseSession({
        sessionId: id,
        visibility: [
          {
            feature: 'free_shipping_banner',
            variant: 'banner',
            inViewMs: 1000,
            maxRatio: 1,
            existsInDom: true,
            variantHistory: [
              { t: 20, variant: 'control' },
              { t: 20 + dt, variant: 'banner' },
            ],
          },
        ],
      });
    expect(
      xs04Flicker.evaluate([flk('f1', 150), flk('f2', 300), flk('f3', 800)], EXP, THRESHOLDS)
        ?.affectedSessions,
    ).toEqual(['f1', 'f2', 'f3']);

    const negSubThreshold = flk('nf1', 20);
    const negStable = baseSession({
      sessionId: 'nf2',
      visibility: [
        {
          feature: 'free_shipping_banner',
          variant: 'banner',
          inViewMs: 1000,
          maxRatio: 1,
          existsInDom: true,
          variantHistory: [{ t: 100, variant: 'banner' }],
        },
      ],
    });
    const negPostAction = baseSession({
      sessionId: 'nf3',
      userActions: [{ t: 120, type: 'click' }],
      visibility: [
        {
          feature: 'free_shipping_banner',
          variant: 'banner',
          inViewMs: 1000,
          maxRatio: 1,
          existsInDom: true,
          variantHistory: [
            { t: 20, variant: 'control' },
            { t: 250, variant: 'banner' },
          ],
        },
      ],
    });
    expect(
      xs04Flicker.evaluate([negSubThreshold, negStable, negPostAction], EXP, THRESHOLDS),
    ).toBeNull();
  });
});
