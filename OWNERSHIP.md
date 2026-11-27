# Project Ownership & Architecture Map

Every module in Exposcope follows **Rule R8**: each file carries a top-level header describing **What** it does, **Why** it exists, and **Which Flagsmith source or API contract** it relies on.

## Packages

| Package | Path | Responsibility | Key Modules |
|---|---|---|---|
| `@exposcope/core` | `packages/core` | Domain model, config validator, Flagsmith CLI/REST/warehouse clients, identity planner, Playwright crawler, visibility script, detectors `XS-01`..`XS-14`, bias & score engine | `config.ts`, `redact.ts`, `flagsmith/`, `plan/`, `crawl/`, `detect/`, `estimate/` |
| `@exposcope/report` | `packages/report` | Offline HTML report generator (light/dark, X-ray comparisons, frame strips, identity timelines), terminal summary, SARIF 2.1.0, Markdown, redacted JSON | `terminal.ts`, `sarif.ts`, `markdown.ts`, `json.ts`, `html.ts` |
| `@exposcope/agent` | `packages/agent` | Central `approve()` gate + audit log, AST/ripgrep call-site locator, deterministic codemods (`CM-1`..`CM-8`), optional Fidelity-checked LLM helper, fix PR workflow | `approve.ts`, `locator.ts`, `codemods/`, `llm.ts`, `pr.ts` |
| `@exposcope/lifecycle` | `packages/lifecycle` | Human-approved Flagsmith lifecycle actions: Safe Restart (`v1 -> v2` + readout date), Gated Start, `Seen:` metric install, Annotate, Pause | `actions.ts` |
| `exposcope` (`@exposcope/cli`) | `packages/cli` | Unified binary (`init`, `plan`, `crawl`, `diagnose`, `run`, `xray`, `fix`, `restart`, `start`, `annotate`, `pause`, `metrics`, `drift`, `trend`, `ui`, `record-server`, `mcp`) & subpath exports `./seen`, `./react`, `./test` | `index.ts`, `pipeline.ts`, `watch.ts`, `ui.ts`, `trend.ts`, `record-server.ts`, `drift.ts` |
| `@exposcope/seen` | `packages/seen` | Zero-dependency ~2 KB browser IntersectionObserver emitting deduplicated `seen_<feature>` events | `index.ts` |
| `@exposcope/react` | `packages/react` | `<Exposure>` wrapper component & `useExposureOnView` hook combining `$flag_exposure` and `trackSeen` | `Exposure.tsx`, `index.ts` |
| `@exposcope/test` | `packages/test` | Playwright custom `expect` matchers (`toRecordExposureWhenVisible`, `toRecordExposureBeforeVisible`, `toFlushExposuresOnExit`) | `index.ts` |
| `@exposcope/mcp` | `packages/mcp` | Read-only MCP server (`exposcope_list_runs`, `exposcope_get_audit`, `exposcope_explain_finding`, `exposcope_run_audit`) | `server.ts`, `index.ts` |
| `@exposcope/action` | `packages/action` | Composite GitHub Action gate: SARIF generation, sticky PR comment (`<!-- exposcope-audit-comment -->`), threshold exit status | `index.ts`, `action/action.yml` |

## Validation Targets & Infrastructure

- `apps/brewbox`: Reference demo storefront implementing E1 (`free_shipping_banner`), E2 (`checkout_cta_copy`), switchable `?lab=B1..B10` bugs, `?lab=none`, clean `fixed` branch, and `apps/brewbox/scripts/seed-traffic.py`.
- `apps/paypal-example`: Reference third-party validation target reproducing Flagsmith's `paypal_button` tutorial unmodified.
- `bug-lab/`: Ground-truth suite (`ground-truth.json`) & automated scorer (`score.ts`).
- `infra/`: Pinned Flagsmith `2.295.2` + Postgres `15.5-alpine` Docker stack, bootstrap scripts, and version lock docs.
