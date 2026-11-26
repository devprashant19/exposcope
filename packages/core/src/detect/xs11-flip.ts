/**
 * @module @exposcope/core/detect/xs11-flip
 * What: Detector XS-11 (Variant flip): The same identity ID emits or renders >1 distinct variant value
 *       for the feature across reloads, routes, or SSR/client hydration in a run.
 * Why: Flagsmith's `exposures_cte` quarantines any identity with >1 distinct exposure value, silently excluding it.
 * Guards: Checks across all sessions sharing `identity.id` for the feature, excluding runs where rollout changed mid-run.
 * Flagsmith source: `api/experimentation/results_query.py` (`exposures_cte`: multi-variant quarantine).
 */

import { computeRates, type Detector } from './types.js';
import type { ExperimentContext, Finding, Session, Thresholds } from '../model.js';

export const xs11Flip: Detector = {
  code: 'XS-11',
  title: 'Variant flip (quarantined identity)',

  appliesTo(session: Session, exp: ExperimentContext): boolean {
    if (session.identity.feature !== exp.feature) return false;
    if (exp.rolloutUpdatedAt) {
      const updatedMs = Date.parse(exp.rolloutUpdatedAt);
      if (!Number.isNaN(updatedMs) && updatedMs > session.startedAt) return false;
    }
    return true;
  },

  evaluate(sessions: Session[], exp: ExperimentContext, _cfg: Thresholds): Finding | null {
    const applicable = sessions.filter((s) => this.appliesTo(s, exp));
    if (applicable.length === 0) return null;

    const byIdentity = new Map<string, { values: Set<string>; sessionIds: string[] }>();
    for (const s of applicable) {
      const entry = byIdentity.get(s.identity.id) ?? { values: new Set<string>(), sessionIds: [] };
      entry.sessionIds.push(s.sessionId);

      for (const ev of s.events) {
        if (ev.event === '$flag_exposure' && ev.feature_name === exp.feature && ev.value) {
          entry.values.add(ev.value);
        }
      }
      const vis = s.visibility.find((v) => v.feature === exp.feature);
      if (vis?.variant) entry.values.add(vis.variant);
      byIdentity.set(s.identity.id, entry);
    }

    const affected = new Set<string>();
    const flippedIdentities: { id: string; values: string[] }[] = [];
    for (const [id, info] of byIdentity.entries()) {
      if (info.values.size > 1) {
        flippedIdentities.push({ id, values: [...info.values] });
        for (const sid of info.sessionIds) affected.add(sid);
      }
    }

    if (affected.size === 0) return null;
    const { rate, ratesByVariant, ratesByProfile } = computeRates(applicable, affected);

    return {
      code: this.code,
      title: this.title,
      severity: 'high',
      feature: exp.feature,
      affectedSessions: [...affected],
      applicableSessions: applicable.length,
      rate,
      ratesByVariant,
      ratesByProfile,
      evidence: {
        sessions: [...affected],
        details: { flippedIdentities: flippedIdentities.slice(0, 6) },
      },
      explanation: `${flippedIdentities.length} identity/identities recorded multiple variants for \`${exp.feature}\` (e.g. ${flippedIdentities[0]?.id}: ${flippedIdentities[0]?.values.join(' vs ')}). Flagsmith quarantines multi-variant identities.`,
      fixHint: 'CM-5',
    };
  },
};
