import { describe, expect, it, vi } from 'vitest';
import {
  evaluateVerdict,
  extractResultsSummary,
  hashExperimentResults,
  pollExperimentResults,
  type ResultsChangeEvent,
} from '../src/flagsmith/watcher.js';

describe('hashExperimentResults', () => {
  const sampleResults = {
    as_of: '2026-11-29T08:00:00Z',
    payload: {
      metrics: [
        {
          metric_id: 1,
          inference: {
            banner: { lift: 0.15, ci_low: 0.02, ci_high: 0.28, chance_to_win: 0.98 },
          },
        },
      ],
      srm_p_value: 0.82,
    },
  };

  it('computes a consistent 16-character sha256 hash', () => {
    const hash1 = hashExperimentResults(sampleResults);
    const hash2 = hashExperimentResults(sampleResults);
    expect(hash1).toHaveLength(16);
    expect(hash1).toBe(hash2);
  });

  it('unwraps top-level { results: ... } wrapper identically', () => {
    const wrapped = { results: sampleResults };
    expect(hashExperimentResults(wrapped)).toBe(hashExperimentResults(sampleResults));
  });

  it('detects changes when as_of updates', () => {
    const hashBefore = hashExperimentResults(sampleResults);
    const updated = {
      ...sampleResults,
      as_of: '2026-11-29T08:15:00Z',
    };
    const hashAfter = hashExperimentResults(updated);
    expect(hashAfter).not.toBe(hashBefore);
  });

  it('detects changes when metric data updates', () => {
    const hashBefore = hashExperimentResults(sampleResults);
    const updated = {
      ...sampleResults,
      payload: {
        ...sampleResults.payload,
        metrics: [
          {
            metric_id: 1,
            inference: {
              banner: { lift: 0.22, ci_low: 0.05, ci_high: 0.39, chance_to_win: 0.99 },
            },
          },
        ],
      },
    };
    const hashAfter = hashExperimentResults(updated);
    expect(hashAfter).not.toBe(hashBefore);
  });

  it('returns empty string for null or undefined', () => {
    expect(hashExperimentResults(null)).toBe('');
    expect(hashExperimentResults(undefined)).toBe('');
  });
});

describe('extractResultsSummary', () => {
  it('extracts variant inference and sample sizes correctly', () => {
    const results = {
      as_of: '2026-11-29T08:00:00Z',
      payload: {
        metrics: [
          {
            metric_id: 2,
            variants: {
              control: { n: 2196, sum: 192 },
              banner: { n: 2217, sum: 234 },
            },
            inference: {
              banner: {
                lift: 0.207,
                ci_low: -0.012,
                ci_high: 0.426,
                chance_to_win: 0.968,
              },
            },
          },
        ],
        srm_p_value: 0.749,
      },
    };

    const summary = extractResultsSummary(results);
    expect(summary.asOf).toBe('2026-11-29T08:00:00Z');
    expect(summary.metricId).toBe(2);
    expect(summary.variant).toBe('banner');
    expect(summary.lift).toBeCloseTo(0.207);
    expect(summary.ciLow).toBeCloseTo(-0.012);
    expect(summary.ciHigh).toBeCloseTo(0.426);
    expect(summary.chanceToWin).toBeCloseTo(0.968);
    expect(summary.srmPValue).toBeCloseTo(0.749);
    expect(summary.sampleSizes).toEqual({ control: 2196, banner: 2217 });
  });

  it('handles empty results payload gracefully', () => {
    const summary = extractResultsSummary(null);
    expect(summary.asOf).toBeNull();
    expect(summary.lift).toBeUndefined();
  });
});

