# Architecture & Engineering Decisions (`DECISIONS.md`)

This log records every architectural, tooling, scoping, and verification decision I made while building **Exposcope**, along with the rationale and alternatives considered.

---

## D-001: Repository Location & Storage Isolation on `G:\` SSD

- **Context:** My `C:` drive initially had only ~7.58 GB free (under the 15 GB safety threshold needed for Flagsmith Docker images, Postgres data, Playwright Chromium, and `node_modules`), whereas my `G:` SSD had >75 GB free.
- **Decision:** Put the `exposcope` monorepo on `G:\exposcope`, moved Docker Desktop's WSL2 virtual disk to `G:\DockerDesktopWSL`, configured `PLAYWRIGHT_BROWSERS_PATH=G:\ms-playwright`, set pnpm's global store to `G:\.pnpm-store`, and placed the Flagsmith CLI (`flagsmith.exe`) in `G:\tools\bin`. _(Correction, 26 Nov verification pass: `gitleaks` and `rg` were never actually installed there, so the pre-commit hook skipped silently. The full history was then scanned with the official `zricethezav/gitleaks:v8.21.2` Docker image (12 commits, no leaks), and CI now runs the same scan on every push and PR: `.github/workflows/ci.yml`.)_
- **Why:** Prevents `C:` disk exhaustion during image pulls and browser installs while keeping the repo cleanly decoupled from OneDrive desktop sync overhead.
- **Alternatives rejected:** Building inside `OneDrive\Desktop` (risks file locking during `pnpm` installs and bloats `C:`/OneDrive sync).

## D-002: Pinned Flagsmith Image (`v2.295.2`) & Self-Hosted Postgres Warehouse

- **Context:** Upstream `Flagsmith/flagsmith` `docker-compose.yml` uses `:latest`, and Flagsmith docs mention both ClickHouse and `flagsmith_database` (Postgres) for experimentation.
- **Decision:** Pin `docker.flagsmith.com/flagsmith/flagsmith:v2.295.2` and `postgres:15.5-alpine` in `infra/docker-compose.yml`, enable `EXPERIMENTATION_ENABLED='true'`, `USE_POSTGRES_FOR_ANALYTICS='true'`, `ALLOW_REGISTRATION_WITHOUT_INVITE='true'`, and expose Postgres port `5432` locally for warehouse deep checks.
- **Why:** Reproducibility across clean clones, zero external cloud dependency for the demo/CI integration tests, and direct SQL verification of landed `$flag_exposure` rows in `flagsmith_database` without operating a separate ClickHouse cluster.

## D-003: Track 02 Focus & Strict Separation of Autonomous vs Human-Approved Actions

- **Context:** Hackathon Track 02 emphasizes AI agents + feature flags where deciding when an agent acts autonomously vs asks a human is central. Many competing entries generate experiments from prompts.
- **Decision:** Strictly stay out of prompt-to-experiment creation. Keep planning, Playwright crawling, diagnostics, bias estimation, local codemod drafting, testing, and re-crawling autonomous; gate _every_ remote/destructive write (`git push`, `gh pr create`, Flagsmith `complete`, `create`, `start`, `pause`, `update_experiment`, `experiment-metrics` install) behind one central `approve()` gate with typed confirmation, default No, CI hard-refusal, and `.exposcope/audit.log` persistence.
- **Why:** Directly satisfies Track 02 criterion T2-3, eliminates accidental corruption of live experiments, and keeps the core story crisp ("Exposure is a claim. Exposcope checks it.").

## D-004: Deterministic Codemods (`ts-morph`) First, Optional LLM (`--no-llm` First-Class)

- **Context:** Rule R8 requires understanding and explaining every piece of code; additionally, deployments/CI often lack a Claude API key (`--no-llm`).
- **Decision:** Implement deterministic `ts-morph` AST codemods (`CM-1`–`CM-8`) for every recurring exposure bug, and treat `@anthropic-ai/sdk` (`F-34` patch drafter and `F-38` explainer) purely as a constrained, test-verified optional layer that degrades cleanly when `--no-llm` is set or no API key is present.
- **Why:** Predictable, reviewable diffs with zero hallucinated APIs; every test and bug-lab run works offline without paid LLM calls.

## D-005: Submission Cut + the v2 Upgrades With the Most Effect (`Exposcope Seen`, X-Ray Overlay, Gated Start)

