import { describe, expect, it } from 'vitest';
import { xs05Identity } from '../src/detect/xs05-identity.js';
import { xs06Unattributable } from '../src/detect/xs06-unattributable.js';
import { xs07LostExit } from '../src/detect/xs07-lost-exit.js';
import { xs08WrongVariant } from '../src/detect/xs08-wrong-variant.js';
import { xs09ConversionOrder } from '../src/detect/xs09-conversion-order.js';
import { xs10Blocked } from '../src/detect/xs10-blocked.js';
import { xs11Flip } from '../src/detect/xs11-flip.js';
import { evaluateXs12All } from '../src/detect/xs12-event-name.js';
import { xs13SsrMissing } from '../src/detect/xs13-ssr-missing.js';
import { detectCoExposureSharedMetric } from '../src/detect/xs14-coexposure.js';
import type { ExperimentContext, Session, Thresholds } from '../src/model.js';

const EXP: ExperimentContext = {
  experimentId: 2,
  experimentName: 'Checkout CTA',
  feature: 'checkout_cta_copy',
  status: 'running',
  variants: ['control', 'urgent'],
  expectedWeights: { control: 50, urgent: 50 },
  metrics: [
    {
      id: 1,
      name: 'Checkout Completed',
      eventName: 'checkout_completed',
      aggregation: 'occurrence',
      direction: 'up',
    },
  ],
  route: '/checkout',
};

const THRESHOLDS: Thresholds = {
  visibleRatio: 0.5,
  visibleMs: 500,
  flickerMs: 100,
  failBelowScore: 80,
  profileWeights: { 'no-scroll': 0.4, half: 0.4, full: 0.2 },
};

function makeSession(overrides: Partial<Session> = {}): Session {
  return {
    sessionId: overrides.sessionId ?? 's1',
    runId: 'r1',
    identity: {
      id: overrides.identity?.id ?? 'xs-r1-1',
      feature: 'checkout_cta_copy',
      expected: 'urgent',
      enrolled: true,
      ...overrides.identity,
    },
    profile: 'half',
    route: '/checkout',
    flagsSource: 'server',
    flagsFetches: [],
    events: [],
    visibility: [
      {
        feature: 'checkout_cta_copy',
        variant: 'urgent',
        inViewMs: 1200,
        maxRatio: 1,
        existsInDom: true,
        firstQualifyingVisMs: 200,
      },
    ],
    frames: [],
    console: [],
    startedAt: 1000,
    endedAt: 6000,
    navigationStartMs: 1000,
    ...overrides,
  };
}

