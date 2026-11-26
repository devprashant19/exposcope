/**
 * @module @exposcope/core/detect/xs12-event-name
 * What: Detector XS-12 (Event-name mismatch): Tracks custom `trackEvent` names whose case differs
 *       from attached Flagsmith metric `definition.event` (critical), or unattached custom events (info).
 * Why: Flagsmith joins `definition.event` case-sensitively; a single uppercase letter drops 100% of conversions.
 * Guards: Ignores internal `seen_<feature>` events (Exposcope Seen U1) unless malformed; separates unused-event info notices.
 * Flagsmith source: `api/experimentation/results_query.py` & `GET .../experiment-metrics/`.
 */

import { computeRates, type Detector } from './types.js';
import type { ExperimentContext, Finding, Session, Thresholds } from '../model.js';

export const xs12EventName: Detector = {
  code: 'XS-12',
  title: 'Event-name mismatch',

  appliesTo(session: Session, exp: ExperimentContext): boolean {
    if (session.identity.feature !== exp.feature) return false;
    return (
      session.events.some((e) => e.event !== '$flag_exposure') ||
      (session.staticHints?.hasUnusedTrackEvents?.length ?? 0) > 0
    );
  },

  evaluate(sessions: Session[], exp: ExperimentContext, _cfg: Thresholds): Finding | null {
    const res = evaluateXs12All(sessions, exp);
    return res[0] ?? null;
  },
};

export function evaluateXs12All(sessions: Session[], exp: ExperimentContext): Finding[] {
  const applicable = sessions.filter(
    (s) => s.identity.feature === exp.feature && s.events.some((e) => e.event !== '$flag_exposure'),
  );
  const exactMetricNames = new Set(exp.metrics.map((m) => m.eventName));
  const lowerToExact = new Map<string, string>();
  for (const m of exp.metrics) {
    lowerToExact.set(m.eventName.toLowerCase(), m.eventName);
  }

  const caseMismatchSessions = new Set<string>();
  const caseMismatches = new Map<string, string>();
  const unusedSessions = new Set<string>();
  const unusedNames = new Set<string>();
  const eventIndices: number[] = [];

  for (const s of applicable) {
    s.events.forEach((ev, idx) => {
      if (ev.event === '$flag_exposure') return;
      if (ev.event.startsWith('seen_')) return;
      if (exactMetricNames.has(ev.event)) return;

      const canonical = lowerToExact.get(ev.event.toLowerCase());
      if (canonical) {
        caseMismatchSessions.add(s.sessionId);
        caseMismatches.set(ev.event, canonical);
        eventIndices.push(idx);
      } else {
        unusedSessions.add(s.sessionId);
        unusedNames.add(ev.event);
      }
    });
  }

  const findings: Finding[] = [];
  if (caseMismatchSessions.size > 0) {
    const { rate, ratesByVariant, ratesByProfile } = computeRates(applicable, caseMismatchSessions);
    const firstPair = [...caseMismatches.entries()][0]!;
    findings.push({
      code: 'XS-12',
      title: 'Event-name mismatch (case sensitivity)',
      severity: 'critical',
      feature: exp.feature,
      affectedSessions: [...caseMismatchSessions],
      applicableSessions: applicable.length,
      rate,
      ratesByVariant,
      ratesByProfile,
      evidence: {
        sessions: [...caseMismatchSessions],
        events: eventIndices.slice(0, 10),
        details: {
          mismatches: Object.fromEntries(caseMismatches),
          expectedMetrics: [...exactMetricNames],
        },
      },
      explanation: `Event \`${firstPair[0]}\` does not exactly match Flagsmith metric \`${firstPair[1]}\` (case-sensitive join drops conversions).`,
      fixHint: 'CM-7',
    });
  }

  if (unusedSessions.size > 0 && exactMetricNames.size > 0) {
    const { rate, ratesByVariant, ratesByProfile } = computeRates(applicable, unusedSessions);
    findings.push({
      code: 'XS-12',
      title: 'Unattached custom events emitted',
      severity: 'info',
      feature: exp.feature,
      affectedSessions: [...unusedSessions],
      applicableSessions: applicable.length,
      rate,
      ratesByVariant,
      ratesByProfile,
      evidence: {
        sessions: [...unusedSessions],
        details: { unusedEvents: [...unusedNames] },
      },
      explanation: `Events ${[...unusedNames].map((n) => `\`${n}\``).join(', ')} are tracked in the app but not attached as metrics to \`${exp.experimentName}\`.`,
      fixHint: null,
    });
  }

  return findings;
}
