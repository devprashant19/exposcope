/**
 * @module @exposcope/core/detect
 * What: Runs all XS-01..XS-14 detectors, computes dilution, bounce loss, SRM preview,
 *       Exposure Integrity Score, and cross-checks against Flagsmith API results.
 * Why: Central entry point for `exposcope diagnose` and `exposcope run`.
 * Flagsmith source: `api/experimentation/` (`results_query.py`, `stats.py`, `views.py`).
 */

import {
  computeDilutionByVariant,
  estimateBounceLoss,
  estimateCorrectedEffect,
  buildMetricSemanticsNotes,
} from '../estimate/bias.js';
import { computeExposureScore } from '../estimate/score.js';
import { srmPValue } from '../estimate/stats.js';
import { rateGap } from '../estimate/parity.js';
import { computeExposureQuality } from '../estimate/quality.js';
import type {
  AuditRunOutput,
  CrossCheckSummary,
  ExperimentAudit,
  ExperimentContext,
  Finding,
  SeenMetricComparison,
  Session,
  Thresholds,
} from '../model.js';
import type { Detector } from './types.js';
import { xs01Diluted } from './xs01-diluted.js';
import { xs02Missing } from './xs02-missing.js';
import { xs03Cache } from './xs03-cache.js';
import { xs04Flicker } from './xs04-flicker.js';
import { xs05Identity } from './xs05-identity.js';
import { xs06Unattributable } from './xs06-unattributable.js';
import { xs07LostExit } from './xs07-lost-exit.js';
import { xs08WrongVariant } from './xs08-wrong-variant.js';
import { xs09ConversionOrder } from './xs09-conversion-order.js';
import { xs10Blocked } from './xs10-blocked.js';
import { xs11Flip } from './xs11-flip.js';
import { evaluateXs12All } from './xs12-event-name.js';
import { xs13SsrMissing } from './xs13-ssr-missing.js';
import { detectCoExposureSharedMetric } from './xs14-coexposure.js';

export const CORE_DETECTORS: Detector[] = [
  xs01Diluted,
  xs02Missing,
  xs03Cache,
  xs04Flicker,
  xs05Identity,
  xs06Unattributable,
  xs07LostExit,
  xs08WrongVariant,
  xs09ConversionOrder,
  xs10Blocked,
  xs11Flip,
  xs13SsrMissing,
];

export interface FlagsmithMetricsSnapshot {
  measuredLift?: number;
  ciLow?: number;
  ciHigh?: number;
  chanceToWin?: number;
  metricName?: string;
  flagsmithSrmPValue?: number | null;
  exposureCountsByVariant?: Record<string, number> | null;
  asOf?: string | null;
  warehouseRowsByVariant?: Record<string, number>;
  warehouseDetails?: { identifier: string; value: string | null; count: number }[];
  warehouseSource?: 'postgres' | 'api-only';
  warehouseNote?: string;
  seenRatesByVariant?: Record<string, number>;
  seenMetricName?: string;
  seenEventName?: string;
}