- **Context:** Full scope includes core audit/fix/lifecycle plus v2 research insights and Phase 8 advanced detectors.
- **Decision:** Build the full submission-ready core (`phases 0–7a`) alongside the v2 upgrades that change results the most (`U1 Exposcope Seen`, `U2 X-ray overlay`, `U4 Gated start`, `U5 XS-14`, `U6 Metric semantics`, `U7 PayPal validation`, `U8 Readout date`) and the Phase 8 extensions (`F-09` marker-free diff, `F-07` journeys, `F-63` `--all`, `F-08` profiles, `F-69` Playwright matchers, `F-61` SSR mode, `F-64` React library, `F-62`/`F-67` trend & UI, `F-65`/`F-66` drift/warehouse, `F-73` live watch).
- **Why:** Having Flagsmith's own results page display a real-traffic `Seen: <feature>` metric (`U1`) alongside the automated X-ray visual proof (`U2`) and pre-start gate (`U4`) turns Exposcope from a diagnostic script into an end-to-end experimentation integrity loop.

## D-006: Event Pipeline Envelope `{ events: [...] }` & Keyed Multivariate Options (Spike S1)

- **Context:** Early planning notes assumed `POST /api/v1/events` sent a bare JSON array and that `POST /features/` saved `multivariate_options[].key`.
- **Decision:** Parse both `{ events: [...] }` (the verified `@flagsmith/flagsmith` `12.6.0` and `sdk_events.py` schema) and bare arrays defensively in capture, and always create/update multivariate keys via `mv-options/` (passing `"feature": <id>` on PATCH) or `flagsmith feature variant add/update`.
- **Why:** In Spike S1, nested `key` came back `null` on `POST /features/`, which immediately produced an unattributable `value: ""` exposure in Flagsmith's own exposures endpoint — literally reproducing XS-06 in live Flagsmith.

## D-007: Flagsmith CLI v2 Host URL & Flag Routing (Spike S2)

- **Context:** Passing `/api/v1/` inside `FLAGSMITH_API_URL` or `--sdk-api-url` caused Flagsmith CLI `v2.0.0` to return `405` / `<` HTML errors.
- **Decision:** Keep `FLAGSMITH_API_URL=http://localhost:8000` (host root without `/api/v1/`), always pass `-e <environment_key>` to `evaluate`, and pass `api/v1/...` paths to `flagsmith api`. Keep REST `fetch` as fallback when the binary is absent.
- **Why:** With host-root URL and `-e`, `flagsmith evaluate` matched the browser SDK `50/50` times (`25 on / 25 control`), validating CLI-based planning without needing the headless-SDK fallback.

## D-008: Unload Flush Strategy (`keepalive: true` + `visibilitychange` + `pagehide`) (Spike S4)

- **Context:** `@flagsmith/flagsmith` uses `unfetch` (`XMLHttpRequest`) by default with `DEFAULT_FLUSH_INTERVAL = 10000`. In Spike S4, XHR during `pagehide` lost events on page close/navigation, while `fetch(..., { keepalive: true })` and `visibilitychange` (`hidden`) delivered rows all the way into Postgres `experimentation_sdkexperimentationevent`.
- **Decision:** Codemod CM-6 wires `visibilitychange` (`hidden`) + `pagehide` to `flagsmith.flushEvents()`, lowers `flushInterval`, and wraps `fetch` with `keepalive: true` for `/v1/events`. In Exposcope's crawler (`bounce-3s` profile), dispatch `visibilitychange` (`hidden`) before closing so Playwright's route recorder observes what the browser would flush on hide/unload.
- **Why:** `keepalive: true` is required for real browser unload survival, while `visibilitychange` ensures Playwright route interception observes exit-flush wiring cleanly.

## D-009: Verified Warehouse Table `experimentation_sdkexperimentationevent`

- **Context:** The Postgres events table name for `flagsmith_database` warehouse deep checks was initially unverified.
- **Decision:** Verified `\d+ experimentation_sdkexperimentationevent` directly in Postgres (`environment_key`, `event`, `feature_name`, `timestamp`, `collected_at`, `identifier`, `value`, `traits`, `metadata`, `sdk_language`, `sdk_version`).
- **Why:** Enables exact SQL row-level cross-checking in Phase 3/8 without relying solely on Flagsmith's 5-minute-throttled `/exposures/` refresh.

## D-010: Browser Visibility Observer for React Attribute Mutations & Responsive Twins

- **Context:** During initial live Brewbox crawls, `visibility` came back empty or `inViewMs: 0`. Inspecting React reconciliation revealed two causes: `document.documentElement` is `null` when Playwright's `addInitScript` executes at `document_start`, and replacing a loading skeleton `<div>` with `<div data-flag="...">` fires an `attributes` mutation rather than a `childList` insertion. Meanwhile, Brewbox's responsive mobile/desktop `[data-flag="free_shipping_banner"]` siblings caused a `display: none` (`0x0`) twin to overwrite the laid-out element's observer.
- **Decision:** Attach the `MutationObserver` defensively to `document.documentElement || document`, trigger `attachElement()` inside `attributes` mutations for `data-flag`, and guard `attachElement()` so a `0x0` / `display: none` element never displaces an already-laid-out sibling.
- **Why:** Brought Bug-Lab recall on `B1..B10` from partial detection to `10/10` (`100.0%`) with `0` clean false positives.

