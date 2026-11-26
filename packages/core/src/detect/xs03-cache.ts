/**
 * @module @exposcope/core/detect/xs03-cache
 * What: Detector XS-03 (Cache/default-sourced render): the app asked for the exposure (or painted the
 *       variant) while the SDK's flags came from cache/defaults, and the SDK therefore never recorded one.
 * Why: `getExperimentFlag` only records when `loadingState.source === SERVER`; earlier calls return the flag
 *      silently with no exposure and no log line, so these users are invisible to Flagsmith's results.
 * Evidence (in order of strength):
 *   1. SDK call tracer: `getExperimentFlag(feature)` called with source !== SERVER and no `$flag_exposure`
 *      for the feature in the whole session (after the forced flush).
 *   2. Fallback when the tracer is unavailable: the element painted from cached/default flags before the
 *      first successful server flags response, and no `$flag_exposure` for the feature was ever sent.
 * Guards: A late-but-recorded exposure is NOT a finding here: same identity, same variant, no bias
 *      (flicker is XS-04, a wrong cached variant is XS-08, a lost exposure on exit is XS-07).
 * Flagsmith source: `flagsmith-core.ts` (`getExperimentFlag` gate 5: `this.loadingState.source === FlagSource.SERVER`).
 */

import { computeRates, type Detector } from './types.js';
import { earlyExperimentFlagCalls, exposureEvents, tracerAttached } from './sdk-trace.js';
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
      if (exposureEvents(s, exp.feature).length > 0) continue; // recorded (possibly late): not XS-03

      if (tracerAttached(s)) {
        const [firstEarly] = earlyExperimentFlagCalls(s, exp.feature);
        if (firstEarly) {
          affected.add(s.sessionId);
          details.push({
            sessionId: s.sessionId,
            evidence: 'sdk-trace',
            sourceAtCall: firstEarly.source,
            callMs: firstEarly.t,
            firstPaintMs: vis.firstPaint,
          });
          continue;
        }
        // No early call traced: still XS-03 if the variant painted from cache/defaults and no exposure
        // was ever recorded (timing evidence below); otherwise "never asked" is XS-02's territory.
      }

      // Timing evidence (also the fallback when the tracer is unavailable)
      const firstServerFetch = s.flagsFetches.find((f) => f.source === 'server' && f.status < 400);
      const paintedFromCacheOrDefault =
        Boolean(
          s.hadCachedFlagsAtLoad || s.flagsSource === 'cache' || s.flagsSource === 'default',
        ) &&
        (!firstServerFetch || vis.firstPaint + 50 < firstServerFetch.t);
      if (!paintedFromCacheOrDefault) continue;

      affected.add(s.sessionId);
      details.push({
        sessionId: s.sessionId,
        evidence: 'timing',
        flagsSource: s.flagsSource,
        firstPaintMs: vis.firstPaint,
        firstServerFetchMs: firstServerFetch?.t ?? null,
      });
    }

    if (affected.size === 0) return null;
    const { rate, ratesByVariant, ratesByProfile } = computeRates(applicable, affected);
    const traced = details.filter((d) => d.evidence === 'sdk-trace');
    const sources = [...new Set(traced.map((d) => String(d.sourceAtCall)))];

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
        details: {
          samples: details.slice(0, 5),
          tracedSessions: traced.length,
          sourcesAtCall: sources,
        },
      },
      explanation:
        traced.length > 0
          ? `${Math.round(rate * 100)}% of renders called \`getExperimentFlag('${exp.feature}')\` while the SDK source was ${sources.join('/')} (not SERVER), so the SDK silently recorded no \`$flag_exposure\` (SDK call trace).`
          : `${Math.round(rate * 100)}% of renders painted \`${exp.feature}\` from cached/default flags before the server response and never recorded \`$flag_exposure\` (the SDK only records when \`loadingState.source === 'SERVER'\`).`,
      fixHint: 'CM-3',
    };
  },
};
