/**
 * @module @exposcope/core/flagsmith/watcher
 * What: Watches experiment results from Flagsmith's /results/ endpoint, hashes readouts,
 *       detects when results change, re-evaluates exposure integrity gate, and issues verdicts.
 * Why: Prototypes reactive experiment workflows (ship / wait / stop) while Flagsmith lacks native results webhooks.
 * Flagsmith source: `api/experimentation/views.py` (`results` action on ExperimentViewSet).
 */

import crypto from 'node:crypto';

export type WatchVerdict = 'ship' | 'wait' | 'stop';

export interface ExperimentResultsSummary {
  asOf: string | null;
  metricName?: string;
  metricId?: number;
  variant?: string;
  lift?: number;
  ciLow?: number;
  ciHigh?: number;
  chanceToWin?: number;
  srmPValue?: number | null;
  sampleSizes?: Record<string, number>;
}

export interface ResultsVerdictDetails {
  verdict: WatchVerdict;
  reason: string;
  score: number;
  threshold: number;
  summary: ExperimentResultsSummary;
}

export interface ResultsChangeEvent {
  source: 'poll' | 'webhook';
  feature: string;
  experimentId: number;
  experimentName: string;
  previousHash: string | null;
  currentHash: string;
  results: unknown;
  timestamp: string;
  checkNumber: number;
}

export type ResultsChangeCallback = (change: ResultsChangeEvent) => Promise<void> | void;

export interface PollResultsOptions {
  intervalMs: number;
  feature: string;
  experimentId: number;
  experimentName: string;
  maxChecks?: number;
  once?: boolean;
  initialHash?: string;
  exitOnChange?: boolean;
  signal?: AbortSignal;
}

/**
 * Computes deterministic 16-character SHA-256 hash of experiment results payload and timestamps.
 */
export function hashExperimentResults(results: unknown): string {
  if (results === null || results === undefined) return '';
  const obj = results as Record<string, unknown>;
  const res = (obj.results ?? obj) as Record<string, unknown>;
  const canonical = {
    as_of: res.as_of ?? null,
    payload: res.payload ?? res,
  };
  return crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex').slice(0, 16);
}

/**
 * Extracts normalized metrics and inference data from Flagsmith's /results/ payload.
 */
export function extractResultsSummary(
  results: unknown,
  primaryMetricId?: number,
): ExperimentResultsSummary {
  if (!results) {
    return { asOf: null };
  }
  const root = results as Record<string, unknown>;
  const res = (root.results ?? root) as Record<string, unknown>;
  const asOf = typeof res.as_of === 'string' ? res.as_of : null;
  const payload = (res.payload ?? res) as Record<string, unknown> | null;

  if (!payload || !Array.isArray(payload.metrics) || payload.metrics.length === 0) {
    return {
      asOf,
      srmPValue: typeof payload?.srm_p_value === 'number' ? payload.srm_p_value : null,
    };
  }

  type MetricItem = {
    metric_id?: number;
    variants?: Record<string, { n?: number }>;
    inference?: Record<
      string,
      { lift?: number; ci_low?: number; ci_high?: number; chance_to_win?: number }
    >;
  };

  const metrics = payload.metrics as MetricItem[];
  const targetMetric =
    (primaryMetricId ? metrics.find((m) => m.metric_id === primaryMetricId) : undefined) ??
    metrics[0]!;

  const sampleSizes: Record<string, number> = {};
  if (targetMetric.variants) {
    for (const [k, v] of Object.entries(targetMetric.variants)) {
      if (typeof v?.n === 'number') sampleSizes[k] = v.n;
    }
  }

  let variant: string | undefined;
  let lift: number | undefined;
  let ciLow: number | undefined;
  let ciHigh: number | undefined;
  let chanceToWin: number | undefined;

  if (targetMetric.inference) {
    const entries = Object.entries(targetMetric.inference).filter(([k]) => k !== 'control');
    const primary = entries[0];
    if (primary) {
      variant = primary[0];
      lift = primary[1]?.lift;
      ciLow = primary[1]?.ci_low;
      ciHigh = primary[1]?.ci_high;
      chanceToWin = primary[1]?.chance_to_win;
    }
  }

  const srmPValue = typeof payload.srm_p_value === 'number' ? payload.srm_p_value : null;

  return {
    asOf,
    metricId: targetMetric.metric_id,
    variant,
    lift,
    ciLow,
    ciHigh,
    chanceToWin,
    srmPValue,
    sampleSizes,
  };
}

/**
 * Evaluates exposure integrity gate combined with statistical readout verdict (ship / wait / stop).
 */
