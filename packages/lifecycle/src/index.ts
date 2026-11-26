/**
 * @module @exposcope/lifecycle
 * What: Human-approved Flagsmith experiment lifecycle actions: safe restart (complete control -> v2 -> start),
 *       gated start, informational Seen metric installation, experiment annotation, and pause proposals.
 * Why: Contaminated v1 experiments cannot be re-scored in place; safe restart resets to control cleanly.
 * Flagsmith source: `api/experimentation/views.py` (`start`, `pause`, `complete`, `update`, `metrics`)
 *                   and `ExperimentStatus` transitions (`models.py`).
 */

export const EXPOSCOPE_LIFECYCLE_VERSION = '0.1.0';
