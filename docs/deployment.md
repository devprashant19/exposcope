# Deployment Guide

Seven ways to run Exposcope, and they are not equal. Four were run by the author, and the container image in section 7 was built and run locally, then published as `ghcr.io/devprashant19/exposcope:1.0.0`: the replay console, the Docker demo, self-hosted Flagsmith with the CLI, and Flagsmith Cloud with the CLI. The static console is live at https://exposcope.vercel.app. The GitHub Action is written and has never been run, and reading it shows problems listed under [What does not work](#what-does-not-work).

Exposcope is a local tool. **Nothing here is meant to face the internet** except the static console, which holds only the committed example runs.

Versions to install are in the README ([Quick Start](../README.md#quick-start)) and [infra/VERSIONS.md](../infra/VERSIONS.md). Variables are on [environment.md](environment.md). Commands are on [cli.md](cli.md).

## 1. Demo

```bash
pnpm install
pnpm demo:replay
```

`scripts/demo.mjs` builds once if `packages/cli/dist` or `apps/console/dist` is missing, then runs `exposcope ui` over `examples/runs` on port 4791 (`EXPOSCOPE_UI_PORT` to change it). Needs Node and pnpm only: no browser download, no keys. It stops with `Port 4791 is busy` rather than picking another port.

## 2. One-command Docker demo

```bash
docker compose -f infra/docker-compose.demo.yml up --build
```

Needs Docker with Compose (the file uses `include` and the `!reset` and `!override` tags). Nothing on the host but Docker. What it starts, from `infra/docker-compose.demo.yml` and `infra/docker/Dockerfile`:

| Service                                                           | What it does                                                                                                                                                                               | Host port                                                                                  |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| `postgres`, `migrate-db`, `flagsmith`, `flagsmith-task-processor` | Self-hosted Flagsmith, the same services as `infra/docker-compose.yml`                                                                                                                     | Flagsmith only, `FLAGSMITH_PORT` (8000). Postgres and the task processor are not published |
| `setup`                                                           | One shot: runs `infra/bootstrap.sh` and `apps/brewbox/scripts/setup-experiments.sh` against the container. Keys go to the `demo-env` volume, never into the repo                           | none                                                                                       |
| `brewbox`                                                         | The demo store as a static build behind nginx, with `/api` proxied to Flagsmith                                                                                                            | `BREWBOX_PORT` (5183)                                                                      |
| `exposcope`                                                       | Serves the console, runs one audit of planted bug B1 with `--watch`, then keeps the console up. Playwright image with Chromium, plus Flagsmith CLI v2 checked against its release checksum | `EXPOSCOPE_UI_PORT` (4791)                                                                 |

Open the console's `/live` while the audit runs. The URLs, the Flagsmith login and the measured first-run time are in the README's [One-command demo](../README.md#one-command-demo-docker).

- Ports taken: `FLAGSMITH_PORT=8100 BREWBOX_PORT=5193 EXPOSCOPE_UI_PORT=4891 docker compose -f infra/docker-compose.demo.yml up --build`.
- Console only, no audit at start: `EXPOSCOPE_DEMO_AUDIT=0`.
- Reset: `docker compose -f infra/docker-compose.demo.yml down -v`. This deletes the Flagsmith database and the generated keys.
- **Audit runs live inside the `exposcope` container** (`/app/.exposcope/runs`), on no volume. `down` removes them.

## 3. Self-hosted Flagsmith and the local CLI

The development setup: Flagsmith in Docker, Exposcope and the app on the host.

```bash
pnpm install
pnpm exec playwright install chromium
pnpm build
docker compose -f infra/docker-compose.yml up -d
./infra/bootstrap.sh
./apps/brewbox/scripts/setup-experiments.sh
pnpm exposcope run --all --xray --watch --no-llm
pnpm exposcope ui
```

On Windows PowerShell the two setup scripts have `.ps1` twins: `infra/bootstrap.ps1` and `apps/brewbox/scripts/setup-experiments.ps1`.

- `bootstrap.sh` is idempotent. It creates the admin, organisation, project, environments and a Master API key, and writes `infra/flagsmith.env` (git-ignored, mode 600), which the CLI then reads by itself.
- `exposcope run` starts Brewbox through `app.start` in `exposcope.yml` when nothing answers on its port, and stops it at the end.
- For your own app, write a config with `pnpm exposcope init` and point `-c` at it.

**`infra/docker-compose.yml` is for local use only.** Postgres uses Flagsmith's documented default dev password, which is why it is published on `127.0.0.1:5432` only. Flagsmith (`8000`) and the task processor (`8001`) are published on every interface, with `DJANGO_SECRET_KEY: local-dev-only-secret-change-in-prod` and `ALLOW_REGISTRATION_WITHOUT_INVITE: 'true'`: anyone who can reach the machine on port 8000 can register an account. Do not run this file on a shared network or a server.

## 4. Flagsmith Cloud and the local CLI

```bash
./apps/brewbox/scripts/setup-cloud.sh
pnpm --filter brewbox exec vite --mode cloud --port 5175 --strictPort
EXPOSCOPE_ENV_FILE=infra/flagsmith.cloud.env pnpm exposcope run -c exposcope.cloud.yml --query-extra lab=B1 --xray --no-llm
node scripts/check-cloud-results.mjs --refresh
```

Before the first command, fill `infra/flagsmith.cloud.env` (git-ignored) with the Development environment's client-side key, a personal API token and the project ID: [environment.md](environment.md#a-minimal-file). `setup-cloud.sh` refuses an environment named Production unless `EXPOSCOPE_ALLOW_PRODUCTION=1`, and logs every call to `docs/evidence/cloud/calls.log`.

Run the Vite server in its own terminal. `EXPOSCOPE_ENV_FILE` keeps the self-hosted `infra/flagsmith.env` out of the Cloud run. Cloud computes results later, so the last command is for minutes afterwards. Why each step is shaped this way, the endpoints and the measured run: [flagsmith.md](flagsmith.md#flagsmith-cloud) and [docs/evidence/cloud/](evidence/cloud/README.md).

Cost: no call in the measured Cloud run returned 402 or 403, the plan-limit answers ([usage and limits](evidence/cloud/README.md#usage-and-limits)). Every `flagsmith evaluate` creates an Edge identity, so keep `plan.identitiesPerVariant` small on the Free plan.

## 5. In CI with the GitHub Action

`action/action.yml` is a composite action. `exposcope` is not published to npm, so the action builds it from its own checkout (`pnpm install --frozen-lockfile`, then `pnpm --filter exposcope... --filter @exposcope/action... build`, 17 s in a measured clean clone) and installs the Chromium that its pinned Playwright expects. It then runs `run --ci` with `EXPOSCOPE_CI=1`, writes JSON, SARIF and Markdown, upserts a sticky PR comment, uploads the SARIF to Code Scanning, and uploads `.exposcope/runs/` as an artifact. The gate step decides pass or fail: it fails the job below `fail-below-score` or when the audit wrote no report, and it runs even when the audit step failed, so a failing run still gets its PR comment.

| Input                        | Default         | What                                |
| ---------------------------- | --------------- | ----------------------------------- |
| `environment-key`            | required        | Becomes `FLAGSMITH_ENVIRONMENT_KEY` |
| `api-key`                    | empty           | Becomes `FLAGSMITH_API_KEY`         |
| `config`                     | `exposcope.yml` | Config path                         |
| `fail-below-score`           | 80              | Fails the check below this score    |
| `github-token`               | `github.token`  | For the PR comment                  |
| `upload-sarif`, `comment-pr` | `true`          | Turn those steps off                |

Outputs: `score`, `sarif-path`, `passed`. It needs the app under test reachable from the runner, and a Flagsmith the runner can reach. **It can never write to Flagsmith or push**: `EXPOSCOPE_CI=1` makes `approve()` refuse.

[`.github/workflows/action-selftest.yml`](../.github/workflows/action-selftest.yml) exercises `./action` on every push and pull request (green run: [`46170006036`](https://github.com/devprashant19/exposcope/actions/runs/46170006036), passing at threshold `50`, failing at threshold `80`, and passing with an empty `api-key` input against `exposcope.yml`). `.github/workflows/ci.yml` runs build, typecheck, lint, unit tests and a gitleaks scan. See [What does not work](#what-does-not-work) for remaining limits.

## 6. The static console on Vercel

Live at https://exposcope.vercel.app. Built from the committed runs in `examples/runs`.

1. Import the repository in Vercel.
2. On the import screen, set **Application Preset to "Other"**, not "Services". The repo holds several apps and a root `Dockerfile`, and Vercel's guess is wrong for this repo.
3. Keep the other settings: `vercel.json` sets them.

What `vercel.json` sets:

| Setting  | Value                                                                                                   |
| -------- | ------------------------------------------------------------------------------------------------------- |
| Install  | `pnpm install --frozen-lockfile`                                                                        |
| Build    | `pnpm --filter exposcope... build && pnpm --filter console build && node scripts/build-static-site.mjs` |
| Output   | `apps/console/dist`                                                                                     |
| Rewrites | each `/api/*` URL the console calls to a JSON file under `/data/`, and every other path to `index.html` |

`scripts/build-static-site.mjs` imports the same functions `exposcope ui` uses (`packages/cli/dist/console-api.js`), writes each API answer into `dist/data/`, and copies the run artifacts to `dist/runs/`. It drops references to screenshots that were never packed. `STATIC_RUNS_DIR` picks another runs folder.

To check a build locally:

```bash
pnpm build
node scripts/build-static-site.mjs
```

Then serve `apps/console/dist` with the same rewrites as `vercel.json`. The script's header says any static host with rewrites works. Only Vercel has been tried.

**On the static site, Live cannot stream.** There is no crawl to watch: `/api/live/status` always answers `active: false`, and Live replays recorded runs. Streaming needs `exposcope run --watch` and `exposcope ui` on your machine.

## 7. CLI container image (Dockerfile / GHCR)

The root `Dockerfile` builds a CLI-only, read-only image: Node 22 build stage, then the Playwright `v1.65.1-noble` image (Chromium) with Flagsmith CLI `2.0.0` checked against its release checksum. It sets `EXPOSCOPE_CI=1`, so `approve()` refuses every write. The entrypoint is the `exposcope` CLI and the default command is `--help`.

`.github/workflows/docker-publish.yml` publishes `ghcr.io/devprashant19/exposcope` (linux/amd64) on `v*` tag pushes, and can also be started by hand (`workflow_dispatch`). The `v1.0.0` tag published `1.0.0`, `1.0`, `latest` and `sha-aba72d4` (run 46166138898, 28 Nov 2026).

Verified locally against Brewbox (Flagsmith on port 8000, Brewbox on 5173): the image built, and this `docker run` audit passed:

```bash
docker build -t ghcr.io/devprashant19/exposcope:local .
docker run --rm --init --shm-size=1gb \
  --add-host=host.docker.internal:host-gateway \
  -e FLAGSMITH_ENVIRONMENT_KEY="$FLAGSMITH_ENVIRONMENT_KEY" \
  -e EXPOSCOPE_FLAGSMITH_URL=http://host.docker.internal:8000 \
  ghcr.io/devprashant19/exposcope:local \
  run --url http://host.docker.internal:5173 -f free_shipping_banner --no-llm --ci
```

It scored `100/100` across 40 identities × 4 profiles. `--url` needs no `exposcope.yml`; see [cli.md](cli.md#exposcope-run). Runs are written inside the container; mount a volume on `/work/.exposcope` to keep them.

## What does not work

- **The root `Dockerfile` for anything but read-only audits.** It builds a CLI-only image on the Playwright 1.65.1 image with the Flagsmith CLI v2, and sets `EXPOSCOPE_CI=1`, so every write is refused. See [section 7](#7-cli-container-image-dockerfile--ghcr). For the full demo use the Docker demo above.
- **Flagsmith writes on Cloud with only a personal token.** Writes go through `flagsmith api`, which needs a Master API key (`FLAGSMITH_API_KEY`); a Development-only Cloud write (`exposcope annotate` on experiment `694`) is verified with a Master API key in [write-annotate.md](evidence/cloud/write-annotate.md). See [cli.md](cli.md#verified-write-runs--remaining-limits).
- **A public deployment of the console with real runs.** `exposcope ui` has no authentication. Run artifacts include screenshots of your app. Bind it to `127.0.0.1`, the default.
- **Live streaming on the static site**, as above.

## Health

`exposcope ui` answers `GET /api/health`. A real response, with the path shortened:

```console
$ curl -s http://127.0.0.1:4791/api/health
{"ok":true,"runsDir":"<repo>/examples/runs","console":true}
```

`"console": false` means `apps/console/dist` was not built, and the server is showing its plain table. `GET /api/live/status` says whether a `run --watch` stream is up:

```json
{
  "active": false,
  "watchUrl": "http://127.0.0.1:4790",
  "command": "exposcope run --all --watch --xray"
}
```

On the static site, `/api/health` is the file `scripts/build-static-site.mjs` writes: `{"ok":true,"static":true}`.

In the Docker demo, `docker compose -f infra/docker-compose.demo.yml ps` shows each service's healthcheck: Flagsmith's `/health/liveness/`, Brewbox's page on 5183, and the console's `/api/health`. When the start-up audit ends, the `exposcope` container writes the run ID and the audit's exit code to `/app/.exposcope/demo-audit.done` (`infra/docker/exposcope-demo.sh`). The healthchecks are read from the files, and the commands in this section other than the `curl` were not run for this page.
