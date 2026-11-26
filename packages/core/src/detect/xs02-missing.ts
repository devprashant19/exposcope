/**
 * @module @exposcope/core/detect/xs02-missing
 * What: Detector XS-02 (Missing exposure): Variant element was visible >= visibleMs for an enrolled
 *       identity, yet zero `$flag_exposure` events were recorded (even after forced flush).
 * Why: Reading flags via `getValue()`/`hasFeature()` skips Flagsmith exposure logging and silently hides users.
 * Guards: Excludes identities not enrolled (`experiment.inExperiment === false`) or cached-only renders (covered by XS-03).
 * Flagsmith source: `flagsmith-core.ts` (`getExperimentFlag` conditions 1–5 vs `getValue`/`hasFeature`).
 */

import { computeRates, type Detector } from './types.js';
import type { ExperimentContext, Finding, Session, Thresholds } from '../model.js';

export const xs02Missing: Detector = {
  code: 'XS-02',
  title: 'Missing exposure',

  appliesTo(session: Session, exp: ExperimentContext): boolean {
    if (session.identity.feature !== exp.feature) return false;
    if (session.profile === 'blocker' || session.profile === 'consent-denied') return false;
    if (session.flagsSource === 'cache' || session.flagsSource === 'default') return false;
    const vis = session.visibility.find((v) => v.feature === exp.feature);
    if (!vis || vis.firstQualifyingVisMs === undefined) return false;

    // Must be enrolled in the running experiment per server flags fetch
    const lastServerFetch = [...session.flagsFetches]
      .reverse()
      .find((f) => f.source === 'server' && f.flags[exp.feature]);
    if (lastServerFetch) {
      const serverFlag = lastServerFetch.flags[exp.feature];
      if (!serverFlag?.enabled || !serverFlag.experiment?.inExperiment) {
        return false;
      }
    } else if (session.identity.enrolled === false) {
      return false;
    }

    return true;
  },

  evaluate(sessions: Session[], exp: ExperimentContext, cfg: Thresholds): Finding | null {
    const applicable = sessions.filter((s) => this.appliesTo(s, exp));
    if (applicable.length === 0) return null;

    const affected = new Set<string>();
    const consoleHits: number[] = [];
    const screenshots: string[] = [];

    for (const s of applicable) {
      const hasExposure = s.events.some(
        (e) => e.event === '$flag_exposure' && e.feature_name === exp.feature,
      );
      if (!hasExposure) {
        affected.add(s.sessionId);
        const idx = s.console.findIndex((c) => /no exposure|not enrolled|getValue/i.test(c.text));
        if (idx >= 0) consoleHits.push(idx);
        if (s.screenshots?.xrayOverlay) screenshots.push(s.screenshots.xrayOverlay);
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
        console: consoleHits.slice(0, 10),
        screenshots: screenshots.slice(0, 6),
      },
      explanation: `${Math.round(rate * 100)}% of enrolled sessions with visible \`${exp.feature}\` (>=${cfg.visibleMs}ms) emitted zero \`$flag_exposure\` events (even after forced flush).`,
      fixHint: 'CM-2',
    };
  },
};
