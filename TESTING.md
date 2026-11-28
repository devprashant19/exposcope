# Testing Exposcope

Written for a judge or reviewer who wants to know whether Exposcope does what it says, without first installing Docker, a self-hosted Flagsmith and a Playwright browser. Each level below needs more setup than the one before it and proves more.

> **For a submission form.** 0 min: open https://exposcope.vercel.app, a static build of real recorded audits. About 2 min: clone, `pnpm install`, `pnpm demo:replay` (about 30 s of install plus a first build), and the same console runs locally from the bundled runs. About 10 s more: `pnpm test` runs the unit suite, which needs no Docker, keys or network. With Docker: `pnpm bug-lab` audits 10 planted bugs and a clean build against a real Flagsmith ([results](bug-lab/RESULTS.md)).

| Level                         | Effort                                                | What you see                                                        | Needs                       |
| ----------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------- | --------------------------- |
| **1. Hosted demo**            | No install                                            | The console over recorded runs: audits, evidence, bug-lab scorecard | A browser                   |
| **2. Local replay**           | Install about 30 s, then a one-time build (see below) | The same console from `examples/runs`, on your machine              | Node 22, pnpm 10            |
| **3. Unit tests**             | About 9 s after the build                             | Detectors, scoring, the approval gate, codemods, reports            | Level 2                     |
| **4. Live audit and bug-lab** | Docker image pull, then minutes                       | Real crawls against self-hosted Flagsmith 2.295.2                   | Docker, Playwright Chromium |
| **5. Flagsmith Cloud**        | An account and two keys                               | The same audit against `api.flagsmith.com`                          | A Cloud project             |

Times marked "about" were measured on 27 Nov 2026 from a fresh clone. Times for levels 4 and 5 belong to the pages they link to.

---

## Level 1: the hosted demo

Open **https://exposcope.vercel.app**. It answered on 27 Nov 2026. It is built by `scripts/build-static-site.mjs` from the runs committed in `examples/runs/`, so every number on it comes from a real audit, recorded earlier. Nothing is crawled while you watch: **Live** has no crawl to stream there, and its "Replay last run" button replays a recorded one, as in Level 2.

If you have one minute, open **Audits**, then the `buglab-b1` audit. That is planted bug B1: a banner 1,400 px down the page, below the fold, that records its exposure at page load. Look at three things:

1. **The finding.** `XS-01` (diluted exposure), with its rate split by variant and by profile. Sessions that never scrolled down to the banner, such as the `no-scroll` profile, sent `$flag_exposure` anyway.
2. **The dilution lens and exposure funnel.** What Flagsmith counted against what was actually seen, per arm.
3. **The identity timeline and screenshots.** One session from navigation to exit, with the exposure event marked against the moment of visibility.

Then open **Bug-lab** ("Ten planted bugs, one clean build"). It is the scorecard computed from the recorded bug-lab runs with the same rule as `bug-lab/score.ts`.

---

## Level 2: the replay on your machine

### What you need

Node 22 and pnpm 10 (CI uses Node 22; `package.json` asks for `>=20`, and Node 20 has not been tried). You do not need Docker, Flagsmith, a browser download or any keys.

### Install and run

```bash
git clone <this repo>
cd exposcope
pnpm install --frozen-lockfile   # about 30 s on a fresh clone
pnpm demo:replay
```

`pnpm demo:replay` builds the packages and the console the first time, when `packages/cli/dist/index.js` or `apps/console/dist/index.html` is missing. That build was not timed on its own. The hosted build command in `vercel.json`, which builds the CLI, its dependencies and the console, took about 38 s. Then it serves the console from `examples/runs/` and prints:

```text
[demo] Console: http://127.0.0.1:4791  (bundled runs from examples/runs; Ctrl+C to stop)
[demo] Try /audits/buglab-b1, /lab, and /live → "Replay last run".
```

### Five minutes that show the point

