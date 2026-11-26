# Flagsmith Integration Reference

This document summarizes the exact **Flagsmith** contracts, quirks, and verified behaviors that Exposcope builds on.

## Verified Versions

- **Self-Hosted Flagsmith**: `docker.flagsmith.com/flagsmith/flagsmith:2.295.2` + `postgres:15.5-alpine` (`infra/docker-compose.yml`)
- **Flagsmith CLI**: `v2.0.0` (`flagsmith evaluate`, `flagsmith api`, `flagsmith project`)
- **Flagsmith JS SDK**: `@flagsmith/flagsmith` `12.6.0`
- **Flagsmith Python SDK**: `>= 6.3.0`

## Verified API & SDK Behaviors

1. **CLI URL Requirement (`FLAGSMITH_API_URL`)**
   - `flagsmith evaluate` and `flagsmith api` expect the **host root** (e.g. `http://localhost:8000`), *without* `/api/v1/`.
   - `flagsmith evaluate <feature> --identity <id> -e <environment_key> --json` must pass `-e` explicitly (or `FLAGSMITH_ENVIRONMENT_KEY_<host_slug>`).
   - `flagsmith api` accepts paths starting with `api/v1/...`.

2. **SDK Events Envelope (`POST /api/v1/events`)**
   - `@flagsmith/flagsmith` wraps batched events inside `{ "events": [ ... ] }`.
   - `getExperimentFlag(feature)` only emits `$flag_exposure` when:
     - an identity is set,
     - `flag.enabled === true`,
     - `flag.experiment?.inExperiment === true`, and
     - `this.loadingState.source === 'SERVER'` (silently skipped under `CACHE` or `DEFAULT_FLAGS`).
   - `trackEvent(eventName, opts)` rejects names starting with `$` unless internal exposure helpers are used.
   - Default SDK transport (`unfetch` / `XMLHttpRequest`) buffers for `10,000 ms` (`DEFAULT_FLUSH_INTERVAL`); `pagehide` XHR drops events on tab exit unless wrapped with `fetch(..., { keepalive: true })` + `flushEvents()` on `visibilitychange` (`hidden`) / `pagehide`.

3. **Postgres Warehouse Table (`USE_POSTGRES_FOR_ANALYTICS=true`)**
   - Verified table name in `flagsmith_database`: `experimentation_sdkexperimentationevent`.
   - Key indexed columns: `environment_key`, `event`, `feature_name`, `timestamp`, `collected_at`, `identifier`, `value`, `traits`, `metadata`, `sdk_language`, `sdk_version`.

4. **Experimentation REST API (`flagsmith:2.295.2`)**
   - `POST /api/v1/projects/{id}/features/` ignores nested `multivariate_options[].key` (`key: null` initially); option keys must be added/patched via `/mv-options/` (including `"feature": <id>` in `PATCH` bodies).
   - `POST .../experiments/{id}/metrics/` accepts `expected_direction` (`increase | decrease | not_increase | not_decrease`), while `POST .../experiment-metrics/` accepts `direction` (`up | down | informational`).
   - `GET .../experiments/{id}/exposures/` reports cached timeseries (subject to 5-minute refresh throttle via `/refresh/`).
   - `GET .../experiments/{id}/results/` returns `{ srm_p_value, metrics: [{ metric_id, variants: { [variant]: { n, sum, sum_squares } }, inference: { [variant]: { lift, ci_low, ci_high, chance_to_win } } }] }`.

5. **Safe Lifecycle Rules**
   - Completing an experiment (`POST .../complete/`) with `{ rollout_decision: "control" }` permanently freezes historical results and resets to control before launching a clean v2 experiment.
   - Exposcope never performs any Flagsmith write without explicit human confirmation via `approve()` (default: No; CI mode always refuses).
