/**
 * @module brewbox/events
 * What: Canonical Flagsmith metric event constants matching `GET .../experiment-metrics/`.
 * Why: Prevents XS-12 case-mismatch bugs (`Checkout_Completed` vs `checkout_completed`).
 * Flagsmith source: `api/experimentation/results_query.py` (exact case-sensitive event name join).
 */

export const EVENTS = {
  CHECKOUT_COMPLETED: 'checkout_completed',
  CHECKOUT_ERROR: 'checkout_error',
} as const;
