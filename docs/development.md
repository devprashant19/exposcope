# Development Guide

A pnpm workspace: ten TypeScript packages under `packages/`, built with `tsc` to `dist/`, and three Vite apps under `apps/`. Packages import each other through `dist/`, so **the build comes before typecheck**, in the same order CI uses. Tests do not need it: `vitest.config.ts` maps `@exposcope/*` to each package's `src/`.

## Setup

Node 22 and pnpm 10 (`packageManager` pins `pnpm@10.20.0`; CI uses Node 22; `engines` allows `>=20`, which has not been tried).

```bash
pnpm install --frozen-lockfile   # about 30 s from a fresh clone (27 Nov 2026)
pnpm build                       # every package with tsc, then the console with vite
pnpm test
```

Nothing else is needed to build, lint and run the unit tests. To crawl anything you also need the browser and a Flagsmith:

```bash
pnpm exec playwright install chromium
docker compose -f infra/docker-compose.yml up -d
./infra/bootstrap.sh                          # writes the local keys to infra/flagsmith.env (git-ignored)
./apps/brewbox/scripts/setup-experiments.sh
```

Environment variables and the order the env files are read in: [environment.md](environment.md). Commands and flags: [cli.md](cli.md).

### Working on the console

The console is a Vite app that reads everything from `exposcope ui`. Run both:

```bash
pnpm exposcope ui --runs-dir examples/runs   # the API on :4791, over the bundled runs
pnpm --filter console dev                    # Vite on :4793, proxying /api and /runs to :4791
```

Set `EXPOSCOPE_UI_URL` if the API is somewhere else. `pnpm demo:replay` does the same with the built console and no hot reload.

## Layout

The source map, with what each file is for and which ones have one implementation only, is in [AGENTS.md](../AGENTS.md#source-map). Who owns each package: [OWNERSHIP.md](../OWNERSHIP.md).

## Build order

`pnpm build` runs `pnpm -r --filter "./packages/*" build` and then `pnpm --filter console build`. The recursive run builds packages in dependency order (`core` before the packages that import it), each with `tsc -p tsconfig.json` into its own `dist/`. The console build is `tsc` then `vite build` into `apps/console/dist`. Brewbox and the PayPal example are not part of `pnpm build`: they run under `vite` dev servers when an audit needs them.

After you change a package that another one imports, build again before you typecheck or run the CLI: otherwise they use the old `dist/`. Tests always run the current source.

## The suites

| Command                                               | Covers                                                                                              | Needs                                   |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------- | --------------------------------------- |
| `pnpm test`                                           | Every unit test file (`vitest.config.ts`: `packages/*/test`, `apps/*/test`, `bug-lab/**/*.test.ts`) | A build. No Docker, no keys, no network |
| `pnpm vitest run packages/core/test/detect-b.test.ts` | One file                                                                                            | A build                                 |
| `pnpm vitest run packages/core`                       | One package's tests (vitest filters by path)                                                        | A build                                 |
| `pnpm typecheck`                                      | `tsc --noEmit` in every workspace package and app                                                   | A build                                 |
| `pnpm lint`                                           | ESLint over `packages`, `apps`, `bug-lab` (not `spikes/` or the injected browser script)            | Nothing                                 |
| `EXPOSCOPE_LIVE_TEST=1 pnpm test`                     | Adds `packages/cli/test/integration.test.ts`: a real audit of Brewbox                               | Docker stack, Chromium                  |
| `pnpm bug-lab`                                        | All planted bugs and the clean build against real Flagsmith, scored by `bug-lab/score.ts`           | Docker stack, Chromium                  |

Build, typecheck, lint and test must pass before merging: `.github/workflows/ci.yml` runs exactly those, plus a gitleaks scan of the full history. The bug-lab is not in CI. Run it yourself after any change to a detector, the crawler or the visibility script. The current counts and what each test file proves are in [TESTING.md](../TESTING.md#level-3-the-test-suite), and the bug-lab results in [bug-lab/RESULTS.md](../bug-lab/RESULTS.md).

## Formatting

`.prettierrc` sets single quotes, semicolons, trailing commas and a width of 100. **The repo is not formatted as a whole.** `pnpm format:check` reports 249 files today (measured 27 Nov 2026), and CI does not run it. Do not run `pnpm format`: it rewrites every one of those files and buries your change in the diff. Format only the files you touched:

```bash
pnpm exec prettier --write packages/core/src/detect/xs01-diluted.ts
```

## Rules that are easy to break

The full list, with where each rule lives and what breaks, is in [AGENTS.md](../AGENTS.md#rules-that-are-easy-to-break-by-accident). The ones a person changing code hits most:

- **Every remote write goes through `approve()`** in `packages/agent/src/approve.ts`: `git push`, `gh pr create`, every Flagsmith write. It defaults to No, refuses in CI and logs every decision to `.exposcope/audit.log`.
- **Read paths never write.** `plan`, `crawl`, `diagnose`, `run`, `ui`, the MCP server and the GitHub Action make no Flagsmith admin calls and push nothing.
- **`--no-llm` keeps working,** and no test may need `ANTHROPIC_API_KEY`.
- **New outputs go through `redactKnownSecrets`,** and new credential variables go into `collectSecretsFromEnv` in `packages/cli/src/env.ts`.
- **Never read or commit `infra/*.env`.** Install the local secret scan with `bash infra/install-hooks.sh`. It needs `gitleaks` on your PATH, and without it the hook only prints a warning.

The reasons behind these are in [DECISIONS.md](../DECISIONS.md) (D-003, D-004, D-014 and D-017 above all).

## Adding a finding

Findings are the thing this project most often grows. A new `XS-NN` touches these places:

1. `packages/core/src/model.ts`: add the code to `FindingCode`.
2. `packages/core/src/detect/xsNN-<name>.ts`: the detector, and add it to `CORE_DETECTORS` in `packages/core/src/detect/index.ts`. XS-12 and XS-14 are called separately there because they look across experiments.
3. `packages/core/src/estimate/score.ts`: its weight. An informational finding weighs 0, as XS-14 does.
4. The three catalogue copies: `apps/console/src/lib/catalog.ts`, `packages/mcp/src/server.ts` (the catalogue and the tool's code enum), `packages/report/src/checks.ts`. Then [findings.md](findings.md).
5. Tests: at least three positive and three negative fixtures, in the style of `packages/core/test/detect-b.test.ts`. If it overlaps an existing finding, add the separation case to `packages/core/test/detect-trace.test.ts`.
6. If Brewbox gets a planted bug for it, add the case to `bug-lab/ground-truth.json` and run `pnpm bug-lab`. A new finding that also fires on another planted bug is a precision regression, even when the unit tests pass.

A codemod goes in `packages/agent/src/codemods/`, with a fixture test in `packages/agent/test/agent.test.ts` showing that it rewrites the bug and leaves clean code alone.

## Refreshing the bundled runs

`examples/runs/` feeds `pnpm demo:replay` and the hosted demo. It is copied from `.exposcope/runs/` (git-ignored) by `pnpm demo:pack`, which replaces the whole folder. Re-run it after re-auditing, and check the result with `pnpm build && node scripts/build-static-site.mjs`, the same build the hosted demo uses ([deployment.md](deployment.md)).