export function evaluateVerdict(params: {
  score: number;
  failBelowScore?: number;
  resultsPayload: unknown;
  primaryMetricId?: number;
  minCiLow?: number;
}): ResultsVerdictDetails {
  const threshold = params.failBelowScore ?? 80;
  const summary = extractResultsSummary(params.resultsPayload, params.primaryMetricId);

  // 1. Exposure integrity gate takes priority: if exposures are untrustworthy, verdict is STOP
  if (params.score < threshold) {
    return {
      verdict: 'stop',
      reason: `Exposure Integrity Score (${params.score}/100) below threshold (${threshold}). Untrusted exposure tracking / dilution detected.`,
      score: params.score,
      threshold,
      summary,
    };
  }

  // 1b. Sample Ratio Mismatch check: if allocation is corrupted, verdict is STOP
  if (summary.srmPValue !== null && summary.srmPValue !== undefined && summary.srmPValue < 0.001) {
    return {
      verdict: 'stop',
      reason: `Sample Ratio Mismatch detected (SRM p-value: ${summary.srmPValue.toFixed(4)} < 0.001). Variant traffic allocation does not match configured weights.`,
      score: params.score,
      threshold,
      summary,
    };
  }

  // 2. Results check: if results haven't computed yet or no statistical inference
  if (summary.chanceToWin === undefined && summary.lift === undefined) {
    return {
      verdict: 'wait',
      reason: 'No statistical results computed yet by Flagsmith worker.',
      score: params.score,
      threshold,
      summary,
    };
  }

  const pWin = summary.chanceToWin ?? 0;
  const ciLow = summary.ciLow;
  const ciHigh = summary.ciHigh;
  const ciLowPct = ciLow !== undefined ? Number((ciLow * 100).toFixed(2)) : undefined;
  const minCiLow = params.minCiLow ?? 0;

  // 3. Statistically significant positive lift: p_win >= 95% and CI strictly positive
  //    Requires ciLow > minCiLow and displayed lower bound > 0.00% so it never displays as "0.00%"
  if (pWin >= 0.95 && ciLow !== undefined && ciLow > minCiLow && (ciLowPct ?? 0) > 0) {
    return {
      verdict: 'ship',
      reason: `Statistically significant lift: ${(pWin * 100).toFixed(1)}% chance to win, 95% CI [${(ciLow * 100).toFixed(2)}%, ${((ciHigh ?? 0) * 100).toFixed(2)}%] strictly positive.`,
      score: params.score,
      threshold,
      summary,
    };
  }

  // 4. Significant negative impact: p_win <= 5% and CI strictly negative
  if (pWin <= 0.05 && ciHigh !== undefined && ciHigh < 0) {
    return {
      verdict: 'stop',
      reason: `Statistically significant negative impact: ${(pWin * 100).toFixed(1)}% chance to win, 95% CI [${((ciLow ?? 0) * 100).toFixed(2)}%, ${(ciHigh * 100).toFixed(2)}%] strictly negative.`,
      score: params.score,
      threshold,
      summary,
    };
  }

  // 5. Inconclusive: keep experiment running
  const ciStr =
    ciLow !== undefined && ciHigh !== undefined
      ? `[${(ciLow * 100).toFixed(2)}%, ${(ciHigh * 100).toFixed(2)}%]`
      : 'interval pending';

  let waitReason: string;
  if (ciLow !== undefined && ciLow <= 0) {
    waitReason = `Inconclusive readout: ${(pWin * 100).toFixed(0)}% chance to win, 95% CI ${ciStr} includes zero.`;
  } else if (params.minCiLow !== undefined && ciLow !== undefined && ciLow <= params.minCiLow) {
    waitReason = `Inconclusive readout: ${(pWin * 100).toFixed(0)}% chance to win, 95% CI ${ciStr} lower bound below minimum threshold (${(params.minCiLow * 100).toFixed(2)}%).`;
  } else if (ciLow !== undefined && (ciLowPct ?? 0) <= 0) {
    waitReason = `Inconclusive readout: ${(pWin * 100).toFixed(0)}% chance to win, 95% CI ${ciStr} lower bound too close to zero (< 0.01%).`;
  } else {
    waitReason = `Inconclusive readout: ${(pWin * 100).toFixed(0)}% chance to win, 95% CI ${ciStr} includes zero.`;
  }

  return {
    verdict: 'wait',
    reason: waitReason,
    score: params.score,
    threshold,
    summary,
  };
}

/**
 * Single replaceable polling function that queries experiment results until stopped.
 * When Flagsmith implements native results webhooks, an HTTP webhook receiver can directly
 * invoke the same `onResultsChange` callback with incoming event data.
 */
export async function pollExperimentResults(
  fetchResultsFn: () => Promise<unknown>,
  onResultsChange: ResultsChangeCallback,
  opts: PollResultsOptions,
): Promise<{ checksCount: number; changesDetected: number }> {
  let previousHash: string | null = opts.initialHash ?? null;
  let checksCount = 0;
  let changesDetected = 0;

  while (!opts.signal?.aborted) {
    checksCount += 1;
    try {
      const results = await fetchResultsFn();
      const currentHash = hashExperimentResults(results);

      if (previousHash !== null && currentHash !== previousHash) {
        changesDetected += 1;
        await onResultsChange({
          source: 'poll',
          feature: opts.feature,
          experimentId: opts.experimentId,
          experimentName: opts.experimentName,
          previousHash,
          currentHash,
          results,
          timestamp: new Date().toISOString(),
          checkNumber: checksCount,
        });

        if (opts.exitOnChange) {
          previousHash = currentHash;
          break;
        }
      }

      previousHash = currentHash;
    } catch {
      // transient network or API throttle error
    }

    if (opts.once || (opts.maxChecks !== undefined && checksCount >= opts.maxChecks)) {
      break;
    }

    await new Promise((resolve) => setTimeout(resolve, opts.intervalMs));
  }

  return { checksCount, changesDetected };
}
