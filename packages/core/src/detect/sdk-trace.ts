/**
 * @module @exposcope/core/detect/sdk-trace
 * What: Helpers that read the SDK call tracer (`Session.sdkTrace`) recorded by the init script.
 * Why: Lets XS-02 / XS-03 / XS-07 agree on one exact interpretation of "did the app ask the SDK for an
 *      exposure, and what was the SDK's flag source at that moment?", instead of each guessing from timing.
 * Flagsmith source: `flagsmith-core.ts` `getExperimentFlag` (gate 5 `loadingState.source === SERVER`;
 *      the SDK normalises keys with `toLowerCase().replace(/ /g, '_')`, mirrored here).
 */

import type { SdkCallRecord, Session } from '../model.js';

const normalise = (key: string) => key.toLowerCase().replace(/ /g, '_');

/** True when the tracer was attached to the app's Flagsmith instance for this session. */
export function tracerAttached(s: Session): boolean {
  return s.sdkTrace?.attached === true;
}

function callsFor(
  s: Session,
  feature: string,
  methods: SdkCallRecord['method'][],
): SdkCallRecord[] {
  const f = normalise(feature);
  return (s.sdkTrace?.calls ?? []).filter(
    (c) => methods.includes(c.method) && normalise(c.feature) === f,
  );
}

/** `getExperimentFlag(feature)` calls made while the SDK source was not SERVER (silently skipped by the SDK). */
export function earlyExperimentFlagCalls(s: Session, feature: string): SdkCallRecord[] {
  return callsFor(s, feature, ['getExperimentFlag']).filter((c) => c.source !== 'SERVER');
}

/** Any attempt to record an exposure: `getExperimentFlag` (any source) or `trackExposureEvent`. */
export function exposureAttempts(s: Session, feature: string): SdkCallRecord[] {
  return callsFor(s, feature, ['getExperimentFlag', 'trackExposureEvent']);
}

/** Exposure-less reads of the flag (`getValue` / `hasFeature`), the classic XS-02 cause. */
export function readOnlyCalls(s: Session, feature: string): SdkCallRecord[] {
  return callsFor(s, feature, ['getValue', 'hasFeature']);
}

/** `$flag_exposure` events captured on the network for this feature (natural or forced flush). */
export function exposureEvents(s: Session, feature: string) {
  return s.events.filter((e) => e.event === '$flag_exposure' && e.feature_name === feature);
}

/**
 * The app's SDK event flush interval (ms), as read from `flagsmith.eventProcessor.flushInterval` by the tracer.
 * Uses the largest value seen across sessions (one app, one config); undefined when no session could read it.
 */
export function sdkFlushIntervalMs(sessions: Session[]): number | undefined {
  let best: number | undefined;
  for (const s of sessions) {
    const v = s.sdkTrace?.flushIntervalMs;
    if (typeof v === 'number' && Number.isFinite(v) && (best === undefined || v > best)) best = v;
  }
  return best;
}
