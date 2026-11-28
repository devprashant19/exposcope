/**
 * @module @exposcope/core/detect/xs06-unattributable
 * What: Detector XS-06 (Unattributable exposure): `$flag_exposure` recorded with null/empty `value`
 *       (unkeyed multivariate variation) or a `value` not present in the experiment's variant keys.
 * Why: Unkeyed variations cannot be attributed in Flagsmith's results engine, invalidating the readout.
 * Guards: Checks exact variation keys discovered from Flagsmith API (`control` + multivariate option keys).
 * Flagsmith source: Flagsmith docs & `api/experimentation/results_query.py` (unkeyed variation keys).
 */

import { computeRates, type Detector } from './types.js';
import type { ExperimentContext, Finding, Session, Thresholds } from '../model.js';

export const xs06Unattributable: Detector = {
  code: 'XS-06',
  title: 'Unattributable exposure',

  appliesTo(session: Session, exp: ExperimentContext): boolean {
    if (session.identity.feature !== exp.feature) return false;
    return session.events.some(
      (e) => e.event === '$flag_exposure' && e.feature_name === exp.feature,
    );
  },

  evaluate(sessions: Session[], exp: ExperimentContext, _cfg: Thresholds): Finding | null {
    const applicable = sessions.filter((s) => this.appliesTo(s, exp));
    if (applicable.length === 0) return null;

    const validKeys = new Set(exp.variants.filter((v) => v && v.trim() !== ''));
    validKeys.add('control');

    const affected = new Set<string>();
    const eventIndices: number[] = [];
    const badValues = new Set<string>();

    for (const s of applicable) {
      s.events.forEach((ev, idx) => {
        if (ev.event !== '$flag_exposure' || ev.feature_name !== exp.feature) return;
        const val = ev.value;
        const empty = val === null || val === undefined || String(val).trim() === '';
        const unknown = !empty && !validKeys.has(String(val));
        if (empty || unknown) {
          affected.add(s.sessionId);
          eventIndices.push(idx);
          badValues.add(empty ? '<empty/null>' : String(val));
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
        details: { invalidValues: [...badValues], expectedKeys: [...validKeys] },
      },
      explanation: `Recorded \`$flag_exposure\` with unattributable variation key(s): ${[...badValues].join(', ')}. Every multivariate option must have a non-empty key matching the experiment.`,
      fixHint: 'CONFIG',
    };
  },
};
