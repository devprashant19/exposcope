/**
 * @module @exposcope/core/detect/xs04-flicker
 * What: Detector XS-04 (Variant flicker): `data-variant` history or screencast frames show control/default
 *       painting before switching to a treatment variant within one page load (`duration >= flickerMs`).
 * Why: Users visually see two experiences in one load, muddying experiment treatment attribution.
 * Guards: Ignores variant transitions occurring after a recorded user action (clicks/form submissions).
 * Flagsmith source: Flagsmith community / Product Hunt feedback & `useExperiment` initial render behavior.
 */

import { computeRates, type Detector } from './types.js';
import type { ExperimentContext, Finding, Session, Thresholds } from '../model.js';

export const xs04Flicker: Detector = {
  code: 'XS-04',
  title: 'Variant flicker',

  appliesTo(session: Session, exp: ExperimentContext): boolean {
    if (session.identity.feature !== exp.feature) return false;
    const vis = session.visibility.find((v) => v.feature === exp.feature);
    return Boolean(vis && (vis.variantHistory?.length ?? 0) >= 2);
  },

  evaluate(sessions: Session[], exp: ExperimentContext, cfg: Thresholds): Finding | null {
    const applicable = sessions.filter((s) => s.identity.feature === exp.feature);
    if (applicable.length === 0) return null;

    const affected = new Set<string>();
    const frames: string[] = [];
    const durations: number[] = [];

    for (const s of applicable) {
      const vis = s.visibility.find((v) => v.feature === exp.feature);
      const history = vis?.variantHistory ?? [];
      if (history.length < 2) continue;

      const firstActionT =
        s.userActions && s.userActions.length > 0
          ? Math.min(...s.userActions.map((a) => a.t))
          : Infinity;
      const preAction = history.filter((h) => h.t < firstActionT);
      if (preAction.length < 2) continue;

      const distinct = new Set(preAction.map((h) => h.variant ?? ''));
      if (distinct.size < 2) continue;

      const firstT = preAction[0]!.t;
      const lastT = preAction[preAction.length - 1]!.t;
      const durationMs = Math.max(0, lastT - firstT);
      if (durationMs >= cfg.flickerMs) {
        affected.add(s.sessionId);
        durations.push(durationMs);
        for (const f of s.frames.slice(0, 4)) {
          frames.push(f.path);
        }
      }
    }

    if (affected.size === 0) return null;
    const { rate, ratesByVariant, ratesByProfile } = computeRates(applicable, affected);
    const maxDurationMs = durations.length > 0 ? Math.max(...durations) : 0;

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
        frames: frames.slice(0, 8),
        details: { maxDurationMs, durationsMs: durations.slice(0, 10) },
      },
      explanation: `${Math.round(rate * 100)}% of sessions showed \`${exp.feature}\` flickering between variants before settling (up to ${maxDurationMs}ms).`,
      fixHint: 'CM-4',
    };
  },
};
