# Phase 0 Verification Spikes (S1–S4)

Scripts proving the four core assumptions against real self-hosted Flagsmith (`http://localhost:8000`) and `@flagsmith/flagsmith` + Playwright:

1. `s1-events.mjs` — Can Playwright's `page.route('**/v1/events', ...)` intercept and parse the JS SDK's `$flag_exposure` POST payload?
2. `s2-planner.mjs` — Does `flagsmith evaluate spike_flag --identity spike-<n> --json` agree 50/50 with the browser JS SDK's `variant`?
3. `s3-cache.mjs` — Does rendering from cached flags (`cacheFlags: true`, delayed server fetch) skip `$flag_exposure` (`source !== SERVER`), matching `flagsmith-core.ts`?
4. `s4-exit-flush.mjs` — With default `flushInterval` (10s), are exposures lost on 3s close, and does `pagehide` / `visibilitychange` + `flushEvents()` actually deliver the POST?

Run from repo root (after `infra/bootstrap.sh` and `pnpm install`):

```bash
node spikes/run-all.mjs
```