1. **Open `/audits/buglab-b1`.** Planted bug B1, as on the hosted demo. The point to take away: Flagsmith received exposures from sessions whose browser never showed the banner, and Exposcope marks each one.
2. **Open `/audits/cloud-b1` and `/audits/cloud-clean-v2`.** The same bug and the clean build, audited against Flagsmith Cloud. The scores, and why the first clean run was wrong, are in [the Cloud evidence](docs/evidence/cloud/README.md).
3. **Open `/audits/paypal-tutorial-2`.** Flagsmith's own PayPal tutorial, rebuilt from the docs and audited unmodified. What it found, and the superseded first attempt, are in [docs/validation.md](docs/validation.md).
4. **Open `/live` and press "Replay last run".** A recorded crawl replayed session by session, the way `exposcope run --watch` streams a real one.
5. **Open `/lab`.** All ten planted bugs and the clean build. Each bug should produce exactly its own finding. The numbers live in [bug-lab/RESULTS.md](bug-lab/RESULTS.md).

What the replay does not prove: it shows stored `audit.json` files. It does not run the detectors. Levels 3 and 4 do.

---

## Level 3: the test suite

```bash
pnpm test     # vitest run over packages/*/test and apps/console/test; no build needed
```

Measured on 27 Nov 2026: **23 test files passed and 1 skipped; 145 tests passed and 1 skipped**, in about 9 s. No build is needed first.

The tests were also checked for whether they can fail: seven safety faults were planted by hand (removing the CI refusal, defaulting a headless run to yes, accepting any typed confirmation, printing the approval preview unmasked, and dropping each masking rule). Four survived at first; the tests added for them now catch all seven.

On the same clone, `pnpm lint` and `pnpm -r typecheck` exit 0. CI (`.github/workflows/ci.yml`) runs build, typecheck, lint and test on every push and pull request, on Node 22, plus a gitleaks scan of the full history.

The skipped file is `packages/cli/test/integration.test.ts`. It runs only with `EXPOSCOPE_LIVE_TEST=1` and a live Flagsmith on `:8000` (see Level 4). One test in `packages/agent/test/exposure-anchor.test.ts` type-checks generated code against Brewbox's React types, and skips itself if `apps/brewbox/node_modules` is missing. A normal `pnpm install` installs it.

To run one file: `pnpm vitest run packages/core/test/detect-trace.test.ts`.

### What each file proves

