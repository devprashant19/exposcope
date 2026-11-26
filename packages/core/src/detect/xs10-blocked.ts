/**
 * @module @exposcope/core/detect/xs10-blocked
 * What: Detector XS-10 (Blocked events): Events POST requests failed (4xx/5xx/network error) or were
 *       blocked by CSP (`Refused to connect`) or ad-blocker/consent conditions.
 * Why: JS SDK drops buffered events on 401/403 and fails silently rather than throwing.
 * Guards: Separates intentional `consent-denied` / `blocker` simulation profiles into their own report breakdown.
 *         A client-side `net::ERR_ABORTED` (the browser cancelled the request on navigation or page close)
 *         is not a block. It only counts when the same logical event is never delivered later in the session
 *         (the SDK retries transient failures; keepalive exit flushes survive navigation).
 * Flagsmith source: `event-processor.ts` (401/403 disables tracking; network failures retry then drop).
 */

import { computeRates, type Detector } from './types.js';
import type { ExperimentContext, Finding, Session, Thresholds } from '../model.js';

export const xs10Blocked: Detector = {
  code: 'XS-10',
  title: 'Blocked events',

  appliesTo(session: Session, exp: ExperimentContext): boolean {
    if (session.identity.feature !== exp.feature) return false;
    return (
      session.events.length > 0 ||
      session.console.some((c) =>
        /refused to connect|csp|events: unexpected status|events: request failed/i.test(c.text),
      )
    );
  },

  evaluate(sessions: Session[], exp: ExperimentContext, _cfg: Thresholds): Finding | null {
    const applicable = sessions.filter((s) => this.appliesTo(s, exp));
    if (applicable.length === 0) return null;

    const affected = new Set<string>();
    const eventIndices: number[] = [];
    const consoleIndices: number[] = [];
    const reasons = new Set<string>();

    // Same logical event (what the SDK's dedupe key identifies), used to see whether a failed send was
    // later delivered by the SDK's retry or a keepalive exit flush.
    const keyOf = (ev: Session['events'][number]) =>
      JSON.stringify([ev.event, ev.feature_name, ev.identifier, ev.value]);

    for (const s of applicable) {
      let hit = false;
      const deliveredKeys = new Set(
        s.events.filter((e) => e.delivered && (e.status ?? 200) < 400).map(keyOf),
      );
      s.events.forEach((ev, idx) => {
        // Client-side cancel (navigation / page close), not a block: only a problem if never delivered afterwards
        const clientAbort = !ev.delivered && /ERR_ABORTED/i.test(ev.error ?? '');
        if (clientAbort && deliveredKeys.has(keyOf(ev))) return;
        if (!ev.delivered || (ev.status !== undefined && ev.status >= 400)) {
          hit = true;
          eventIndices.push(idx);
          reasons.add(ev.error || `HTTP ${ev.status ?? 'failed'}`);
        }
      });
      s.console.forEach((c, idx) => {
        if (
          /refused to connect|content security policy|events: environment key refused|events: unexpected status/i.test(
            c.text,
          )
        ) {
          hit = true;
          consoleIndices.push(idx);
          reasons.add(c.text.slice(0, 100));
        }
      });
      if (hit) affected.add(s.sessionId);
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
        events: eventIndices.slice(0, 10),
        console: consoleIndices.slice(0, 10),
        details: { reasons: [...reasons].slice(0, 6) },
      },
      explanation: `${Math.round(rate * 100)}% of sessions had Flagsmith events blocked or rejected (${[...reasons].slice(0, 2).join('; ')}).`,
      fixHint: 'INFRA',
    };
  },
};
