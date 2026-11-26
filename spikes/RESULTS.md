# Phase 0 Spike Results (`spikes/RESULTS.md`)

Executed on **2026-11-26** against self-hosted Flagsmith (`docker.flagsmith.com/flagsmith/flagsmith:2.295.2` + `postgres:15.5-alpine`), Flagsmith CLI `v2.0.0`, `@flagsmith/flagsmith` `12.6.0`, and Playwright Chromium `1255`.

| Spike | Outcome | Measured Result | Engineering Impact / Fallback Chosen |
|---|---|---|---|
| **S1: Event Capture** | **PASS** | `page.route('**/v1/events')` captured `$flag_exposure` with `feature_name: "spike_flag"`, `identifier: "spike-1"`, `value: "on"`, `metadata: { experiment_id: 1, sdk_version: "12.6.0" }`. | **Critical discovery:** `@flagsmith/flagsmith` wraps the batch in `{ "events": [...] }` (`sdk_events.py`), not a raw array. Also `POST /features/` drops nested MV option `key` (`key: null` → `XS-06`!), so `mv-options/` or `flagsmith feature variant add` must be used. |
| **S2: CLI Planner vs SDK** | **PASS** | `50/50` exact match (`25 on`, `25 control`, `0` mismatches) between `flagsmith evaluate spike_flag --identity spike-<n> -e <key> --json` and browser SDK `getAllFlags()`. | CLI planner works directly with Flagsmith CLI v2! Note: `FLAGSMITH_API_URL` must be the host root (`http://localhost:8000`) and `-e <envKey>` must be passed. |
| **S3: Cache-Sourced Render** | **PASS** | With `cacheFlags: true` and `FLAGSMITH_DB_<envKey>` present, cached render fired at `16 ms` (`source: "CACHE"`) with **0** event POSTs. Only after delayed server response (`2555 ms`, `source: "SERVER"`) did `$flag_exposure` flush (`2729 ms`). | Empirically confirms **XS-03** (`flagsmith-core.ts` condition 5): rendering from cache silently skips exposures. |
| **S4: Lost on Exit & Unload Flush** | **PASS** | Default `flushInterval: 10000` sent **0** exposures before exit (`none`). Default XHR/fetch on `pagehide` also lost events on close/nav (`0` rows). Wiring `visibilitychange` (`hidden`) delivered `1/1`, and passing a `fetch` wrapper with `{ keepalive: true }` delivered the exposure into Postgres `experimentation_sdkexperimentationevent` even during `page.close({ runBeforeUnload: true })`. | **Decides Codemod CM-6:** wire both `pagehide` and `visibilitychange` (`hidden`) to `flushEvents()`, lower `flushInterval`, and wrap `fetch` with `keepalive: true` on `/v1/events` (because Playwright `page.route` does not intercept browser `keepalive` background requests on tab teardown, our crawler also dispatches `visibilitychange` before close!). |

## Warehouse & API Verifications Resolved
- **Events table name:** `experimentation_sdkexperimentationevent` (confirmed in Postgres & Flagsmith `2.295.2`).
- **`GET .../exposures/` after `POST .../exposures/refresh/`:** Confirmed populated (`new_identities` breakdown returned).
- **`POST .../experiments/` rollout payload:** `experiment_rollout.feature_state_value` expects `{"type": "string"|"integer"|"boolean", "value": ...}`.
- **`GET .../experiments/{id}/`:** Returns `experiment_rollout` directly via `ExperimentDetailSerializer`.
- **`PATCH .../mv-options/{id}/`:** Requires `"feature": <feature_id>` in the payload (otherwise Flagsmith `2.295.2` raises `KeyError: 'feature'`).
