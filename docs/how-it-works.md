# How Exposcope Works

> **Rule R8 Compliance:** Every module in Exposcope starts with a file-level header explaining _what_ it does, _why_ it exists, and _which_ Flagsmith source file or API contract it relies on. This document mirrors that architecture package by package.

Tagline: **"Exposure is a claim. Exposcope checks it."**

---

## High-Level Flow

1. **Plan** (`packages/core/src/plan/`): Reads `exposcope.yml` and running Flagsmith experiments, then generates synthetic identities (`xs-<runId>-<n>`) and buckets them per variant via `flagsmith evaluate <feature> --identity <id> --json`.
2. **Crawl & Capture** (`packages/core/src/crawl/`, `packages/core/src/capture/`): Drives Playwright sessions across realistic behaviour profiles (`no-scroll`, `half`, `full`, `bounce-3s`, `repeat-visit`, `mobile`, `slow-3g`, `consent-denied`, `blocker`), injects `visibilityScript.ts` (+ X-ray chips), intercepts `POST **/v1/events` (`{ events: [...] }`) and `**/flags/**` / `**/identities/**`, captures SDK console warnings, records deduped CDP screencast frames, and stores ordered `Session` timelines (`sessions.ndjson`).
3. **Diagnose & Estimate** (`packages/core/src/detect/`, `packages/core/src/estimate/`): Evaluates detectors `XS-01` through `XS-14` over session timelines, computes dilution `d`, corrected absolute effect `Δ_corrected = Δ_measured / (1 - d)`, bounce-loss bias `ℓ`, SRM preview, Exposure Integrity Score (0–100), readout-date sizing, and cross-checks crawl counts against Flagsmith REST + Postgres `experimentation_sdkexperimentationevent` rows.
4. **Report** (`packages/report/`): Emits a self-contained offline HTML report (light/dark mode, X-ray side-by-side screenshots, frame strips, interactive identity timeline, Flagsmith cross-check table, Seen comparison), colorized terminal summary, versioned `audit.json`, SARIF 2.1.0, and `< 25`-line Markdown PR comments.
5. **Fix Agent & Approval Gate** (`packages/agent/`): Locates Flagsmith SDK call sites with `ripgrep` + `ts-morph`, applies deterministic codemods (`CM-1`…`CM-8`) first (optional `--no-llm`-safe Claude patch drafting & numeric-fidelity prose fallback), verifies fixes via tests + re-crawl (including a per-arm exposure parity check that refuses any fix creating differential exposure, i.e. SRM risk), and blocks every push or PR behind an explicit typed human `approve()` gate persisted to `.exposcope/audit.log`.
6. **Flagsmith Lifecycle** (`packages/lifecycle/`): Implements human-approved Safe Restart (`complete` with `rollout_decision=control` → `mv-options/` key fixes if needed → `create` v2 with pre-registered readout date → `start`), Gated Start (`exposcope start`), informational `Seen: <feature>` metric installation (`exposcope metrics install`), experiment annotation (`annotate`), pause (`pause`), and Feature Health reporting (`run --report-health`, `lifecycle/health.ts`: Development only, behind `approve()`).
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
- `config.ts`: Zod validation and `${VAR:-default}` interpolation for `exposcope.yml` with field-named error examples. The same schema serves `exposcope.cloud.yml` (Flagsmith Cloud: `api.flagsmith.com`, `events.api.flagsmith.com`, no `databaseUrl`).
- `redact.ts`: Scrubs `X-Environment-Key`, bearer tokens, and Postgres credentials before persisting or rendering any output.
- `flagsmith/cli.ts`: Wraps Flagsmith CLI v2 (`evaluate`, `api`) with host-root `FLAGSMITH_API_URL` and `.exposcope/flagsmith-calls.log` tracing.
- `flagsmith/rest.ts`: Resilient REST client (with retry on socket resets) for `/experiments/`, `/experiment-metrics/`, `/exposures/`, `/results/`, and `/identities/`.
- `flagsmith/warehouse.ts`: Direct SQL verification over Flagsmith Postgres `experimentation_sdkexperimentationevent` + duplicate/oversize/skew checks. `crossCheckWarehouse()` wraps it and never throws: with no `databaseUrl` (Flagsmith Cloud) or an unreachable database it returns `source: "api-only"` plus a note, and the audit's `crossCheck` then compares crawl counts with `/exposures/` and `/results/` only (`warehouseSource`, `warehouseNote`).
- `plan/planner.ts`: Generates synthetic `xs-<runId>-<n>` identities only (rejecting email-like IDs by default) and balances per-variant cohorts.
- `capture/events.ts`: Parses both `{ events: [...] }` Flagsmith SDK batches and `/flags/`/`/identities/` metadata responses.
- `crawl/profiles.ts`: Defines viewport, network, scroll, `repeat-visit`, `bounce-3s` (`visibilitychange` + `pagehide`), and blocker contexts.
- `crawl/crawler.ts`: Playwright worker pool with CDP frame screencasts, route interception, user journey steps, and two-phase natural/flush capture.
- `crawl/markerless.ts`: Control-vs-treatment `pixelmatch` diff clustering for marker-free apps without `[data-flag]`.
- `crawl/inject/visibilityScript.ts`: Browser init script handling React attribute mutations, laid-out responsive element disambiguation, center-point occlusion, `firstQualifyingVisMs`, flicker history, and live X-ray chips. It also contains the **SDK call tracer**:
  - It redefines `window.flagsmith` with a setter, so when the app assigns its instance (Brewbox does this before `init()`) the tracer wraps `getExperimentFlag`, `trackExposureEvent`, `getValue` and `hasFeature`.
  - It records `{t, method, feature, source}`, where `source` is the SDK's `loadingState.source` at call time. The SDK's methods are instance arrow properties, so the wrapper also sees the internal `getExperimentFlag → trackExposureEvent` call.
  - It also reads the app's SDK flush interval (`flagsmith.eventProcessor.flushInterval`) into `sdkTrace.flushIntervalMs`, so XS-07 knows whether the SDK's own timer delivers within a bounce.
  - The crawler stores the result as `Session.sdkTrace`. If the app never exposes `window.flagsmith`, `attached` is `false` and detectors fall back to timing evidence.
