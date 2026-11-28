# Exposcope Hackathon Demo Script (Track 02: AI Agents & Feature Flags)

**Tagline:** _"Exposure is a claim. Exposcope checks it."_

## Pre-Flight Checklist

1. Ensure Flagsmith self-hosted stack is healthy: `docker compose -f infra/docker-compose.yml up -d`
2. Ensure environment keys are loaded (`infra/flagsmith.env`).
3. Keep Brewbox running on `http://localhost:5173` (or let `exposcope run` auto-start it). If 5173 is taken, set `BREWBOX_PORT`.
4. One-command options: `pnpm demo` (audits B1 live and streams it to `/live`) or `pnpm demo:replay` (the demo over bundled runs).

---

## Scene 1 — The False Confidence in Flagsmith (~20s)

- Open Flagsmith UI (`http://localhost:8000`) on **Brewbox -> Experiments -> Free shipping banner**.
- Point out the headline readout: `3,574 users enrolled`, `banner` shows `+21.1%` lift (`97%` chance to win).
- Switch to Brewbox (`http://localhost:5173/?lab=B1`). The hero fills the desktop viewport while the Free Express Shipping banner sits **1,400 px below the fold**, yet `getExperimentFlag()` fired eagerly on mount.

## Scene 2 — Exposcope Live Audit, X-Ray Overlay & HTML Report (~45s)

```powershell
pnpm exposcope run --all --xray --watch --query-extra "lab=B1"
```

- Point at `--watch` stream (`http://127.0.0.1:4790`) displaying live synthetic `xs-<runId>-<n>` sessions evaluated via real `flagsmith evaluate --identity ... --json`.
- Inspect the X-ray overlay screenshot: top banner badge reads `🟠 Exposed · not seen yet [free_shipping_banner]`.
- Show the terminal summary: `XS-01 Diluted exposure`, score drop, Flagsmith vs corrected lift `Δ / (1 - d)` (explicitly noted as _not tested for significance_).
- Open the self-contained offline HTML report and toggle Light/Dark mode (`< 15 MB`), showing X-ray images, identity timeline, and Postgres warehouse cross-check.

## Scene 3 — Deterministic Codemod Fix & Human Approval Gate (~45s)

```powershell
pnpm exposcope fix free_shipping_banner --run <runId> --with-seen --skip-branch
```

- Show AST diff generated deterministically by `ts-morph` (`--no-llm` compatible): replaces eager `getExperimentFlag` with `useExposureOnView` (`>= 50%` viewport for `>= 500 ms`) + `@exposcope/seen`.
- Show post-patch verification re-crawl recovering the score to **100/100**.
- Highlight the `approve()` gate: pushing branches or opening PRs defaults to **No**, hashes the preview into `.exposcope/audit.log`, and hard-refuses in `--ci` mode.

## Scene 4 — Safe Restart, Gated Start & "Exposcope Seen" Inside Flagsmith (~45s)

```powershell
# Preview Safe Restart (dry-run by default; execution requires 2x type-name approvals)
pnpm exposcope restart free_shipping_banner --after-score 100

# Gated Start blocks broken builds (< 80/100) before starting a created experiment
pnpm exposcope start <feature>
```

- Return to Flagsmith UI (`http://localhost:8000`) showing the attached **`Seen: free_shipping_banner`** informational metric next to `Checkout Completed`.
- Point out that teams now see real-traffic visibility rates _inside Flagsmith's own results view_.

## Scene 5 — CI, Playwright Matchers & Read-Only MCP (~20s)

- Briefly show `@exposcope/test` Playwright custom matchers (`toRecordExposureWhenVisible`, `.not.toRecordExposureBeforeVisible`), GitHub Action SARIF + PR summary, and the 4 read-only `@exposcope/mcp` tools (`exposcope_list_runs`, `exposcope_get_audit`, `exposcope_explain_finding`, `exposcope_run_audit`).

## Optional Scene 6 — Same Audit on Flagsmith Cloud (~30s)

Pre-flight: `infra/flagsmith.cloud.env` filled, `./apps/brewbox/scripts/setup-cloud.sh` already run, and the Cloud Brewbox running (`pnpm --filter brewbox exec vite --mode cloud --port 5175 --strictPort`).

```powershell
$env:EXPOSCOPE_ENV_FILE = "infra/flagsmith.cloud.env"
pnpm exposcope run -c exposcope.cloud.yml --query-extra "lab=B1" --xray --no-llm
node scripts/check-cloud-results.mjs
```

- Point at the report header: `Flagsmith: https://api.flagsmith.com/api/v1/`, with the same `XS-01` finding as on self-hosted (measured run: 60/100).
- Show the cross-check row: Flagsmith Cloud's `/exposures/` counts per arm. There is no warehouse SQL on Cloud, so the audit says `api-only` instead of failing.
- Open app.flagsmith.com → _Free shipping banner (Cloud)_ to show Cloud's own results page (traffic labelled `SEEDED`).