describe('detectors XS-05..XS-14 (positive and negative fixtures)', () => {
  it('XS-05 catches mismatched conversion identifier and mid-session login flip', () => {
    const pos1 = makeSession({
      sessionId: 'p1',
      events: [
        {
          event: '$flag_exposure',
          feature_name: 'checkout_cta_copy',
          identifier: 'bb_1',
          value: 'urgent',
          traits: null,
          metadata: null,
          timestamp: 1100,
          sentAt: 1200,
          phase: 'natural',
          delivered: true,
        },
        {
          event: 'checkout_completed',
          feature_name: null,
          identifier: 'u@example.com',
          value: null,
          traits: null,
          metadata: null,
          timestamp: 1500,
          sentAt: 1600,
          phase: 'natural',
          delivered: true,
        },
      ],
    });
    const pos2 = makeSession({
      sessionId: 'p2',
      events: [
        {
          event: '$flag_exposure',
          feature_name: 'checkout_cta_copy',
          identifier: 'bb_2',
          value: 'urgent',
          traits: null,
          metadata: null,
          timestamp: 1100,
          sentAt: 1200,
          phase: 'natural',
          delivered: true,
        },
        {
          event: '$flag_exposure',
          feature_name: 'checkout_cta_copy',
          identifier: 'user_2',
          value: 'urgent',
          traits: null,
          metadata: null,
          timestamp: 1400,
          sentAt: 1500,
          phase: 'natural',
          delivered: true,
        },
      ],
    });
    const pos3 = makeSession({
      sessionId: 'p3',
      events: [
        {
          event: '$flag_exposure',
          feature_name: 'checkout_cta_copy',
          identifier: 'bb_3',
          value: 'control',
          traits: null,
          metadata: null,
          timestamp: 1100,
          sentAt: 1200,
          phase: 'natural',
          delivered: true,
        },
        {
          event: 'checkout_completed',
          feature_name: null,
          identifier: 'other_3',
          value: null,
          traits: null,
          metadata: null,
          timestamp: 1800,
          sentAt: 1900,
          phase: 'natural',
          delivered: true,
        },
      ],
    });
    expect(xs05Identity.evaluate([pos1, pos2, pos3], EXP, THRESHOLDS)?.affectedSessions).toEqual([
      'p1',
      'p2',
      'p3',
    ]);

    const negMatching = [1, 2, 3].map((i) =>
      makeSession({
        sessionId: `n${i}`,
        events: [
          {
            event: '$flag_exposure',
            feature_name: 'checkout_cta_copy',
            identifier: `xs-${i}`,
            value: 'urgent',
            traits: null,
            metadata: null,
            timestamp: 1100,
            sentAt: 1200,
            phase: 'natural',
            delivered: true,
          },
          {
            event: 'checkout_completed',
            feature_name: null,
            identifier: `xs-${i}`,
            value: null,
            traits: null,
            metadata: null,
            timestamp: 1500,
            sentAt: 1600,
            phase: 'natural',
            delivered: true,
          },
        ],
      }),
    );
    expect(xs05Identity.evaluate(negMatching, EXP, THRESHOLDS)).toBeNull();
  });

  it('XS-06 catches null/empty/unknown variation values and passes valid keys', () => {
    const pos = [null, '', 'unlisted_key'].map((val, idx) =>
      makeSession({
        sessionId: `p${idx}`,
        events: [
          {
            event: '$flag_exposure',
            feature_name: 'checkout_cta_copy',
            identifier: `xs-${idx}`,
            value: val,
            traits: null,
            metadata: null,
            timestamp: 1200,
            sentAt: 1300,
            phase: 'natural',
            delivered: true,
          },
        ],
      }),
    );
    expect(xs06Unattributable.evaluate(pos, EXP, THRESHOLDS)?.affectedSessions).toHaveLength(3);

    const neg = ['control', 'urgent', 'control'].map((val, idx) =>
      makeSession({
        sessionId: `n${idx}`,
        events: [
          {
            event: '$flag_exposure',
            feature_name: 'checkout_cta_copy',
            identifier: `xs-${idx}`,
            value: val,
            traits: null,
            metadata: null,
            timestamp: 1200,
            sentAt: 1300,
            phase: 'natural',
            delivered: true,
          },
        ],
      }),
    );
    expect(xs06Unattributable.evaluate(neg, EXP, THRESHOLDS)).toBeNull();
  });

  it('XS-07 catches bounce-3s lost exposures and flush-only exposures', () => {
    const bounceLost = [1, 2, 3].map((i) =>
      makeSession({
        sessionId: `b${i}`,
        profile: 'bounce-3s',
        events: [],
      }),
    );
    // Proof the variant normally produces exposures (a non-bounce session of the same variant delivered one)
    const capable = makeSession({
      sessionId: 'cap1',
      profile: 'half',
      events: [
        {
          event: '$flag_exposure',
          feature_name: 'checkout_cta_copy',
          identifier: 'xs-c',
          value: 'urgent',
          traits: null,
          metadata: null,
          timestamp: 1200,
          sentAt: 1300,
          phase: 'natural',
          delivered: true,
        },
      ],
    });
    expect(
      xs07LostExit.evaluate([...bounceLost, capable], EXP, THRESHOLDS)?.affectedSessions,
    ).toHaveLength(3);

    // Same bounce sessions, but the app never generates exposures for this variant → XS-02/XS-03 territory, not exit loss
    expect(xs07LostExit.evaluate(bounceLost, EXP, THRESHOLDS)).toBeNull();

    const bounceOk = [1, 2, 3].map((i) =>
      makeSession({
        sessionId: `bok${i}`,
        profile: 'bounce-3s',
        events: [
          {
            event: '$flag_exposure',
            feature_name: 'checkout_cta_copy',
            identifier: `xs-${i}`,
            value: 'urgent',
            traits: null,
            metadata: null,
            timestamp: 1200,
            sentAt: 1300,
            phase: 'natural',
            delivered: true,
          },
        ],
      }),
    );
    expect(xs07LostExit.evaluate(bounceOk, EXP, THRESHOLDS)).toBeNull();
  });

  it('XS-08 catches wrong variant served and ignores mid-run rollout changes', () => {
    const wrong = [1, 2, 3].map((i) =>
      makeSession({
        sessionId: `w${i}`,
        visibility: [
          {
            feature: 'checkout_cta_copy',
            variant: 'control',
            inViewMs: 1000,
            maxRatio: 1,
            existsInDom: true,
          },
        ],
      }),
    );
    expect(xs08WrongVariant.evaluate(wrong, EXP, THRESHOLDS)?.affectedSessions).toHaveLength(3);

    const guardedByRolloutUpdate = xs08WrongVariant.evaluate(
      wrong,
      { ...EXP, rolloutUpdatedAt: new Date(2000).toISOString() },
      THRESHOLDS,
    );
    expect(guardedByRolloutUpdate).toBeNull();

    const right = [1, 2, 3].map((i) => makeSession({ sessionId: `r${i}` }));
    expect(xs08WrongVariant.evaluate(right, EXP, THRESHOLDS)).toBeNull();
  });

  it('XS-09 catches conversion before exposure', () => {
    const pos = [1, 2, 3].map((i) =>
      makeSession({
        sessionId: `c${i}`,
        events: [
          {
            event: 'checkout_completed',
            feature_name: null,
            identifier: `xs-${i}`,
            value: null,
            traits: null,
            metadata: null,
            timestamp: 1200,
            sentAt: 1300,
            phase: 'natural',
            delivered: true,
          },
          {
            event: '$flag_exposure',
            feature_name: 'checkout_cta_copy',
            identifier: `xs-${i}`,
            value: 'urgent',
            traits: null,
            metadata: null,
            timestamp: 1500,
            sentAt: 1600,
            phase: 'natural',
            delivered: true,
          },
        ],
      }),
    );
    expect(xs09ConversionOrder.evaluate(pos, EXP, THRESHOLDS)?.affectedSessions).toHaveLength(3);

    const neg = [1, 2, 3].map((i) =>
      makeSession({
        sessionId: `ok${i}`,
        events: [
          {
            event: '$flag_exposure',
            feature_name: 'checkout_cta_copy',
            identifier: `xs-${i}`,
            value: 'urgent',
            traits: null,
            metadata: null,
            timestamp: 1200,
            sentAt: 1300,
            phase: 'natural',
            delivered: true,
          },
          {
            event: 'checkout_completed',
            feature_name: null,
            identifier: `xs-${i}`,
            value: null,
            traits: null,
            metadata: null,
            timestamp: 1500,
            sentAt: 1600,
            phase: 'natural',
            delivered: true,
          },
        ],
      }),
    );
    expect(xs09ConversionOrder.evaluate(neg, EXP, THRESHOLDS)).toBeNull();
  });

  it('XS-10 catches blocked/403/CSP event requests', () => {
    const pos = [
      makeSession({
        sessionId: 'b1',
        events: [
          {
            event: '$flag_exposure',
            feature_name: 'checkout_cta_copy',
            identifier: 'xs-1',
            value: 'urgent',
            traits: null,
            metadata: null,
            timestamp: 1200,
            sentAt: 1300,
            phase: 'natural',
            delivered: false,
            status: 403,
          },
        ],
      }),
      makeSession({
        sessionId: 'b2',
        events: [
          {
            event: '$flag_exposure',
            feature_name: 'checkout_cta_copy',
            identifier: 'xs-2',
            value: 'urgent',
            traits: null,
            metadata: null,
            timestamp: 1200,
            sentAt: 1300,
            phase: 'natural',
            delivered: false,
            error: 'net::ERR_BLOCKED_BY_CLIENT',
          },
        ],
      }),
      makeSession({
        sessionId: 'b3',
        console: [
          {
            t: 200,
            level: 'error',
            text: 'Refused to connect to https://events.api.flagsmith.com',
          },
        ],
      }),
    ];
    expect(xs10Blocked.evaluate(pos, EXP, THRESHOLDS)?.affectedSessions).toEqual([
      'b1',
      'b2',
      'b3',
    ]);

    const neg = [1, 2, 3].map((i) =>
      makeSession({
        sessionId: `ok${i}`,
        events: [
          {
            event: '$flag_exposure',
            feature_name: 'checkout_cta_copy',
            identifier: `xs-${i}`,
            value: 'urgent',
            traits: null,
            metadata: null,
            timestamp: 1200,
            sentAt: 1300,
            phase: 'natural',
            delivered: true,
            status: 202,
          },
        ],
      }),
    );
    expect(xs10Blocked.evaluate(neg, EXP, THRESHOLDS)).toBeNull();
  });

  it('XS-11 catches same identity flipping variants across sessions', () => {
    const pos = [
      makeSession({
        sessionId: 'f1',
        identity: { id: 'xs-flip-1', feature: 'checkout_cta_copy', expected: 'urgent' },
        events: [
          {
            event: '$flag_exposure',
            feature_name: 'checkout_cta_copy',
            identifier: 'xs-flip-1',
            value: 'urgent',
            traits: null,
            metadata: null,
            timestamp: 1200,
            sentAt: 1300,
            phase: 'natural',
            delivered: true,
          },
        ],
      }),
      makeSession({
        sessionId: 'f2',
        identity: { id: 'xs-flip-1', feature: 'checkout_cta_copy', expected: 'urgent' },
        events: [
          {
            event: '$flag_exposure',
            feature_name: 'checkout_cta_copy',
            identifier: 'xs-flip-1',
            value: 'control',
            traits: null,
            metadata: null,
            timestamp: 2200,
            sentAt: 2300,
            phase: 'natural',
            delivered: true,
          },
        ],
        visibility: [
          {
            feature: 'checkout_cta_copy',
            variant: 'control',
            inViewMs: 1000,
            maxRatio: 1,
            existsInDom: true,
          },
        ],
      }),
      makeSession({
        sessionId: 'f3',
        identity: { id: 'xs-flip-1', feature: 'checkout_cta_copy', expected: 'urgent' },
        visibility: [
          {
            feature: 'checkout_cta_copy',
            variant: 'control',
            inViewMs: 1000,
            maxRatio: 1,
            existsInDom: true,
          },
        ],
      }),
    ];
    expect(xs11Flip.evaluate(pos, EXP, THRESHOLDS)?.affectedSessions).toHaveLength(3);

    const neg = [1, 2, 3].map((i) =>
      makeSession({
        sessionId: `ok${i}`,
        identity: { id: 'xs-stable-1', feature: 'checkout_cta_copy', expected: 'urgent' },
        events: [
          {
            event: '$flag_exposure',
            feature_name: 'checkout_cta_copy',
            identifier: 'xs-stable-1',
            value: 'urgent',
            traits: null,
            metadata: null,
            timestamp: 1200,
            sentAt: 1300,
            phase: 'natural',
            delivered: true,
          },
        ],
      }),
    );
    expect(xs11Flip.evaluate(neg, EXP, THRESHOLDS)).toBeNull();
  });

  it('XS-12 distinguishes critical case mismatch from info unused events & ignores seen_ events', () => {
    const pos = [1, 2, 3].map((i) =>
      makeSession({
        sessionId: `e${i}`,
        events: [
          {
            event: 'Checkout_Completed',
            feature_name: null,
            identifier: `xs-${i}`,
            value: null,
            traits: null,
            metadata: null,
            timestamp: 1200,
            sentAt: 1300,
            phase: 'natural',
            delivered: true,
          },
        ],
      }),
    );
    const f = evaluateXs12All(pos, EXP);
    expect(f).toHaveLength(1);
    expect(f[0]?.severity).toBe('critical');

    const negSeenAndExact = [1, 2, 3].map((i) =>
      makeSession({
        sessionId: `ok${i}`,
        events: [
          {
            event: 'checkout_completed',
            feature_name: null,
            identifier: `xs-${i}`,
            value: null,
            traits: null,
            metadata: null,
            timestamp: 1200,
            sentAt: 1300,
            phase: 'natural',
            delivered: true,
          },
          {
            event: 'seen_checkout_cta_copy',
            feature_name: null,
            identifier: `xs-${i}`,
            value: null,
            traits: null,
            metadata: null,
            timestamp: 1300,
            sentAt: 1400,
            phase: 'natural',
            delivered: true,
          },
        ],
      }),
    );
    expect(evaluateXs12All(negSeenAndExact, EXP)).toEqual([]);
  });

  it('XS-13 catches SSR server exposure never delivered in browser', () => {
    const pos = [1, 2, 3].map((i) =>
      makeSession({
        sessionId: `ssr${i}`,
        events: [
          {
            event: '$flag_exposure',
            feature_name: 'checkout_cta_copy',
            identifier: `xs-${i}`,
            value: 'urgent',
            traits: null,
            metadata: null,
            timestamp: 1000,
            sentAt: 1000,
            phase: 'server',
            delivered: true,
          },
        ],
        visibility: [
          {
            feature: 'checkout_cta_copy',
            variant: 'control',
            inViewMs: 1000,
            maxRatio: 1,
            existsInDom: false,
          },
        ],
      }),
    );
    expect(xs13SsrMissing.evaluate(pos, EXP, THRESHOLDS)?.affectedSessions).toHaveLength(3);

    const neg = [1, 2, 3].map((i) =>
      makeSession({
        sessionId: `ssrok${i}`,
        events: [
          {
            event: '$flag_exposure',
            feature_name: 'checkout_cta_copy',
            identifier: `xs-${i}`,
            value: 'urgent',
            traits: null,
            metadata: null,
            timestamp: 1000,
            sentAt: 1000,
            phase: 'server',
            delivered: true,
          },
        ],
      }),
    );
    expect(xs13SsrMissing.evaluate(neg, EXP, THRESHOLDS)).toBeNull();
  });

  it('XS-14 detects co-exposure across two experiments sharing checkout_completed', () => {
    const exp1: ExperimentContext = { ...EXP, experimentId: 1, feature: 'free_shipping_banner' };
    const sessions = [
      makeSession({
        sessionId: 'a1',
        identity: { id: 'shared-1', feature: 'free_shipping_banner', expected: 'banner' },
        events: [
          {
            event: '$flag_exposure',
            feature_name: 'free_shipping_banner',
            identifier: 'shared-1',
            value: 'banner',
            traits: null,
            metadata: null,
            timestamp: 1000,
            sentAt: 1100,
            phase: 'natural',
            delivered: true,
          },
        ],
      }),
      makeSession({
        sessionId: 'a2',
        identity: { id: 'shared-1', feature: 'checkout_cta_copy', expected: 'urgent' },
        events: [
          {
            event: '$flag_exposure',
            feature_name: 'checkout_cta_copy',
            identifier: 'shared-1',
            value: 'urgent',
            traits: null,
            metadata: null,
            timestamp: 1500,
            sentAt: 1600,
            phase: 'natural',
            delivered: true,
          },
        ],
      }),
    ];
    const co = detectCoExposureSharedMetric(sessions, [exp1, EXP]);
    expect(co).toHaveLength(1);
    expect(co[0]?.code).toBe('XS-14');
    expect(co[0]?.severity).toBe('info');
  });
});
