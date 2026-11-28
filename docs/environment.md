# Environment Configuration

With the default `exposcope.yml`, **two variables are required: `FLAGSMITH_ENVIRONMENT_KEY` and `FLAGSMITH_API_KEY`.** The config uses both as `${VAR}` with no fallback, so a missing or empty one stops every command that loads the config with `Missing environment variable`. You rarely type them: `infra/bootstrap.sh` creates both, with everything else the self-hosted flow needs, in `infra/flagsmith.env`, and the CLI loads that file by itself. Everything else is optional or has a default.

`pnpm demo:replay` and `exposcope ui`, `trend` and the static build need no variables at all.

Each variable below says what reads it, as `file:line`. The template is [`.env.example`](../.env.example).

## Where the files are

The CLI ([`packages/cli/src/env.ts`](../packages/cli/src/env.ts)) reads up to three files from the current directory, in this order:

1. `.env`
2. `.env.local`
3. `infra/flagsmith.env`, or, when `EXPOSCOPE_ENV_FILE` is set, that file **instead**.

**A variable that is already set always wins**: a file never overwrites the shell, and an earlier file wins over a later one. An `EXPOSCOPE_ENV_FILE` that does not exist is an error. Lines may start with `export `, and quotes around a value are stripped.

Replacing the third file rather than adding to it is deliberate: a Flagsmith Cloud run must not pick up the self-hosted Api-Key and Postgres URL from `infra/flagsmith.env` ([DECISIONS.md](../DECISIONS.md), D-017). `.env` and `.env.local` are still read in that case, so keep self-hosted keys out of them.

Then the config is loaded, and every `${VAR}` or `${VAR:-fallback}` in it is replaced from the environment ([`packages/core/src/config.ts`](../packages/core/src/config.ts)). **An empty value counts as unset**: `${VAR:-x}` gives `x`, and `${VAR}` with no fallback is an error that names the variable and where it is used, for example `` Missing environment variable `FLAGSMITH_API_KEY` referenced at `flagsmith.apiKey` ``.

Every command that loads the config does this before it contacts Flagsmith, so a missing variable fails at once. Secrets are never printed: Exposcope redacts the values of `FLAGSMITH_ENVIRONMENT_KEY`, `FLAGSMITH_API_KEY`, `FLAGSMITH_API_KEY_localhost_8000`, `EXPOSCOPE_USER_TOKEN`, `ANTHROPIC_API_KEY` and `GITHUB_TOKEN` from logs, reports and MCP output.

All of `infra/*.env`, `.env` and `.env.*` are git-ignored, except `.env.example`.

## Flagsmith connection

