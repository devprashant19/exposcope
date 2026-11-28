# Data model

Everything Exposcope knows about a run is plain files in one folder, `.exposcope/runs/<runId>/`: JSON, NDJSON, PNG and one HTML report. There is no database and no migration step. You can read any run with a text editor, copy it to another machine, or delete it, and every consumer (`diagnose`, `fix`, the console, MCP, `trend`, the static site build) reads the same files. The cost is that nothing coordinates writers; see [Concurrency](#concurrency).

`.exposcope/` is git-ignored. A few runs are committed under `examples/runs/` (copied by `scripts/pack-demo-runs.mjs`) so the console has something to show from a fresh clone.

How the stages that write these files fit together is in [`ARCHITECTURE.md`](../ARCHITECTURE.md). What the finding codes mean is in [`findings.md`](findings.md).

## On disk

```text
.exposcope/
├── runs/
│   └── <runId>/
│       ├── plan.json                 PlannedIdentity[] the crawl used
│       ├── plan-<runId>.json         the planner's own copy: { runId, planned }
│       ├── cli-calls.log             one JSON line per Flagsmith CLI call, key redacted
│       ├── sessions.ndjson           one Session per line, redacted
│       ├── screenshots/
│       │   ├── <sessionId>-full.png          full page at session end
│       │   └── <sessionId>-at-exposure.png   viewport when the exposure POST was seen (--xray only)
│       ├── frames/
│       │   └── <sessionId>/<ms>.png  CDP screencast, ms since navigation, at most 15 per session
│       ├── audit.json                AuditRunOutput
│       └── report/
│           ├── index.html            the offline report
│           └── assets/               the screenshots, frames and fonts it uses, copied
├── latest-audit.json                 copy of the last audit.json written by `exposcope run`
├── audit.log                         append-only: every approve() decision and fix verification
├── flagsmith-calls.log               CLI calls made outside a run (lifecycle commands)
├── server-events.ndjson              from `exposcope record-server`, merged into the next run
└── pr-<runId>.md                     PR body, written by `exposcope fix` right before `gh pr create`
```

Where each file is written:

| File                | Written by                                            | Notes                                                                                                                                |
| :------------------ | :---------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------- |
| `plan.json`         | `packages/cli/src/pipeline.ts:304`                    | Only enrolled identities. Each has `id`, `feature`, `expected` (the variant Flagsmith assigned), `enrolled`                          |
| `plan-<runId>.json` | `packages/core/src/plan/planner.ts:139-144`           | Same identities, wrapped. Write failures are ignored                                                                                 |
| `cli-calls.log`     | `packages/core/src/flagsmith/cli.ts` (`logFile`)      | `{ t, cmd, ok, durationMs }` per line. Without a run, the CLI wrapper logs to `.exposcope/flagsmith-calls.log` instead (`cli.ts:73`) |
| `sessions.ndjson`   | `crawler.ts:556-557`, then `pipeline.ts:380-384`      | Written twice: once by the crawler, then overwritten with the redacted copy                                                          |
| `screenshots/`      | `packages/core/src/crawl/crawler.ts:277-283, 434-443` | Only for the first identity of each feature, variant and profile (`crawler.ts:510-516`)                                              |
| `frames/`           | `crawler.ts:350-370`                                  | Same sessions as the screenshots. A frame is kept only when its SHA-1 differs from the previous one                                  |
| `audit.json`        | `pipeline.ts:428-429`, or `runDiagnoseFromRunDir`     | Redacted. Its JSON Schema is [`docs/schema/audit.schema.json`](schema/audit.schema.json)                                             |
| `report/`           | `packages/report/src/html.ts`                         | Self-contained: open `index.html` from disk with no server                                                                           |

The console counts `sessionCount` as the non-empty lines of `sessions.ndjson` and `screenshotCount` as the `.png` files directly in `screenshots/` (`packages/cli/src/console-api.ts:185-201`). A run shows up in the console only if `audit.json` exists and parses.

## Run ids

| Rule                                                                                                                                                                                         | Where                                                  |
| :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------- |
| Generated ids are a 14-digit UTC timestamp, a dash and four base-36 characters, such as `20261127044825-c70s`                                                                                | `makeRunId()`, `packages/cli/src/pipeline.ts:80-84`    |
| You can choose one with `--run-id`. The bug-lab uses `buglab-<case>`                                                                                                                         | `packages/cli/src/index.ts`                            |
| The console accepts an id only if it matches `^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$` and contains no `..`                                                                                       | `isValidRunId()`, `console-api.ts:17, 123-125`         |
| A folder whose name fails that rule is skipped by `/api/runs`; a URL with one gets `400`                                                                                                     | `console-api.ts:209`, `packages/cli/src/ui.ts:259-262` |
| The prefix decides the run's `kind` in the console: `buglab-` → `bug-lab`, `e2e-` → `e2e`, `benchmark` → `benchmark`, contains `verify` → `verify`, `smoke` → `smoke`, anything else → `run` | `classifyRun()`, `console-api.ts:127-134`              |
| The bug-lab page finds case B3's run by the exact id `buglab-b3`                                                                                                                             | `console-api.ts:265, 331`                              |

Checked against the built `console-api.js`: `buglab-b1` and `20261127044825-c70s` pass; `../x`, `a/b`, `.hidden` and `x..y` are rejected.

Identities inside a run are `xs-<runId>-<n>`, and a session id is `<identity>-<feature>-<profile>-<index>`, where index is the session's position in the crawl, from 1 (`crawler.ts:178`). So `xs-buglab-b1-1-free_shipping_banner-half-2` is identity 1 of run `buglab-b1`, on the `half` profile, the second session crawled. Screenshot and frame file names start with the session id.

## Types

All of these are in `packages/core/src/model.ts`. The console keeps its own copy of the subset it renders in `apps/console/src/lib/types.ts`, and nothing checks the two stay the same: change both together.

### `AuditRunOutput` (`model.ts:340-350`): one `audit.json`

```ts
interface AuditRunOutput {
  schemaVersion: string; // '1.0.0' (packages/core/src/detect/index.ts:243)
  runId: string;
  generatedAt: string; // ISO time of the diagnosis, not of the crawl
  flagsmithApiUrl: string;
  appBaseUrl: string;
  experiments: ExperimentAudit[];
  overallScore: number; // rounded mean of experiments[].score; 100 if there are none
  coExposureFindings: Finding[]; // XS-14, across experiments
  cliCallsCount: number;
}
```

`generatedAt` is rewritten every time the run is diagnosed again, so the console's "Crawled" date and the run list order follow the last diagnosis. Only experiments that have sessions in the run appear in `experiments` (`detect/index.ts:221-225`).

### `ExperimentAudit` (`model.ts:313-338`): one experiment in a run

| Field                                       | Meaning                                                                                                                                                                                                                                                                     |
| :------------------------------------------ | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `experimentId`, `experimentName`, `feature` | The Flagsmith experiment the configured feature mapped to                                                                                                                                                                                                                   |
| `sdkVersion`                                | Read from the first exposure event's `metadata.sdk_version`, if any                                                                                                                                                                                                         |
| `score`                                     | Exposure Integrity Score, 0 to 100 (`packages/core/src/estimate/score.ts`)                                                                                                                                                                                                  |
| `scoreBreakdown[]`                          | Per finding: `code`, `weight`, `rate`, `penalty`, and `cappedAt` when a finding caps the score                                                                                                                                                                              |
| `findings[]`                                | `Finding`, below                                                                                                                                                                                                                                                            |
| `dilution`                                  | Per variant, 0 to 1: of the sessions that sent an exposure, the share where the element never qualified as seen, **weighted by `thresholds.profileWeights`** (`packages/core/src/estimate/bias.ts:26`). Not the same number as a finding's `rate`                           |
| `correctedEffect`                           | Present only when Flagsmith returned a lift and dilution is above 0. `correctedLift` is an estimate with `assumptions` and a `disclaimer`, not a tested result                                                                                                              |
| `bounceLoss`                                | `lostCount`, `totalBounceSessions`, `lossRate` over the `bounce-3s` sessions                                                                                                                                                                                                |
| `srm`                                       | `observed`, `expectedShares`, Exposcope's chi-squared `pValue`, and Flagsmith's own `flagsmithSrmPValue`, which can be `null`                                                                                                                                               |
| `crossCheck`                                | `CrossCheckSummary`: what the crawl sent per variant (`crawlSentByVariant`, unkeyed values as `<unkeyed>`), what Flagsmith counted (`flagsmithCountedByVariant`, `null` while Flagsmith has not refreshed), warehouse rows, and `warehouseSource`: `postgres` or `api-only` |
| `metricSemantics[]`, `seenComparison`       | The metrics' event names and directions; the `Seen:` metric against the crawl's prediction, when that metric exists                                                                                                                                                         |
| `thresholdsUsed`                            | The thresholds this audit was scored with, so an old audit can be read after the config changes                                                                                                                                                                             |

### `Finding` (`model.ts:212-227`)

| Field                              | Meaning                                                                                                                                   |
| :--------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------- |
| `code`, `title`, `severity`        | `XS-01` to `XS-14`; severity is `critical`, `high`, `medium`, `low` or `info`. The console treats `info` as not failing                   |
| `feature`, `variant`               | Which experiment; `variant` when the finding is about one arm                                                                             |
| `affectedSessions`                 | Session ids, so every finding can be traced to rows in `sessions.ndjson`                                                                  |
| `applicableSessions`, `rate`       | `rate` = affected ÷ applicable, rounded to 3 places, **unweighted** (`packages/core/src/detect/types.ts`, `computeRates`)                 |
| `ratesByVariant`, `ratesByProfile` | The same ratio split by variant and by profile                                                                                            |
| `evidence`                         | Pointers: `sessions`, `frames`, `screenshots` (paths relative to the run folder), `events`, `console`, `details`                          |
| `explanation`                      | Plain-language text                                                                                                                       |
| `fixHint`                          | `CM-1` to `CM-8`, `CONFIG`, `INFRA` or `null`. `exposcope fix` acts only on `CM-` hints                                                   |
| `locations`                        | Source locations, attached after diagnosis by the locator (`pipeline.ts:250-270`): `file`, `line`, `column`, `kind`, `enclosingComponent` |

### `Session` (`model.ts:151-180`): one line of `sessions.ndjson`

| Field                                                | Meaning                                                                                                                                                                                                                       |
| :--------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sessionId`, `runId`, `identity`, `profile`, `route` | Who, how and where. `identity.expected` is the variant Flagsmith assigned when planning                                                                                                                                       |
| `flagsSource`                                        | `server`, `cache`, `default` or `unknown`: where the flags that painted the page came from, judged from the flag fetches and cached `FLAGSMITH_DB_*` keys                                                                     |
| `flagsFetches[]`                                     | Each flags or identities response: time, URL, status, and the parsed flags with `experiment.inExperiment`                                                                                                                     |
| `events[]`                                           | Every `CapturedEvent` the SDK tried to send. `phase` is `natural` (sent on its own), `flush` (only after the crawler forced `flushEvents()`) or `server` (from `record-server`). `delivered` is false when the request failed |
| `visibility[]`                                       | Per feature: `inViewMs`, `maxRatio`, `firstPaint`, `firstQualifyingVisMs` (first time the element held `visibleRatio` for `visibleMs`; absent means never seen), `existsInDom`, `occluded`, `variantHistory`, `boundingBox`   |
| `frames[]`                                           | `{ t, path, regionHash, xrayStatus }`                                                                                                                                                                                         |
| `screenshots`                                        | `atExposure`, `fullPage`, `xrayOverlay`: paths relative to the run folder                                                                                                                                                     |
| `sdkTrace`                                           | `attached` (false when the app never set `window.flagsmith`), `calls[]` of `{ t, method, feature, source }`, and `flushIntervalMs` read from the SDK                                                                          |
| `console[]`, `userActions[]`                         | Browser console lines (redacted) and journey steps                                                                                                                                                                            |
| `startedAt`, `endedAt`, `navigationStartMs`          | Epoch ms. Times inside `visibility`, `frames` and `sdkTrace` are ms since navigation                                                                                                                                          |

Sessions recorded before the SDK tracer existed have no `sdkTrace`; the detectors fall back to timing evidence for those.

## The run lifecycle

There is no status field. A run's state is which files exist in its folder:

```mermaid
stateDiagram-v2
    [*] --> Created: mkdir runs/runId
    Created --> Abandoned: no Flagsmith experiment for a configured feature
    Created --> Planned: plan.json and plan-runId.json written
    Planned --> Crawling: app reachable, Chromium launched
    Planned --> Abandoned: the app is not reachable
    Crawling --> Crawled: sessions.ndjson written, then redacted
    Crawling --> Abandoned: the process dies or a session throws
    Crawled --> Audited: audit.json and report written
    Audited --> Audited: exposcope diagnose --run-id
    Audited --> Fixed: exposcope fix --run reads audit.json
    Audited --> [*]: folder deleted by hand
    Abandoned --> [*]: folder deleted by hand
```

| State     | What is in the folder                                                   | Visible in the console?             |
| :-------- | :---------------------------------------------------------------------- | :---------------------------------- |
| Planned   | `plan.json`, `plan-<runId>.json`, `cli-calls.log`                       | No                                  |
| Crawling  | The above, plus `frames/` and `screenshots/` growing as sessions finish | No. `--watch` streams it to `/live` |
| Crawled   | The above, plus `sessions.ndjson`                                       | No                                  |
| Audited   | The above, plus `audit.json` and `report/`                              | Yes                                 |
| Abandoned | Whatever was written before the failure                                 | No, and nothing cleans it up        |

What moves it, and what can go wrong:

- **Nothing resumes a crawl.** `sessions.ndjson` is written once, after every session has finished (`crawler.ts:556`). A crash mid-crawl leaves frames and screenshots and no sessions file, and the only way forward is a new run.
- **Re-diagnosis overwrites.** `exposcope diagnose --run-id <id>` reads `sessions.ndjson` and the current `exposcope.yml`, scores again with today's detectors, and overwrites `audit.json` and `report/`. It does not repeat the warehouse cross-check, so a re-diagnosed audit has no `warehouseSource` or warehouse rows (`pipeline.ts:526-530`), and it does not update `latest-audit.json`.
- **A fix makes a new run.** The verification re-crawl in `exposcope fix` is a full `runAuditPipeline()` with a generated id. The run you fixed from is not changed.
- **Redaction has a short gap.** Between the crawler's write of `sessions.ndjson` and the pipeline's redacted rewrite, the file holds the crawler's version. The crawler redacts console text itself, and sessions hold no request headers.

## Console API responses

The JSON the console reads, built by `packages/cli/src/console-api.ts` and served by `exposcope ui` (`packages/cli/src/ui.ts`). On the hosted build the same functions write these answers to `apps/console/dist/data/` at build time ([`ARCHITECTURE.md`](../ARCHITECTURE.md#310-hosted-build--scriptsbuild-static-sitemjs-verceljson)).

| Route                                   | Body                                                                  | Errors                                                |
| :-------------------------------------- | :-------------------------------------------------------------------- | :---------------------------------------------------- |
| `GET /api/runs`                         | `RunsResponse`                                                        | none: an empty folder gives `{ runs: [], trend: {} }` |
| `GET /api/runs/:runId`                  | `AuditRunOutput`, from `audit.json`, redacted                         | `400` invalid id, `404` no audit                      |
| `GET /api/runs/:runId/sessions?limit=N` | `SessionsResponse`                                                    | `400`, `404` no `sessions.ndjson`                     |
| `GET /api/lab`                          | `LabResponse`                                                         | `404` when `bug-lab/ground-truth.json` is not found   |
| `GET /api/live/status`                  | `{ active, watchUrl, command }`; the static build adds `static: true` | none                                                  |
| `GET /api/health`                       | `{ ok, runsDir, console }`                                            | none                                                  |

Errors are `{ "error": "<message>" }`.

```ts
// console-api.ts:56-60
interface RunsResponse {
  runs: RunSummary[]; // newest generatedAt first
  trend: Record<string, TrendPointLite[]>; // per feature, oldest first: { runId, generatedAt, score }
}

// console-api.ts:36-48
interface RunSummary {
  runId: string;
  generatedAt: string;
  overallScore: number;
  appBaseUrl: string;
  kind: 'bug-lab' | 'e2e' | 'benchmark' | 'verify' | 'smoke' | 'run';
  experiments: ExperimentSummary[]; // feature, experimentName, experimentId, score, codes,
  // issueCodes (non-info), worstSeverity, dilutionMax, variants
  hasReport: boolean;
  reportUrl: string | null; // /runs/<runId>/report/index.html
  sessionCount: number;
  screenshotCount: number;
  cliCallsCount: number;
}

// console-api.ts:62-68
interface SessionsResponse {
  runId: string;
  total: number; // lines in sessions.ndjson
  returned: number; // sessions parsed (malformed lines are skipped)
  truncated: boolean; // total > limit
  sessions: Session[];
}

// console-api.ts:107-121
interface LabResponse {
  app: string; // ground-truth.json "app"
  rows: LabRow[]; // per case: lab, runId, hasRun, clean, expected, detected,
  // scoreByFeature, tp, fn, fp, passed, notes
  totals: { cases; casesWithRuns; tp; fn; fp; cleanFp; recall; precision; passed };
}
```

`limit` defaults to 500 and is clamped to 1…5000 (`console-api.ts:19, 243`). Each line is passed through `redactKnownSecrets()` again before it is parsed, so an old or hand-edited run cannot leak a key that redaction recognises. `LabResponse` scores each bug-lab case by the rule in `bug-lab/score.ts`: an expectation is a true positive when a non-info finding has the same code and feature (and meets `minRate`), and every other non-info finding is a false positive. The measured results are in [`bug-lab/RESULTS.md`](../bug-lab/RESULTS.md), not here.

The live stream (`/api/live/events`) is SSE with `start`, `session`, `audit` and `error` events; their fields are in `packages/cli/src/watch.ts:159-200`.

## Concurrency

There is one writer per run folder by convention, not by lock:

- **Two runs with the same `--run-id`** write into the same folder. Whichever finishes last owns `sessions.ndjson` and `audit.json`; the frames and screenshots are a mix. Generated ids include a timestamp and four random characters, so this only happens when you choose the id.
- **`latest-audit.json`** is whichever `exposcope run` finished last.
- **`audit.log`** is appended one line per write with `fs.appendFileSync`. Lines from two processes interleave but are each written whole; this has not been tested under load.
- **The console reading a run being written** sees no run until `audit.json` exists, then the whole thing, because `audit.json` is written after `sessions.ndjson`. It does not see a half-written `audit.json` unless the read lands during the write itself. That window was not tested.
- **`exposcope ui` caches nothing on the server**: each `/api/runs` request reads every `audit.json` again. The browser caches responses in memory until reload (`apps/console/src/lib/api.ts`).

## Schema changes

`audit.json` carries `schemaVersion: '1.0.0'`, set in `packages/core/src/detect/index.ts:190, 243`, and described by [`docs/schema/audit.schema.json`](schema/audit.schema.json). There is no migration code: old runs are read as they are, and fields added later (such as `sdkTrace`) are optional so older files still parse. When you change a type in `packages/core/src/model.ts`, also change `apps/console/src/lib/types.ts`, `docs/schema/audit.schema.json` and the version if the change is not additive. Then re-pack `examples/runs` with `node scripts/pack-demo-runs.mjs`, because the hosted demo is built from those files.
