/**
 * @module @exposcope/core/detect/xs03-cache
 * What: Detector XS-03 (Cache/default-sourced render): Variant painted before server flags arrived
 *       or while `flagsSource` was `cache`/`default`, causing Flagsmith SDK to silently skip `$flag_exposure`.
 * Why: Users see the variant immediately from `FLAGSMITH_DB_*` cache, yet no exposure is recorded unless re-evaluated after server fetch.
 * Guards: Requires timing evidence (paint before first server flags fetch or cached source) AND either no exposure or >1000ms lag after paint.
 * Flagsmith source: `flagsmith-core.ts` (`getExperimentFlag` step 5: `this.loadingState.source === FlagSource.SERVER`).
 */

import { computeRates, type Detector } from './types.js';
import type { ExperimentContext, Finding, Session, Thresholds } from '../model.js';

export const xs03Cache: Detector = {
  code: 'XS-03',
  title: 'Cache/default-sourced render',

  appliesTo(session: Session, exp: ExperimentContext): boolean {
    if (session.identity.feature !== exp.feature) return false;
    const vis = session.visibility.find((v) => v.feature === exp.feature);
    return Boolean(
      vis?.existsInDom &&
        vis.firstPaint !== undefined &&
        (vis.inViewMs > 0 || vis.firstQualifyingVisMs !== undefined),
    );
  },

  evaluate(sessions: Session[], exp: ExperimentContext, _cfg: Thresholds): Finding | null {
    const applicable = sessions.filter((s) => this.appliesTo(s, exp));
    if (applicable.length === 0) return null;

    const affected = new Set<string>();
    const details: Record<string, unknown>[] = [];

    for (const s of applicable) {
      const vis = s.visibility.find((v) => v.feature === exp.feature);
      if (!vis || vis.firstPaint === undefined) continue;

      const firstServerFetch = s.flagsFetches.find((f) => f.source === 'server' && f.status < 400);
      const paintedBeforeServer =
        Boolean(s.hadCachedFlagsAtLoad || s.flagsSource === 'cache' || s.flagsSource === 'default') &&
        (!firstServerFetch || vis.firstPaint + 50 < firstServerFetch.t);

      if (!paintedBeforeServer && s.flagsSource !== 'cache' && s.flagsSource !== 'default') {
        continue;
      }

      const exposures = s.events.filter(
        (e) => e.event === '$flag_exposure' && e.feature_name === exp.feature,
      );
      const firstExpRelMs =
        exposures.length > 0 ? Math.min(...exposures.map((e) => e.timestamp - s.navigationStartMs)) : undefined;

      const skippedOrDelayed =
        exposures.length === 0 || (firstExpRelMs !== undefined && firstExpRelMs - vis.firstPaint > 1000);

      if (skippedOrDelayed) {
        affected.add(s.sessionId);
        details.push({
          sessionId: s.sessionId,
          flagsSource: s.flagsSource,
          firstPaintMs: vis.firstPaint,
          firstServerFetchMs: firstServerFetch?.t ?? null,
          firstExposureMs: firstExpRelMs ?? null,
        });
      }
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
        details: { samples: details.slice(0, 5) },
      },
      explanation: `${Math.round(rate * 100)}% of renders painted \`${exp.feature}\` from cached/default flags before server response; Flagsmith SDK silently skips \`$flag_exposure\` unless \`loadingState.source === 'SERVER'\`.`,
      fixHint: 'CM-3',
    };
  },
};