| Variable                           | Required                                       | Default                                                                | What                                                                                                                                                                                                                                                                                                                    |
| ---------------------------------- | ---------------------------------------------- | ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `FLAGSMITH_ENVIRONMENT_KEY`        | yes                                            | none                                                                   | The environment's client-side key. Read by `exposcope.yml:4`, `exposcope.cloud.yml:8`, `packages/action/src/index.ts:82`. Used for `flagsmith evaluate -e` and the REST calls. It ships in the app's browser bundle anyway, and Exposcope still redacts it                                                              |
| `FLAGSMITH_API_KEY`                | yes with `exposcope.yml`; leave empty on Cloud | none                                                                   | Organisation Master API key, sent as `Authorization: Api-Key`. Read by `exposcope.yml:5` and, when the config has no `apiKey`, `packages/cli/src/pipeline.ts:103`. **Secret.** Needed for every Flagsmith write, because writes go through `flagsmith api`                                                              |
| `FLAGSMITH_API_KEY_localhost_8000` | no                                             | none                                                                   | Written by `infra/bootstrap.sh`. When `FLAGSMITH_API_KEY` is unset and no `EXPOSCOPE_ENV_FILE` is given, it is copied into `FLAGSMITH_API_KEY` (`packages/cli/src/env.ts:43`). **Secret**                                                                                                                               |
| `EXPOSCOPE_USER_TOKEN`             | on Cloud, for admin reads                      | none                                                                   | Personal API token (Account settings, Keys), sent as `Authorization: Token`. Used only when there is no Api-Key (`packages/core/src/flagsmith/rest.ts:83`). Read at `packages/cli/src/pipeline.ts:104`. **Secret.** The Flagsmith CLI refuses it: [flagsmith.md](flagsmith.md#authentication-personal-token-vs-api-key) |
| `FLAGSMITH_DATABASE_URL`           | no                                             | the local Postgres from `infra/docker-compose.yml` (`exposcope.yml:7`) | Postgres URL for the warehouse cross-check on self-hosted Flagsmith. When it is unreachable, the audit falls back to the API and says so (`crossCheck.warehouseSource: "api-only"`). Contains a password: treat as **secret** outside local dev                                                                         |
| `EXPOSCOPE_FLAGSMITH_URL`          | no                                             | `http://localhost:8000`                                                | Flagsmith host for the admin and events URLs in `exposcope.yml:3` and `:6`. Set only by the Docker demo, to `http://flagsmith:8000`                                                                                                                                                                                     |
| `FLAGSMITH_REST_URL`               | no                                             | `https://api.flagsmith.com/api/v1/`                                    | Admin API URL in `exposcope.cloud.yml:7`; also read by `scripts/check-cloud-results.mjs:50` and `apps/brewbox/scripts/setup-cloud.sh`. `infra/bootstrap.sh` writes the self-hosted value                                                                                                                                |
| `FLAGSMITH_EVENTS_URL`             | no                                             | `https://events.api.flagsmith.com/`                                    | Events URL in `exposcope.cloud.yml:9`; also read by `apps/brewbox/scripts/seed-traffic.py`                                                                                                                                                                                                                              |
| `FLAGSMITH_API_URL`                | no                                             | `http://localhost:8000`                                                | Host root, without `/api/v1/`. Read by the setup and seed scripts. Exposcope itself sets it for each Flagsmith CLI call it runs, from `flagsmith.apiUrl` (`packages/core/src/flagsmith/cli.ts:41`), so a value in your shell does not change Exposcope's CLI calls                                                      |
| `FLAGSMITH_PROJECT_ID`             | for `setup-cloud.sh`                           | none                                                                   | Project ID. Required by `apps/brewbox/scripts/setup-cloud.sh:36`, read by `setup-experiments.sh`. Written by `infra/bootstrap.sh`                                                                                                                                                                                       |

## Running Exposcope

| Variable                   | Required | Default                       | What                                                                                                                                                                                                                        |
| -------------------------- | -------- | ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `EXPOSCOPE_ENV_FILE`       | no       | none                          | Env file to read in place of `infra/flagsmith.env`, for example `infra/flagsmith.cloud.env` (`packages/cli/src/env.ts:14`). `scripts/check-cloud-results.mjs` reads it too, with `infra/flagsmith.cloud.env` as its default |
| `EXPOSCOPE_CI`             | no       | unset                         | `1` makes `approve()` refuse every write (`packages/agent/src/approve.ts:70`). `run --ci` sets it; the root `Dockerfile` and the GitHub Action set it                                                                       |
| `ANTHROPIC_API_KEY`        | no       | none                          | With it, and without `--no-llm` or `--ci`, `run` asks Claude to explain the findings (`packages/agent/src/llm.ts:49`). This costs API credit. Nothing else uses it. **Secret**                                              |
| `GITHUB_TOKEN`             | no       | `github.token` in Actions     | The Action's fallback token for its sticky PR comment (`packages/action/src/index.ts:136`). `fix` opens PRs with `gh`, which uses its own login. **Secret**                                                                 |
| `NO_COLOR`                 | no       | unset                         | Any value turns off colour in the terminal report (`packages/report/src/terminal.ts:10`)                                                                                                                                    |
| `PLAYWRIGHT_BROWSERS_PATH` | no       | Playwright's own cache folder | Not read by Exposcope: it is Playwright's own variable, for where `playwright install` puts Chromium. The author set it to keep browsers on another drive ([DECISIONS.md](../DECISIONS.md), D-001)                          |

`USER` and `USERNAME` are read only as a fallback for the name written into `.exposcope/audit.log`, when `git config user.name` is empty.

## Ports and hosts

| Variable             | Required | Default                 | What                                                                                                                                                       |
| -------------------- | -------- | ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BREWBOX_PORT`       | no       | 5173                    | Brewbox port in `exposcope.yml:11-13` and `scripts/demo.mjs:20`. In the Docker demo it is the host port, default 5183 (`infra/docker-compose.demo.yml:47`) |
| `BREWBOX_HOST`       | no       | `localhost`             | Brewbox host in `exposcope.yml:11`. Set to `brewbox` by the Docker demo                                                                                    |
| `BREWBOX_CLOUD_PORT` | no       | 5175                    | The Cloud Brewbox in `exposcope.cloud.yml:14-17`                                                                                                           |
| `PAYPAL_PORT`        | no       | 5174                    | The PayPal tutorial app in `apps/paypal-example/exposcope.yml:8-10`                                                                                        |
| `EXPOSCOPE_UI_PORT`  | no       | 4791                    | Console port for `scripts/demo.mjs:19`, and the host port in the Docker demo                                                                               |
| `EXPOSCOPE_UI_HOST`  | no       | `127.0.0.1`             | Default for `exposcope ui --host` (`packages/cli/src/index.ts:593`). The demo image sets `0.0.0.0`                                                         |
| `EXPOSCOPE_UI_URL`   | no       | `http://127.0.0.1:4791` | Where the console's Vite dev server (`pnpm --filter console dev`) proxies `/api` and `/runs` (`apps/console/vite.config.ts:14`)                            |
| `FLAGSMITH_PORT`     | no       | 8000                    | Flagsmith's host port in the Docker demo only (`infra/docker/compose.demo-overrides.yml:10`)                                                               |

## The demo apps' browser build

Vite bakes these into the bundle at build or dev-server start. `apps/brewbox/scripts/setup-experiments.sh` writes them to `apps/brewbox/.env.local`, and `setup-cloud.sh` writes `apps/brewbox/.env.cloud.local` for `vite --mode cloud`. When `exposcope run` starts the app itself, it passes them to the app's process, filled from the config when unset (`packages/cli/src/pipeline.ts:207-210`). **An empty value counts as set there**, and Vite lets the process environment win over `.env` files, so an empty `VITE_FLAGSMITH_ENVIRONMENT_KEY=` line in your `.env` would hide the key in `apps/brewbox/.env.local`. That is why `.env.example` keeps these lines commented. This follows from the code and Vite's documented order, and was not run.

| Variable                         | Required                      | Default                         | What                                                                                                                                      |
| -------------------------------- | ----------------------------- | ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `VITE_FLAGSMITH_ENVIRONMENT_KEY` | yes, for the app to get flags | empty                           | Client-side key (`apps/brewbox/src/flagsmithClient.ts:40`, `apps/paypal-example/src/main.tsx`). Brewbox also takes `?env_key=` in the URL |
| `VITE_FLAGSMITH_API_URL`         | no                            | `http://localhost:8000/api/v1/` | SDK flags API (`apps/brewbox/src/flagsmithClient.ts:46`)                                                                                  |
| `VITE_FLAGSMITH_EVENTS_URL`      | no                            | `http://localhost:8000/api/`    | SDK events API (`apps/brewbox/src/flagsmithClient.ts:50`)                                                                                 |
| `VITE_LAB`                       | no                            | none                            | Planted bug to switch on in Brewbox, as `?lab=` does (`apps/brewbox/src/lab.ts:42`)                                                       |

## Docker demo

Set inside `infra/docker-compose.demo.yml`. You only choose the host ports above, and this one:

| Variable                 | Required | Default             | What                                                                                                                  |
| ------------------------ | -------- | ------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `EXPOSCOPE_DEMO_AUDIT`   | no       | 1                   | `0` skips the B1 audit the container runs at start, and only serves the console (`infra/docker/exposcope-demo.sh:27`) |
| `EXPOSCOPE_UI_HOST_PORT` | no       | `EXPOSCOPE_UI_PORT` | Set by compose so the container prints the URL you can open from the host                                             |

The container also gets `EXPOSCOPE_ENV_FILE=/demo-env/flagsmith.env`, `EXPOSCOPE_FLAGSMITH_URL`, `FLAGSMITH_DATABASE_URL`, `BREWBOX_HOST` and `BREWBOX_PORT` from compose. Those are described above.

## Setup scripts

Read by the bootstrap and setup scripts, not by the CLI.

| Variable                     | Required | Default                                            | What                                                                                                        |
| ---------------------------- | -------- | -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `FLAGSMITH_HOST`             | no       | `http://localhost:8000`                            | Flagsmith that `infra/bootstrap.sh:5` bootstraps                                                            |
| `EXPOSCOPE_ADMIN_EMAIL`      | no       | `admin@exposcope.local`                            | Admin account `infra/bootstrap.sh:8` creates on an empty Flagsmith, or logs in as when it already has users |
| `EXPOSCOPE_ADMIN_PASSWORD`   | no       | a local dev-only default in `infra/bootstrap.sh:9` | That account's password. **Change it** for anything other than a local stack                                |
| `EXPOSCOPE_CLOUD_ENV_FILE`   | no       | `infra/flagsmith.cloud.env`                        | Env file for `apps/brewbox/scripts/setup-cloud.sh:22`                                                       |
| `EXPOSCOPE_CLOUD_CALLS_LOG`  | no       | `docs/evidence/cloud/calls.log`                    | Where `setup-cloud.sh` logs each call as method, path and status                                            |
| `EXPOSCOPE_ALLOW_PRODUCTION` | no       | unset                                              | `1` lets `setup-cloud.sh` run against an environment named Production, which it refuses otherwise           |
| `EXPOSCOPE_PYTHON`           | no       | `.venv` Python, else `python3`                     | Python for `setup-cloud.sh`                                                                                 |
| `SEED_VISITORS`              | no       | 4000                                               | Visitors `apps/brewbox/scripts/seed-traffic.py` simulates                                                   |
| `SEED_MODE`                  | no       | `diluted`                                          | `diluted` (v1) or `fixed` (v2 with `seen_` events) for the seeder                                           |
| `SEED_CALLS_LOG`             | no       | none                                               | Optional call log for the seeder                                                                            |
| `STATIC_RUNS_DIR`            | no       | `examples/runs`                                    | Runs that `scripts/build-static-site.mjs:21` turns into the static site                                     |

`infra/bootstrap.sh` also writes `FLAGSMITH_PROD_ENVIRONMENT_KEY` and `FLAGSMITH_ORG_ID` into `infra/flagsmith.env`. Nothing in the repo reads them.

When Exposcope runs the Flagsmith CLI it sets `FLAGSMITH_API_URL`, `FLAGSMITH_API_KEY_<host>`, `FLAGSMITH_ENVIRONMENT` and `FLAGSMITH_ENVIRONMENT_KEY_<host>` for that process only, where `<host>` is the API host with every other character replaced by `_`. Do not set these yourself.

## A minimal file

For self-hosted Flagsmith, `infra/bootstrap.sh` writes this file for you. By hand, the smallest `.env` that runs `pnpm exposcope run` with the default config, with fake values:

```bash
FLAGSMITH_ENVIRONMENT_KEY=fake_client_key
FLAGSMITH_API_KEY=fake_master_api_key
```

For Flagsmith Cloud with `exposcope.cloud.yml`, in `infra/flagsmith.cloud.env`, then run with `EXPOSCOPE_ENV_FILE=infra/flagsmith.cloud.env`:

```bash
FLAGSMITH_ENVIRONMENT_KEY=fake_client_key
EXPOSCOPE_USER_TOKEN=fake_personal_token
FLAGSMITH_PROJECT_ID=12345
```

`FLAGSMITH_PROJECT_ID` is only for `setup-cloud.sh`. The full walk-through is in [flagsmith.md](flagsmith.md#flagsmith-cloud).