| File                                           | What it proves                                                                                                                                                                                                                                               |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `packages/core/test/detect-a.test.ts`          | `XS-01`..`XS-04` each fire on 3 positive fixtures and stay silent on 3 negative ones, including the full-scroll, not-enrolled and user-action guards                                                                                                         |
| `packages/core/test/detect-b.test.ts`          | `XS-05`..`XS-14` on positive and negative fixtures: identity mismatch, empty variation, lost on exit, wrong variant, conversion before exposure, blocked events, variant flip, event-name case, SSR exposure never delivered, co-exposure                    |
| `packages/core/test/detect-trace.test.ts`      | The SDK call tracer tells "asked too early" (`XS-03`), "never asked" (`XS-02`) and "asked but lost on exit" (`XS-07`) apart. Holds a regression test for each bug-lab precision fix (B3, B4, B5, B6, B7) and for the Cloud flush-interval false positive     |
| `packages/core/test/estimate.test.ts`          | The weighted score, the hard cap at 20 for `XS-06`/`XS-12`, `XS-14` carrying no penalty, dilution `d` and the corrected lift `Δ/(1-d)`, the SRM chi-squared against Flagsmith's `srm_p_value`, the readout date                                              |
| `packages/core/test/parity.test.ts`            | The post-fix SRM-safety check: fails when one arm's exposure rate lags (12.5 points fails the default 10), passes on matching arms, is inconclusive with no evidence                                                                                         |
| `packages/core/test/capture-plan-rest.test.ts` | Parses SDK 12.6.0 event bodies (wrapped and bare), `/identities/` payloads, real 2.295.2 `/results/` and `/exposures/`. Plans N identities per variant, skips identities outside a partial rollout, refuses email identities                                 |
| `packages/core/test/cloud.test.ts`             | With no `databaseUrl`, or a failing query, the warehouse cross-check falls back to `api-only` without throwing; a personal token is sent as `Authorization: Token`                                                                                           |
| `packages/core/test/config.test.ts`            | `exposcope.yml` env interpolation and defaults, and error messages that name the missing variable or field                                                                                                                                                   |
| `packages/core/test/redact.test.ts`            | `X-Environment-Key` and `Authorization` headers and known secrets are scrubbed from serialized output                                                                                                                                                        |
| `packages/agent/test/agent.test.ts`            | CM-1..CM-8 each rewrite their bug and leave clean code alone. `approve()` refuses in CI even with `--yes`, refuses a wrong typed name, accepts the exact one, and writes all three decisions to the audit log. LLM prose with an invented number is rejected |
| `packages/agent/test/exposure-anchor.test.ts`  | CM-1/2/8 output anchors the exposure in every arm, is idempotent, and type-checks against a real React app. The fix workflow stops before any approval when the fix makes exposure differ between arms, and still needs approval when it does not            |
| `packages/lifecycle/test/lifecycle.test.ts`    | Safe Restart refuses on a low score, an unmerged PR or a declined approval with zero Flagsmith calls; runs complete, create v2, start with two approvals; Gated Start blocks below threshold; the Seen metric install is gated. Flagsmith is mocked          |
| `packages/report/test/report.test.ts`          | Offline HTML report with redaction, valid SARIF 2.1.0 with file and line, a Markdown summary under 25 lines, redacted JSON                                                                                                                                   |
| `packages/report/test/checks.test.ts`          | Report wording: weighted vs raw numbers labelled, the corrected lift shown as a rough range, the exposure funnel, "SRM passes but exposure is broken", measured value against threshold                                                                      |
| `packages/cli/test/cli.test.ts`                | The command list and subpath exports, `init --non-interactive`, trend sparklines, `record-server` intake with redaction, the watch and UI pages                                                                                                              |
| `packages/cli/test/console-api.test.ts`        | The console's data layer: run-id validation and path traversal refused, sessions capped and redacted before the browser, bug-lab scoring by the `bug-lab/score.ts` rule, SPA fallback                                                                        |
| `packages/cli/test/env.test.ts`                | `EXPOSCOPE_ENV_FILE` replaces `infra/flagsmith.env` instead of adding to it, so a Cloud run never picks up the self-hosted key; a missing file is a clear error                                                                                              |
| `packages/cli/test/integration.test.ts`        | Skipped by default. Live: audits B1 and the clean build against a real Flagsmith, checks the HTML report, X-ray, redaction and the Playwright matchers                                                                                                       |
| `packages/mcp/test/mcp.test.ts`                | Over real JSON-RPC, exactly four read-only tools are registered, none named like restart, start or fix, and their output is redacted                                                                                                                         |
| `packages/action/test/action.test.ts`          | The GitHub Action fails below the score threshold, passes a clean run, and writes redacted SARIF and the PR comment marker                                                                                                                                   |
| `packages/seen/test/seen.test.ts`              | `seen_<feature>` fires once per session, identity and variant, only after the dwell time, and never from cached flags                                                                                                                                        |
| `packages/react/test/react.test.ts`            | `<Exposure>` renders `data-flag` and `data-variant`, and resolves variant and enrolment from Flagsmith flags                                                                                                                                                 |
| `packages/test/test/test-matchers.test.ts`     | The Playwright matchers on a mock page: exposure when visible, premature exposure below the fold, exit flush                                                                                                                                                 |
| `apps/console/test/console-lib.test.ts`        | The pure functions the console draws from: X-ray states, timelines, dilution lens, funnel, the "what this means" story (which must not state the corrected lift as a result), the hero demo's numbers agreeing with each other                               |

---

## Level 4: a live audit, and the bug-lab

This is the end-to-end proof: real Chromium sessions, real `$flag_exposure` events, a real Flagsmith 2.295.2. It needs Docker and the Playwright browser:

```bash
pnpm exec playwright install chromium
docker compose -f infra/docker-compose.yml up -d
./infra/bootstrap.sh                         # PowerShell: infra/bootstrap.ps1
./apps/brewbox/scripts/setup-experiments.sh  # PowerShell: setup-experiments.ps1
pnpm demo        # one live audit of B1, streamed to http://127.0.0.1:4791/live
pnpm bug-lab     # all ten planted bugs plus the clean build, scored against bug-lab/ground-truth.json
```

`pnpm bug-lab` runs `bug-lab/score.ts`: each case is crawled across the behaviour profiles, diagnosed, and compared with the finding it should produce. A case passes only if it produces its own finding and no other. The latest results, per-case scores and times are in [bug-lab/RESULTS.md](bug-lab/RESULTS.md). How precision was brought up, including the false positives found on the way, is in [DECISIONS.md](DECISIONS.md) (D-010, D-011, D-018).

