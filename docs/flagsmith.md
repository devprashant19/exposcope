# Flagsmith Integration Reference

This document summarizes the exact **Flagsmith** contracts, quirks, and verified behaviors that Exposcope builds on.

## Verified Versions

- **Self-Hosted Flagsmith**: `docker.flagsmith.com/flagsmith/flagsmith:2.295.2` + `postgres:15.5-alpine` (`infra/docker-compose.yml`)
- **Flagsmith CLI**: `v2.0.0` (`flagsmith evaluate`, `flagsmith api`, `flagsmith project`)
- **Flagsmith JS SDK**: `@flagsmith/flagsmith` `12.6.0`
- **Flagsmith Python SDK**: `>= 6.3.0`

## Verified API & SDK Behaviors

1. **CLI URL Requirement (`FLAGSMITH_API_URL`)**
   - `flagsmith evaluate` and `flagsmith api` expect the **host root** (e.g. `http://localhost:8000`), _without_ `/api/v1/`.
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
   - `results/` returns every attached metric (`metric_id: 5` is the `Seen:` metric in [evidence/phase-08/e1-results-snapshot.json](evidence/phase-08/e1-results-snapshot.json)), but the `2.295.2` experiment results UI renders only `metrics[0]` ([flagsmith-seen-results.png](evidence/phase-08/flagsmith-seen-results.png)); the metric shows on the Metrics page ([flagsmith-metrics-seen.png](evidence/phase-08/flagsmith-metrics-seen.png)).

5. **Safe Lifecycle Rules**
   - Completing an experiment (`POST .../complete/`) with `{ rollout_decision: "control" }` permanently freezes historical results and resets to control before launching a clean v2 experiment.
   - Exposcope never performs any Flagsmith write without explicit human confirmation via `approve()` (default: No; CI mode always refuses).

### Feature Health Reporting

`exposcope run --report-health` ([`packages/lifecycle/src/health.ts`](../packages/lifecycle/src/health.ts))

- `GET .../projects/{id}/feature-health/providers/` lists providers; if there is no `Webhook` provider, `POST .../projects/{id}/feature-health/providers/` with `{ "name": "Webhook" }` creates one and returns its `webhook_url`.
- Each audited feature is then posted to the provider's signed `/api/v1/feature-health/...` webhook as `{ feature, environment, status, reason }`. `status` is `unhealthy` when the score is below `thresholds.failBelowScore`, `healthy` otherwise. `reason.text_blocks` carries the score, the threshold and the highest-severity finding (for example `XS-01 (high)`).
- Enforced in code: only the `Development` environment is accepted. Any other environment makes the command fail before any provider or webhook call.
- Every write goes through `approve()`. The audit log redacts the environment key and the webhook URL.
- Evidence: [flagsmith-feature-health-unhealthy.png](evidence/feature-health/flagsmith-feature-health-unhealthy.png).

## Flagsmith Cloud

Exposcope also runs against Flagsmith Cloud. Everything below was verified on 2026-11-26 against `api.flagsmith.com` (`GET /version/` reports `image_tag: 2.295.2`, `is_saas: true`, the same version as the self-hosted pin). Evidence: [`docs/evidence/cloud/`](evidence/cloud/README.md).

### Endpoints

| Purpose                                                       | Cloud URL                                     | Notes                                                                       |
| ------------------------------------------------------------- | --------------------------------------------- | --------------------------------------------------------------------------- |
| Admin REST (experiments, metrics, `/exposures/`, `/results/`) | `https://api.flagsmith.com/api/v1/`           | `flagsmith.apiUrl` in `exposcope.cloud.yml`                                 |
| Browser SDK flags (`/identities/`)                            | `https://edge.api.flagsmith.com/api/v1/`      | Edge API; `api.flagsmith.com/api/v1/` also works                            |
| Events (`$flag_exposure`, `trackEvent`)                       | `https://events.api.flagsmith.com/`           | JS and Python SDKs append `v1/events`; returned `202` for every crawl batch |
| CLI (`flagsmith evaluate`)                                    | `FLAGSMITH_API_URL=https://api.flagsmith.com` | Host root, as on self-hosted (the CLI default)                              |

### Authentication: personal token vs Api-Key

- **Personal token** (Account settings → Keys) is sent as `Authorization: Token <token>`. Exposcope reads it from `EXPOSCOPE_USER_TOKEN`; it worked for every admin call Exposcope makes (features, `mv-options/`, `experiment-metrics/`, experiments, `start/`, `/exposures/`, `/results/`, `refresh/`).
- **Organisation Api-Key** (Master API key) is sent as `Authorization: Api-Key <key>` (`FLAGSMITH_API_KEY`). When both are set, `FlagsmithRestClient` prefers the Api-Key. Leave `FLAGSMITH_API_KEY` empty when you only have a personal token.
- **Flagsmith CLI v2.0.0 does not accept a personal token.** With it in `FLAGSMITH_API_KEY`, the CLI refuses locally ("holds a legacy user authtoken, which is not supported"). In `FLAGSMITH_ACCESS_TOKEN` it is sent as a Bearer token and Cloud answers `401`. With a personal token, Exposcope therefore uses the CLI only for `flagsmith evaluate` (SDK API, `-e <client key>`, no admin credential) and makes admin calls through its REST client. `flagsmith api` against Cloud needs a Master API key or `flagsmith login`; we did not exercise that path.

### Managed warehouse

- Cloud stores experiment events in a managed warehouse: `GET /api/v1/environments/<key>/warehouse-connections/` returns one connection of type `flagsmith` with `total_events_received` and `last_event_received_at`. Its `status` stayed `created` throughout our run, while `/exposures/` and `/results/` already returned data.
- There is no SQL access, so `exposcope.cloud.yml` has no `databaseUrl`. The Postgres cross-check (`experimentation_sdkexperimentationevent`) is skipped and the audit records `crossCheck.warehouseSource: "api-only"` with a note; the comparison uses `/exposures/` and `/results/` only.
- Cloud computes `/exposures/` and `/results/` asynchronously, on `POST …/refresh/` (throttled to once per 5 minutes). In our run the B1 audit read `null` (no refresh yet); after a refresh at 17:01:58Z they held the crawl identities, and after a second refresh at 17:07:04Z they held all 380 identities (190 per arm) with inference. `scripts/check-cloud-results.mjs` reads them, and with `--refresh` respects the throttle from `refresh_requested_at`.

### What differs from self-hosted

- **No direct Postgres.** See above.
- **Feature versioning v2.** New Cloud environments have `use_v2_feature_versioning: true`, so the self-hosted script's `PUT …/featurestates/<id>/` toggle doesn't apply. `apps/brewbox/scripts/setup-cloud.sh` creates the feature disabled (so other environments, such as Production, never serve it) and relies on the experiment rollout: enrolled identities resolve with `reason: "TARGETING_MATCH; segment=experiment-<id>-rollout"` and `enabled: true`.
- **Edge identities.** The project uses Edge identities (`use_edge_identities: true`); every `flagsmith evaluate --identity` call creates one. Keep `plan.identitiesPerVariant` small on the Free plan.
- **Same experiment contract.** The experiment, metric and `mv-options/` payloads are byte-for-byte the ones used on self-hosted. The Cloud script always adds variant keys through `mv-options/`, so it never depends on nested `multivariate_options[].key`.
