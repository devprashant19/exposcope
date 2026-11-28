/**
 * @module @exposcope/core/detect/xs08-wrong-variant
 * What: Detector XS-08 (Wrong variant served): Rendered `data-variant` or recorded `$flag_exposure`
 *       `value` differs from the planned variant returned by Flagsmith CLI `evaluate --identity`.
 * Why: Catches stale local-evaluation documents, Edge Proxy drift, or miswired variant checks in app code.
 * Guards: Skips if `rolloutUpdatedAt` is newer than the session start (mid-run rollout split change).
 * Flagsmith source: `flagsmith-cli` (`evaluate --identity --json`) vs `flagsmith-engine` hashing.
 */

import { computeRates, type Detector } from './types.js';
import type { ExperimentContext, Finding, Session, Thresholds } from '../model.js';

export const xs08WrongVariant: Detector = {
  code: 'XS-08',
  title: 'Wrong variant served',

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

    const affected = new Set<string>();
    const mismatches: {
      sessionId: string;
      expected: string;
      rendered?: string;
      exposed?: string | null;
    }[] = [];

    for (const s of applicable) {
      const expected = s.identity.expected;
      const vis = s.visibility.find((v) => v.feature === exp.feature);
      const rendered = vis?.variant;
      const expEv = s.events.find(
        (e) => e.event === '$flag_exposure' && e.feature_name === exp.feature,
      );
      const exposed = expEv?.value ?? undefined;

      const renderMismatch = rendered !== undefined && rendered !== expected;
      const eventMismatch =
        exposed !== undefined && exposed !== null && exposed !== '' && exposed !== expected;

      if (renderMismatch || eventMismatch) {
        affected.add(s.sessionId);
        mismatches.push({
          sessionId: s.sessionId,
          expected,
          rendered,
          exposed,
        });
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
        details: { mismatches: mismatches.slice(0, 6) },
      },
      explanation: `${Math.round(rate * 100)}% of sessions rendered or recorded a variant different from Flagsmith CLI \`evaluate\` (e.g. expected \`${mismatches[0]?.expected}\`, got \`${mismatches[0]?.rendered ?? mismatches[0]?.exposed}\`).`,
      fixHint: 'INFRA',
    };
  },
};
