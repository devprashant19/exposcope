/**
 * @module @exposcope/core/detect/xs07-lost-exit
 * What: Detector XS-07 (Lost on exit): Under `bounce-3s` (no forced flush), `$flag_exposure` is either
 *       buffered and never POSTed before unload, or only appears when a forced flush runs in other sessions.
 * Why: JS SDK buffers events for `DEFAULT_FLUSH_INTERVAL = 10000` ms; bouncing visitors vanish before flushing,
 *      biasing the experiment toward engaged users.
 * Guards: Requires either `bounce-3s` evidence OR non-bounce sessions where exposures only fired during the explicit phase-2 flush.
 * Flagsmith source: `flagsmith-js-client/event-processor.ts` (`DEFAULT_FLUSH_INTERVAL = 10000`).
 */

import { computeRates, type Detector } from './types.js';
import type { ExperimentContext, Finding, Session, Thresholds } from '../model.js';

export const xs07LostExit: Detector = {
  code: 'XS-07',
  title: 'Lost on exit',

  appliesTo(session: Session, exp: ExperimentContext): boolean {
    if (session.identity.feature !== exp.feature) return false;
    if (session.profile === 'bounce-3s') {
      // Only applicable if the element was rendered or another profile for the same variant exposed it
      return true;
    }
    return session.events.some((e) => e.event === '$flag_exposure' && e.feature_name === exp.feature);
  },

  evaluate(sessions: Session[], exp: ExperimentContext, _cfg: Thresholds): Finding | null {
    const featureSessions = sessions.filter((s) => s.identity.feature === exp.feature);
    const bounceSessions = featureSessions.filter((s) => s.profile === 'bounce-3s');
    const flushOnlySessions = featureSessions.filter((s) => {
      if (s.profile === 'bounce-3s') return false;
      const exps = s.events.filter((e) => e.event === '$flag_exposure' && e.feature_name === exp.feature);
      return exps.length > 0 && exps.every((e) => e.phase === 'flush');
    });

    // Check which variants actually emit exposures under non-bounce profiles (so we don't flag control if control never exposes)
    const variantsThatExposeNormally = new Set<string>();
    for (const s of featureSessions) {
      if (s.profile === 'bounce-3s') continue;
      if (s.events.some((e) => e.event === '$flag_exposure' && e.feature_name === exp.feature)) {
        variantsThatExposeNormally.add(s.identity.expected);
      }
    }

    const applicableBounce = bounceSessions.filter(
      (s) =>
        variantsThatExposeNormally.size === 0 ||
        variantsThatExposeNormally.has(s.identity.expected) ||
        s.visibility.some((v) => v.feature === exp.feature && v.existsInDom),
    );

    const affected = new Set<string>();
    for (const s of applicableBounce) {
      const naturalDelivered = s.events.some(
        (e) => e.event === '$flag_exposure' && e.feature_name === exp.feature && e.phase === 'natural' && e.delivered,
      );
      if (!naturalDelivered) {
        // Also ensure this session actually rendered/saw or triggered the feature (unless staticHint says no exit handler)
        const sawDom = s.visibility.some((v) => v.feature === exp.feature && v.existsInDom);
        if (sawDom || variantsThatExposeNormally.has(s.identity.expected)) {
          affected.add(s.sessionId);
        }
      }
    }

    // If there were no bounce sessions, fall back to flush-only sessions (caught by two-phase termination)
    const applicable = applicableBounce.length > 0 ? applicableBounce : featureSessions.filter((s) => this.appliesTo(s, exp));
    if (applicableBounce.length === 0) {
      for (const s of flushOnlySessions) {
        affected.add(s.sessionId);
      }
    }

    if (affected.size === 0 || applicable.length === 0) return null;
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
        details: {
          bounceLostCount: applicableBounce.length > 0 ? affected.size : 0,
          flushOnlyCount: flushOnlySessions.length,
          hasExitFlushHandler: featureSessions.some((s) => s.staticHints?.hasExitFlushHandler === true),
        },
      },
      explanation: `${Math.round(rate * 100)}% of short exit sessions lost their \`$flag_exposure\` before the SDK's 10s flush timer fired (no \`pagehide\`/\`visibilitychange\` \`flushEvents()\` wiring).`,
      fixHint: 'CM-6',
    };
  },
};