describe('evaluateVerdict', () => {
  const winResults = {
    as_of: '2026-11-29T08:00:00Z',
    payload: {
      metrics: [
        {
          metric_id: 1,
          inference: {
            banner: {
              lift: 0.18,
              ci_low: 0.04,
              ci_high: 0.32,
              chance_to_win: 0.985,
            },
          },
        },
      ],
      srm_p_value: 0.65,
    },
  };

  const inconclusiveResults = {
    as_of: '2026-11-29T08:00:00Z',
    payload: {
      metrics: [
        {
          metric_id: 1,
          inference: {
            banner: {
              lift: 0.207,
              ci_low: -0.012,
              ci_high: 0.426,
              chance_to_win: 0.968,
            },
          },
        },
      ],
      srm_p_value: 0.75,
    },
  };

  const negativeResults = {
    as_of: '2026-11-29T08:00:00Z',
    payload: {
      metrics: [
        {
          metric_id: 1,
          inference: {
            banner: {
              lift: -0.15,
              ci_low: -0.28,
              ci_high: -0.02,
              chance_to_win: 0.01,
            },
          },
        },
      ],
      srm_p_value: 0.5,
    },
  };

  it('fails exposure integrity gate (STOP) if score < threshold even when lift is positive', () => {
    const details = evaluateVerdict({
      score: 55,
      failBelowScore: 80,
      resultsPayload: winResults,
    });
    expect(details.verdict).toBe('stop');
    expect(details.reason).toContain('Exposure Integrity Score (55/100) below threshold (80)');
  });

  it('fails exposure integrity gate (STOP) on Sample Ratio Mismatch (srm < 0.001)', () => {
    const srmCorrupted = {
      ...winResults,
      payload: { ...winResults.payload, srm_p_value: 0.0002 },
    };
    const details = evaluateVerdict({
      score: 95,
      failBelowScore: 80,
      resultsPayload: srmCorrupted,
    });
    expect(details.verdict).toBe('stop');
    expect(details.reason).toContain('Sample Ratio Mismatch detected');
  });

  it('verdicts SHIP when exposure integrity passes and lift is statistically positive (p_win >= 95%, CI > 0)', () => {
    const details = evaluateVerdict({
      score: 95,
      failBelowScore: 80,
      resultsPayload: winResults,
    });
    expect(details.verdict).toBe('ship');
    expect(details.reason).toContain('Statistically significant lift');
    expect(details.reason).toContain('98.5% chance to win');
  });

  it('verdicts STOP when exposure integrity passes but variant is statistically negative (p_win <= 5%, CI < 0)', () => {
    const details = evaluateVerdict({
      score: 95,
      failBelowScore: 80,
      resultsPayload: negativeResults,
    });
    expect(details.verdict).toBe('stop');
    expect(details.reason).toContain('Statistically significant negative impact');
  });

  it('verdicts WAIT when lift is inconclusive (CI crosses zero)', () => {
    const details = evaluateVerdict({
      score: 95,
      failBelowScore: 80,
      resultsPayload: inconclusiveResults,
    });
    expect(details.verdict).toBe('wait');
    expect(details.reason).toContain('Inconclusive readout');
    expect(details.reason).toContain('includes zero');
  });

  it('verdicts WAIT when results are not yet computed', () => {
    const pendingResults = { as_of: '2026-11-29T08:00:00Z', payload: { metrics: [] } };
    const details = evaluateVerdict({
      score: 90,
      failBelowScore: 80,
      resultsPayload: pendingResults,
    });
    expect(details.verdict).toBe('wait');
    expect(details.reason).toContain('No statistical results computed yet');
  });
});

describe('pollExperimentResults', () => {
  it('detects changes when payload updates and fires callback', async () => {
    const payloads = [
      { as_of: '2026-11-29T08:00:00Z', payload: { metrics: [{ n: 100 }] } },
      { as_of: '2026-11-29T08:00:00Z', payload: { metrics: [{ n: 100 }] } }, // unchanged
      { as_of: '2026-11-29T08:05:00Z', payload: { metrics: [{ n: 150 }] } }, // changed!
    ];
    let callIdx = 0;
    const fetchFn = vi.fn(async () => {
      const p = payloads[Math.min(callIdx, payloads.length - 1)];
      callIdx += 1;
      return p;
    });

    const changes: ResultsChangeEvent[] = [];
    const callback = vi.fn(async (change: ResultsChangeEvent) => {
      changes.push(change);
    });

    const stats = await pollExperimentResults(fetchFn, callback, {
      intervalMs: 1,
      feature: 'test_banner',
      experimentId: 42,
      experimentName: 'Test Banner Exp',
      maxChecks: 3,
    });

    expect(stats.checksCount).toBe(3);
    expect(stats.changesDetected).toBe(1);
    expect(callback).toHaveBeenCalledTimes(1);
    expect(changes[0]?.feature).toBe('test_banner');
    expect(changes[0]?.experimentId).toBe(42);
    expect(changes[0]?.checkNumber).toBe(3);
  });

  it('exits immediately after first detected change if exitOnChange is set', async () => {
    const payloads = [
      { as_of: '2026-11-29T08:00:00Z' },
      { as_of: '2026-11-29T08:01:00Z' }, // change on check 2
      { as_of: '2026-11-29T08:02:00Z' }, // would be check 3
    ];
    let callIdx = 0;
    const fetchFn = vi.fn(async () => payloads[callIdx++]);
    const callback = vi.fn();

    const stats = await pollExperimentResults(fetchFn, callback, {
      intervalMs: 1,
      feature: 'test_banner',
      experimentId: 42,
      experimentName: 'Test Banner Exp',
      maxChecks: 10,
      exitOnChange: true,
    });

    expect(stats.checksCount).toBe(2);
    expect(stats.changesDetected).toBe(1);
    expect(callback).toHaveBeenCalledTimes(1);
  });
});
