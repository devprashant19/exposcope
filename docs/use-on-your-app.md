# Use Exposcope on your own app

This guide takes you from an empty folder to an audit of your own Flagsmith experiment, and then to a CI gate. Everything here is read-only: `init`, `run` and the GitHub Action never write to Flagsmith or push. For the full flag lists see [cli.md](cli.md); for the ways to run it see [deployment.md](deployment.md).

You need the Exposcope repo built (`pnpm install && pnpm build`, and `pnpm exec playwright install chromium`; see the README), a Flagsmith environment, and an app that fires `$flag_exposure` through a Flagsmith SDK.

## 1. Configure (`exposcope init`)

```bash
pnpm exposcope init --non-interactive \
  --app-url https://staging.example.com \
  --feature pricing_cta \
  --route /pricing \
  --api-url https://api.flagsmith.com/api/v1/
```

In a terminal, leave out `--non-interactive` and `init` asks for each value. It writes `exposcope.yml` with a comment above every section (`flagsmith`, `app`, `experiments`, `plan`, `profiles`, `thresholds`). If the file exists it stops; pass `--force` to overwrite.

- **`selector`** defaults to `[data-flag="<feature>"]`. Pass `--selector '<css>'` to point at your own element. If your markup has no stable marker, delete `selector` and set `visualDiff: true` on the experiment.
- **`flagsmith.apiUrl` and `eventsApiUrl`.** Self-hosted: `http://<host>/api/v1/`, with events on the same host under `/api/`. Flagsmith Cloud: `https://api.flagsmith.com/api/v1/`, with events at `https://events.api.flagsmith.com/`. `init` derives `eventsApiUrl` from `--api-url`.
- **Environment variables.** Values may use `${VAR}` (the run stops with `Missing environment variable` if it is unset or empty) or `${VAR:-fallback}`. The generated file uses `environment: ${FLAGSMITH_ENVIRONMENT_KEY}` and `apiKey: ${FLAGSMITH_API_KEY:-}`. The API key is optional for read-only runs, so a run works when only the environment key is set.
- **`app.identity.adapter`** says how each synthetic identity gets into your app. The generated file uses `query` with `param: fs_identity`.

| Adapter        | Required field  | What the crawler does                                                  |
| -------------- | --------------- | ---------------------------------------------------------------------- |
| `query`        | `param`         | Adds `?<param>=<identity>` to the URL                                  |
| `localStorage` | `key`           | Sets that localStorage key before the page loads                       |
| `cookie`       | `cookieName`    | Sets that cookie                                                       |
| `custom`       | `customSnippet` | After load, runs your snippet with `{{identity}}` replaced             |
| `sdk`          | none            | After load, calls `window.flagsmith.identify(<identity>)` if it exists |

Your app has to read the identity from that place and pass it to Flagsmith; Exposcope does not change your code.

## 2. Run against any URL

Set `app.baseUrl` (and `app.readyUrl`, if different) to where your app is: localhost, a Docker container, or a live staging or preview URL. Before crawling, Exposcope requests `readyUrl`. If it answers with a status below 500, Exposcope uses it as is and never runs `app.start`. For an external URL leave `app.start` out. For a local app add `start: <command>`; it only runs when the URL is not up. `--no-start` forbids starting it, and the run fails if the URL is unreachable.

```bash
export FLAGSMITH_ENVIRONMENT_KEY=<your client-side environment key>

pnpm exposcope run -f pricing_cta --profile no-scroll,half,full --xray --no-llm
```

- `-f, --feature <name>` audits one experiment; `--all` audits every experiment in the file.
- `-p, --profile <list>` picks crawl profiles, comma-separated.
- `--xray` captures X-ray overlay screenshots.
- `--no-llm` skips the optional Claude help. Everything still runs with no `ANTHROPIC_API_KEY`.

No `exposcope.yml` yet? Pass the URL and the feature, and set `FLAGSMITH_ENVIRONMENT_KEY`. The config is built from the flags (`--route` and `--selector` refine it; the selector defaults to `[data-flag="<feature>"]`):

```bash
export FLAGSMITH_ENVIRONMENT_KEY=<your client-side environment key>
pnpm exposcope run --url https://preview.example.com -f pricing_cta --no-llm
```

