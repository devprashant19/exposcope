/**
 * Tests for computeExposureParity: the post-fix SRM-safety check comparing per-arm exposure rates
 * (exposed sessions ÷ planned sessions) over the crawl profiles that ran in every arm.
 */

import { describe, expect, it } from 'vitest';
import { computeExposureParity, rateGap } from '../src/estimate/parity.js';
import type { ProfileName, Session } from '../src/model.js';

const F = 'free_shipping_banner';

function s(
  id: string,
  arm: string,
  profile: ProfileName,
  exposed: boolean,
  enrolled = true,
): Session {
  return {
    sessionId: id,
    runId: 'verify',
    identity: { id, feature: F, expected: arm, enrolled },
    profile,
    route: '/',
    flagsSource: 'server',
    flagsFetches: [],
    events: exposed
      ? [
          {
            event: '$flag_exposure',
            feature_name: F,
            identifier: id,
            value: arm,
            traits: null,
            metadata: null,
            timestamp: 1,
            sentAt: 2,
            phase: 'natural',
            delivered: true,
          },
        ]
      : [],
    visibility: [],
    frames: [],
    console: [],
    startedAt: 0,
    endedAt: 1,
    navigationStartMs: 0,
  };
}

/** `pattern` per arm: one char per session, 'x' = exposed, '.' = not; profiles cycle through `profiles`. */
function arm(
  name: string,
  pattern: string,
  profiles: ProfileName[] = ['no-scroll', 'half', 'full', 'bounce-3s'],
): Session[] {
  return [...pattern].map((c, i) =>
    s(`${name}-${i}`, name, profiles[i % profiles.length]!, c === 'x'),
  );
}

describe('computeExposureParity fails on asymmetric (SRM-causing) exposure', () => {
  it('treatment-only anchor: control can never be seen', () => {
    const r = computeExposureParity({
      sessions: [...arm('control', '....'), ...arm('banner', '.xxx')],
      feature: F,
    });
    expect(r.status).toBe('fail');
    expect(r.gap).toBe(0.75);
    expect(r.message).toBe(
      'Fix would create differential exposure between arms (SRM risk): control 0% vs treatment (banner) 75% (gap 75 pts > 10 pts)',
    );
  });

  it('control over-exposed relative to treatment (control listed first)', () => {
    const r = computeExposureParity({
      sessions: [...arm('control', 'xxxxxxxx'), ...arm('banner', '..xx..xx')],
      feature: F,
    });
    expect(r.status).toBe('fail');
    expect(r.message).toContain('control 100% vs treatment (banner) 50%');
  });

  it('three arms where one treatment lags behind', () => {
    const r = computeExposureParity({
      sessions: [...arm('control', '.xxx'), ...arm('urgent', '.xxx'), ...arm('friendly', '...x')],
      feature: F,
    });
    expect(r.status).toBe('fail');
    expect(r.gap).toBe(0.5);
    expect(r.arms.map((a) => a.arm)).toEqual(['control', 'friendly', 'urgent']);
  });

  it('a 12.5 pt gap fails the default 10 pt threshold but passes a configured 20 pt one', () => {
    const sessions = [...arm('control', 'xxxx....'), ...arm('banner', 'xxxxx...')];
    expect(computeExposureParity({ sessions, feature: F }).status).toBe('fail');
    expect(computeExposureParity({ sessions, feature: F, maxGap: 0.2 }).status).toBe('pass');
  });
});

