# Exposcope Workspace

## What this is

Exposcope crawls a web app as synthetic Flagsmith identities with Playwright, compares every `$flag_exposure` event with what was on screen, and reports `XS-01`..`XS-14` findings with a 0-100 Exposure Integrity Score. It can then fix the code with deterministic codemods and change Flagsmith experiments, but **only after a person approves each remote write**. Reading, crawling and diagnosing are autonomous. Pushing, opening PRs and writing to Flagsmith are not. Keep that line where it is: [DECISIONS.md](DECISIONS.md) D-003 is the reason.

The README explains what it is for, and [ARCHITECTURE.md](ARCHITECTURE.md) how it works. This page holds what you need before you change it.

## Processes and ports

| Process                                      | Entry                               | Port                                     | Owns                                                |
| -------------------------------------------- | ----------------------------------- | ---------------------------------------- | --------------------------------------------------- |
| CLI (`exposcope run`, `fix`, `restart`, ...) | `packages/cli/src/index.ts`         | none                                     | Plan, crawl, diagnose, reports, approvals           |
| Live stream for `run --watch`                | `packages/cli/src/watch.ts`         | 4790                                     | Server-sent events relayed to `/live`               |
| Console server (`exposcope ui`)              | `packages/cli/src/ui.ts`            | 4791                                     | JSON API over a runs folder, run artifacts, the SPA |
| Console dev server                           | `apps/console/vite.config.ts`       | 4793                                     | Vite; proxies `/api` and `/runs` to 4791            |
| SSR event intake (`exposcope record-server`) | `packages/cli/src/record-server.ts` | 4792                                     | Records server-side SDK batches to NDJSON           |
| Brewbox demo store                           | `apps/brewbox`                      | 5173 (Cloud mode 5175)                   | The planted bugs `?lab=B1`..`B10`, and `?lab=none`  |
| PayPal tutorial rebuild                      | `apps/paypal-example`               | 5174                                     | Third-party validation target                       |
| Self-hosted Flagsmith                        | `infra/docker-compose.yml`          | 8000, task processor 8001, Postgres 5432 | Pinned 2.295.2                                      |

The CLI talks to Flagsmith through the Flagsmith CLI v2 and REST, drives Chromium through Playwright, and writes everything under `.exposcope/` (git-ignored). The console only reads what is in a runs folder.

## Source map

```
packages/core/src/
  model.ts                 FindingCode and every audit type. A new code starts here
  config.ts                exposcope.yml loader with env interpolation
  redact.ts                redactKnownSecrets: the ONE masking function. Do not write a second
  plan/planner.ts          identity planning; assertSyntheticIdentities refuses email-like ids
  crawl/crawler.ts         Playwright sessions, event interception, CDP frames
  crawl/inject/            visibilityScript.ts builds a string run inside the page: self-contained, no imports, not linted
  detect/index.ts          CORE_DETECTORS (XS-12 and XS-14 run separately) and diagnoseExperiment
  detect/xsNN-*.ts         one file per finding
  estimate/score.ts        finding weights (XS-06/XS-12 cap the score at 20; XS-14 weighs 0)
  estimate/parity.ts       per-arm exposure parity: the SRM-safety check after a fix
  flagsmith/               cli.ts, rest.ts, warehouse.ts (Postgres, or the api-only fallback)
packages/agent/src/
  approve.ts               the ONE approval gate. Every remote write goes through it
  pr.ts                    fix workflow: codemods, re-crawl, parity, approvals, git push, gh pr create
  codemods/                CM-1..CM-8 (ts-morph); exposure-anchor.ts holds CM-1/2/8
  llm.ts                   optional Claude helpers; return null under --no-llm or with no key
packages/lifecycle/src/actions.ts   Safe Restart, Gated Start, Seen metric, annotate, pause: all behind approve()
packages/report/src/       html, sarif, markdown, json, terminal; checks.ts holds report wording
packages/cli/src/          index.ts (commands), pipeline.ts (run), env.ts (env files, secret list), console-api.ts, ui.ts
packages/mcp/src/server.ts four read-only MCP tools. No write tools
packages/action/src/       GitHub Action gate (read-only); the composite is action/action.yml
packages/seen, react, test browser Seen helper, <Exposure>/useExposureOnView, Playwright matchers
apps/console/src/lib/      pure data mappings the console draws (tested); pages/ and story/ are UI (not tested)
bug-lab/                   ground-truth.json + score.ts: the end-to-end check against real Flagsmith
examples/runs/             recorded runs for demo:replay and the hosted demo; regenerate with pnpm demo:pack
infra/                     Flagsmith compose, bootstrap, install-hooks.sh. infra/*.env holds real keys
skills/                    Agent Skills (exposcope, flagsmith-verified-experiment)
spikes/                    phase-0 experiments. Not built, not linted
```

The finding catalogue exists in four copies: `apps/console/src/lib/catalog.ts`, `packages/mcp/src/server.ts`, `packages/report/src/checks.ts` and [docs/findings.md](docs/findings.md). Changing what a finding means means changing all four.

