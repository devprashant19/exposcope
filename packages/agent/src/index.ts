/**
 * @module @exposcope/agent
 * What: Code locator (ripgrep + ts-morph), deterministic AST codemods (CM-1..CM-8), optional constrained
 *       LLM patch drafter, re-crawl verifier, draft PR creator, and typed human approval gate.
 * Why: Fixes exposure bugs deterministically first and stops to ask a human before any write leaves disk.
 * Flagsmith source: Targets `@flagsmith/flagsmith` `getExperimentFlag`, `trackExposureEvent`, `useExperiment`,
 *                   `trackEvent`, `identify`, `init`, and `flushEvents` patterns.
 */

export const EXPOSCOPE_AGENT_VERSION = '0.1.0';
