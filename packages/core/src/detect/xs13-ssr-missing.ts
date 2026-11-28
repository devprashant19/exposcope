/**
 * @module @exposcope/core/detect/xs13-ssr-missing
 * What: Detector XS-13 (Server-counted, never delivered): Server SDK recorded `$flag_exposure`,
 *       yet the browser DOM never received or rendered the matching variant (Phase 8 F-61/F-70).
 * Why: Server-side evaluations before redirects, error boundaries, or hydration overwrites inflate denominator.
 * Guards: Applies only when server-mode events (`phase === 'server'`) are captured for the session.
 * Flagsmith source: Python/Node server SDK `get_experiment_flag` (`03-flagsmith-integration-reference.md` §2).
 */

import { computeRates, type Detector } from './types.js';
import type { ExperimentContext, Finding, Session, Thresholds } from '../model.js';

export const xs13SsrMissing: Detector = {
  code: 'XS-13',
  title: 'Server-counted, never delivered',

  appliesTo(session: Session, exp: ExperimentContext): boolean {
    if (session.identity.feature !== exp.feature) return false;
    return session.events.some(
      (e) => e.event === '$flag_exposure' && e.feature_name === exp.feature && e.phase === 'server',
    );
  },

  evaluate(sessions: Session[], exp: ExperimentContext, _cfg: Thresholds): Finding | null {
    const applicable = sessions.filter((s) => this.appliesTo(s, exp));
    if (applicable.length === 0) return null;

    const affected = new Set<string>();
    const details: {
      sessionId: string;
      serverVariant: string | null;
      browserVariant: string | null;
      existsInDom: boolean;
    }[] = [];

    for (const s of applicable) {
      const serverExp = s.events.find(
        (e) =>
          e.event === '$flag_exposure' && e.feature_name === exp.feature && e.phase === 'server',
      );
      const vis = s.visibility.find((v) => v.feature === exp.feature);
      const notDelivered =
        !vis ||
        !vis.existsInDom ||
        vis.firstQualifyingVisMs === undefined ||
        (serverExp?.value && vis.variant && vis.variant !== serverExp.value);
      if (notDelivered) {
        affected.add(s.sessionId);
        details.push({
          sessionId: s.sessionId,
          serverVariant: serverExp?.value ?? null,
          browserVariant: vis?.variant ?? null,
          existsInDom: Boolean(vis?.existsInDom),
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
        details: { samples: details.slice(0, 6) },
      },
      explanation: `${Math.round(rate * 100)}% of SSR sessions emitted a server-side \`$flag_exposure\` whose variant HTML was never delivered or visible in the browser.`,
      fixHint: null,
    };
  },
};
