# Command Line

One binary, `exposcope`, with 17 commands. Most of them only read: they evaluate identities, crawl the app and write files under `.exposcope/`. Five can change Flagsmith, and `fix` can push a branch and open a pull request. **Every one of those remote writes goes through `approve()`**, which shows the payload, defaults to No, and always refuses in CI.

The commands are registered in [`packages/cli/src/index.ts`](../packages/cli/src/index.ts) with commander. The flag tables below come from `--help` on the built CLI.

Run directly without installing via `npx` (Node >= 20):

```bash
npx -y exposcope --help
npx -y exposcope <command> --help
```

Or from the monorepo root after `pnpm build`:

```bash
pnpm exposcope --help
pnpm exposcope <command> --help
```

Environment variables are on [environment.md](environment.md). What the findings mean is on [findings.md](findings.md).

## Which commands write

| Command                                    | Flagsmith                                                                                                                                                                          | Git                                                                        | Local files                                                                   | Approval                                                                                 |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `init`                                     | none                                                                                                                                                                               | none                                                                       | writes the config file; refuses to overwrite an existing one unless `--force` | none                                                                                     |
| `plan`, `crawl`, `diagnose`, `run`, `xray` | reads; evaluating synthetic identities creates them in Flagsmith (Edge identities on Cloud: [flagsmith.md](flagsmith.md#what-differs-from-self-hosted))                            | none                                                                       | `.exposcope/runs/<runId>/`                                                    | none                                                                                     |
| `drift`, `trend`, `ui`, `mcp`              | reads                                                                                                                                                                              | none                                                                       | `trend --svg` writes an SVG                                                   | none                                                                                     |
| `record-server`                            | none, unless `--forward` passes batches on to a Flagsmith events URL                                                                                                               | none                                                                       | appends NDJSON                                                                | none                                                                                     |
| `fix`                                      | optional `--flag-disable` / `--flag-enable` / `--flag-value` / `--flag-weight` via `flagsmith flag update` (prints undo command)                                                   | a local branch and edits without approval; push and PR only after approval | edits source files                                                            | `flagsmith-write` (when flag options set), `push-branch`, then `open-pr`, all "type yes" |
| `restart --execute`                        | completes v1, creates and starts v2                                                                                                                                                | none                                                                       | audit log                                                                     | two approvals, each "type the experiment name"                                           |
| `start`                                    | starts the experiment, after installing the Seen metric if it is missing                                                                                                           | none                                                                       | audit log                                                                     | "type the experiment name", plus the metric's approval                                   |
| `annotate`                                 | updates the experiment hypothesis                                                                                                                                                  | none                                                                       | audit log                                                                     | "type yes"                                                                               |
| `pause`                                    | pauses the experiment                                                                                                                                                              | none                                                                       | audit log                                                                     | "type the experiment name"                                                               |
| `metrics install`                          | creates and attaches a metric                                                                                                                                                      | none                                                                       | audit log                                                                     | "type yes"                                                                               |
| `run --report-health`                      | Development only: creates the `Webhook` Feature Health provider if missing, then posts `healthy` / `unhealthy` per feature ([flagsmith.md](flagsmith.md#feature-health-reporting)) | none                                                                       | audit log                                                                     | "type yes", through `approve()`. Refused in `--ci`                                       |

How `approve()` decides ([`packages/agent/src/approve.ts`](../packages/agent/src/approve.ts)):

- With `--ci`, or `EXPOSCOPE_CI=1` in the environment, it refuses every write.
- When stdin is not a terminal and `--yes` was not passed, it refuses: the default answer is No.
- **`--yes` only takes effect when stdin is not a terminal.** In a terminal you are still prompted. `--yes` never works with `--ci`.
- Each decision, approved or not, is appended to `.exposcope/audit.log` with a SHA-256 hash of the preview it showed.

A declined approval is not an error. `restart`, `annotate`, `pause` and `metrics install` print their JSON result (`"executed": false`, `"paused": false` and so on) and exit 0.

**Flagsmith writes need the Flagsmith CLI.** They run as `flagsmith api ...` ([`packages/core/src/flagsmith/cli.ts`](../packages/core/src/flagsmith/cli.ts)), so the `flagsmith` binary (v2, see [infra/VERSIONS.md](../infra/VERSIONS.md)) must be on `PATH`, with an Api-Key. The Flagsmith CLI refuses a personal token. Reads fall back to REST when the binary is missing. Writes do not.

## `exposcope init`

Writes a starter `exposcope.yml`, asking for each value when run in a terminal.

| Flag                  | Default                         | What                                                              |
| --------------------- | ------------------------------- | ----------------------------------------------------------------- |
| `-c, --config <path>` | `exposcope.yml`                 | Where to write. If the file exists, `init` stops with exit code 1 |
| `--force`             | off                             | Overwrite an existing config file                                 |
| `--non-interactive`   | off                             | Skip the prompts and use the flags                                |
| `--api-url <url>`     | `http://localhost:8000/api/v1/` | Flagsmith admin API URL                                           |
| `--app-url <url>`     | `http://localhost:5173`         | Base URL of the app to crawl                                      |
| `--feature <name>`    | `free_shipping_banner`          | First experiment's feature                                        |
| `--route <path>`      | `/`                             | Route where the feature renders                                   |
| `--selector <css>`    | `[data-flag="<feature>"]`       | Element that shows the variant                                    |

`eventsApiUrl` follows `--api-url`: `https://events.api.flagsmith.com/` for Flagsmith Cloud (`api.` or `edge.api.flagsmith.com`), otherwise the same host with `/api/` (`eventsApiUrlFor` in `packages/cli/src/index.ts`).

## `exposcope plan`

Finds balanced synthetic identities (`xs-<runId>-<n>`) for each experiment arm, with `flagsmith evaluate`, or the REST SDK endpoint when the CLI is missing. Writes `.exposcope/runs/<runId>/plan.json`.

| Flag                       | Default                     | What                   |
| -------------------------- | --------------------------- | ---------------------- |
| `-c, --config <path>`      | `exposcope.yml`             | Config file            |
| `-f, --feature <name>`     | all in the config           | One feature only       |
| `-n, --identities <count>` | `plan.identitiesPerVariant` | Identities per variant |
| `--run-id <id>`            | generated                   | Run ID to write under  |

## `exposcope crawl`

Plans, then crawls the app with Playwright for every identity and profile, and writes `sessions.ndjson`. No diagnosis.

| Flag                       | Default                 | What                                                             |
| -------------------------- | ----------------------- | ---------------------------------------------------------------- |
| `-c, --config <path>`      | `exposcope.yml`         | Config file                                                      |
| `-f, --feature <name>`     | all                     | One feature only                                                 |
| `-p, --profile <profiles>` | the config's `profiles` | Comma-separated, for example `no-scroll,half,full`               |
| `-n, --identities <count>` | from config             | Identities per variant                                           |
| `--run-id <id>`            | generated               | Run ID                                                           |
| `--xray`                   | off                     | Save X-ray overlay frames                                        |
| `--watch`                  | off                     | Accepted, and `crawl` does not start a stream. Use `run --watch` |
| `--no-start`               | starts the app          | Do not run `app.start` when the app is down                      |
| `--query-extra <qs>`       | none                    | Appended to every URL, for example `lab=B1`                      |

## `exposcope diagnose`

Runs the `XS-01`..`XS-14` detectors on a run that already has sessions, and writes `audit.json` and the HTML report.

| Flag                  | Default         | What                                                           |
| --------------------- | --------------- | -------------------------------------------------------------- |
| `--run-id <id>`       | required        | Run under `.exposcope/runs/`                                   |
| `-c, --config <path>` | `exposcope.yml` | Config file                                                    |
| `--sarif <path>`      | none            | Also write SARIF 2.1.0                                         |
| `--md <path>`         | none            | Also write a Markdown summary                                  |
| `--json <path>`       | none            | Also write the audit JSON                                      |
| `--no-llm`            |                 | Accepted. `diagnose` never calls Claude, so it changes nothing |

Without `--run-id`, it exits 1:

```text
error: required option '--run-id <id>' not specified
```

## `exposcope run`

The whole audit: plan, crawl, diagnose, reports. Starts the app with `app.start` if nothing answers at `app.readyUrl`, and stops it afterwards.

| Flag                                             | Default                   | What                                                                                                                                                                                                                                                             |
| ------------------------------------------------ | ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `-c, --config <path>`                            | `exposcope.yml`           | Config file                                                                                                                                                                                                                                                      |
| `-f, --feature <name>`                           | all                       | One feature only                                                                                                                                                                                                                                                 |
| `--all`                                          | on when no `--feature`    | Every experiment in the config                                                                                                                                                                                                                                   |
| `--url <baseUrl>`                                | none                      | Target app base URL. Overrides `app.baseUrl` and `app.readyUrl` and clears `app.start` when `exposcope.yml` exists. With no `exposcope.yml`, builds the config from flags and needs `FLAGSMITH_ENVIRONMENT_KEY`                                                  |
| `--api-url <url>`                                | none                      | Override the Flagsmith admin API URL (for example `http://host.docker.internal:8000/api/v1/`). Without it, `--url` mode reads `EXPOSCOPE_FLAGSMITH_URL`, then `FLAGSMITH_API_URL`, then `http://localhost:8000`                                                  |
| `--route <path>`                                 | `/`                       | Route of the feature, used with `--url` and no `exposcope.yml`                                                                                                                                                                                                   |
| `--selector <css>`                               | `[data-flag="<feature>"]` | Variant element, used with `--url` and no `exposcope.yml`                                                                                                                                                                                                        |
| `-p, --profile <profiles>`                       | from config               | Comma-separated crawl profiles                                                                                                                                                                                                                                   |
| `-n, --identities <count>`                       | from config               | Identities per variant                                                                                                                                                                                                                                           |
| `--run-id <id>`                                  | generated                 | Run ID                                                                                                                                                                                                                                                           |
| `--xray`                                         | off                       | X-ray overlay screenshots per session                                                                                                                                                                                                                            |
| `--watch`                                        | off                       | Live SSE stream on `127.0.0.1:4790`, which `exposcope ui` relays at `/live`                                                                                                                                                                                      |
| `--ci`                                           | off                       | Sets `EXPOSCOPE_CI=1`, skips Claude, and **exits 1 when the score is below `thresholds.failBelowScore`**                                                                                                                                                         |
| `--sarif <path>`, `--md <path>`, `--json <path>` | none                      | Extra outputs                                                                                                                                                                                                                                                    |
| `--no-llm`                                       |                           | Do not call Claude. Without it, Claude is called only when `ANTHROPIC_API_KEY` is set, to write the findings' explanation                                                                                                                                        |
| `--no-start`                                     | starts the app            | Fail instead of starting the app                                                                                                                                                                                                                                 |
| `--query-extra <qs>`                             | none                      | Extra query string on every URL                                                                                                                                                                                                                                  |
| `--server-events <path>`                         | none                      | NDJSON from `exposcope record-server`, for server-side exposures                                                                                                                                                                                                 |
| `--check-drift`                                  | off                       | After the run, compare CLI and REST evaluation for up to 10 identities of the first experiment                                                                                                                                                                   |
| `--notify <webhookUrl>`                          | none                      | POST a redacted summary to this URL. Not gated by `approve()`                                                                                                                                                                                                    |
| `--report-health`                                | off                       | After the audit, report each feature to Flagsmith Feature Health: `unhealthy` when its score is below `thresholds.failBelowScore`, `healthy` otherwise. **Development environment only** (any other environment is refused with an error) and behind `approve()` |
| `--yes`                                          | off                       | Non-interactive approval override for `--report-health`. Ignored with `--ci` / `EXPOSCOPE_CI=1`                                                                                                                                                                  |

With `--report-health`, the run's score shows up in Flagsmith's Feature Health tab: [flagsmith-feature-health-unhealthy.png](evidence/feature-health/flagsmith-feature-health-unhealthy.png).

The README shows a typical first run: [Quick Start](../README.md#quick-start).

## `exposcope xray <feature>`

One identity per variant, one profile, with the X-ray overlay. Prints the path of the screenshot.

| Flag                  | Default               | What                                                              |
| --------------------- | --------------------- | ----------------------------------------------------------------- |
| `-c, --config <path>` | `exposcope.yml`       | Config file                                                       |
| `--profile <profile>` | `no-scroll`           | Crawl profile                                                     |
| `--identity <id>`     | `xs-xray-<timestamp>` | Accepted, and not passed on: the identities come from the planner |
| `--query-extra <qs>`  | none                  | Extra query string                                                |

## `exposcope fix [feature]`

Applies the deterministic codemods (`CM-1`..`CM-8`) for the findings in a run, re-crawls to check the fix, and offers to push and open a draft PR.

What happens, in order ([`packages/agent/src/pr.ts`](../packages/agent/src/pr.ts)):

1. `git checkout -B exposcope/fix-<runId>`, unless `--skip-branch`. `-B` resets a branch of that name if it exists. No approval.
2. The codemods edit source files and write helpers into the app's `src/exposcope/`. No approval.
3. `pnpm typecheck`, unless `--skip-verify`.
4. A re-crawl with 4 identities per variant, then a per-arm exposure check. **If the arms' exposure rates differ by more than `--max-exposure-gap`, nothing is pushed**, and the command exits 1.
5. Approval `push-branch`, then approval `open-pr`. Only when both are approved does it run `git add -A`, commit, `git push -u origin`, and `gh pr create --draft`.

| Flag                       | Default         | What                                                                                           |
| -------------------------- | --------------- | ---------------------------------------------------------------------------------------------- |
| `-c, --config <path>`      | `exposcope.yml` | Config for the re-crawl                                                                        |
| `--run <runId>`            | required        | Run whose `audit.json` holds the findings, under `.exposcope/runs/` in the current directory   |
| `--with-seen`              | off             | Also add `@exposcope/seen` tracking (`CM-8`) where `CM-1` or `CM-2` applied                    |
| `--no-llm`                 |                 | Accepted. `fix` never calls Claude, so it changes nothing                                      |
| `--ci`                     | off             | Never push or open a PR                                                                        |
| `--yes`                    | off             | Approve without a prompt when stdin is not a terminal. Refused with `--ci`                     |
| `--skip-branch`            | off             | Edit the current working tree                                                                  |
| `--skip-verify`            | off             | Skip `pnpm typecheck`                                                                          |
| `--query-extra <qs>`       | none            | Extra query string for the re-crawl                                                            |
| `--max-exposure-gap <pts>` | 10              | Largest allowed gap between the arms' exposure rates, in percentage points                     |
| `--flag-disable`           | off             | Disable the flag via `flagsmith flag update` after approval (prints exact undo command)        |
| `--flag-enable`            | off             | Enable the flag via `flagsmith flag update` after approval (prints exact undo command)         |
| `--flag-value <value>`     | none            | Set the flag value via `flagsmith flag update` after approval                                  |
| `--flag-weight <key=pct>`  | none            | Set variant weights (repeatable or comma-separated) via `flagsmith flag update` after approval |

## `exposcope restart <feature>`

Safe Restart: complete the contaminated experiment as control, then create and start a clean v2. **Dry run by default**: it prints the planned calls and the readout date, and changes nothing.

| Flag                        | Default                          | What                                                                                           |
| --------------------------- | -------------------------------- | ---------------------------------------------------------------------------------------------- |
| `-c, --config <path>`       | `exposcope.yml`                  | Config file                                                                                    |
| `--after-score <score>`     | required                         | Verified score after the fix, 0-100                                                            |
| `--before-score <score>`    | none                             | Score before the fix                                                                           |
| `--pr <number>`             | none                             | Fix PR number; must be merged unless `--force-unmerged`                                        |
| `--force-unmerged`          | off                              | Skip the merged-PR check                                                                       |
| `--execute`                 | off                              | Make the calls, after two typed approvals                                                      |
| `--relative-mde <mde>`      | 0.1                              | Relative minimum detectable effect, for the readout date (`packages/lifecycle/src/actions.ts`) |
| `--daily-exposures <count>` | observed exposures, at least 200 | Expected daily exposures, for the readout date                                                 |
| `--ci`                      | off                              | Refuse all writes                                                                              |
| `--yes`                     | off                              | As for `fix`                                                                                   |

Step 1, completing v1, cannot be undone. If creating or starting v2 then fails, the error says v1 is already completed and prints the v2 payload.

## `exposcope start <feature>`

Gated Start: audits a preview with 4 identities per variant, and starts a `created` experiment only if the score is at least `--min-score`. Exits 1 when it does not start.

| Flag                      | Default         | What                               |
| ------------------------- | --------------- | ---------------------------------- |
| `-c, --config <path>`     | `exposcope.yml` | Config file                        |
| `--score <score>`         | runs a crawl    | Use this score instead of crawling |
| `--min-score <threshold>` | 80              | Minimum score to start             |
| `--ci`                    | off             | Refuse to start                    |
| `--yes`                   | off             | As for `fix`                       |

## `exposcope annotate <feature>`

Appends text to the experiment's hypothesis.

| Flag                  | Default         | What             |
| --------------------- | --------------- | ---------------- |
| `-c, --config <path>` | `exposcope.yml` | Config file      |
| `--notes <text>`      | required        | Text to append   |
| `--ci`                | off             | Refuse the write |
| `--yes`               | off             | As for `fix`     |

## `exposcope pause <feature>`

Pauses a running experiment.

| Flag                  | Default                                    | What                          |
| --------------------- | ------------------------------------------ | ----------------------------- |
| `-c, --config <path>` | `exposcope.yml`                            | Config file                   |
| `--reason <text>`     | `Exposure Integrity Score below threshold` | Shown in the approval preview |
| `--ci`                | off                                        | Refuse the write              |
| `--yes`               | off                                        | As for `fix`                  |

## `exposcope metrics install <feature>`

Creates the informational `Seen: <feature>` metric (event `seen_<feature>`), or reuses it, and attaches it to the experiment.

| Flag                   | Default                                             | What              |
| ---------------------- | --------------------------------------------------- | ----------------- |
| `-c, --config <path>`  | `exposcope.yml`                                     | Config file       |
| `--experiment-id <id>` | the feature's created, running or paused experiment | Target experiment |
| `--ci`                 | off                                                 | Refuse the write  |
| `--yes`                | off                                                 | As for `fix`      |

Captured Development evidence (self-hosted Flagsmith `2.295.2`): installing for `free_shipping_banner` attached metric `#5` to experiment `#2` ([flagsmith-metrics-seen.png](evidence/phase-08/flagsmith-metrics-seen.png)), and `/results/` returns it as `metric_id: 5` ([e1-results-snapshot.json](evidence/phase-08/e1-results-snapshot.json)). In `2.295.2` the experiment results page shows only `metrics[0]` ([flagsmith-seen-results.png](evidence/phase-08/flagsmith-seen-results.png)), so `Seen:` is visible on the Metrics page and in the `/results/` API, not on the experiment page.

## `exposcope drift <feature>`

Evaluates `xs-drift-1`..`xs-drift-<n>` through the Flagsmith CLI and through REST, and prints any identity where they disagree. Exits 1 on a mismatch.

| Flag                       | Default         | What                  |
| -------------------------- | --------------- | --------------------- |
| `-c, --config <path>`      | `exposcope.yml` | Config file           |
| `-n, --identities <count>` | 10              | Identities to compare |

## `exposcope trend`

Score history across runs, read from their `audit.json` files.

| Flag                   | Default           | What                       |
| ---------------------- | ----------------- | -------------------------- |
| `-f, --feature <name>` | all               | One feature only           |
| `--runs-dir <dir>`     | `.exposcope/runs` | Where the runs are         |
| `-l, --limit <count>`  | 20                | Runs to show               |
| `--svg <path>`         | none              | Also write a sparkline SVG |
| `--json`               | off               | Print the points as JSON   |

Run against the bundled example runs:

```console
$ NO_COLOR=1 pnpm exposcope trend --runs-dir examples/runs -l 5
Exposcope Score Trend: ▂▅▅█▄  latest 55/100 (-45 vs previous)

Run ID                Score     Max Dilution   Findings
----------------------------------------------------------
buglab-b8             20/100    0%             1
buglab-b9             70/100    0%             1
buglab-b10            60/100    0%             1
buglab-none           100/100   0%             0
buglab-b1             55/100    80%            1
```

## `exposcope ui`

Serves the console and a read-only JSON API over a runs directory.

| Flag                | Default                               | What                                                                       |
| ------------------- | ------------------------------------- | -------------------------------------------------------------------------- |
| `-p, --port <port>` | 4791                                  | Port. **If it is taken, a random free port is used**: read the printed URL |
| `--runs-dir <dir>`  | `.exposcope/runs`                     | Runs to show                                                               |
| `--watch-url <url>` | `http://127.0.0.1:4790`               | The `run --watch` stream that `/live` relays                               |
| `--host <host>`     | `EXPOSCOPE_UI_HOST`, else `127.0.0.1` | Interface to bind. The Docker demo uses `0.0.0.0`                          |

```console
$ pnpm exposcope ui --port 4799 --runs-dir examples/runs
Exposcope Console running at http://127.0.0.1:4799 (Ctrl+C to stop)
```

Without `apps/console/dist` it serves a plain table, and says to run `pnpm build`.

## `exposcope record-server`

An HTTP collector for server-side (SSR) Flagsmith `/v1/events` batches, so that `run --server-events` can count them.

| Flag                | Default                           | What                                                                        |
| ------------------- | --------------------------------- | --------------------------------------------------------------------------- |
| `-p, --port <port>` | 4792                              | Port on `127.0.0.1`; a random free port if taken                            |
| `-o, --out <path>`  | `.exposcope/server-events.ndjson` | Where batches are appended                                                  |
| `--forward <url>`   | none                              | Also send each batch to this Flagsmith events URL. Not gated by `approve()` |

## `exposcope mcp`

An MCP server over stdio, with four tools and no write tools ([`packages/mcp/src/server.ts`](../packages/mcp/src/server.ts)). Its audit tool runs the pipeline in CI mode with no Claude calls, so it can crawl and cannot write.

| Flag                  | Default           | What              |
| --------------------- | ----------------- | ----------------- |
| `-c, --config <path>` | `exposcope.yml`   | Config for audits |
| `--runs-dir <dir>`    | `.exposcope/runs` | Runs to read      |

### MCP Client Configuration

Add to your Claude Code, Cursor, or Cline `mcpServers` configuration:

```json
{
  "mcpServers": {
    "exposcope": {
      "command": "npx",
      "args": ["-y", "exposcope", "mcp"]
    }
  }
}
```

## Exit codes

| Code | Means                                                                                                                                                                                                                      |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0    | Finished. Also returned when an approval was declined, and by `run` without `--ci` whatever the score                                                                                                                      |
| 1    | Any error (printed as `Error: <message>`), an unknown command or a missing required option, `run --ci` below `failBelowScore`, `fix` blocked by the exposure check, `start` that did not start, or `drift` with a mismatch |

The code defines no other exit codes.

## Files it reads and writes

It reads `.env`, `.env.local`, then `infra/flagsmith.env`, or the file named by `EXPOSCOPE_ENV_FILE` in place of that last one, never overwriting a variable that is already set. Then the config: `exposcope.yml` unless `-c`. Details: [environment.md](environment.md#where-the-files-are).

It writes, all under the current directory:

| Path                                               | Written by                                        |
| -------------------------------------------------- | ------------------------------------------------- |
| `.exposcope/runs/<runId>/plan.json`                | `plan`, `crawl`, `run`                            |
| `.exposcope/runs/<runId>/sessions.ndjson`          | `crawl`, `run`, with secrets redacted             |
| `.exposcope/runs/<runId>/audit.json` and `report/` | `diagnose`, `run`                                 |
| `.exposcope/runs/<runId>/cli-calls.log`            | every Flagsmith CLI call made during a run        |
| `.exposcope/flagsmith-calls.log`                   | Flagsmith CLI calls made outside a run            |
| `.exposcope/audit.log`                             | every approval decision, and every approved write |
| `.exposcope/pr-<runId>.md`                         | `fix`: the PR body                                |
| `.exposcope/server-events.ndjson`                  | `record-server`                                   |

`.exposcope/` is git-ignored. What `audit.json` holds is on [data-model.md](data-model.md).

## Verified write runs & remaining limits

- **Verified write commands (Development only, self-hosted Flagsmith `2.295.2`):** [`metrics install`](evidence/cli-writes/metrics-install.md), [`start`](evidence/cli-writes/start.md), [`annotate`](evidence/cli-writes/annotate.md), [`pause`](evidence/cli-writes/pause.md), [`restart --execute`](evidence/cli-writes/restart.md), and [`fix` push/draft PR](evidence/cli-writes/fix-pr.md) (targeting a throwaway base branch, then closed).
- **Verified Cloud write (Development only, Flagsmith Cloud):** [`annotate`](evidence/cloud/write-annotate.md) on experiment `694` (`free_shipping_banner`) using a Master API key (`FLAGSMITH_API_KEY`). Writes against Cloud with only a personal token still fail because `flagsmith api` requires an `Api-Key`.
- `mcp` verified over stdio (JSON-RPC `initialize` and `tools/list`); `record-server` is verified in [docs/evidence/ssr/](evidence/ssr/README.md).
