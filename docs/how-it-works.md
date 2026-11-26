# How Exposcope Works

> **Rule R8 Compliance:** Every module in Exposcope starts with a file-level header explaining *what* it does, *why* it exists, and *which* Flagsmith source file or API contract it relies on. This document mirrors that architecture package by package.

Tagline: **"Exposure is a claim. Exposcope checks it."**

---

## High-Level Flow

1. **Plan** (`packages/core/src/plan/`): Reads `exposcope.yml` and running Flagsmith experiments, then generates synthetic identities (`xs-<runId>-<n>`) and buckets them per variant via `flagsmith evaluate <feature> --identity <id> --json`.
2. **Crawl & Capture** (`packages/core/src/crawl/`, `packages/core/src/capture/`): Drives Playwright sessions across realistic behaviour profiles (`no-scroll`, `half`, `full`, `bounce-3s`, `repeat-visit`, `mobile`, `slow-3g`, `consent-denied`, `blocker`), injects `visibilityScript.ts` (+ X-ray chips), intercepts `POST **/v1/events` (`{ events: [...] }`) and `**/flags/**` / `**/identities/**`, captures SDK console warnings, records deduped CDP screencast frames, and stores ordered `Session` timelines (`sessions.ndjson`).
3. **Diagnose & Estimate** (`packages/core/src/detect/`, `packages/core/src/estimate/`): Evaluates detectors `XS-01` through `XS-14` over session timelines, computes dilution `d`, corrected absolute effect `Δ_corrected = Δ_measured / (1 - d)`, bounce-loss bias `ℓ`, SRM preview, Exposure Integrity Score (0–100), readout-date sizing, and cross-checks crawl counts against Flagsmith REST + Postgres `experimentation_sdkexperimentationevent` rows.
4. **Report** (`packages/report/`): Emits a self-contained offline HTML report (light/dark mode, X-ray side-by-side screenshots, frame strips, interactive identity timeline, Flagsmith cross-check table, Seen comparison), colorized terminal summary, versioned `audit.json`, SARIF 2.1.0, and `< 25`-line Markdown PR comments.
5. **Fix Agent & Approval Gate** (`packages/agent/`): Locates Flagsmith SDK call sites with `ripgrep` + `ts-morph`, applies deterministic codemods (`CM-1`…`CM-8`) first (optional `--no-llm`-safe Claude patch drafting & numeric-fidelity prose fallback), verifies fixes via tests + re-crawl, and blocks every push or PR behind an explicit typed human `approve()` gate persisted to `.exposcope/audit.log`.
6. **Flagsmith Lifecycle** (`packages/lifecycle/`): Implements human-approved Safe Restart (`complete` with `rollout_decision=control` → `mv-options/` key fixes if needed → `create` v2 with pre-registered readout date → `start`), Gated Start (`exposcope start`), informational `Seen: <feature>` metric installation (`exposcope metrics install`), experiment annotation (`annotate`), and pause (`pause`).
7. **SDK Helpers & Integrations**:
   - `packages/seen` (`exposcope/seen`): Zero-dependency (~2 KB) IntersectionObserver helper emitting deduplicated `seen_<feature>` events once per visible enrolled session.
   - `packages/react` (`exposcope/react`): `<Exposure>` wrapper and `useExposureOnView` hook combining visibility-gated `$flag_exposure` and `trackSeen`.
   - `packages/test` (`exposcope/test`): Playwright custom `expect` matchers (`toRecordExposureWhenVisible`, `toRecordExposureBeforeVisible`, `toFlushExposuresOnExit`).
   - `packages/mcp`: Read-only MCP server exposing `exposcope_list_runs`, `exposcope_get_audit`, `exposcope_explain_finding`, and `exposcope_run_audit`.
   - `packages/action` (`action/action.yml`): Composite GitHub Action running read-only CI audits (`--ci`, SARIF upload, sticky PR comment).
   - `packages/cli` (`exposcope`): Unified CLI binary + Phase 8 `--watch` SSE stream, `ui` dashboard, `trend` analyzer, `record-server` SSR batch intake, and `drift` local-eval parity checker.

