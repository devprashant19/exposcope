/**
 * @module @exposcope/core/detect/xs01-diluted
 * What: Detector XS-01 (Diluted exposure): `$flag_exposure` fired, yet the variant element
 *       never stayed >= visibleRatio in the viewport for >= visibleMs before session end.
 * Why: Exposures fired off-screen pull measured lift toward zero and cause false negatives.
 * Guards: Excludes `full` scroll profile (control) and requires the variant element to exist in the DOM
 *         in at least one session for that variant so missing-render bugs aren't double-counted.
 * Flagsmith source: Flagsmith docs (*Run an Experiment*) & `event-processor.ts` (`$flag_exposure`).
 */

import { computeRates, type Detector } from './types.js';
import type { ExperimentContext, Finding, Session, Thresholds } from '../model.js';

export const xs01Diluted: Detector = {
  code: 'XS-01',
  title: 'Diluted exposure',

  appliesTo(session: Session, exp: ExperimentContext): boolean {
    if (session.identity.feature !== exp.feature) return false;
    if (session.profile === 'full' || session.profile === 'bounce-3s') return false;
    const exposed = session.events.some(
      (e) => e.event === '$flag_exposure' && e.feature_name === exp.feature && e.delivered,
    );
    return exposed;
  },

  evaluate(sessions: Session[], exp: ExperimentContext, _cfg: Thresholds): Finding | null {
    // Guard: ensure the variant actually renders in DOM for at least one session per variant
    const domExistsByVariant = new Set<string>();
    for (const s of sessions) {
      if (s.identity.feature !== exp.feature) continue;
      const v = s.visibility.find((vis) => vis.feature === exp.feature);
      if (v?.existsInDom) {
        domExistsByVariant.add(s.identity.expected);
      }
    }

    const applicable = sessions.filter(
      (s) =>
        this.appliesTo(s, exp) &&
        (domExistsByVariant.has(s.identity.expected) || s.identity.expected === 'control'),
    );
    if (applicable.length === 0) return null;

    const affected = new Set<string>();
    const eventIdx: number[] = [];
    const screenshots: string[] = [];

    for (const s of applicable) {
      const vis = s.visibility.find((v) => v.feature === exp.feature);
      const neverSaw = !vis || vis.firstQualifyingVisMs === undefined;
      if (neverSaw) {
        // Control variant with no visible banner element shouldn't trigger dilution if control renders nothing
        const exposedEventIdx = s.events.findIndex(
          (e) => e.event === '$flag_exposure' && e.feature_name === exp.feature && e.delivered,
        );
        const ev = exposedEventIdx >= 0 ? s.events[exposedEventIdx] : undefined;
        // If control explicitly exists in DOM (e.g. control button) or treatment element exists in DOM, flag dilution.
        const elementExpectedForVariant = domExistsByVariant.has(s.identity.expected);
        if (!elementExpectedForVariant && s.identity.expected === 'control') continue;

        affected.add(s.sessionId);
        if (exposedEventIdx >= 0) eventIdx.push(exposedEventIdx);
        if (s.screenshots?.atExposure) screenshots.push(s.screenshots.atExposure);
        void ev;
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
        events: eventIdx.slice(0, 10),
        screenshots: screenshots.slice(0, 6),
      },
      explanation: `${Math.round(rate * 100)}% of exposed sessions recorded \`$flag_exposure\` without the \`${exp.feature}\` element reaching >=${Math.round(_cfg.visibleRatio * 100)}% viewport visibility for >=${_cfg.visibleMs}ms.`,
      fixHint: 'CM-1',
    };
  },
};
