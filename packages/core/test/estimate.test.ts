import { describe, expect, it } from 'vitest';
import { computeExposureScore, renderScoreBadgeSvg } from '../src/estimate/score.js';
import { computeDilutionByVariant, estimateCorrectedEffect } from '../src/estimate/bias.js';
import { computeReadoutDate, srmPValue } from '../src/estimate/stats.js';
import type { Finding, Session } from '../src/model.js';

function makeSession(
  id: string,
  profile: Session['profile'],
  exposed: boolean,
  visible: boolean,
): Session {
  return {
    sessionId: id,
    runId: 'r1',
    identity: { id, feature: 'free_shipping_banner', expected: 'banner' },
    profile,
    route: '/',
    flagsSource: 'server',
    flagsFetches: [],
    events: exposed
      ? [
          {
            event: '$flag_exposure',
            feature_name: 'free_shipping_banner',
            identifier: id,
            value: 'banner',
            traits: null,
            metadata: { experiment_id: 1 },
            timestamp: 1000,
            sentAt: 1100,
            phase: 'natural',
            delivered: true,
          },
        ]
      : [],
    visibility: [
      {
        feature: 'free_shipping_banner',
        variant: 'banner',
        inViewMs: visible ? 800 : 0,
        maxRatio: visible ? 1 : 0,
        existsInDom: true,
        firstQualifyingVisMs: visible ? 300 : undefined,
      },
    ],
    frames: [],
    console: [],
    startedAt: 0,
    endedAt: 5000,
    navigationStartMs: 0,
  };
}

describe('score, dilution, SRM, and readout estimators', () => {
  it('computes weighted Exposure Integrity Score and hard-caps at 20 for XS-06/XS-12', () => {
    const findings: Finding[] = [
      {
        code: 'XS-01',
        title: 'Diluted exposure',
        severity: 'high',
        feature: 'free_shipping_banner',
        affectedSessions: ['s1'],
        applicableSessions: 2,
        rate: 0.5,
        evidence: { sessions: ['s1'] },
        explanation: 'Below fold',
        fixHint: 'CM-1',
      },
    ];
    const r1 = computeExposureScore(findings);
    expect(r1.score).toBe(70);

    const capped = computeExposureScore([
      ...findings,
      {
        code: 'XS-06',
        title: 'Unattributable exposure',
        severity: 'critical',
        feature: 'free_shipping_banner',
        affectedSessions: ['s1'],
        applicableSessions: 2,
        rate: 0.5,
        evidence: { sessions: ['s1'] },
        explanation: 'Unkeyed variant',
        fixHint: 'CONFIG',
      },
    ]);
    expect(capped.score).toBe(20);

    const svg = renderScoreBadgeSvg(97);
    expect(svg).toContain('97/100');
    expect(svg).toContain('#16a34a');
  });

  it('ignores info-level XS-14 in score penalties', () => {
    const r = computeExposureScore([
      {
        code: 'XS-14',
        title: 'Co-exposure on shared metric',
        severity: 'info',
        feature: 'free_shipping_banner',
        affectedSessions: ['s1'],
        applicableSessions: 2,
        rate: 0.5,
        evidence: { sessions: ['s1'] },
        explanation: 'Shared checkout_completed',
        fixHint: null,
      },
    ]);
    expect(r.score).toBe(100);
  });

  it('computes weighted dilution d and corrected lift Δ/(1-d)', () => {
    const sessions: Session[] = [
      makeSession('s1', 'no-scroll', true, false),
      makeSession('s2', 'half', true, false),
      makeSession('s3', 'full', true, true),
    ];
    const d = computeDilutionByVariant(sessions, 'free_shipping_banner', {
      'no-scroll': 0.4,
      half: 0.4,
      full: 0.2,
    });
    expect(d.banner).toBeCloseTo(0.8, 3);

    const corrected = estimateCorrectedEffect({
      metricName: 'checkout_completed',
      measuredLift: 0.031,
      dilutionRate: 0.58,
    });
    expect(corrected?.correctedLift).toBeCloseTo(0.031 / 0.42, 4);
  });

  it('matches Flagsmith srm_p_value chi-squared test and computes readout date', () => {
    expect(srmPValue([500, 500], [0.5, 0.5])).toBeCloseTo(1.0, 4);
    const bad = srmPValue([800, 200], [0.5, 0.5]);
    expect(bad).not.toBeNull();
    expect(bad!).toBeLessThan(0.001);

    const readout = computeReadoutDate({
      baselineRate: 0.1,
      dailyExposuresTotal: 500,
      relativeMde: 0.1,
      fromDate: new Date('2026-11-26T00:00:00Z'),
    });
    expect(readout.requiredPerArm).toBeGreaterThan(500);
    expect(readout.daysNeeded).toBeGreaterThanOrEqual(7);
  });

  it('computes deterministic seeded bootstrap CI for Δ/(1-d) and flags intervals crossing zero', () => {
    const sig = estimateCorrectedEffect({
      metricName: 'checkout_completed',
      measuredLift: 0.04,
      ciLow: 0.02,
      ciHigh: 0.06,
      dilutionRate: 0.5,
      bootstrapIterations: 500,
      seed: 42,
    });
    const sigRepeat = estimateCorrectedEffect({
      metricName: 'checkout_completed',
      measuredLift: 0.04,
      ciLow: 0.02,
      ciHigh: 0.06,
      dilutionRate: 0.5,
      bootstrapIterations: 500,
      seed: 42,
    });
    expect(sig?.correctedCiLow).toBe(sigRepeat?.correctedCiLow);
    expect(sig?.correctedCiHigh).toBe(sigRepeat?.correctedCiHigh);
    expect(sig?.correctedCiIterations).toBe(500);
    expect(sig?.correctedCiCrossesZero).toBe(false);
    expect(sig!.correctedCiLow!).toBeGreaterThan(0);
    expect(sig!.correctedCiHigh!).toBeGreaterThan(sig!.correctedLift);

    const crossingZero = estimateCorrectedEffect({
      metricName: 'checkout_completed',
      measuredLift: 0.01,
      ciLow: -0.02,
      ciHigh: 0.04,
      dilutionRate: 0.5,
      bootstrapIterations: 400,
      seed: 7,
    });
    expect(crossingZero?.correctedCiCrossesZero).toBe(true);
    expect(crossingZero!.correctedCiLow!).toBeLessThanOrEqual(0);
    expect(crossingZero!.correctedCiHigh!).toBeGreaterThanOrEqual(0);
  });
});
