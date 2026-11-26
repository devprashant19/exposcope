/**
 * @module @exposcope/core
 * What: Core planner, Playwright crawler, event/visibility capture, diagnosis detectors (XS-01..XS-14),
 *       bias estimators, and Flagsmith CLI/REST/warehouse access layer.
 * Why: Separates deterministic browser measurement and statistical diagnosis from UI/CLI/agent layers.
 * Flagsmith source: JS SDK `event-processor.ts` & `flagsmith-core.ts`, CLI v2 `evaluate`/`api`,
 *                   and `api/experimentation/` views, models, results_query.
 */

export const EXPOSCOPE_CORE_VERSION = '0.1.0';