## D-011: Detector Separation Guards (`XS-02` vs `XS-03`, `XS-07` Scroll Scope, `XS-09` Timing)

- **Context:** Early bug-lab runs double-counted cached renders (`B3`) under both `XS-03` and `XS-02`/`XS-09`, and penalized below-the-fold `free_shipping_banner` under `bounce-3s` when no exposure was ever supposed to fire (`XS-07`).
- **Decision:** Exclude `cache`/`default` sessions from `XS-02` (leaving them cleanly owned by `XS-03`), require an actual recorded `$flag_exposure` after conversion (`firstExposureTs !== null`) for `XS-09`, add a `50ms` IPC margin between browser `firstPaint` and Playwright `waitForResponse` timestamps, and limit `bounce-3s` `XS-07` blame to sessions that actually saw the element or occurred alongside flush-only non-bounce evidence.
- **Why:** Preserves high diagnostic specificity and keeps `?lab=none` and the clean `fixed` branch at zero false positives.

## D-012: Resilient Flagsmith REST Client Retries

- **Context:** Sequential bug-lab runs occasionally hit `ECONNRESET` from Node `fetch` reusing pooled sockets closed by Flagsmith's Gunicorn server.
- **Decision:** Send `Connection: close` and retry transient transport errors up to 3 times with short linear backoff inside `FlagsmithRestClient.request`.
- **Why:** Eliminates flaky network resets across multi-case suites without hiding real HTTP 4xx/5xx API errors.

## D-013: Zero-Dependency `@exposcope/seen` Shared with `@exposcope/react`

- **Context:** Both `useExposureOnView` and standalone non-React apps need identical session deduplication (`seen_<feature>` once per identity/feature/variant, server-source guard, dwell `>= 50%` for `>= 500ms`).
- **Decision:** Kept `@exposcope/seen` completely free of runtime dependencies (~2 KB built) and extracted `recordSeenEvent` so `@exposcope/react` delegates `seen_<feature>` deduplication directly to `@exposcope/seen`.
- **Why:** Avoids divergent dedupe bugs between standalone JS and React integrations while keeping bundle footprint tiny.

## D-014: Read-Only MCP & CI Boundaries Using `InMemoryTransport` Testing

- **Context:** AI coding assistants need rich inspection of audit runs and finding math without risking unapproved Flagsmith state changes.
- **Decision:** Registered exclusively four read-only tools in `@exposcope/mcp` (`exposcope_list_runs`, `exposcope_get_audit`, `exposcope_explain_finding`, `exposcope_run_audit`), omitted all write/restart tools from MCP and `@exposcope/action`, and verified the JSON-RPC surface directly over `@modelcontextprotocol/sdk`'s `InMemoryTransport`.
- **Why:** Keeps autonomous agent tooling strictly read-only while reserving mutations for human-approved interactive CLI sessions.

## D-015: Honest Validation on Flagsmith's PayPal Tutorial (`U7`)

- **Context:** Needed non-choreographed validation outside our own Brewbox app.
- **Decision:** Rebuild Flagsmith's PayPal Button tutorial with its checkout code copied verbatim from the docs source (`useExperiment`, `show-paypal`, `checkout_completed`, 10% rollout split evenly) and SDK defaults. Audit it unmodified and publish the result (60/100, `XS-07`) in `docs/validation.md`.
- **Correction:** The first reproduction used `getValue()`, `paypal_purchase` and a 100% rollout, none of which is in the tutorial. Its 0/100 (`XS-02`) reflected our reproduction, not Flagsmith's code. It is kept in the docs as superseded.
- **Why:** Validation is only worth something if the target is faithful. Rebuilding it faithfully also exposed three Exposcope bugs (D-019).

## D-016: Flagsmith `2.295.2` Audience Schema Normalization (`segments` -> `segment_ids`)