With the stack running, `EXPOSCOPE_LIVE_TEST=1 pnpm test` also runs the skipped integration test.

There is also a one-command Docker demo that needs only Docker. It is described in the README's Quick Start. Neither it nor the commands above were run for this page.

---

## Level 5: Flagsmith Cloud

The same audit was run against `api.flagsmith.com`, where there is no SQL access and the cross-check uses the API. The objects created, the runs, the scores, the false positive in the first clean run and its fix, and screenshots of Flagsmith's own results pages are in [docs/evidence/cloud/README.md](docs/evidence/cloud/README.md). Reproducing it needs a Cloud project, a Development client-side key and a personal API token in `infra/flagsmith.cloud.env`. The steps are in the README.

---

## What needs what

| To run                                                   | Needs                                                                                                |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Hosted demo                                              | A browser                                                                                            |
| `pnpm demo:replay`                                       | Node, pnpm                                                                                           |
| `pnpm build`, `pnpm test`, `pnpm lint`, `pnpm typecheck` | Node, pnpm. No network after install, no keys                                                        |
| `pnpm demo`, `pnpm bug-lab`, the integration test        | Docker (self-hosted Flagsmith on `:8000`), Playwright Chromium, the keys `infra/bootstrap.sh` writes |
| Cloud audit, `scripts/check-cloud-results.mjs`           | A Flagsmith Cloud project and `infra/flagsmith.cloud.env`                                            |
| `scripts/verify-lifecycle-live.mjs`                      | A running self-hosted Flagsmith and its keys, and a build                                            |
| Optional Claude explanations                             | `ANTHROPIC_API_KEY`. Everything else runs with `--no-llm`                                            |

---

## Not covered by automated tests

- **The live scripts are run by hand.** `scripts/check-cloud-results.mjs` and `scripts/verify-lifecycle-live.mjs` need live keys, so no test or CI job runs them. D-016 records the live lifecycle run they were written for. The lifecycle unit tests mock Flagsmith.
- **The bug-lab is not in CI.** It needs Docker and a browser. Its results are from the local run recorded in [bug-lab/RESULTS.md](bug-lab/RESULTS.md), and nothing re-checks them on each push.
- **The live integration test is skipped everywhere by default,** including CI.
- **The console UI has no tests beyond `apps/console/test`.** That file tests the data mappings in `apps/console/src/lib`. No test renders a page, follows a route or checks the layout. The static build from `scripts/build-static-site.mjs` is checked only by opening the hosted site.
- **The real push and PR path is never exercised.** Tests reach the approval and stop: no test runs `git push` or `gh pr create`.
- **The LLM helpers are not called by any test.** Only the numeric-fidelity check that guards their output is tested.
- **The composite GitHub Action (`action/action.yml`) is not run by any workflow here.** Its `runAction` logic is unit-tested.
- **`scripts/demo.mjs`, `scripts/pack-demo-runs.mjs`, `scripts/benchmark.mjs`, `scripts/capture-evidence.mjs` and `scripts/run-paypal-validation.mjs` have no tests.** Runtime figures come from `scripts/benchmark.mjs` and are in [docs/benchmark.md](docs/benchmark.md).
- **CI runs on Ubuntu only.** No macOS run is recorded.

---

## If something does not work

| Symptom                                                             | Cause                                                                                                                                                                             |
| ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Port 4791 is busy. Set EXPOSCOPE_UI_PORT to another port.`         | Another console is running. `EXPOSCOPE_UI_PORT=4891 pnpm demo:replay`                                                                                                             |
| `examples/runs is missing.`                                         | The bundled runs were removed. Restore them from git, or run `pnpm demo:pack` after a local audit                                                                                 |
| `Flagsmith is not reachable on :8000.` from `pnpm demo`             | The live demo needs the Docker stack (Level 4). `pnpm demo:replay` needs none of it                                                                                               |
| `pnpm typecheck` fails to resolve `@exposcope/...` on a fresh clone | Type declarations come from each package's `dist/`, which does not exist yet. Run `pnpm build` first (tests do not need it: `vitest.config.ts` maps the packages to their `src/`) |
| The integration test shows as skipped                               | Expected without `EXPOSCOPE_LIVE_TEST=1` and a live Flagsmith                                                                                                                     |

More problems and their causes: [docs/troubleshooting.md](docs/troubleshooting.md).
