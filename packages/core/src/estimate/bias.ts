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

/**
 * Corrects measured absolute/relative lift for treatment dilution `d_t`:
 * `Δ_corrected = Δ_measured / (1 - d_t)` (`F-23`). Never claims statistical significance.
 */
export function estimateCorrectedEffect(params: {
  metricName: string;
  measuredLift: number;
  ciLow?: number;
  ciHigh?: number;
  chanceToWin?: number;
  dilutionRate: number;
}): CorrectedEffectEstimate | undefined {
  if (params.dilutionRate <= 0 || params.dilutionRate >= 0.99) {
    return undefined;
  }
  const correctedLift = params.measuredLift / (1 - params.dilutionRate);
  return {
    metricName: params.metricName,
    measuredLift: params.measuredLift,
    ciLow: params.ciLow,
    ciHigh: params.ciHigh,
    chanceToWin: params.chanceToWin,
    dilutionRate: params.dilutionRate,
    correctedLift,
    assumptions: [
      'Unexposed-but-counted users (who never saw the variant) behave identically to control.',
      'Dilution rate is estimated using the configured realistic scroll mix (default 40% no-scroll, 40% half, 20% full).',
      'Linear scaling Δ_corrected = Δ_measured / (1 - d) applies to occurrence/proportion metrics.',
    ],
    disclaimer:
      'Approximation only — corrected lift is NOT tested for statistical significance. Fix the exposure code and run a clean v2 experiment.',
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
