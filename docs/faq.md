# Frequently Asked Questions (FAQ)

## Why does Exposcope exist if Flagsmith already records `$flag_exposure`?

Because **exposure is a claim**. Flagsmith records whatever `$flag_exposure` POST requests arrive, but it cannot see whether:

- a banner actually entered the user's viewport (`XS-01` diluted exposure),
- `getValue()` rendered a treatment without sending `$flag_exposure` (`XS-02`),
- `CACHE` flags rendered cleanly while the SDK silently skipped exposure (`XS-03`),
- rapid exits dropped buffered events before the 10s timer fired (`XS-07`), or
- a camelCase typo in `trackEvent('Checkout_Completed')` caused zero conversions to join (`XS-12`).

Exposcope tests the real rendered browser session against Flagsmith's evaluation contract.

## Does Exposcope require an Anthropic / Claude API key?

No. Everything — planning, Playwright multi-profile auditing, `XS-01`..`XS-14` diagnostics, dilution/bounce bias estimation, deterministic `ts-morph` codemods (`CM-1`..`CM-8`), verification re-crawls, HTML/SARIF/Markdown reports, MCP server, GitHub Action, and Safe Restart — runs 100% deterministically with `--no-llm`. When an API key is provided (and `--no-llm` is omitted), `exposcope run` asks Claude for one thing: a plain-language explanation of each experiment's findings (`packages/cli/src/pipeline.ts`), which is rejected if it contains a number that is not in `audit.json` (`verifyNumericFidelity`). Fixes are always the deterministic codemods; `packages/agent/src/llm.ts` has a patch-drafting function, but no command calls it.

## Does Exposcope modify my running experiments or push code automatically?

Never without explicit human approval. Planning, crawling, diagnostics, and local fix generation on a feature branch never mutate remote Flagsmith or git remotes. Any `git push`, `gh pr create`, or Flagsmith write (`complete`, `create`, `start`, `pause`, `annotate`, `experiment-metrics`) passes through `approve()` with a full preview and typed confirmation (`type-yes` / `type-name`). CI mode (`--ci` or `EXPOSCOPE_CI=1`) and `@exposcope/mcp` are strictly read-only.

## Are corrected lift numbers statistically significant?

No. `Δ_corrected = Δ_measured / (1 - d)` is an algebraic approximation showing the magnitude of dilution attenuation under stated assumptions (unseen users behave like control). Exposcope explicitly flags that corrected numbers are **not tested for statistical significance** — the proper fix is to patch the instrumentation (`exposcope fix`) and run a clean v2 experiment (`exposcope restart`).

## Does Exposcope touch real user identities or secrets?

No. Automated audits generate synthetic identities `xs-<runId>-<n>` only and refuse email-like identifiers by default. Known keys (`FLAGSMITH_ENVIRONMENT_KEY`, `FLAGSMITH_API_KEY`, `EXPOSCOPE_USER_TOKEN`, etc.) are automatically scrubbed via `redactKnownSecrets` before saving logs, HTML reports, SARIF files, or MCP responses.

## Does it work on Flagsmith Cloud?

Yes. Exposcope runs against Flagsmith Cloud (`api.flagsmith.com`) as well as self-hosted Flagsmith. Put the Development client key and a personal API token in `infra/flagsmith.cloud.env` (gitignored), run `apps/brewbox/scripts/setup-cloud.sh`, then `EXPOSCOPE_ENV_FILE=infra/flagsmith.cloud.env pnpm exposcope run -c exposcope.cloud.yml`. The differences:

- Cloud has no direct Postgres, so the warehouse SQL cross-check is skipped and the audit compares against Flagsmith's `/exposures/` and `/results/` API (`crossCheck.warehouseSource: "api-only"`).
- Cloud computes results asynchronously; `node scripts/check-cloud-results.mjs --refresh` reads them later.
- Flagsmith CLI v2 doesn't accept a personal token, so admin calls go through Exposcope's REST client (`Authorization: Token …`); the CLI is still used for `flagsmith evaluate`.

Measured Cloud runs and the call log are in [`docs/evidence/cloud/`](evidence/cloud/README.md); details are in [`docs/flagsmith.md`](flagsmith.md#flagsmith-cloud).

## Can I try it without Docker or a Flagsmith account?

Yes. `pnpm demo:replay` serves the console over real runs bundled in `examples/runs/` (bug-lab, Flagsmith Cloud and the PayPal tutorial). `/live` can replay any of them session by session. To audit live, start the self-hosted stack in `infra/` and run `pnpm demo`.

## What if my app doesn't have `data-flag` attributes?

Set `selector:` for the experiment in `exposcope.yml` (for example `'.paypal-button'`). Exposcope tracks the element even if your framework renders it only after flags load, and re-attaches it when it re-renders. Flagsmith's PayPal tutorial is audited this way, with no Exposcope code in the app ([validation](validation.md)).