- **Context:** Live end-to-end execution of `safeRestartExperiment` on self-hosted Flagsmith `2.295.2` failed step 3 (`POST /experiments/`) with `{"experiment_rollout":{"audience":{"segment_ids":["This field is required."]}}}` because `GET /experiments/{id}/` returns `audience.segments: []` while `POST /experiments/` expects `segment_ids` (or omits empty `audience`).
- **Decision:** Normalized `experiment_rollout.audience` inside `packages/lifecycle/src/actions.ts` to extract `segment_ids` from `segment_ids` or `segments` objects and omit `audience` completely when no segment IDs exist.
- **Why:** Verified live Gated Start block (`score=45`), Gated Start pass (`score=100`), and Safe Restart (`v1` completed as control -> `v2` created and started with readout date) end-to-end against real Flagsmith `2.295.2`.

## D-017: Flagsmith Cloud Support (API-Only Cross-Check, Personal Token via REST, Separate Env File)

- **Context:** Exposcope was proven only on self-hosted Flagsmith `2.295.2`, where its cross-check reads Postgres `experimentation_sdkexperimentationevent`. Flagsmith Cloud (also `2.295.2`) has a managed warehouse with no SQL access. Flagsmith CLI `v2.0.0` refuses a personal token ("legacy user authtoken") or sends it as Bearer (`401`). The self-hosted `infra/flagsmith.env` would also leak its Api-Key and database URL into a Cloud run.
- **Decision:**
  - Added `crossCheckWarehouse()`, which never throws and returns `api-only` with a note when `databaseUrl` is absent or unreachable; the result is recorded as `crossCheck.warehouseSource` / `warehouseNote`.
  - Added `EXPOSCOPE_ENV_FILE`, which loads `infra/flagsmith.cloud.env` _instead of_ the self-hosted file, plus a separate `exposcope.cloud.yml`.
  - On Cloud, admin calls go through the REST client with `Authorization: Token`, and the CLI is used only for `flagsmith evaluate -e <client key>`.
  - `setup-cloud.sh` creates the feature disabled and lets the experiment rollout enable it (v2 feature versioning), refuses Production, and logs every call.
- **Why:** The Cloud run (`docs/evidence/cloud/`) reproduced B1 → `XS-01` (60/100) with no crash and no warehouse. Cloud's `/exposures/` matched the planned crawl identities exactly (190/190 with `SEEDED` traffic), so the API path is a sound fallback. The clean run's 96/100 (`XS-07` timing false positive) is published as measured. The fix (D-018) reads the SDK's real `flushInterval` instead of tuning a threshold, and the re-run scored 100.

## D-018: XS-07 Uses the SDK's Real Flush Interval; XS-02 Defers Queued Exposures

- **What:** The SDK call tracer reads `flagsmith.eventProcessor.flushInterval` (a plain runtime property in `@flagsmith/flagsmith` 12.6) into `sdkTrace.flushIntervalMs`.
  - **XS-07:** ignores forced-flush-only long sessions when the interval is ≤ the 3 s bounce window, unless an exposure's first send attempt came later than the interval.
  - **XS-02:** no longer flags a session whose trace shows `trackExposureEvent`. The exposure was requested; non-delivery is XS-07/XS-10. The session stays in the denominator.
- **Why:**
  - The Cloud clean run scored 96 because Cloud's slower flag fetch moved exposures just past the crawl window.
  - A fresh B7 crawl across both experiments reported an extra XS-02 (20%) on `checkout_cta_copy` for bounce sessions whose exposure was queued but never flushed.
  - A fixed millisecond cutoff would have been tuned to Brewbox (clean 1.34–1.48 s vs B7 1.85 s buffering). Reading the configured interval is the SDK's own truth.
- **Verified:**
  - `cloud-clean-v2` scores 100; `buglab-b7-v2` reads 10000 and keeps XS-07 at 100%.
  - Re-scoring every stored bug-lab run changes no expected finding or rate. A first attempt that moved the XS-02 check into `appliesTo` inflated B2 from 50% to 100% and was reverted.
  - 6 new unit tests.

## D-019: Fixes Found by the Faithful PayPal Rebuild

- **Planner:** identities outside a partial rollout are skipped. Enrolment comes from the SDK flags endpoint's `metadata.experiment.in_experiment`, because the CLI reports the variant but not enrolment. Previously, with a 10% rollout, unenrolled identities filled the control arm.
- **Selector-tracked elements:** `experiments[].selector` is now passed to the browser. Matched elements are re-scanned on every DOM mutation and re-attached when replaced, so variants rendered after flags load are measured.
- **Flush fallback:** with no `window.flagsmith.flushEvents`, the crawler waits up to 10.5 s for the SDK's own timer flush instead of ending the session with exposures still buffered.
- **App ports:** `exposcope.yml`, `exposcope.cloud.yml` and the PayPal config read `BREWBOX_PORT`, `BREWBOX_CLOUD_PORT` and `PAYPAL_PORT` (defaults 5173/5175/5174), so the bug-lab runs when those ports are taken.