describe('computeExposureParity passes on symmetric exposure', () => {
  it('identical rates in both arms', () => {
    const r = computeExposureParity({
      sessions: [...arm('control', '.x.x'), ...arm('banner', '.x.x')],
      feature: F,
    });
    expect(r.status).toBe('pass');
    expect(r.gap).toBe(0);
    expect(r.message).toBe(
      'SRM-safe: per-arm exposure rates within 10 pts (control 50% vs treatment (banner) 50%, gap 0 pts)',
    );
    expect(r.byProfile['half']).toEqual({ control: 1, banner: 1 });
  });

  it('small gap within threshold', () => {
    const r = computeExposureParity({
      sessions: [
        ...arm('control', 'xxxxxxxxxxxxxxxxxxx.'),
        ...arm('banner', 'xxxxxxxxxxxxxxxxxx..'),
      ],
      feature: F,
    });
    expect(r.status).toBe('pass');
    expect(r.gap).toBe(0.05);
  });

  it('compares only profiles that ran in every arm', () => {
    const sessions = [
      ...arm('control', '.x', ['no-scroll', 'full']),
      ...arm('banner', '.xxx', ['no-scroll', 'full', 'mobile', 'mobile']), // mobile only ran for treatment
    ];
    const r = computeExposureParity({ sessions, feature: F });
    expect(r.profiles).toEqual(['full', 'no-scroll']);
    expect(r.arms.find((a) => a.arm === 'banner')?.planned).toBe(2);
    expect(r.status).toBe('pass');
  });

  it('ignores non-enrolled identities and other features', () => {
    const sessions = [
      ...arm('control', 'x.'),
      ...arm('banner', 'x.'),
      s('out', 'banner', 'half', false, false),
      {
        ...s('other', 'banner', 'half', true),
        identity: { id: 'other', feature: 'checkout_cta_copy', expected: 'banner' },
      },
    ];
    const r = computeExposureParity({ sessions, feature: F });
    expect(r.status).toBe('pass');
    expect(r.arms.map((a) => a.planned)).toEqual([2, 2]);
  });
});

describe('computeExposureParity is inconclusive without evidence', () => {
  it('no exposures in any arm', () => {
    const r = computeExposureParity({
      sessions: [...arm('control', '..'), ...arm('banner', '..')],
      feature: F,
    });
    expect(r.status).toBe('inconclusive');
    expect(r.message).toContain('no exposures recorded in any arm');
  });

  it('only one arm re-crawled', () => {
    const r = computeExposureParity({
      sessions: arm('banner', 'xx'),
      feature: F,
      arms: ['control', 'banner'],
    });
    expect(r.status).toBe('inconclusive');
  });

  it('rateGap is max − min rounded to 3 decimals', () => {
    expect(rateGap([0.1234, 0.5])).toBe(0.377);
    expect(rateGap([0.4])).toBe(0);
  });
});

function withBox(
  sessions: Session[],
  boundingBox: { x: number; y: number; width: number; height: number },
): Session[] {
  return sessions.map((session) => ({
    ...session,
    visibility: [
      {
        feature: F,
        existsInDom: true,
        inViewMs: 600,
        maxRatio: 1,
        boundingBox,
      },
    ],
  }));
}

describe('computeExposureParity empty control slot (boundingBox) check', () => {
  it('fails when control anchor collapses to 0px height while treatment renders non-zero size', () => {
    const control = withBox(arm('control', '.xxx'), { x: 0, y: 900, width: 1200, height: 0 });
    const treatment = withBox(arm('banner', '.xxx'), { x: 0, y: 900, width: 1200, height: 80 });
    const r = computeExposureParity({
      sessions: [...control, ...treatment],
      feature: F,
    });
    expect(r.status).toBe('fail');
    expect(r.gap).toBe(0);
    expect(r.message).toContain('collapsed the exposure anchor in control');
    expect(r.message).toContain('minHeight');
  });

  it('passes when both control and treatment anchors have non-zero dimensions', () => {
    const control = withBox(arm('control', '.xxx'), { x: 0, y: 900, width: 1200, height: 80 });
    const treatment = withBox(arm('banner', '.xxx'), { x: 0, y: 900, width: 1200, height: 80 });
    const r = computeExposureParity({
      sessions: [...control, ...treatment],
      feature: F,
    });
    expect(r.status).toBe('pass');
  });
});
