# Troubleshooting

Every entry here is either something that happened while building Exposcope, recorded in the repo, or an error message the code prints, with the condition that triggers it. The source is named in each row. The CLI prints its errors as `Error: <message>` and exits 1.

## Installing and building

| Symptom | Cause | Fix |
|---|---|---|
| A crawl fails as soon as Chromium should start, with Playwright saying the browser executable does not exist | Playwright's Chromium was never downloaded. `pnpm install` does not fetch it. The README's install step does (`pnpm exec playwright install chromium`) | `pnpm exec playwright install chromium`. If you keep browsers elsewhere, set `PLAYWRIGHT_BROWSERS_PATH` the same way for the install and the run. The exact wording of Playwright's error was not captured for this page |
| The same, inside a Docker image you built yourself | The Playwright image's bundled Chromium must match the `playwright` version in `pnpm-lock.yaml`, 1.65.1 (comment in `infra/docker/Dockerfile:9`). The root `Dockerfile` still uses 1.49.1 | Use `infra/docker-compose.demo.yml`, or move the root `Dockerfile`'s image to `v1.65.1-noble` |
| `Console build not found (apps/console/dist); serving the legacy table. Run \`pnpm build\` first.` | `exposcope ui` found no built console (`packages/cli/src/index.ts:603`) | `pnpm build` |
| `build-static-site: no console build at ...; run \`pnpm build\` first` or `packages/cli is not built` | The static build reads the built console and `packages/cli/dist/console-api.js` (`scripts/build-static-site.mjs:29-32`) | `pnpm build`, then `node scripts/build-static-site.mjs` |
| `build-static-site: runs directory not found: ...` | `STATIC_RUNS_DIR` points at a folder that does not exist | Unset it to use `examples/runs` |

## Starting: ports

| Symptom | Cause | Fix |
|---|---|---|
| `Port 4791 is busy. Set EXPOSCOPE_UI_PORT to another port.` | `pnpm demo` and `pnpm demo:replay` refuse to share the console port (`scripts/demo.mjs:61`) | `EXPOSCOPE_UI_PORT=4891 pnpm demo:replay` |
| `Brewbox did not start on :5173. Is the port taken? Set BREWBOX_PORT.` | Brewbox's Vite server runs with `--strictPort`, so it exits when 5173 is taken (`scripts/demo.mjs:77`) | `BREWBOX_PORT=5183 pnpm demo`. The same variable moves the port in `exposcope.yml`, so `BREWBOX_PORT=5183 pnpm bug-lab` works too |
| `Timed out waiting for app server command "pnpm --filter brewbox exec vite --port 5173 --strictPort" at http://localhost:5173` | `exposcope run` started `app.start`, and nothing answered within 25 seconds (`packages/cli/src/pipeline.ts:247`). With `--strictPort` that usually means the port is taken, and Vite exited | Set `BREWBOX_PORT` (or `BREWBOX_CLOUD_PORT` for `exposcope.cloud.yml`, `PAYPAL_PORT` for the PayPal app) to a free port |
| `Target app at "..." is not reachable. Start it manually or set \`app.start\` in exposcope.yml.` | The app is down, and either `--no-start` was passed or the config has no `app.start` (`packages/cli/src/pipeline.ts:197`) | Start the app, or drop `--no-start` |
| Docker will not start a demo service because its port is already allocated | Another Flagsmith, often the one from `infra/docker-compose.yml`, already holds 8000. The demo also publishes 5183 and 4791 | `FLAGSMITH_PORT=8100 BREWBOX_PORT=5193 EXPOSCOPE_UI_PORT=4891 docker compose -f infra/docker-compose.demo.yml up --build`, the README's own example |
| The console opened on a port you did not ask for | `exposcope ui` (and `record-server`, and the `run --watch` stream) move to a random free port when theirs is taken (`packages/cli/src/ui.ts:324-328`) | Read the URL it prints, or free the port |

## Starting: configuration and Flagsmith

