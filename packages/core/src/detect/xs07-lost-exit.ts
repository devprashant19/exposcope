/**
 * @module @exposcope/core/detect/xs07-lost-exit
 * What: Detector XS-07 (Lost on exit): Under `bounce-3s` (no forced flush), `$flag_exposure` is either
 *       buffered and never POSTed before unload, or only appears when a forced flush runs in other sessions.
 * Why: JS SDK buffers events for `DEFAULT_FLUSH_INTERVAL = 10000` ms; bouncing visitors vanish before flushing,
 *      biasing the experiment toward engaged users.
 * Guards: Requires either `bounce-3s` evidence OR non-bounce sessions where exposures only fired during the explicit phase-2 flush.
 *         A bounce session only counts as "lost" if an exposure was actually generated: either the SDK call trace
 *         shows `getExperimentFlag`/`trackExposureEvent` in that session, or the same variant produces exposures in
 *         non-bounce sessions. If the app never produces exposures for the variant, the cause is XS-02/XS-03, not exit loss.
 *         Forced-flush-only long sessions are ignored when the tracer read an SDK `flushInterval` <= the bounce window
 *         (the SDK's timer would deliver before a bouncer leaves) unless the exposure sat buffered longer than it.
 * Flagsmith source: `flagsmith-js-client/event-processor.ts` (`DEFAULT_FLUSH_INTERVAL = 10000`).
 */

import { computeRates, type Detector } from './types.js';
import {
  exposureAttempts,
  exposureEvents,
  sdkFlushIntervalMs,
  tracerAttached,
} from './sdk-trace.js';

/** Dwell of the `bounce-3s` profile before pagehide (crawl/profiles.ts: 2600 ms + 400 ms). */
export const BOUNCE_WINDOW_MS = 3000;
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
    return session.events.some(
      (e) => e.event === '$flag_exposure' && e.feature_name === exp.feature,
    );
  },

  evaluate(sessions: Session[], exp: ExperimentContext, _cfg: Thresholds): Finding | null {
    const featureSessions = sessions.filter((s) => s.identity.feature === exp.feature);
    const bounceSessions = featureSessions.filter((s) => s.profile === 'bounce-3s');
    // If the tracer read the SDK's flush interval and it is no longer than the bounce window, the SDK's own
    // timer delivers a queued exposure before a bouncing visitor leaves. A long session whose exposure only
    // showed up in Exposcope's forced flush then just means the crawl stopped watching before the next timer
    // tick (seen on Flagsmith Cloud, where the slower flag fetch shifts exposures ~1.4 s before window close),
    // not that the exposure would be lost. An exposure buffered longer than the interval still counts.
    const flushIntervalMs = sdkFlushIntervalMs(featureSessions);
    const timerDeliversInBounceWindow =
      flushIntervalMs !== undefined && flushIntervalMs > 0 && flushIntervalMs <= BOUNCE_WINDOW_MS;
    const flushOnlySessions = featureSessions.filter((s) => {
      if (s.profile === 'bounce-3s') return false;
      const exps = s.events.filter(
        (e) => e.event === '$flag_exposure' && e.feature_name === exp.feature,
      );
      if (!(exps.length > 0 && exps.every((e) => e.phase === 'flush'))) return false;
      if (timerDeliversInBounceWindow) {
        // Judge each exposure by its FIRST send attempt: the SDK keeps a failed batch and retries it with
        // backoff, and a retry re-sends the original `timestamp`, so later attempts look "buffered" for longer
        // even though the timer fired on time (a delivery failure, not an exit loss).
        const firstAttemptBuffered = new Map<string, number>();
        for (const e of exps) {
          const key = `${e.identifier}|${e.value}|${e.timestamp}`;
          const buffered = e.sentAt - e.timestamp;
          const prev = firstAttemptBuffered.get(key);
          if (prev === undefined || buffered < prev) firstAttemptBuffered.set(key, buffered);
        }
        return [...firstAttemptBuffered.values()].some((b) => b > (flushIntervalMs as number));
      }
      return true;
    });

    // Only hold bounce-3s responsible if the user actually saw the variant (or no-scroll/above-fold normally exposes)
    const aboveFoldVariants = new Set<string>();
    for (const s of featureSessions) {
      if (
        s.profile === 'no-scroll' &&
        s.events.some((e) => e.event === '$flag_exposure' && e.feature_name === exp.feature)
      ) {
        aboveFoldVariants.add(s.identity.expected);
      }
    }

    // Variants whose exposures do get generated somewhere outside bounce sessions
    const exposureCapableVariants = new Set<string>();
    for (const s of featureSessions) {
      if (s.profile !== 'bounce-3s' && exposureEvents(s, exp.feature).length > 0) {
        exposureCapableVariants.add(s.identity.expected);
      }
    }

    const applicableBounce = bounceSessions.filter((s) => {
      const vis = s.visibility.find((v) => v.feature === exp.feature);
      const relevant =
        vis?.firstQualifyingVisMs !== undefined || aboveFoldVariants.has(s.identity.expected);
      if (!relevant) return false;
      // Was an exposure generated in this session (trace), or does this variant generate them elsewhere?
      // Only trackExposureEvent proves a queued exposure (getExperimentFlag calls it internally when it records;
      // an early getExperimentFlag with source !== SERVER queues nothing).
      const generatedHere =
        tracerAttached(s) &&
        exposureAttempts(s, exp.feature).some((c) => c.method === 'trackExposureEvent');
      return generatedHere || exposureCapableVariants.has(s.identity.expected);
    });

    const affected = new Set<string>();
    for (const s of applicableBounce) {
      const naturalDelivered = s.events.some(
        (e) =>
          e.event === '$flag_exposure' &&
          e.feature_name === exp.feature &&
          e.phase === 'natural' &&
          e.delivered,
      );
      if (!naturalDelivered) {
        affected.add(s.sessionId);
      }
    }

    // Runtime proof that exit flushing works: some bounce session delivered its exposure before unload
    // (e.g. a pagehide/visibilitychange flushEvents() handler with keepalive). If so, a long session whose
    // exposure only appeared in Exposcope's forced end-of-session flush would also have been delivered on
    // exit, so it is NOT lost.
    const exitFlushProven = bounceSessions.some((s) =>
      s.events.some(
        (e) =>
          e.event === '$flag_exposure' &&
          e.feature_name === exp.feature &&
          e.phase === 'natural' &&
          e.delivered,
      ),
    );

    // Also include non-bounce sessions whose exposure only arrived via forced phase-2 flush,
    // unless exit flushing was proven to work above
    for (const s of exitFlushProven ? [] : flushOnlySessions) {
      affected.add(s.sessionId);
    }

    const applicable =
      applicableBounce.length > 0 && affected.size === applicableBounce.length
        ? applicableBounce
        : [
            ...applicableBounce,
            ...featureSessions.filter((s) => s.profile !== 'bounce-3s' && this.appliesTo(s, exp)),
          ];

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
          sdkFlushIntervalMs: flushIntervalMs ?? null,
          hasExitFlushHandler: featureSessions.some(
            (s) => s.staticHints?.hasExitFlushHandler === true,
          ),
        },
      },
      explanation: `${Math.round(rate * 100)}% of short exit sessions lost their \`$flag_exposure\` before the SDK's 10s flush timer fired (no \`pagehide\`/\`visibilitychange\` \`flushEvents()\` wiring).`,
      fixHint: 'CM-6',
    };
  },
};
