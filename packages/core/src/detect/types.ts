/**
 * @module @exposcope/core/detect/types
 * What: Common interface every exposure finding detector (`XS-01`..`XS-14`) implements.
 * Why: Enforces uniform guards, evidence pointers, and explainability across all detectors (Rule R8).
 * Flagsmith source: Maps `Session` timelines to Flagsmith SDK & warehouse rules (`03-flagsmith-integration-reference.md`).
 */

import type { ExperimentContext, Finding, FindingCode, Session, Thresholds } from '../model.js';

export interface Detector {
  readonly code: FindingCode;
  readonly title: string;
  appliesTo(session: Session, exp: ExperimentContext): boolean;
  evaluate(sessions: Session[], exp: ExperimentContext, cfg: Thresholds): Finding | null;
}

/**
 * Helper to compute per-variant and per-profile affected rates for a set of applicable sessions.
 */
export function computeRates(
  applicable: Session[],
  affectedIds: Set<string>,
): {
  rate: number;
  ratesByVariant: Record<string, number>;
  ratesByProfile: Record<string, number>;
} {
  if (applicable.length === 0) {
    return { rate: 0, ratesByVariant: {}, ratesByProfile: {} };
  }
  const byVariant = new Map<string, { total: number; hit: number }>();
  const byProfile = new Map<string, { total: number; hit: number }>();

  for (const s of applicable) {
    const hit = affectedIds.has(s.sessionId) ? 1 : 0;
    const v = s.identity.expected || 'unknown';
    const p = s.profile;

    const vStat = byVariant.get(v) ?? { total: 0, hit: 0 };
    vStat.total += 1;
    vStat.hit += hit;
    byVariant.set(v, vStat);

    const pStat = byProfile.get(p) ?? { total: 0, hit: 0 };
    pStat.total += 1;
    pStat.hit += hit;
    byProfile.set(p, pStat);
  }

  const ratesByVariant: Record<string, number> = {};
  for (const [k, v] of byVariant.entries()) {
    ratesByVariant[k] = Math.round((v.hit / v.total) * 1000) / 1000;
  }
  const ratesByProfile: Record<string, number> = {};
  for (const [k, v] of byProfile.entries()) {
    ratesByProfile[k] = Math.round((v.hit / v.total) * 1000) / 1000;
  }

  return {
    rate: Math.round((affectedIds.size / applicable.length) * 1000) / 1000,
    ratesByVariant,
    ratesByProfile,
  };
}
