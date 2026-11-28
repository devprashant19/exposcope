# Exposcope architecture

> The reference pages hold the detail this page points at: [`docs/data-model.md`](docs/data-model.md) (the run format and the types), [`docs/ui.md`](docs/ui.md) (the console), [`docs/how-it-works.md`](docs/how-it-works.md) (file by file, package by package), [`docs/findings.md`](docs/findings.md) (what each `XS-` code means), [`docs/flagsmith.md`](docs/flagsmith.md) (the Flagsmith contracts) and [`DECISIONS.md`](DECISIONS.md) (why, decision by decision). There is no one-page image yet.

Exposcope is a Node command-line tool that runs a fixed pipeline against two things you already have: a web app and a Flagsmith project. It plans synthetic identities, opens each one in a real Chromium, records what the page showed and what the SDK sent, scores the difference, and writes every result as plain files under `.exposcope/`. Everything else (the console, the MCP server, the GitHub Action, the fix agent) reads those files. It is read-only towards Flagsmith and git remotes by default, and every write that leaves the machine goes through one function, `approve()`.

---

## 1. Core paradigm

**The browser is the witness, not the event stream.** Flagsmith can only count the `$flag_exposure` events it receives. Exposcope puts a script into every page before the app loads (`packages/core/src/crawl/inject/visibilityScript.ts`). It measures how much of the variant element was on screen and for how long, and it wraps the app's SDK instance to record every `getExperimentFlag`, `trackExposureEvent`, `getValue` and `hasFeature` call with the SDK's `loadingState.source`. The crawler intercepts the SDK's `POST …/v1/events` batches in the same session. So for one identity, in one browser, Exposcope holds both sides of the claim: what was sent, and what was seen. The detectors only ever compare the two inside a session.

Every session goes through the same two questions first. The SDK trace then decides which finding a disagreement is:

```mermaid
flowchart LR
    S["One crawled session"] --> E{"$flag_exposure delivered?"}
    E -->|yes| V1{"Element held visibleRatio for visibleMs?"}
    E -->|no| V2{"Element held visibleRatio for visibleMs?"}
    V1 -->|yes| OK["Seen and exposed: claim holds"]
    V1 -->|no| D["Exposed, never seen: XS-01"]
    V2 -->|yes| T{"SDK trace"}
    V2 -->|no| N["Nothing claimed, nothing seen"]
    T -->|"never asked"| M["XS-02"]
    T -->|"asked before SERVER flags"| C["XS-03"]
    T -->|"queued, lost on exit"| L["XS-07"]
```

The defaults are `visibleRatio` 0.5 and `visibleMs` 500 (`packages/core/src/config.ts:124-125`). The exact rules, including the guards that keep XS-02, XS-03 and XS-07 apart, are in [`docs/findings.md`](docs/findings.md).