---

## Package Reference

### `@exposcope/core` (`packages/core/src/`)
- `model.ts`: Core schemas (`Session`, `Finding`, `ExperimentAudit`, `AuditRunOutput`, `CrossCheckSummary`, `SeenMetricComparison`).
- `config.ts`: Zod validation and `${VAR:-default}` interpolation for `exposcope.yml` with field-named error examples.
- `redact.ts`: Scrubs `X-Environment-Key`, bearer tokens, and Postgres credentials before persisting or rendering any output.
- `flagsmith/cli.ts`: Wraps Flagsmith CLI v2 (`evaluate`, `api`) with host-root `FLAGSMITH_API_URL` and `.exposcope/flagsmith-calls.log` tracing.
- `flagsmith/rest.ts`: Resilient REST client (with retry on socket resets) for `/experiments/`, `/experiment-metrics/`, `/exposures/`, `/results/`, and `/identities/`.
- `flagsmith/warehouse.ts`: Direct SQL verification over Flagsmith Postgres `experimentation_sdkexperimentationevent` + duplicate/oversize/skew checks.
- `plan/planner.ts`: Generates synthetic `xs-<runId>-<n>` identities only (rejecting email-like IDs by default) and balances per-variant cohorts.
- `capture/events.ts`: Parses both `{ events: [...] }` Flagsmith SDK batches and `/flags/`/`/identities/` metadata responses.
- `crawl/profiles.ts`: Defines viewport, network, scroll, `repeat-visit`, `bounce-3s` (`visibilitychange` + `pagehide`), and blocker contexts.
- `crawl/crawler.ts`: Playwright worker pool with CDP frame screencasts, route interception, user journey steps, and two-phase natural/flush capture.
- `crawl/markerless.ts`: Control-vs-treatment `pixelmatch` diff clustering for marker-free apps without `[data-flag]`.
- `crawl/inject/visibilityScript.ts`: Browser init script handling React attribute mutations, laid-out responsive element disambiguation, center-point occlusion, `firstQualifyingVisMs`, flicker history, and live X-ray chips.
- `detect/xs01-diluted.ts` … `xs14-coexposure.ts`: Independent guarded detectors (`XS-01`–`XS-14`).
- `estimate/score.ts`, `estimate/bias.ts`, `estimate/stats.ts`: Score weighting + critical caps (`XS-06`, critical `XS-12`), `Δ / (1 - d)` dilution arithmetic, chi-squared SRM p-value, and readout-date sizing.

### `@exposcope/report` (`packages/report/src/`)
- `terminal.ts`, `json.ts`, `markdown.ts`, `sarif.ts`: Redacted console table, versioned `audit.json`, `< 25`-line PR comment, and SARIF 2.1.0 with clickable source locations.
- `html.ts`: Self-contained offline HTML report (`index.html` + `assets/`) with light/dark theme toggle, SVG badges, X-ray image comparisons, and per-identity timeline explorer.

### `@exposcope/agent` & `@exposcope/lifecycle`
- `agent/approve.ts`: Mandatory confirmation gate (`type-yes` / `type-name`), CI hard-refusal, default `No`, SHA-256 preview hashing, and `.exposcope/audit.log` persistence.
- `agent/locator.ts`: Combines `ripgrep` + `ts-morph` AST traversal to map SDK calls (`getExperimentFlag`, `getValue`, `trackEvent`, etc.) and JSX `[data-flag]` markers.
- `agent/codemods/transforms.ts` & `templates.ts`: Deterministic codemods `CM-1`–`CM-8` and canonical `useExposureOnView.ts` / `events.ts` generators.
- `agent/llm.ts` & `pr.ts`: Optional Claude patch/prose helpers with strict numeric fidelity verification, branch creation, test/re-crawl verification, and draft PR opening behind `approve()`.
- `lifecycle/actions.ts`: `safeRestartExperiment` (2x `type-name` approvals, unkeyed MV fix, v2 + readout date), `gatedStartExperiment` (U4), `installSeenMetric` (U1), `annotateExperiment`, and `pauseExperiment`.