export function diagnoseExperiment(params: {
  runId: string;
  exp: ExperimentContext;
  sessions: Session[];
  thresholds: Thresholds;
  flagsmithSnapshot?: FlagsmithMetricsSnapshot;
}): ExperimentAudit {
  const { runId, exp, sessions, thresholds, flagsmithSnapshot } = params;
  const expSessions = sessions.filter((s) => s.identity.feature === exp.feature);

  const findings: Finding[] = [];
  for (const detector of CORE_DETECTORS) {
    const f = detector.evaluate(expSessions, exp, thresholds);
    if (f) findings.push(f);
  }
  findings.push(...evaluateXs12All(expSessions, exp));

  const { score, breakdown } = computeExposureScore(findings);
  const dilution = computeDilutionByVariant(expSessions, exp.feature, thresholds.profileWeights);

  // Use primary treatment variant (first non-control variant) for corrected-effect summary
  const treatmentVariant =
    exp.variants.find((v) => v !== 'control' && (dilution[v] ?? 0) > 0) ??
    Object.keys(dilution).find((k) => k !== 'control');
  const treatmentDilution = treatmentVariant ? (dilution[treatmentVariant] ?? 0) : 0;

  const correctedEffect =
    flagsmithSnapshot?.measuredLift !== undefined && treatmentDilution > 0
      ? estimateCorrectedEffect({
          metricName: flagsmithSnapshot.metricName ?? exp.metrics[0]?.name ?? 'primary_metric',
          measuredLift: flagsmithSnapshot.measuredLift,
          ciLow: flagsmithSnapshot.ciLow,
          ciHigh: flagsmithSnapshot.ciHigh,
          chanceToWin: flagsmithSnapshot.chanceToWin,
          dilutionRate: treatmentDilution,
          sessions: expSessions,
          feature: exp.feature,
          variant: treatmentVariant,
          profileWeights: thresholds.profileWeights,
        })
      : undefined;

  const bounceLoss = estimateBounceLoss(expSessions, exp.feature);

  // Crawl-sent count by variant
  const crawlSentByVariant: Record<string, number> = {};
  for (const s of expSessions) {
    for (const ev of s.events) {
      if (ev.event === '$flag_exposure' && ev.feature_name === exp.feature && ev.delivered) {
        const key = ev.value || '<unkeyed>';
        crawlSentByVariant[key] = (crawlSentByVariant[key] ?? 0) + 1;
      }
    }
  }

  const crossCheck: CrossCheckSummary = {
    crawlSentByVariant,
    flagsmithCountedByVariant: flagsmithSnapshot?.exposureCountsByVariant ?? null,
    flagsmithAsOf: flagsmithSnapshot?.asOf ?? null,
    warehouseRowsByVariant: flagsmithSnapshot?.warehouseRowsByVariant,
    warehouseDetails: flagsmithSnapshot?.warehouseDetails,
    warehouseSource: flagsmithSnapshot?.warehouseSource,
    warehouseNote: flagsmithSnapshot?.warehouseNote,
    pendingNote:
      flagsmithSnapshot?.exposureCountsByVariant == null
        ? 'Flagsmith exposures refresh pending or throttled (5-minute refresh interval).'
        : undefined,
  };

  // SRM preview over Flagsmith exposures if available, else crawl-sent distribution
  const srmSourceCounts = flagsmithSnapshot?.exposureCountsByVariant ?? crawlSentByVariant;
  const variantKeys = exp.variants.length >= 2 ? exp.variants : Object.keys(exp.expectedWeights);
  const totalWeight = variantKeys.reduce((acc, k) => acc + (exp.expectedWeights[k] ?? 0), 0);
  const observedCounts = variantKeys.map((k) => srmSourceCounts[k] ?? 0);
  const expectedShares = variantKeys.map((k) =>
    totalWeight > 0
      ? (exp.expectedWeights[k] ?? 0) / totalWeight
      : 1 / Math.max(1, variantKeys.length),
  );
  const srmObservedMap: Record<string, number> = {};
  const srmExpectedMap: Record<string, number> = {};
  variantKeys.forEach((k, idx) => {
    srmObservedMap[k] = observedCounts[idx] ?? 0;
    srmExpectedMap[k] = Math.round((expectedShares[idx] ?? 0) * 1000) / 1000;
  });

  const srm = {
    observed: srmObservedMap,
    expectedShares: srmExpectedMap,
    pValue: srmPValue(observedCounts, expectedShares),
    flagsmithSrmPValue: flagsmithSnapshot?.flagsmithSrmPValue ?? null,
    warning:
      "Flagsmith's SRM check may return null when expected shares fall back to environment defaults (known open PR #8798).",
  };

  let seenComparison: SeenMetricComparison | undefined;
  if (flagsmithSnapshot?.seenRatesByVariant) {
    const predictedSeen: Record<string, number> = {};
    for (const [variant, d] of Object.entries(dilution)) {
      predictedSeen[variant] = Math.round((1 - d) * 1000) / 1000;
    }
    const vals = Object.values(flagsmithSnapshot.seenRatesByVariant);
    const gap = vals.length >= 2 ? rateGap(vals) : undefined;
    seenComparison = {
      metricName: flagsmithSnapshot.seenMetricName ?? `Seen: ${exp.feature}`,
      eventName: flagsmithSnapshot.seenEventName ?? `seen_${exp.feature}`,
      perVariantSeenRate: flagsmithSnapshot.seenRatesByVariant,
      crawlPredictedSeenRate: predictedSeen,
      differentialDilutionGap: gap,
    };
  }

  let sdkVersion: string | undefined;
  for (const s of expSessions) {
    for (const ev of s.events) {
      if (typeof ev.metadata?.sdk_version === 'string') {
        sdkVersion = ev.metadata.sdk_version;
        break;
      }
    }
    if (sdkVersion) break;
  }

  const exposureQuality = computeExposureQuality(expSessions, exp.feature);

  return {
    schemaVersion: '1.0.0',
    runId,
    timestamp: new Date().toISOString(),
    experimentId: exp.experimentId,
    experimentName: exp.experimentName,
    feature: exp.feature,
    sdkVersion,
    score,
    scoreBreakdown: breakdown,
    findings,
    exposureQuality,
    dilution,
    correctedEffect,
    bounceLoss,
    srm,
    crossCheck,
    metricSemantics: buildMetricSemanticsNotes(exp),
    seenComparison,
    thresholdsUsed: thresholds,
  };
}

