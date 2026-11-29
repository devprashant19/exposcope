import { describe, expect, it } from 'vitest';
import { computeExposureQuality } from '../src/estimate/quality.js';
import { diagnoseRun } from '../src/detect/index.js';
import type { ExperimentContext, Session, Thresholds } from '../src/model.js';

function makeSession(params: {
  sessionId: string;
  feature: string;
  expected: string;
  profile: 'no-scroll' | 'half' | 'full' | 'bounce-3s' | 'mobile';
  exposed: boolean;
  onScreen: boolean;
  delivered?: boolean;
}): Session {
  return {
    sessionId: params.sessionId,
    runId: 'test-run',
    identity: {
      id: `id-${params.sessionId}`,
      feature: params.feature,
      expected: params.expected,
    },
    profile: params.profile,
    route: '/',
    flagsSource: 'server',
    hadCachedFlagsAtLoad: false,
    cacheStorageKeys: [],
    flagsFetches: [],
    events: params.exposed
      ? [
          {
            event: '$flag_exposure',
            feature_name: params.feature,
            identifier: `id-${params.sessionId}`,
            value: params.expected,
            traits: null,
            metadata: {},
            timestamp: 1000,
            sentAt: 1050,
            phase: 'natural',
            delivered: params.delivered ?? true,
          },
        ]
      : [],
    visibility: [
      {
        feature: params.feature,
        variant: params.expected,
        selector: `[data-flag="${params.feature}"]`,
        firstPaint: 100,
        inViewMs: params.onScreen ? 2000 : 0,
        maxRatio: params.onScreen ? 1.0 : 0,
        enteredAt: params.onScreen ? 500 : undefined,
        firstQualifyingVisMs: params.onScreen ? 1000 : undefined,
        occluded: false,
        existsInDom: true,
      },
    ],
    frames: [],
    console: [],
    startedAt: 100,
    endedAt: 3000,
  };
}

