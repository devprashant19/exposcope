/**
 * @module @exposcope/core/detect/xs09-conversion-order
 * What: Detector XS-09 (Conversion before exposure): Metric event timestamp precedes the
 *       identity's first `$flag_exposure` for the experiment in the same session.
 * Why: Flagsmith only attributes conversions occurring at or after `first_exposure`.
 * Guards: Only evaluates events whose name matches an attached metric for this experiment.
 * Flagsmith source: `api/experimentation/results_query.py` (`_MetricSlot._condition`: `m.timestamp >= first_exposure`).
 */

import { computeRates, type Detector } from './types.js';
import type { ExperimentContext, Finding, Session, Thresholds } from '../model.js';

export const xs09ConversionOrder: Detector = {
  code: 'XS-09',
  title: 'Conversion before exposure',

  appliesTo(session: Session, exp: ExperimentContext): boolean {
    if (session.identity.feature !== exp.feature) return false;
    const metricNames = new Set(exp.metrics.map((m) => m.eventName));
    if (metricNames.size === 0) return false;
    return session.events.some((e) => metricNames.has(e.event));
  },

  evaluate(sessions: Session[], exp: ExperimentContext, _cfg: Thresholds): Finding | null {
    const applicable = sessions.filter((s) => this.appliesTo(s, exp));
    if (applicable.length === 0) return null;

    const metricNames = new Set(exp.metrics.map((m) => m.eventName));
    const affected = new Set<string>();
    const eventIndices: number[] = [];
    const pairs: {
      sessionId: string;
      metricEvent: string;
      metricTs: number;
      firstExposureTs: number | null;
    }[] = [];

    for (const s of applicable) {
      const exposures = s.events.filter(
        (e) => e.event === '$flag_exposure' && e.feature_name === exp.feature,
      );
      const firstExposureTs =
        exposures.length > 0 ? Math.min(...exposures.map((e) => e.timestamp)) : null;

      s.events.forEach((ev, idx) => {
        if (!metricNames.has(ev.event)) return;
        if (firstExposureTs !== null && ev.timestamp < firstExposureTs) {
          affected.add(s.sessionId);
          eventIndices.push(idx);
          pairs.push({
            sessionId: s.sessionId,
            metricEvent: ev.event,
            metricTs: ev.timestamp,
            firstExposureTs,
          });
        }
      });
    }

    if (affected.size === 0) return null;
    const { rate, ratesByVariant, ratesByProfile } = computeRates(applicable, affected);

    return {
      code: this.code,
      title: this.title,
      severity: 'medium',
      feature: exp.feature,
      affectedSessions: [...affected],
      applicableSessions: applicable.length,
      rate,
      ratesByVariant,
      ratesByProfile,
      evidence: {
        sessions: [...affected],
        events: eventIndices.slice(0, 10),
        details: { samples: pairs.slice(0, 5) },
      },
      explanation: `${Math.round(rate * 100)}% of converting sessions emitted \`${pairs[0]?.metricEvent}\` before \`$flag_exposure\`; Flagsmith drops conversions prior to first exposure.`,
      fixHint: 'CM-1',
    };
  },
};