**Files are the interface between stages.** Each stage writes into `.exposcope/runs/<runId>/` and the next one reads from there. That is why `exposcope diagnose --run-id <id>` can re-score a crawl without opening a browser, why `exposcope fix --run <id>` works from any earlier run, why the console has no database, and why the hosted demo is the same files turned into static JSON. The cost is that nothing coordinates writers: two processes given the same run id write into the same folder, and the console re-reads every `audit.json` on each `/api/runs` request (`packages/cli/src/console-api.ts:204-217`). For a local tool with tens of runs that is the right trade. See [concurrency](docs/data-model.md#concurrency).

**Autonomous until it leaves the machine.** Planning, crawling, scoring, writing codemods on a local branch, typechecking and re-crawling all run without asking. A `git push`, a `gh pr create` and every Flagsmith write (`complete`, `create`, `start`, `pause`, a metric install, an annotation) call `approve()` in `packages/agent/src/approve.ts` first. The gate refuses outright in CI, refuses in a terminal with no TTY, defaults to No, and logs every decision. The cost, said plainly: **`exposcope fix` changes your working tree without asking.** It runs `git checkout -B exposcope/fix-<runId>` and writes the patched files before any prompt appears (`packages/agent/src/pr.ts:198-247`). What it will not do without a typed answer is publish them.

**Deterministic first.** Every detector, codemod, report and lifecycle step runs with `--no-llm`. The optional Claude calls write prose and draft patches only (`packages/agent/src/llm.ts`), and the pipeline skips them in `--ci` (`packages/cli/src/pipeline.ts:421`). The reasoning is in [D-004](DECISIONS.md#d-004-deterministic-codemods-ts-morph-first-optional-llm---no-llm-first-class).

---

## 2. Architecture topology

There is one program, the `exposcope` CLI, started with different commands. The split into processes exists because the crawl and the console have different lifetimes: an audit is a batch job that ends, and the console is a server you leave open while audits come and go. They share only the files on disk and, for `/live`, an SSE stream.

```mermaid
graph TB
    subgraph local ["Your machine"]
        RUN["exposcope run, pipeline.ts"]
        WATCH["watch SSE :4790, watch.ts"]
        UI["exposcope ui :4791, ui.ts"]
        CHROME["Chromium via Playwright"]
        FILES[(".exposcope/runs/runId/")]
        LOG[(".exposcope/audit.log")]
    end
    subgraph target ["The app under test"]
        APP["Web app, e.g. Brewbox :5173"]
    end
    subgraph fs ["Flagsmith"]
        API["Admin REST /api/v1/"]
        EVT["Events POST /v1/events"]
        PG[("Postgres warehouse, self-hosted only")]
    end
    BROWSER["Console in a browser"]
    RUN -->|"flagsmith evaluate, REST"| API
    RUN -->|"SQL, optional"| PG
    RUN --> CHROME
    CHROME -->|HTTP| APP
    CHROME -->|"intercepted, then forwarded"| EVT
    RUN -->|writes| FILES
    RUN -->|"--watch"| WATCH
    UI -->|reads| FILES
    UI -->|"relays /api/live/events"| WATCH
    BROWSER -->|"/api/*, /runs/*"| UI
    RUN -.->|"fix, restart, start: after approve()"| LOG
```

| Process                                                                                | Entry file                                     | Port                              | Owns                                                                             |
| :------------------------------------------------------------------------------------- | :--------------------------------------------- | :-------------------------------- | :------------------------------------------------------------------------------- |
| `exposcope run` (also `plan`, `crawl`, `diagnose`, `fix`, `restart`, `start`, `pause`) | `packages/cli/src/index.ts`                    | none                              | The pipeline, the run folder, the approval prompts                               |
| Watch stream, inside `run --watch`                                                     | `packages/cli/src/watch.ts`                    | 4790, `127.0.0.1` only            | The last 500 `start` / `session` / `audit` events, replayed to each new client   |
| `exposcope ui`                                                                         | `packages/cli/src/ui.ts`                       | 4791, falls back to any free port | Serving `apps/console/dist`, the read-only JSON API, run artifacts               |
| `exposcope record-server`                                                              | `packages/cli/src/record-server.ts`            | 4792                              | Server-side SDK event batches, into `.exposcope/server-events.ndjson`            |
| `exposcope mcp`                                                                        | `packages/mcp/src/server.ts`                   | stdio                             | Four read-only MCP tools over the runs folder                                    |
| Console dev server                                                                     | `apps/console/vite.config.ts`                  | 4793                              | Hot reload; proxies `/api` and `/runs` to `EXPOSCOPE_UI_URL` (default port 4791) |
| Hosted demo                                                                            | `scripts/build-static-site.mjs`, `vercel.json` | static host                       | The same API answers, written as files at build time                             |

The target app is started for you only when it is not already answering and `app.start` is set in `exposcope.yml`. The pipeline then waits up to 25 s for `app.readyUrl` and stops the process afterwards (`packages/cli/src/pipeline.ts:187-248`).

### Package boundaries

The arrows are the `dependencies` in each `package.json`.

```mermaid
graph LR
    CLI["exposcope, packages/cli"] --> AGENT["@exposcope/agent"]
    CLI --> LC["@exposcope/lifecycle"]
    CLI --> MCP["@exposcope/mcp"]
    CLI --> REPORT["@exposcope/report"]
    CLI --> CORE["@exposcope/core"]
    CLI --> REACT["@exposcope/react"]
    CLI --> TEST["@exposcope/test"]
    CLI --> SEEN["@exposcope/seen"]
    LC --> AGENT
    LC --> CORE
    AGENT --> CORE
    AGENT --> REPORT
    REPORT --> CORE
    MCP --> CORE
    ACTION["@exposcope/action"] --> CORE
    ACTION --> REPORT
    TEST --> CORE
    REACT --> SEEN
```

Three things in that graph carry weight:

- **`@exposcope/core` depends on no other workspace package.** The model, config, planner, crawler, detectors and estimators can be tested and reused without the CLI.
- **The read-only surfaces cannot reach the gate.** `@exposcope/mcp` depends only on core, and `@exposcope/action` only on core and report. Neither imports `@exposcope/agent`, which owns `approve()`, nor `@exposcope/lifecycle`, which owns every Flagsmith write. MCP's `exposcope_run_audit` is a function the CLI hands in, and the CLI builds it with `ciMode: true` and `noLlm: true` (`packages/cli/src/index.ts:626-648`). So "MCP never writes" follows from the dependency graph, not only from a flag.
- **`apps/console` imports none of them.** It is a separate Vite app that talks HTTP only, and it mirrors the types it renders in `apps/console/src/lib/types.ts`. Nothing checks that the mirror matches `packages/core/src/model.ts` and `packages/cli/src/console-api.ts`: change one, change the other.

`@exposcope/agent` declares `@exposcope/report` as a dependency, and nothing under `packages/agent/src` imports it.

---

## 3. Components

In the order an audit meets them.

### 3.1 Pipeline — `packages/cli/src/pipeline.ts`

`runAuditPipeline()` is the one place the stages are wired together. `run`, the verification re-crawl in `fix`, the preview in `start`, and MCP all call it. It owns the run id (`makeRunId()`: a 14-digit UTC timestamp, a dash, four random base-36 characters), the run folder, the choice of which Flagsmith experiment a configured feature maps to (running, then paused, then created), and the order files are written in. It owns no detection logic and no write to Flagsmith.

Not obvious from the outside: the crawl and the redaction are separate steps. `crawlSessions()` writes `sessions.ndjson` as soon as the crawl ends (`packages/core/src/crawl/crawler.ts:556-557`), and the pipeline overwrites it with a redacted copy straight after (`pipeline.ts:380-384`). The crawler already redacts console text, and session records hold no request headers, but if the process dies between those two writes, the first version is what stays on disk.

### 3.2 Planner — `packages/core/src/plan/planner.ts`

Makes identities named `xs-<runId>-<n>` and asks Flagsmith which variant each one gets: `flagsmith evaluate <feature> --identity <id> -e <key> --json` for the variant, and the SDK identities endpoint for `in_experiment`, because the CLI reports the variant but not enrolment. Identities outside the rollout are dropped, so a 10% rollout does not fill the control arm with people who are not in the experiment ([D-019](DECISIONS.md#d-019-fixes-found-by-the-faithful-paypal-rebuild)). It keeps drawing until each variant has `plan.identitiesPerVariant` (default 20) or it reaches the attempt limit. Identities that look like email addresses are refused unless `allowRealIds` is set (`planner.ts:25-37`).

### 3.3 Crawler and capture — `packages/core/src/crawl/crawler.ts`

One Chromium, and a worker pool of `plan.concurrency` (default 8) browser contexts, one context per identity and profile. For each session it injects the visibility script and SDK tracer, routes `**/v1/events` and the flags and identities calls through its own handlers so it can record them, runs the profile's behaviour (scroll, bounce, mobile viewport and so on, from `crawl/profiles.ts`), and records CDP screencast frames.

Ending a session has two phases. Events seen before the end are `phase: 'natural'`. Then, unless the profile is `bounce-3s`, it calls `window.flagsmith.flushEvents()` and labels what arrives `phase: 'flush'`. If the app has no `window.flagsmith`, it waits up to 10.5 s for the SDK's own timer instead (`SDK_TIMER_FLUSH_WAIT_MS`, line 34). That split is what lets XS-07 say "only delivered because the crawler forced it".

Screenshots and frames are saved only for the first identity of each feature, variant and profile (`crawler.ts:510-516`), to keep reports small. The at-exposure screenshot is taken only with `--xray`.

### 3.4 Detectors and score — `packages/core/src/detect/index.ts`, `packages/core/src/estimate/`

`diagnoseRun()` runs the XS-01 to XS-13 detectors per experiment and XS-14 across experiments. It computes the score, dilution per variant, the corrected-effect estimate, bounce loss, an SRM preview and the cross-check against Flagsmith's own counts. It is a pure function of sessions, experiment contexts and the Flagsmith snapshot, with no I/O. Only experiments that have sessions in this run are scored, so re-diagnosing a one-feature run with a config that lists more features does not hand the others a free 100 (`detect/index.ts:221-225`). The formula and its caps are in `estimate/score.ts`; what each finding costs is in [`docs/findings.md`](docs/findings.md).

### 3.5 Reports — `packages/report/src/`

Turns one `AuditRunOutput` into the terminal table, `audit.json`, a self-contained `report/index.html` (it copies the screenshots, frames and fonts it uses into `report/assets/`), SARIF 2.1.0 and a short Markdown comment. Every writer goes through `redactKnownSecrets()`.

### 3.6 Fix agent — `packages/agent/src/pr.ts`

`runFixWorkflow()` finds Flagsmith SDK call sites (`locator.ts`: ripgrep plus `ts-morph`), applies the codemod named by each finding's `fixHint` (`CM-1` to `CM-8`, in `codemods/`), writes the generated helpers into the app's `src/exposcope/`, runs `pnpm typecheck`, re-crawls the patched app with 4 identities per variant, and checks per-arm exposure parity. It owns the branch and the PR body. It does not own the decision to publish: that is two calls to `approve()`. Section 4.2 walks through it.

### 3.7 Approval gate — `packages/agent/src/approve.ts`

One function that every remote or destructive write calls first. It takes a kind (`open-pr`, `push-branch`, `flagsmith-write`), a title, a risk line, a full preview and a confirmation style:

| Style       | Approves when                                 | Used for                                                                         |
| :---------- | :-------------------------------------------- | :------------------------------------------------------------------------------- |
| `type-yes`  | The answer, trimmed and lower-cased, is `yes` | Push, open PR, install the Seen metric, annotate                                 |
| `type-name` | The answer is exactly the experiment's name   | Complete (Safe Restart step 1), create and start v2 (step 2), gated start, pause |

The order of refusals, from `approve.ts:69-142`:

1. `ciMode` is set, or `EXPOSCOPE_CI=1` is in the environment: refused, whatever else is passed.
2. stdin is not a TTY and there is no `--yes`: refused, "default answer is No".
3. stdin is not a TTY and `--yes` is set: approved. **`--yes` does nothing in an interactive terminal**: the prompt still appears.
4. Otherwise the preview is printed, and a prompt whose default is `no` waits for an answer.

Every decision, approved or not, is appended as one JSON line to `.exposcope/audit.log`: kind, title, risk, reason, time, `git config user.name`, and the first 16 hex characters of a SHA-256 of the redacted preview. The hash lets you check later that what was approved is what was shown.

### 3.8 Lifecycle — `packages/lifecycle/src/actions.ts`

The Flagsmith experiment operations: `safeRestartExperiment` (`exposcope restart`), `gatedStartExperiment` (`exposcope start`), `installSeenMetric` (`exposcope metrics install`), `annotateExperiment` and `pauseExperiment`. Each one builds the exact REST call first, shows it through `approve()`, then makes it through the Flagsmith CLI (`flagsmith api …`). The package takes `approve` and `appendAuditLog` from `@exposcope/agent` and nothing else. Its state machine is in section 5.

### 3.9 Console server — `packages/cli/src/ui.ts`, `packages/cli/src/console-api.ts`

`ui.ts` is a Node `http` server with no framework. It accepts `GET` and `HEAD` only (anything else gets `405`) and serves four things:

| Path                                                                                                               | Answer                                                                                                                                           |
| :----------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------- |
| `/api/health`, `/api/runs`, `/api/runs/:runId`, `/api/runs/:runId/sessions?limit=`, `/api/lab`, `/api/live/status` | JSON from `console-api.ts`, `Cache-Control: no-store`                                                                                            |
| `/api/live/events`                                                                                                 | The watch server's SSE stream, relayed so the console stays same-origin; `503` when no `--watch` run is up                                       |
| `/runs/<runId>/…`                                                                                                  | Files from the runs folder: screenshots, frames, the static report. A path that resolves outside the folder gets `403`                           |
| Anything else                                                                                                      | The built console, with an SPA fallback for paths that have no extension. `/legacy`, or `/` when the console is not built, is a plain HTML table |

`console-api.ts` holds the mapping functions, with no HTTP in them, so they can be unit-tested and reused by the static build. Run ids from the URL go through `isValidRunId()` before they touch the file system. The response shapes are in [`docs/data-model.md`](docs/data-model.md#console-api-responses).

`exposcope ui` does not collect secrets from the environment before it starts (`packages/cli/src/index.ts:595-600`). So the API's redaction pass relies on the files having been redacted when they were written, plus the `X-Environment-Key` and `Authorization` patterns in `redactKnownSecrets()`.

### 3.10 Hosted build — `scripts/build-static-site.mjs`, `vercel.json`

The console code has one data path, `/api/*`. On a static host there is no server to answer it, so the build answers every request in advance. `build-static-site.mjs` imports the built `packages/cli/dist/console-api.js`, the same functions `exposcope ui` calls, runs them over `examples/runs` (or `STATIC_RUNS_DIR`), and writes the results under `apps/console/dist/data/`. It copies the run folders to `dist/runs/` without `audit.json` and `sessions.ndjson`, because those are already served as JSON. It also drops screenshot and frame references to files the packed examples do not contain, so the page never asks for an image that is not there. `vercel.json` rewrites the `/api/*` URLs onto those files.

Two things do not survive the conversion. `?limit=` on sessions is ignored (each file holds the default 500). And nothing streams: `/api/live/status` answers `active: false, static: true`, and the Live page stops polling when it sees `static`.

### 3.11 Read-only integrations

`@exposcope/mcp` (four tools: `exposcope_list_runs`, `exposcope_get_audit`, `exposcope_explain_finding`, `exposcope_run_audit`), `@exposcope/action` (SARIF upload, a sticky PR comment, a failed check below the threshold), `@exposcope/seen` and `@exposcope/react` (visibility-gated exposure and `seen_<feature>` events inside your app), and `@exposcope/test` (Playwright matchers). They are described in [`docs/how-it-works.md`](docs/how-it-works.md).

---

## 4. Execution flows

### 4.1 An audit, `exposcope run`

The happy path. Notice that Flagsmith is only read, and that the warehouse step degrades instead of failing: on Flagsmith Cloud, or with Postgres down, `crossCheckWarehouse()` returns `api-only` with a note and the audit carries on.

```mermaid
sequenceDiagram
    participant CLI as exposcope run
    participant P as pipeline.ts
    participant FS as Flagsmith REST and CLI
    participant PL as planner.ts
    participant CR as crawler.ts
    participant APP as Target app
    participant DB as Postgres warehouse
    participant D as diagnoseRun
    participant OUT as run folder
    CLI->>P: runAuditPipeline(opts)
    P->>FS: listExperiments, getExperiment, listMetrics
    P->>PL: planIdentities
    PL->>FS: flagsmith evaluate --identity, SDK identities
    PL-->>OUT: plan.json
    P->>APP: probe readyUrl, spawn app.start if needed
    P->>CR: crawlSessions
    CR->>APP: one context per identity and profile
    APP-->>CR: POST /v1/events, intercepted
    CR-->>OUT: frames, screenshots, sessions.ndjson
    P-->>OUT: sessions.ndjson again, redacted
    P->>FS: buildSnapshot from results and exposures
    P->>DB: crossCheckWarehouse, optional
    P->>D: sessions, experiments, snapshots
    D-->>P: AuditRunOutput
    P-->>OUT: audit.json, report/index.html
```

`--watch` adds the watch server, which receives one `session` event per finished session and an `audit` event at the end. `--ci` sets `EXPOSCOPE_CI=1`, skips the LLM, and sets exit code 1 when the overall score is below `thresholds.failBelowScore` (default 80).

### 4.2 A fix, `exposcope fix <feature> --run <runId>`, with its failure path

Notice two things. The parity check runs before any prompt, so a fix that would make the arms differ is never offered to you. And the commit and push happen only after **both** approvals: approving the push and then declining the PR leaves the work on the local branch, uncommitted and unpushed.

```mermaid
sequenceDiagram
    participant U as You
    participant CLI as exposcope fix
    participant A as runFixWorkflow
    participant G as git and gh
    participant P as runAuditPipeline
    participant AP as approve
    participant L as audit.log
    CLI->>A: audit.json of runId
    A->>G: git checkout -B exposcope/fix-runId
    A->>A: locate call sites, apply CM codemods
    A->>A: pnpm typecheck
    A->>P: re-crawl, 4 identities per variant
    P-->>A: afterScore, sessions
    A->>A: verifyExposureParity, max gap 10 pts
    A->>L: fix-verification entry
    alt per-arm gap above the limit, or no arm exposed
        A-->>CLI: verification fail
        CLI-->>U: nothing pushed, no PR, exit code 1
    else parity holds
        A->>AP: push-branch, diff preview
        AP->>U: Type yes to approve
        U-->>AP: yes
        AP->>L: decision
        A->>AP: open-pr, PR body preview
        AP->>U: Type yes to approve
        U-->>AP: yes
        AP->>L: decision
        A->>G: git add, commit, push -u origin
        A->>G: gh pr create --draft
        A-->>CLI: PR URL
    end
```

The parity rule and why it exists are in [`docs/findings.md`](docs/findings.md#cm-1-rule-the-exposure-anchor-must-render-in-every-arm). The verification re-crawl is a full audit, so it leaves a new run folder behind under its own generated id.

### 4.3 The console reading a run

The same request takes one of two routes, depending on where the console is running. Both end in the same functions in `console-api.ts`: locally they run on each request, on the hosted build they ran once, at build time.

```mermaid
sequenceDiagram
    participant B as Console page
    participant UI as exposcope ui
    participant API as console-api.ts
    participant F as .exposcope/runs
    participant V as Vercel rewrites
    participant S as dist/data
    alt local
        B->>UI: GET /api/runs/buglab-b1
        UI->>UI: isValidRunId, else 400
        UI->>API: readAudit(runsDir, runId)
        API->>F: read audit.json, redact
        API-->>UI: AuditRunOutput or null
        UI-->>B: 200 JSON, or 404
    else hosted
        B->>V: GET /api/runs/buglab-b1
        V->>S: /data/runs/buglab-b1/audit.json
        S-->>B: the file build-static-site.mjs wrote with readAudit
    end
```

### 4.4 Live, `exposcope run --watch` and `/live`

The console never talks to the watch port directly. `ui.ts` relays it, so the page has one origin and the watch server can stay on `127.0.0.1`.

```mermaid
sequenceDiagram
    participant P as pipeline.ts
    participant W as watch.ts
    participant UI as ui.ts
    participant L as Live page
    L->>UI: GET /api/live/status
    UI->>W: probe, 600 ms timeout
    W-->>UI: up
    UI-->>L: active true
    L->>UI: EventSource /api/live/events
    UI->>W: GET /events
    W-->>L: backlog of earlier events
    P->>W: start with runId, features, plannedSessions
    W-->>L: event start
    loop every finished session
        P->>W: emitSession
        W-->>L: event session with exposed, seen, inViewMs
    end
    P->>W: emitAudit
    W-->>L: event audit with scores and codes
    P->>W: close
```

When nothing is streaming, the page can replay a recorded run from `/api/runs/:runId/sessions` on the data's own clock instead.

### 4.5 Safe Restart, `exposcope restart <feature> --after-score <n> --execute`

Without `--execute` it prints the planned calls and stops. With it, both approvals ask you to type the v1 experiment's name. The step that cannot be undone, completing v1 as control, comes first and alone. If creating v2 then fails, the error says exactly that: v1 is completed, v2 does not exist, and the payload is printed so it can be retried by hand (`actions.ts:313-317`).

```mermaid
sequenceDiagram
    participant CLI as exposcope restart
    participant R as safeRestartExperiment
    participant AP as approve
    participant FS as Flagsmith via flagsmith api
    CLI->>R: afterScore, prNumber, dryRun false
    R->>R: refuse if afterScore is below failBelowScore
    R->>R: refuse if the PR is not merged, unless --force-unmerged
    R->>FS: read experiment, metrics, snapshot
    R->>R: compute readout date, build calls
    R->>AP: Step 1 of 2, IRREVERSIBLE, type-name
    AP-->>R: approved
    R->>FS: POST complete with rollout_decision control
    R->>FS: PATCH mv-options for unkeyed variants
    R->>AP: Step 2 of 2, type-name
    AP-->>R: approved
    R->>FS: POST experiments, v2 with readout date
    R->>FS: POST start
```

---

## 5. State and persistence

| State                                                         | Where                                                               | Survives a crash?                                                     | Readable by hand             |
| :------------------------------------------------------------ | :------------------------------------------------------------------ | :-------------------------------------------------------------------- | :--------------------------- |
| Every run: plan, sessions, frames, screenshots, audit, report | `.exposcope/runs/<runId>/`                                          | Partly: see [the run lifecycle](docs/data-model.md#the-run-lifecycle) | Yes: JSON, NDJSON, PNG, HTML |
| The last audit from `run`                                     | `.exposcope/latest-audit.json`                                      | Yes, overwritten by the next `run`                                    | Yes                          |
| Every approval decision and fix verification                  | `.exposcope/audit.log`, append-only JSON lines                      | Yes, each line is appended as it happens                              | Yes                          |
| Flagsmith CLI calls, redacted                                 | `cli-calls.log` in the run folder, `.exposcope/flagsmith-calls.log` | Yes                                                                   | Yes                          |
| Server-side SDK events                                        | `.exposcope/server-events.ndjson`, from `record-server`             | Yes                                                                   | Yes                          |
| The bundled demo runs                                         | `examples/runs/`, written by `scripts/pack-demo-runs.mjs`           | Committed                                                             | Yes                          |
| The console's fetched data                                    | In-memory cache in `apps/console/src/lib/api.ts`                    | No, gone on reload                                                    | No                           |
| Experiments, metrics, variants                                | Flagsmith                                                           | Flagsmith's concern                                                   | Through Flagsmith            |

`.exposcope/` is git-ignored. Nothing in Exposcope keeps state in memory between commands, so restarting `exposcope ui` loses nothing.

The run folder's own lifecycle is in [`docs/data-model.md`](docs/data-model.md#the-run-lifecycle). The other lifecycle Exposcope drives is the Flagsmith experiment's `status`, and every arrow Exposcope can take passes the gate:

```mermaid
stateDiagram-v2
    [*] --> created: created in Flagsmith, outside Exposcope
    created --> created: exposcope start blocked, score below min-score
    created --> running: exposcope start, score at or above min-score, type-name
    running --> paused: exposcope pause, type-name
    running --> completed: exposcope restart --execute step 1, type-name
    paused --> completed: exposcope restart --execute step 1, type-name
    completed --> [*]
    note right of completed
        Step 2 creates v2 and starts it,
        after a second type-name approval
    end note
```

`exposcope start` also installs the informational `Seen: <feature>` metric when the experiment has none, behind its own `type-yes` approval, before it previews the score (`actions.ts:423-434`). `--min-score` defaults to 80.

---

## 6. Security and observability

### 6.1 What is protected

- **Remote writes.** One gate (section 3.7) in front of `git push`, `gh pr create` and every Flagsmith write. CI and non-TTY runs are refused before a prompt can be shown.
- **Keys in output.** `redactKnownSecrets()` (`packages/core/src/redact.ts`) replaces every known secret value of six or more characters, and anything after `X-Environment-Key` or `Authorization: Api-Key|Token|Bearer`, with `[REDACTED]`. It runs on `sessions.ndjson`, `audit.json`, the HTML report, SARIF, Markdown, the audit log and MCP output, and again when the console API reads a file. The known values come from `collectSecretsFromEnv()` in `packages/cli/src/env.ts`.
- **Self-hosted keys on a Cloud run.** `EXPOSCOPE_ENV_FILE` replaces `infra/flagsmith.env` instead of adding to it, so the self-hosted Api-Key and database URL are never loaded for a Cloud audit ([D-017](DECISIONS.md#d-017-flagsmith-cloud-support-api-only-cross-check-personal-token-via-rest-separate-env-file)).
- **Real people.** Only synthetic `xs-<runId>-<n>` identities are planned, and email-like ids are refused.
- **The console's file access.** Run ids must match `^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$` and contain no `..`; artifact paths must resolve inside the runs folder; only `GET` and `HEAD` are accepted.

### 6.2 What is deliberately not protected

- **The console has no authentication.** `exposcope ui` binds `127.0.0.1` by default, and anything on that machine can read every run. The Docker demo binds `0.0.0.0` inside the container on purpose (`infra/docker/exposcope-demo.sh`). That is right for one person's laptop and wrong on a shared host, where you should not pass `--host 0.0.0.0`.
- **The watch stream sends `Access-Control-Allow-Origin: *`**, so a console on another port can subscribe. It listens on `127.0.0.1` only and carries session summaries, not keys.
- **Local edits are not gated.** `exposcope fix` switches branch and writes files without asking (section 1). Run it on a clean tree.
- **Redaction knows values, not shapes.** A key that is neither in the environment nor after one of the two header names would be written as it is. Flagsmith environment keys travel in a request header, which the crawler does not store. That is why this has held so far, and it is not a guarantee.

### 6.3 Observability

| To find out                                                      | Look at                                                                                                       |
| :--------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------ |
| Whether the console server is up, and which runs folder it reads | `GET /api/health`: `{ ok, runsDir, console }`                                                                 |
| Whether a crawl is streaming                                     | `GET /api/live/status`: `{ active, watchUrl, command }`. The Live pill in the header polls it every 5 s       |
| What was sent to Flagsmith's CLI, and how long it took           | `cli-calls.log` in the run folder: one JSON line per call with `cmd`, `ok`, `durationMs`                      |
| Who approved what                                                | `.exposcope/audit.log`                                                                                        |
| Why a session was scored the way it was                          | `sessions.ndjson` (events with `phase`, `visibility`, `sdkTrace`) and the identity timeline on the audit page |
| A run that never appears in the console                          | Its folder has no readable `audit.json`: the crawl or the diagnosis did not finish                            |

---

## 7. Where each part is proved

The results of these commands live in the README and the pages it links to, and are not repeated here.

| Subsystem                                   | Command                                                               | Covers                                                                                                                                                                            |
| :------------------------------------------ | :-------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Detectors, score, estimators, parity        | `pnpm test` (`packages/core/test/`)                                   | Each XS rule, the SDK-trace guards (`detect-trace.test.ts`), scoring caps, dilution, per-arm parity, redaction, config, the Cloud fallbacks                                       |
| Approval gate, codemods, locator            | `pnpm test` (`packages/agent/test/`)                                  | Each CM codemod, refusal of unapproved and CI writes with every decision logged, the exposure anchor in every arm, LLM prose that invents numbers being rejected                  |
| Lifecycle                                   | `pnpm test` (`packages/lifecycle/test/`)                              | Safe Restart refusals and the dual-approval sequence, gated start blocking and passing, the Seen metric behind approval                                                           |
| Console API and server                      | `pnpm test` (`packages/cli/test/console-api.test.ts`)                 | Run id validation, run listing and trend, the session cap and redaction, the lab scoring rule, traversal refused                                                                  |
| Console data mapping                        | `pnpm test` (`apps/console/test/console-lib.test.ts`)                 | X-ray states, timelines, the dilution lens, number labelling, checks                                                                                                              |
| Console static site build                   | `node scripts/verify-static-site.mjs`                                 | Builds `apps/console/dist/data/` and asserts `index.html`, `health.json`, `live-status.json`, `lab.json`, `runs.json`, and run `audit.json`/`sessions.json`/`runs/` outputs parse |
| Reports, MCP, Action, Seen, React, matchers | `pnpm test` (each package's `test/`)                                  | Output formats; the read-only MCP tools over an in-memory transport                                                                                                               |
| The whole pipeline against real Flagsmith   | `pnpm bug-lab` (needs the self-hosted stack)                          | Each planted bug against its expected finding; results in [`bug-lab/RESULTS.md`](bug-lab/RESULTS.md)                                                                              |
| Against Flagsmith Cloud                     | The steps in [`docs/flagsmith.md`](docs/flagsmith.md#flagsmith-cloud) | Results in [`docs/evidence/cloud/`](docs/evidence/cloud/README.md)                                                                                                                |
| Run time                                    | `node scripts/benchmark.mjs`                                          | Results in [`docs/benchmark.md`](docs/benchmark.md)                                                                                                                               |

No test covers the story home page and its WebGL stage, the Vite proxy, or the relay of `/api/live/events` under a real `--watch` run. I did not run any of the commands in this table while writing this page; the table says what each one is written to cover, from reading the test files.