export function diagnoseRun(params: {
  runId: string;
  flagsmithApiUrl: string;
  appBaseUrl: string;
  experiments: ExperimentContext[];
  sessions: Session[];
  thresholds: Thresholds;
  snapshotsByFeature?: Record<string, FlagsmithMetricsSnapshot>;
  cliCallsCount?: number;
}): AuditRunOutput {
  // Only score experiments this run actually crawled. An experiment with zero sessions would otherwise get a perfect
  // 100 ("claims hold") from having no findings, e.g. when a saved single-feature run is re-diagnosed with a config
  // that lists more experiments. (A run with no sessions at all keeps every experiment, as before.)
  const crawled = params.experiments.filter((exp) =>
    params.sessions.some((s) => s.identity.feature === exp.feature),
  );
  const experiments = params.sessions.length > 0 ? crawled : params.experiments;
  const audits = experiments.map((exp) =>
    diagnoseExperiment({
      runId: params.runId,
      exp,
      sessions: params.sessions,
      thresholds: params.thresholds,
      flagsmithSnapshot: params.snapshotsByFeature?.[exp.feature],
    }),
  );

  const coExposureFindings = detectCoExposureSharedMetric(params.sessions, experiments);
  const overallScore =
    audits.length > 0
      ? Math.round(audits.reduce((sum, a) => sum + a.score, 0) / audits.length)
      : 100;

  return {
    schemaVersion: '1.0.0',
    runId: params.runId,
    generatedAt: new Date().toISOString(),
    flagsmithApiUrl: params.flagsmithApiUrl,
    appBaseUrl: params.appBaseUrl,
    experiments: audits,
    overallScore,
    coExposureFindings,
    cliCallsCount: params.cliCallsCount ?? 0,
  };
}

export * from './types.js';
export {
  xs01Diluted,
  xs02Missing,
  xs03Cache,
  xs04Flicker,
  xs05Identity,
  xs06Unattributable,
  xs07LostExit,
  xs08WrongVariant,
  xs09ConversionOrder,
  xs10Blocked,
  xs11Flip,
  evaluateXs12All,
  xs13SsrMissing,
  detectCoExposureSharedMetric,
};
