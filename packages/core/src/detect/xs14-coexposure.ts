/**
 * @module @exposcope/core/detect/xs14-coexposure
 * What: Detector XS-14 (Co-exposure on shared metric, v2 U5): Reports identities exposed to >=2
 *       running experiments whose metrics share the same `definition.event`.
 * Why: Flagsmith joins metric events by `identifier + environment` only, not by feature name, so one
 *      conversion is credited to both experiments.
 * Guards: Strictly informational (`severity: 'info'`, zero score penalty). No cross-experiment interaction stats.
 * Flagsmith source: `api/experimentation/results_query.py` (`_metric_join`).
 */

import type { ExperimentContext, Finding, Session } from '../model.js';

export function detectCoExposureSharedMetric(
  sessions: Session[],
  experiments: ExperimentContext[],
): Finding[] {
  if (experiments.length < 2) return [];

  // Group experiments by shared metric event name
  const eventToExps = new Map<string, ExperimentContext[]>();
  for (const exp of experiments) {
    for (const m of exp.metrics) {
      const list = eventToExps.get(m.eventName) ?? [];
      if (!list.some((x) => x.feature === exp.feature)) {
        list.push(exp);
      }
      eventToExps.set(m.eventName, list);
    }
  }

  // Track which features each identity exposed in
  const identityFeatures = new Map<string, Set<string>>();
  for (const s of sessions) {
    for (const ev of s.events) {
      if (ev.event === '$flag_exposure' && ev.feature_name && ev.identifier) {
        const set = identityFeatures.get(ev.identifier) ?? new Set<string>();
        set.add(ev.feature_name);
        identityFeatures.set(ev.identifier, set);
      }
    }
  }

  const findings: Finding[] = [];
  for (const [eventName, exps] of eventToExps.entries()) {
    if (exps.length < 2) continue;
    const sharedFeatures = exps.map((e) => e.feature);
    const overlappingIds: string[] = [];

    for (const [id, feats] of identityFeatures.entries()) {
      const hitCount = sharedFeatures.filter((f) => feats.has(f)).length;
      if (hitCount >= 2) overlappingIds.push(id);
    }

    if (overlappingIds.length > 0) {
      const totalUniqueIds = Math.max(1, identityFeatures.size);
      findings.push({
        code: 'XS-14',
        title: `Co-exposure on shared metric \`${eventName}\``,
        severity: 'info',
        feature: sharedFeatures.join(', '),
        affectedSessions: overlappingIds,
        applicableSessions: totalUniqueIds,
        rate: Math.round((overlappingIds.length / totalUniqueIds) * 1000) / 1000,
        evidence: {
          sessions: overlappingIds.slice(0, 10),
          details: {
            sharedEvent: eventName,
            experiments: sharedFeatures,
            overlappingIdentityCount: overlappingIds.length,
          },
        },
        explanation: `${overlappingIds.length} identities were exposed to multiple running experiments (${sharedFeatures.join(', ')}) that share metric event \`${eventName}\`. Flagsmith joins metric events by identity only, crediting each conversion to all exposed experiments. Consider sequencing or a combined readout.`,
        fixHint: null,
      });
    }
  }
  return findings;
}
