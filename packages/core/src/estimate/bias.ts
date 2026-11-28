/**
 * @module @exposcope/core/estimate/bias
 * What: Estimates dilution rate `d`, corrected absolute effect `Δ_corrected = Δ_measured / (1 - d)`,
 *       bounce-loss bias `ℓ`, and Flagsmith metric semantics notes (F-23, F-24, F-75).
 * Why: Shows how hidden/dropped exposures shrink measured lift toward zero or bias toward engaged visitors.
 * Flagsmith source: `api/experimentation/results_query.py` & `dialect.avg_if` (occurrence, mean with zeros, count/sum).
 */

import type {
  BounceLossEstimate,
  CorrectedEffectEstimate,
  ExperimentContext,
  MetricSemanticsNote,
  Session,
} from '../model.js';

const DEFAULT_REALISTIC_MIX: Record<string, number> = {
  'no-scroll': 0.4,
  half: 0.4,
  full: 0.2,
};

/**
 * Weighted dilution rate `d_v` across realistic scroll profiles for each variant (`F-23`).
 */
export function computeDilutionByVariant(
  sessions: Session[],
  feature: string,
  profileWeights: Record<string, number> = DEFAULT_REALISTIC_MIX,
): Record<string, number> {
  const byVariant = new Map<string, Session[]>();
  for (const s of sessions) {
    if (s.identity.feature !== feature) continue;
    if (!(s.profile in profileWeights)) continue;
    const variant = s.identity.expected || 'control';
    const arr = byVariant.get(variant) ?? [];
    arr.push(s);
    byVariant.set(variant, arr);
  }

  const out: Record<string, number> = {};
  for (const [variant, vSessions] of byVariant.entries()) {
    let weightedDiluted = 0;
    let weightedExposed = 0;
    for (const [profile, w] of Object.entries(profileWeights)) {
      const pSessions = vSessions.filter((s) => s.profile === profile);
      const exposed = pSessions.filter((s) =>
        s.events.some(
          (e) => e.event === '$flag_exposure' && e.feature_name === feature && e.delivered,
        ),
      );
      if (exposed.length === 0) continue;
      const diluted = exposed.filter((s) => {
        if (s.profile === 'full') return false;
        const vis = s.visibility.find((v) => v.feature === feature);
        return !vis || vis.firstQualifyingVisMs === undefined;
      });
      weightedExposed += w;
      weightedDiluted += w * (diluted.length / exposed.length);
    }
    out[variant] =
      weightedExposed > 0 ? Math.round((weightedDiluted / weightedExposed) * 1000) / 1000 : 0;
  }
  return out;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sampleStandardNormal(rng: () => number): number {
  const u1 = Math.max(1e-12, rng());
  const u2 = rng();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

/**
 * Computes a seeded percentile bootstrap 95% confidence interval for `Δ / (1 - d)`.
 * Resamples `Δ` from its reported 95% CI (when available) and resamples exposed sessions
 * within each realistic profile (when provided) to capture uncertainty in `d`.
 */
export function bootstrapCorrectedLiftCI(params: {
  measuredLift: number;
  ciLow?: number;
  ciHigh?: number;
  dilutionRate: number;
  sessions?: Session[];
  feature?: string;
  variant?: string;
  profileWeights?: Record<string, number>;
  iterations?: number;
  seed?: number;
}):
  | {
      low: number;
      high: number;
      iterations: number;
      crossesZero: boolean;
    }
  | undefined {
  if (params.dilutionRate <= 0 || params.dilutionRate >= 0.99) return undefined;
  const iterations = Math.max(50, Math.floor(params.iterations ?? 1000));
  const rng = mulberry32(params.seed ?? 0x5eed1234);
  const weights = params.profileWeights ?? DEFAULT_REALISTIC_MIX;

  const hasLiftCi =
    params.ciLow !== undefined &&
    params.ciHigh !== undefined &&
    Number.isFinite(params.ciLow) &&
    Number.isFinite(params.ciHigh) &&
    params.ciHigh >= params.ciLow;
  const seDelta = hasLiftCi ? (params.ciHigh! - params.ciLow!) / (2 * 1.96) : 0;

  // Precompute binary dilution indicators per realistic profile for fast resampling.
  const profileBins: { weight: number; dilutedFlags: number[] }[] = [];
  if (params.sessions && params.feature) {
    for (const [profile, weight] of Object.entries(weights)) {
      const exposed = params.sessions.filter(
        (s) =>
          s.identity.feature === params.feature &&
          (!params.variant || (s.identity.expected || 'control') === params.variant) &&
          s.profile === profile &&
          s.events.some(
            (e) => e.event === '$flag_exposure' && e.feature_name === params.feature && e.delivered,
          ),
      );
      if (exposed.length === 0) continue;
      const dilutedFlags = exposed.map((s) => {
        if (s.profile === 'full') return 0;
        const vis = s.visibility.find((v) => v.feature === params.feature);
        return !vis || vis.firstQualifyingVisMs === undefined ? 1 : 0;
      });
      profileBins.push({ weight, dilutedFlags });
    }
  }

  if (!hasLiftCi && profileBins.length === 0) return undefined;

  const draws: number[] = new Array(iterations);
  for (let i = 0; i < iterations; i++) {
    const delta = hasLiftCi
      ? params.measuredLift + sampleStandardNormal(rng) * seDelta
      : params.measuredLift;
    let d = params.dilutionRate;
    if (profileBins.length > 0) {
      let wSum = 0;
      let dSum = 0;
      for (const bin of profileBins) {
        const n = bin.dilutedFlags.length;
        let hits = 0;
        for (let j = 0; j < n; j++) {
          hits += bin.dilutedFlags[Math.floor(rng() * n)]!;
        }
        wSum += bin.weight;
        dSum += bin.weight * (hits / n);
      }
      d = Math.min(0.989, Math.max(0, wSum > 0 ? dSum / wSum : params.dilutionRate));
    }
    draws[i] = delta / (1 - d);
  }
  draws.sort((a, b) => a - b);
  const low = draws[Math.floor(0.025 * (iterations - 1))]!;
  const high = draws[Math.ceil(0.975 * (iterations - 1))]!;
  return {
    low: Math.round(low * 10000) / 10000,
    high: Math.round(high * 10000) / 10000,
    iterations,
    crossesZero: low <= 0 && high >= 0,
  };
}

/**
 * Corrects measured absolute/relative lift for treatment dilution `d_t`:
 * `Δ_corrected = Δ_measured / (1 - d_t)` (`F-23`), with optional seeded bootstrap 95% CI.
 */
export function estimateCorrectedEffect(params: {
  metricName: string;
  measuredLift: number;
  ciLow?: number;
  ciHigh?: number;
  chanceToWin?: number;
  dilutionRate: number;
  sessions?: Session[];
  feature?: string;
  variant?: string;
  profileWeights?: Record<string, number>;
  bootstrapIterations?: number;
  seed?: number;
}): CorrectedEffectEstimate | undefined {
  if (params.dilutionRate <= 0 || params.dilutionRate >= 0.99) {
    return undefined;
  }
  const correctedLift = params.measuredLift / (1 - params.dilutionRate);
  const boot = bootstrapCorrectedLiftCI({
    measuredLift: params.measuredLift,
    ciLow: params.ciLow,
    ciHigh: params.ciHigh,
    dilutionRate: params.dilutionRate,
    sessions: params.sessions,
    feature: params.feature,
    variant: params.variant,
    profileWeights: params.profileWeights,
    iterations: params.bootstrapIterations,
    seed: params.seed,
  });
  return {
    metricName: params.metricName,
    measuredLift: params.measuredLift,
    ciLow: params.ciLow,
    ciHigh: params.ciHigh,
    chanceToWin: params.chanceToWin,
    dilutionRate: params.dilutionRate,
    correctedLift,
    ...(boot
      ? {
          correctedCiLow: boot.low,
          correctedCiHigh: boot.high,
          correctedCiIterations: boot.iterations,
          correctedCiCrossesZero: boot.crossesZero,
        }
      : {}),
    assumptions: [
      'Unexposed-but-counted users (who never saw the variant) behave identically to control.',
      'Dilution rate is estimated using the configured realistic scroll mix (default 40% no-scroll, 40% half, 20% full).',
      'Linear scaling Δ_corrected = Δ_measured / (1 - d) applies to occurrence/proportion metrics.',
    ],
    disclaimer: boot
      ? `Bootstrap 95% CI (${boot.iterations} iterations)${boot.crossesZero ? ' crosses zero — inconclusive' : ''}; assumes unexposed users behave like control. Fix the exposure code and run a clean v2 experiment.`
      : 'Approximation only — corrected lift is NOT tested for statistical significance. Fix the exposure code and run a clean v2 experiment.',
  };
}

/**
 * Bounce-loss bias `ℓ`: share of `bounce-3s` sessions whose exposure failed to reach Flagsmith naturally (`F-24`).
 */
export function estimateBounceLoss(
  sessions: Session[],
  feature: string,
): BounceLossEstimate | undefined {
  const bounce = sessions.filter(
    (s) => s.identity.feature === feature && s.profile === 'bounce-3s',
  );
  if (bounce.length === 0) return undefined;
  let lostCount = 0;
  for (const s of bounce) {
    const natural = s.events.some(
      (e) =>
        e.event === '$flag_exposure' &&
        e.feature_name === feature &&
        e.phase === 'natural' &&
        e.delivered,
    );
    if (!natural) lostCount++;
  }
  const lossRate = lostCount / bounce.length;
  return {
    lostCount,
    totalBounceSessions: bounce.length,
    lossRate,
    directionNote:
      lossRate > 0
        ? `${Math.round(lossRate * 100)}% of short (<3s) sessions lost their $flag_exposure before the 10s flush timer fired. Flagsmith over-represents engaged visitors, inflating absolute conversion rates in both arms and risking non-generalizable lifts.`
        : 'All short bounce-3s sessions delivered their $flag_exposure before page exit.',
  };
}

/**
 * Explains exact Flagsmith warehouse metric aggregation semantics (`F-75`, v2 U6).
 */
export function buildMetricSemanticsNotes(exp: ExperimentContext): MetricSemanticsNote[] {
  return exp.metrics.map((m) => {
    let note: string;
    switch (m.aggregation) {
      case 'occurrence':
        note =
          'Occurrence: share of exposed identities with >= 1 metric event at or after first_exposure (0 or 1 per identity).';
        break;
      case 'mean':
        note =
          'Mean: per-identity average over ALL exposed identities, with non-converters counted as 0 (Flagsmith dialect.avg_if).';
        break;
      case 'count':
      case 'sum':
        note = `${m.aggregation.toUpperCase()}: totals over exposed identities; may be slightly inflated under at-least-once SDK/network retries.`;
        break;
    }
    return {
      metricName: m.name,
      eventName: m.eventName,
      aggregation: m.aggregation,
      direction: m.direction,
      note,
    };
  });
}