## Rules that are easy to break by accident

- **Every remote write goes through `approve()`.** `packages/agent/src/approve.ts`. That covers `git push`, `gh pr create` and every Flagsmith write (`complete`, `create`, `start`, `pause`, `mv-options`, `experiment-metrics`, annotate). Today the call sites are `packages/agent/src/pr.ts` and `packages/lifecycle/src/actions.ts`. Make the write only after the decision comes back `approved: true`, and pass `ciMode` through. A write placed before the check, or behind a home-made prompt, gets no audit-log line, no CI refusal and no default of No. This gate is the thing the project exists to show.
- **`approve()` refuses in CI, and `--yes` must not change that.** `ciMode` or `EXPOSCOPE_CI=1` returns "not approved" before any prompt. `--yes` (`nonInteractiveYes`) exists for tests and is ignored in CI. Do not add an early return, an environment override or a force flag ahead of that check.
- **The parity check runs before approval.** `pr.ts` returns without prompting when `verification.status === 'fail'`, so a fix that makes the arms' exposure rates differ by more than the threshold (10 points by default) is never offered to a person. Do not move the approval above it.
- **Read paths never write.** `plan`, `crawl`, `diagnose`, `run`, `ui`, `mcp` and the GitHub Action make no Flagsmith admin calls and no git pushes. The only POSTs on these paths are opt-in, and neither is a Flagsmith admin write: `run --notify <url>` sends a redacted summary to a webhook, and `record-server --forward <url>` passes SDK event batches through. `packages/mcp/test/mcp.test.ts` fails if a tool beyond the four read-only ones is registered.
- **`--no-llm` must keep working.** Every detector, codemod, report and lifecycle action has to run with no `ANTHROPIC_API_KEY`. `llm.ts` returns `null` under `--no-llm` or with no key, and callers must treat `null` as "no help", not as an error. CI and the bug-lab run this way. LLM prose goes through `verifyNumericFidelity` and is rejected if it states a number that is not in `audit.json`.
- **Mask secrets on every output path.** Anything written to disk, the console, logs, SARIF, Markdown, PR comments or MCP goes through `redactKnownSecrets(text, secrets)`. The list comes from `collectSecretsFromEnv` in `packages/cli/src/env.ts`. A new credential variable must be added there, or it is printed in clear wherever it appears.
- **Synthetic identities only.** Planned identities are `xs-<runId>-<n>`. `assertSyntheticIdentities` in `packages/core/src/plan/planner.ts` refuses email-like ids unless `--allow-real-ids` is passed. Keep the check, and never make that flag a default: a crawl sends events into a real Flagsmith environment.
- **Never read or commit `infra/*.env`.** `infra/flagsmith.env` and `infra/flagsmith.cloud.env` hold real keys and are git-ignored. Do not open them to check a value, and do not copy what is in them into docs, fixtures or logs. CI runs gitleaks over the full history (`.github/workflows/ci.yml`). The local hook from `infra/install-hooks.sh` only warns when gitleaks is not installed, so on your machine nothing stops you.
- **Commits carry no co-author or "Generated with" lines.** No commit in this history has one. Commit as the configured git user, and add no `Co-Authored-By` or credit line to commits or PR descriptions.
- **The corrected lift is an estimate.** `Δ / (1 − d)` is never shown as a measured or significant result. `apps/console/test/console-lib.test.ts` and `packages/report/test/checks.test.ts` check the wording. Seeded traffic stays tagged `SEEDED` or "demo data".
- **Detector changes must keep the bug-lab exact.** Each planted bug must produce its own finding and nothing else, and the clean build must score 100. D-018 records a change that inflated B2 and was reverted. Unit fixtures catch part of this. Only `pnpm bug-lab` (Docker and Chromium) catches all of it.
- **Build before you typecheck.** Every package's `main` and `types` point to `dist/`, so `tsc` checks against the last build. Tests do not: `vitest.config.ts` maps `@exposcope/*` to `packages/*/src`, so they always run the current source. The CLI and the console still need `pnpm build` to run.

## Data model

The types are in `packages/core/src/model.ts`. A run is a folder `.exposcope/runs/<runId>/` holding `plan.json`, `sessions.ndjson` (one session per line: identity, profile, captured events, visibility samples, frames, the SDK call trace), `audit.json` (per-experiment findings, score, dilution, cross-check), `screenshots/`, `frames/` and `report/`. Approval decisions are appended to `.exposcope/audit.log`. More in [docs/data-model.md](docs/data-model.md).

## Commands

```bash
pnpm install --frozen-lockfile
pnpm build          # packages with tsc, then the console with vite
pnpm typecheck
pnpm lint
pnpm test           # needs the build; needs no Docker, keys or network
pnpm vitest run packages/core/test/detect-a.test.ts   # one file
```

Build, typecheck, lint and test must all pass: CI runs them in that order. Setup and the suites are in [docs/development.md](docs/development.md). How an evaluator checks the project is in [TESTING.md](TESTING.md).