The same works from the container image, which sets `EXPOSCOPE_CI=1` and so only reads: `docker run --rm --init --shm-size=1gb -e FLAGSMITH_ENVIRONMENT_KEY ghcr.io/devprashant19/exposcope run --url <url> -f <feature> --no-llm --ci`. Published as `ghcr.io/devprashant19/exposcope:1.0.0` and `latest` from the `v1.0.0` tag (see [deployment.md](deployment.md#7-cli-container-image-dockerfile--ghcr)). With an `exposcope.yml` present, `--url` replaces `app.baseUrl` and `app.readyUrl` and drops `app.start`.

Each run writes `.exposcope/runs/<runId>/`. Open `.exposcope/runs/<runId>/report/index.html` in a browser, or run `pnpm exposcope ui` and open http://127.0.0.1:4791.

Planning calls Flagsmith with synthetic `xs-<runId>-<n>` identities, so keep `plan.identitiesPerVariant` small on the Flagsmith Cloud free plan and prefer a test environment over production.

## 3. Read the score

The Exposure Integrity Score (0 to 100) is computed in `packages/core/src/estimate/score.ts`:

```
score = clamp(100 - sum(weight * rate * 100), 0, 100)
```

`rate` is the share of sessions a finding affects. Weights:

| Finding                            | Weight |
| ---------------------------------- | ------ |
| `XS-01`, `XS-02`, `XS-05`          | 0.6    |
| `XS-13`                            | 0.5    |
| `XS-03`, `XS-07`, `XS-10`, `XS-11` | 0.4    |
| `XS-04`, `XS-08`, `XS-09`          | 0.3    |
| `XS-06`, `XS-12`, `XS-14`          | 0      |

Findings of severity `info` cost nothing. `XS-06`, and `XS-12` when it is critical, cap the score at **20** whenever their rate is above zero, whatever else is found.

How to act on it:

- **80 or more** passes (the default `thresholds.failBelowScore` is 80): exposures match what was on screen, and it is safe to start the experiment.
- **Below 80** is a stop. `exposcope run --ci` exits with code `1`. Open the report, look at the dilution of each arm, and consider the corrected lift `Δ / (1 − d)`, which is an estimate, never a measured or significant result. To fix the code with codemods, run `pnpm exposcope fix <feature> --run <runId>`; pushing and opening a PR then need your approval.
- **20 or less** means attribution itself is broken (`XS-06` or a critical `XS-12`). Fix that before reading any result from the experiment.

## 4. Add the GitHub Action

```yaml
name: Exposure audit
on: pull_request

permissions:
  contents: read
  pull-requests: write
  security-events: write

jobs:
  exposcope:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - id: exposcope
        uses: devprashant19/exposcope/action@main
        with:
          environment-key: ${{ secrets.FLAGSMITH_ENVIRONMENT_KEY }}
          # api-key: ${{ secrets.FLAGSMITH_API_KEY }}   # optional
          config: exposcope.yml
          fail-below-score: '80'
          upload-sarif: 'true'
          comment-pr: 'true'
      - if: always()
        run: echo "score=${{ steps.exposcope.outputs.score }} passed=${{ steps.exposcope.outputs.passed }}"
```

| Input              | Default         | What                                |
| ------------------ | --------------- | ----------------------------------- |
| `environment-key`  | required        | Becomes `FLAGSMITH_ENVIRONMENT_KEY` |
| `api-key`          | empty           | Becomes `FLAGSMITH_API_KEY`         |
| `config`           | `exposcope.yml` | Config path                         |
| `fail-below-score` | `80`            | Fails the check below this score    |
| `upload-sarif`     | `true`          | Upload SARIF to Code Scanning       |
| `comment-pr`       | `true`          | Post or update a sticky PR comment  |

Outputs: `score`, `sarif-path`, `passed`.

- **Read-only.** The action sets `EXPOSCOPE_CI=1`, so the approval gate refuses every Flagsmith write and every push, and `--yes` does not change that.
- **Reachability.** The URL in `app.baseUrl` and your Flagsmith must be reachable from the runner. A preview URL has to exist before this job runs.
- **`api-key` and your config.** Shipped configs (`exposcope.yml`, `apps/paypal-example/exposcope.yml`, `apps/ssr-example/exposcope.yml`) and `exposcope init` use `${FLAGSMITH_API_KEY:-}` so read-only runs work when `api-key` is empty.
- **Verified on GitHub Actions.** [`.github/workflows/action-selftest.yml`](../.github/workflows/action-selftest.yml) runs `./action` on `ubuntu-latest` against a committed audit (score `55`: passes at threshold `50`, fails at `80`, and passes with an empty `api-key`; see [run `46170006036`](https://github.com/devprashant19/exposcope/actions/runs/46170006036)).