- `detect/sdk-trace.ts`: Shared readers for the trace (`earlyExperimentFlagCalls`, `exposureAttempts`, `readOnlyCalls`), so XS-02, XS-03 and XS-07 interpret it the same way:
  - **XS-03**: `getExperimentFlag` was called while the source was not `SERVER` (the SDK silently skipped it), _or_ the variant painted from cache/defaults before the server response; in both cases no exposure was ever recorded. A late-but-recorded exposure is not XS-03.
  - **XS-02**: server flags, enrolled, visible, and no exposure was ever requested (the trace names `getValue()`/`hasFeature()` when that's the cause).
  - **XS-07**: a bounce session counts as "lost" only if an exposure was actually queued (`trackExposureEvent` in the trace) or the variant produces exposures elsewhere. Forced-flush-only exposures count only when no bounce session proves that exit flushing works, and not at all when the traced flush interval is ≤ the 3 s bounce window (judged by each exposure's first send attempt, so SDK retries don't count).
- `detect/xs01-diluted.ts` … `xs14-coexposure.ts`: Independent guarded detectors (`XS-01`–`XS-14`).
- `estimate/score.ts`, `estimate/bias.ts`, `estimate/stats.ts`: Score weighting + critical caps (`XS-06`, critical `XS-12`), `Δ / (1 - d)` dilution arithmetic, chi-squared SRM p-value, and readout-date sizing.

### `@exposcope/report` (`packages/report/src/`)

- `terminal.ts`, `json.ts`, `markdown.ts`, `sarif.ts`: Redacted console table, versioned `audit.json`, `< 25`-line PR comment, and SARIF 2.1.0 with clickable source locations.
- `html.ts`: Self-contained offline HTML report (`index.html` + `assets/`) with light/dark theme toggle, SVG badges, X-ray image comparisons, and per-identity timeline explorer.

### `@exposcope/agent` & `@exposcope/lifecycle`

- `agent/approve.ts`: Mandatory confirmation gate (`type-yes` / `type-name`), CI hard-refusal, default `No`, SHA-256 preview hashing, and `.exposcope/audit.log` persistence.
- `agent/locator.ts`: Combines `ripgrep` + `ts-morph` AST traversal to map SDK calls (`getExperimentFlag`, `getValue`, `trackEvent`, etc.) and JSX `[data-flag]` markers.
- `agent/codemods/transforms.ts`, `exposure-anchor.ts` & `templates.ts`: Deterministic codemods `CM-1`–`CM-8` (compilable `useRef` + imports, variant-independent `<ExposureSlot>` anchors, `// EXPOSCOPE:` manual-step markers) and canonical `useExposureOnView.ts` / `ExposureSlot.tsx` / `observeExposureOnView.ts` / `events.ts` generators.
- `core/estimate/parity.ts`: `computeExposureParity`, the post-fix SRM-safety check (per-arm exposure rate gap, default threshold 10 pts).
- `agent/llm.ts` & `pr.ts`: Optional Claude patch/prose helpers with strict numeric fidelity verification, branch creation, test/re-crawl verification, and draft PR opening behind `approve()`.
- `lifecycle/actions.ts`: `safeRestartExperiment` (2x `type-name` approvals, unkeyed MV fix, v2 + readout date), `gatedStartExperiment` (U4), `installSeenMetric` (U1), `annotateExperiment`, and `pauseExperiment`.
- `lifecycle/health.ts`: `reportFeatureHealth` (`run --report-health`): creates or reuses the Flagsmith `Webhook` Feature Health provider and posts `healthy` / `unhealthy` per feature. Development environment only, behind `approve()`.

---

## Running Against Flagsmith Cloud

The pipeline is the same on Cloud; only configuration and the cross-check source change.

1. **Env file.** `packages/cli/src/env.ts` normally loads `infra/flagsmith.env` (self-hosted). `EXPOSCOPE_ENV_FILE=infra/flagsmith.cloud.env` loads that file _instead_, so the self-hosted Api-Key and Postgres URL never reach a Cloud run. Already-set shell variables still win.
2. **Config.** `exposcope.cloud.yml` points `flagsmith.apiUrl` at `https://api.flagsmith.com/api/v1/`, `eventsApiUrl` at `https://events.api.flagsmith.com/` and `app.baseUrl` at a second Brewbox on `:5175` (`vite --mode cloud`, which reads `apps/brewbox/.env.cloud.local` written by `setup-cloud.sh`). The crawler's route interception (`**/v1/events`, `**/api/v1/identities/**`) matches the Cloud hosts unchanged.
3. **Auth.** With only a personal token, `FlagsmithRestClient` sends `Authorization: Token <EXPOSCOPE_USER_TOKEN>`; planning still uses `flagsmith evaluate -e <client key>`, which needs no admin credential.
4. **Graceful cross-check.** No `databaseUrl` → `crossCheckWarehouse()` returns `api-only` and the report shows Flagsmith's `/exposures/` counts (or the "refresh pending" note) without a warehouse row. Cloud computes `/exposures/` and `/results/` asynchronously; `scripts/check-cloud-results.mjs` re-reads them later.