| Symptom | Cause | Fix |
|---|---|---|
| ``Missing environment variable `FLAGSMITH_API_KEY` referenced at `flagsmith.apiKey` `` (or `FLAGSMITH_ENVIRONMENT_KEY` at `flagsmith.environment`) | The config uses `${VAR}` with no fallback, and the variable is unset **or empty** (`packages/core/src/config.ts:164`). Usually `infra/bootstrap.sh` has not run, so `infra/flagsmith.env` does not exist. In the GitHub Action, the default empty `api-key` input causes it | Run `./infra/bootstrap.sh`, or set the variable. On Cloud, use `exposcope.cloud.yml`, which has no `apiKey` |
| `EXPOSCOPE_ENV_FILE points at "...", which does not exist.` | The path is resolved from the current directory (`packages/cli/src/env.ts:17`) | Run from the repo root, or give an absolute path |
| `No Flagsmith experiment found for feature "free_shipping_banner". Run your Flagsmith setup script or create one first.` | Flagsmith is up, and the experiment the config names does not exist in that environment (`packages/cli/src/pipeline.ts:151`) | `./apps/brewbox/scripts/setup-experiments.sh` for self-hosted, `./apps/brewbox/scripts/setup-cloud.sh` for Cloud |
| `Flagsmith is not reachable on :8000.` | `pnpm demo` checks for the self-hosted stack first (`scripts/demo.mjs:72`) | `docker compose -f infra/docker-compose.yml up -d`, then `./infra/bootstrap.sh` once. Or `pnpm demo:replay`, which needs no Flagsmith |
| `ERROR logging in as admin@exposcope.local: 400 ...` from `bootstrap.sh` | Flagsmith already has users, so the script logs in instead of creating the admin, and these credentials are not theirs (`infra/bootstrap.sh:83-86`) | Set `EXPOSCOPE_ADMIN_EMAIL` and `EXPOSCOPE_ADMIN_PASSWORD` to that account, or start from an empty database with `docker compose -f infra/docker-compose.yml down -v` (this deletes all Flagsmith data) |
| The Flagsmith CLI says the key "holds a legacy user authtoken, which is not supported" | A personal token was put in `FLAGSMITH_API_KEY`. Flagsmith CLI v2.0.0 accepts only a Master API key there. As `FLAGSMITH_ACCESS_TOKEN`, Cloud answers `401` ([flagsmith.md](flagsmith.md#authentication-personal-token-vs-api-key), [cloud evidence](evidence/cloud/README.md#auth-path-used)) | Put the personal token in `EXPOSCOPE_USER_TOKEN` and leave `FLAGSMITH_API_KEY` empty. Exposcope then uses the CLI only for `flagsmith evaluate`. Flagsmith writes still need a Master API key |
| Flagsmith CLI calls return `405`, or HTML starting with `<` | `FLAGSMITH_API_URL` included `/api/v1/`. The CLI wants the host root ([DECISIONS.md](../DECISIONS.md), D-007) | `FLAGSMITH_API_URL=http://localhost:8000`. Exposcope strips the suffix for its own calls; this bites when you run `flagsmith` by hand |
| On Cloud, turning the feature on with the self-hosted script's `PUT .../featurestates/<id>/` has no effect | New Cloud environments use v2 feature versioning ([flagsmith.md](flagsmith.md#what-differs-from-self-hosted)) | Use `./apps/brewbox/scripts/setup-cloud.sh`: it creates the feature disabled and lets the experiment rollout turn it on |

## Using it

| Symptom | Cause | Fix |
|---|---|---|
| `/exposures/` or `/results/` reads `null`, or older numbers than the crawl you just ran | Flagsmith refreshes them at most about every 5 minutes, and Cloud computes them asynchronously (README Known Limitations, [flagsmith.md](flagsmith.md#managed-warehouse)) | Wait, then `node scripts/check-cloud-results.mjs --refresh`, which respects the throttle. On self-hosted, the Postgres cross-check does not wait for this |
| `srm_p_value` is `null` in Flagsmith's `/results/` | Flagsmith `2.295.2` returns `null` when the expected shares fall back to environment defaults (README Known Limitations) | Nothing to fix. Exposcope computes its own chi-squared SRM preview next to it |
| `Refused in CI mode: writes require interactive human approval.` in `.exposcope/audit.log`, and the command prints `"executed": false` | `--ci` was passed, or `EXPOSCOPE_CI=1` is set in the environment (`packages/agent/src/approve.ts:70`). The root `Dockerfile` and the GitHub Action set it | Run the write from a terminal without either. The refusal is the design: CI never writes |
| `Non-interactive terminal without confirmation; default answer is No.` | stdin is not a terminal, for example piped or in a script, and `--yes` was not passed (`packages/agent/src/approve.ts:87`) | Run it in a terminal and type the confirmation. `--yes` exists for automation and tests |
| `--yes` was passed and it still asks | `--yes` only applies when stdin is not a terminal (`packages/agent/src/approve.ts:110`) | Type the confirmation |
| `Run audit file not found at ".../.exposcope/runs/<id>/audit.json". Run \`exposcope run\` first.` | `fix --run` looks under the current directory's `.exposcope/runs` (`packages/cli/src/index.ts:374`) | Run `fix` from the directory you ran `run` in, with an existing run ID |
| `Fix verification failed: no branch was pushed and no PR was opened.` | After the codemods, the re-crawl found the arms' exposure rates more than `--max-exposure-gap` points apart (default 10). Pushing would bias the experiment (`packages/agent/src/pr.ts:316`) | Read the per-arm table it prints. The README's Known Limitations notes the case of an empty control slot, where the PR lists a `minHeight` step |
| `Experiment #12 ("...") is "running", expected "created" for gated start.` | `start` only starts experiments still in `created` (`packages/lifecycle/src/actions.ts:420`) | For a running experiment use `pause` or `restart` |
| The console's `/live` page stays on its idle screen | No `run --watch` stream on `127.0.0.1:4790`. If 4790 was taken, the stream moved to a random port and printed it (`packages/cli/src/watch.ts:134-139`). On the static site there is never a stream (`scripts/build-static-site.mjs:7-8`) | Run `pnpm exposcope run --watch` and keep it running. If it printed another port, start the console with `pnpm exposcope ui --watch-url http://127.0.0.1:<port>` |
| A console page shows "This page did not load" | A page's code chunk failed to load, after a rebuild or while the Vite dev server re-bundles, for instance after a dependency change. The console reloads once by itself and shows this if the second load fails too (`apps/console/src/App.tsx:22-41`) | Press **Reload**, or hard-refresh (Ctrl+Shift+R) to drop the cached chunks. With `pnpm --filter console dev`, restart the dev server after changing dependencies |

## Telling failures apart

**"Not reachable" against "timed out".** `Target app ... is not reachable` means Exposcope did not try to start the app. `Timed out waiting for app server command` means it ran `app.start` and nothing answered. With `--strictPort`, a taken port gives the second one.

**A taken port that answers.** Exposcope only checks that something answers on the app's URL with a status below 500 (`packages/cli/src/pipeline.ts:175-185`). If another program holds 5173, Exposcope crawls that program, and every finding is about the wrong app. `pnpm demo` warns with `Using the app already listening on :5173 (set BREWBOX_PORT if that is not Brewbox)`. If a run has no sessions where you expect them, check what is on the port.

**A declined write against a failed write.** A declined approval exits 0 and prints JSON with `"executed": false`, `"paused": false`, `"updated": false` or `"started": false`, with the reason in `.exposcope/audit.log`. A write that was approved and then failed exits 1 with `Error:`. For `restart`, an error saying v1 is "safely completed as control" means step 1 went through and v2 did not: do not run step 1 again.

**Stale numbers from Flagsmith against a bug.** If Exposcope's crawl counts and Flagsmith's `/exposures/` disagree within five minutes of a crawl, it is usually the refresh throttle. On self-hosted Flagsmith, the Postgres cross-check shows the raw events. The audit records which source it used in `crossCheck.warehouseSource`: `api-only` means it had no database.

## Getting more detail

There is no verbose flag. What there is:

| Where | What |
|---|---|
| `.exposcope/runs/<runId>/cli-calls.log` | Every Flagsmith CLI call in that run, with its duration and any error |
| `.exposcope/flagsmith-calls.log` | Flagsmith CLI calls made outside a run |
| `.exposcope/runs/<runId>/sessions.ndjson` | One line per browser session: identity, profile, what was visible, what was sent |
| `.exposcope/runs/<runId>/audit.json` and `report/index.html` | The findings and the full report |
| `.exposcope/audit.log` | Every approval decision and every approved write |
| `docker compose -f infra/docker-compose.demo.yml logs setup` (or `exposcope`, `brewbox`, `flagsmith`) | The Docker demo's services |

All of these have known secrets redacted. For a bug report, include the command, the `Error:` line, the run ID, Flagsmith's version (self-hosted or Cloud, see [infra/VERSIONS.md](../infra/VERSIONS.md)), `cli-calls.log`, and `audit.json` if the run got that far.
