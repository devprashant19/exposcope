/**
 * @module @exposcope/core/detect/xs05-identity
 * What: Detector XS-05 (Identity mismatch): Metric events use a different `identifier` than the
 *       `$flag_exposure` event in the same session, or identity changes mid-session after an exposure.
 * Why: Flagsmith joins conversions to exposures solely by `identifier + environment`. A mismatch breaks the join.
 * Guards: Only checks metric events matching the experiment's attached metric event names (case-insensitive for resilience).
 * Flagsmith source: `api/experimentation/results_query.py` (`_metric_join`).
 */

import { computeRates, type Detector } from './types.js';
import type { ExperimentContext, Finding, Session, Thresholds } from '../model.js';

export const xs05Identity: Detector = {
  code: 'XS-05',
  title: 'Identity mismatch',

  appliesTo(session: Session, exp: ExperimentContext): boolean {
    if (session.identity.feature !== exp.feature) return false;
    return session.events.some(
      (e) => e.event === '$flag_exposure' && e.feature_name === exp.feature,
    );
  },

  evaluate(sessions: Session[], exp: ExperimentContext, _cfg: Thresholds): Finding | null {
    const applicable = sessions.filter((s) => this.appliesTo(s, exp));
    if (applicable.length === 0) return null;

    const metricNamesLower = new Set(exp.metrics.map((m) => m.eventName.toLowerCase()));
    const affected = new Set<string>();
    const eventIndices: number[] = [];
    const mismatches: {
      sessionId: string;
      exposureId: string | null;
      otherId: string | null;
      event: string;
    }[] = [];

    for (const s of applicable) {
      const expEvents = s.events.filter(
        (e) => e.event === '$flag_exposure' && e.feature_name === exp.feature,
      );
      const exposureIds = new Set(expEvents.map((e) => e.identifier).filter(Boolean));
      const primaryExposureId = expEvents[0]?.identifier ?? null;

      // Check 1: multiple distinct identifiers across exposures in the same session (mid-session login switch)
      if (exposureIds.size > 1) {
        affected.add(s.sessionId);
        mismatches.push({
          sessionId: s.sessionId,
          exposureId: primaryExposureId,
          otherId: [...exposureIds].find((id) => id !== primaryExposureId) ?? null,
          event: '$flag_exposure',
        });
      }

      // Check 2: metric events with a different identifier
      s.events.forEach((ev, idx) => {
        if (ev.event === '$flag_exposure') return;
        const isExperimentMetric =
          metricNamesLower.size === 0 || metricNamesLower.has(ev.event.toLowerCase());
        if (!isExperimentMetric) return;
        if (ev.identifier && primaryExposureId && ev.identifier !== primaryExposureId) {
          affected.add(s.sessionId);
          eventIndices.push(idx);
          mismatches.push({
            sessionId: s.sessionId,
            exposureId: primaryExposureId,
            otherId: ev.identifier,
            event: ev.event,
          });
        }
      });
    }

    if (affected.size === 0) return null;
    const { rate, ratesByVariant, ratesByProfile } = computeRates(applicable, affected);

    return {
      code: this.code,
      title: this.title,
      severity: 'critical',
      feature: exp.feature,
      affectedSessions: [...affected],
      applicableSessions: applicable.length,
      rate,
      ratesByVariant,
      ratesByProfile,
      evidence: {
        sessions: [...affected],
        events: eventIndices.slice(0, 10),
        details: { mismatches: mismatches.slice(0, 5) },
      },
      explanation: `Metric events used a different identifier than \`$flag_exposure\` in ${Math.round(rate * 100)}% of exposed sessions (e.g. \`${mismatches[0]?.exposureId}\` vs \`${mismatches[0]?.otherId}\`). Flagsmith joins conversions on identifier only.`,
      fixHint: 'CM-5',
    };
  },
};
