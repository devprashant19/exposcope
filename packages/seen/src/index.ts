/**
 * @module @exposcope/seen
 * What: Zero-dependency (~2 KB) browser helper `trackSeen` that emits `seen_<feature>` once per session
 *       when an enrolled experiment variant actually enters the viewport for the configured duration.
 * Why: Allows Flagsmith's own results page to compute real-traffic "actually seen" rates per variant.
 * Flagsmith source: `flagsmith-core.ts` (`trackEvent` rules: no `$` prefix, uses context identity)
 *                   and `results_query.py` (conversions counted after first `$flag_exposure`).
 */

export const EXPOSCOPE_SEEN_VERSION = '0.1.0';