describe('computeExposureQuality', () => {
  it('measures 75% never on screen when 3 of 4 exposed profiles never scroll to element (B1 shape)', () => {
    const sessions: Session[] = [
      makeSession({
        sessionId: 's1',
        feature: 'free_shipping_banner',
        expected: 'control',
        profile: 'no-scroll',
        exposed: true,
        onScreen: false,
      }),
      makeSession({
        sessionId: 's2',
        feature: 'free_shipping_banner',
        expected: 'control',
        profile: 'half',
        exposed: true,
        onScreen: false,
      }),
      makeSession({
        sessionId: 's3',
        feature: 'free_shipping_banner',
        expected: 'control',
        profile: 'full',
        exposed: true,
        onScreen: true,
      }),
      makeSession({
        sessionId: 's4',
        feature: 'free_shipping_banner',
        expected: 'control',
        profile: 'bounce-3s',
        exposed: true,
        onScreen: false,
      }),
    ];

    const quality = computeExposureQuality(sessions, 'free_shipping_banner');
    expect(quality.totalExposures).toBe(4);
    expect(quality.neverOnScreenCount).toBe(3);
    expect(quality.neverOnScreenRate).toBe(0.75);
    expect(quality.onScreenCount).toBe(1);
    expect(quality.onScreenRate).toBe(0.25);
    expect(quality.byArm.control).toEqual({
      totalExposures: 4,
      neverOnScreenCount: 3,
      neverOnScreenRate: 0.75,
      onScreenCount: 1,
      onScreenRate: 0.25,
    });
  });

  it('measures 0% never on screen in clean build where exposures only fire on view', () => {
    const sessions: Session[] = [
      makeSession({
        sessionId: 's1',
        feature: 'free_shipping_banner',
        expected: 'banner',
        profile: 'no-scroll',
        exposed: false,
        onScreen: false,
      }),
      makeSession({
        sessionId: 's2',
        feature: 'free_shipping_banner',
        expected: 'banner',
        profile: 'half',
        exposed: false,
        onScreen: false,
      }),
      makeSession({
        sessionId: 's3',
        feature: 'free_shipping_banner',
        expected: 'banner',
        profile: 'full',
        exposed: true,
        onScreen: true,
      }),
      makeSession({
        sessionId: 's4',
        feature: 'free_shipping_banner',
        expected: 'banner',
        profile: 'bounce-3s',
        exposed: false,
        onScreen: false,
      }),
    ];

    const quality = computeExposureQuality(sessions, 'free_shipping_banner');
    expect(quality.totalExposures).toBe(1);
    expect(quality.neverOnScreenCount).toBe(0);
    expect(quality.neverOnScreenRate).toBe(0);
    expect(quality.onScreenCount).toBe(1);
    expect(quality.onScreenRate).toBe(1.0);
    expect(quality.byArm.banner).toEqual({
      totalExposures: 1,
      neverOnScreenCount: 0,
      neverOnScreenRate: 0,
      onScreenCount: 1,
      onScreenRate: 1.0,
    });
  });

  it('computes per-arm exposure quality across distinct variants and ignores undelivered events', () => {
    const sessions: Session[] = [
      // Control arm: 1 on screen, 1 off screen (50% never)
      makeSession({
        sessionId: 'c1',
        feature: 'test_feat',
        expected: 'control',
        profile: 'full',
        exposed: true,
        onScreen: true,
      }),
      makeSession({
        sessionId: 'c2',
        feature: 'test_feat',
        expected: 'control',
        profile: 'no-scroll',
        exposed: true,
        onScreen: false,
      }),
      // Treatment arm: 2 off screen (100% never)
      makeSession({
        sessionId: 't1',
        feature: 'test_feat',
        expected: 'treatment',
        profile: 'no-scroll',
        exposed: true,
        onScreen: false,
      }),
      makeSession({
        sessionId: 't2',
        feature: 'test_feat',
        expected: 'treatment',
        profile: 'half',
        exposed: true,
        onScreen: false,
      }),
      // Undelivered event should be skipped
      makeSession({
        sessionId: 'c3',
        feature: 'test_feat',
        expected: 'control',
        profile: 'no-scroll',
        exposed: true,
        onScreen: false,
        delivered: false,
      }),
    ];

    const quality = computeExposureQuality(sessions, 'test_feat');
    expect(quality.totalExposures).toBe(4);
    expect(quality.neverOnScreenCount).toBe(3);
    expect(quality.neverOnScreenRate).toBe(0.75);
    expect(quality.byArm.control.neverOnScreenRate).toBe(0.5);
    expect(quality.byArm.control.totalExposures).toBe(2);
    expect(quality.byArm.treatment.neverOnScreenRate).toBe(1.0);
    expect(quality.byArm.treatment.totalExposures).toBe(2);
  });

  it('returns zero values when no exposures occurred', () => {
    const quality = computeExposureQuality([], 'empty_feat');
    expect(quality.totalExposures).toBe(0);
    expect(quality.neverOnScreenRate).toBe(0);
    expect(quality.onScreenRate).toBe(0);
    expect(Object.keys(quality.byArm)).toHaveLength(0);
  });

  it('attaches exposureQuality to ExperimentAudit in diagnoseRun', () => {
    const exp: ExperimentContext = {
      experimentId: 10,
      experimentName: 'Banner Exp',
      feature: 'free_shipping_banner',
      status: 'running',
      variants: ['control', 'banner'],
      expectedWeights: { control: 50, banner: 50 },
      metrics: [],
      route: '/',
    };
    const thresholds: Thresholds = {
      visibleRatio: 0.5,
      visibleMs: 500,
      flickerMs: 100,
      failBelowScore: 80,
      profileWeights: { 'no-scroll': 0.25, half: 0.25, full: 0.25, 'bounce-3s': 0.25 },
    };
    const sessions = [
      makeSession({
        sessionId: 's1',
        feature: 'free_shipping_banner',
        expected: 'banner',
        profile: 'no-scroll',
        exposed: true,
        onScreen: false,
      }),
    ];

    const result = diagnoseRun({
      runId: 'diag-run',
      flagsmithApiUrl: 'http://localhost:8000',
      appBaseUrl: 'http://localhost:5173',
      experiments: [exp],
      sessions,
      thresholds,
    });

    const expAudit = result.experiments[0];
    expect(expAudit?.exposureQuality).toBeDefined();
    expect(expAudit?.exposureQuality?.neverOnScreenRate).toBe(1.0);
    expect(expAudit?.exposureQuality?.totalExposures).toBe(1);
  });
});
