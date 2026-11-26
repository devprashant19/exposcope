/**
 * @module @exposcope/action
 * What: Composite GitHub Action runner helper for CI exposure audits (read-only: reports, SARIF, PR comment).
 * Why: Catches broken experiment instrumentation on preview deployments before merging to main.
 * Flagsmith source: Enforces read-only preview environment evaluation (no Flagsmith mutations in CI).
 */

export const EXPOSCOPE_ACTION_VERSION = '0.1.0';
