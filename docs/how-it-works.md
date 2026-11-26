# How Exposcope Works

> **Rule R8 Compliance:** Every module in Exposcope starts with a file-level header explaining *what* it does, *why* it exists, and *which* Flagsmith source file or API contract it relies on. This document mirrors that architecture package by package.

Tagline: **"Exposure is a claim. Exposcope checks it."**

---

## High-Level Flow

1. **Plan** (`packages/core/src/plan/`): Reads `exposcope.yml` and running Flagsmith experiments, then generates synthetic identities (`xs-<runId>-<n>`) and buckets them per variant via `flagsmith evaluate <feature> --identity <id> --json`.
2. **Crawl & Capture** (`packages/core/src/crawl/`, `packages/core/src/capture/`): Drives Playwright sessions across realistic behaviour profiles (`no-scroll`, `half`, `full`, `bounce-3s`, `repeat-visit`, `mobile`, plus Phase 8 profiles), injects `visibility.js` (+ optional X-ray chips), intercepts `POST **/v1/events` and `**/flags/**`, captures SDK console warnings, records deduped CDP screencast frames, and builds ordered timelines.
3. **Diagnose & Estimate** (`packages/core/src/detect/`, `packages/core/src/estimate/`): Evaluates detectors `XS-01` through `XS-14` over session timelines, computes dilution `d`, corrected absolute effect `Δ_corrected = Δ_measured / (1 - d)`, bounce-loss bias `ℓ`, SRM preview, Exposure Integrity Score (0–100), and cross-checks crawl counts against Flagsmith REST + Postgres warehouse rows.
4. **Report** (`packages/report/`): Emits a self-contained offline HTML report (light/dark mode, X-ray side-by-side screenshots, frame strips, interactive identity timeline), terminal summary, versioned `audit.json`, SARIF 2.1.0, and Markdown PR comment.
5. **Fix Agent & Approval Gate** (`packages/agent/`): Locates Flagsmith SDK call sites with `ripgrep` + `ts-morph`, applies deterministic codemods (`CM-1`…`CM-8`) first (optional `--no-llm`-safe LLM patch drafting fallback), verifies fixes via tests + re-crawl, and blocks every push or PR behind an explicit typed human `approve()` gate.
6. **Flagsmith Lifecycle** (`packages/lifecycle/`): Implements human-approved safe restart (`complete` with `rollout_decision=control` → `create` v2 with pre-registered readout date → `start`), gated start (`exposcope start`), informational `Seen` metric installation (`exposcope metrics install`), experiment annotation, and pause proposals.
7. **Integrations & Extensions**:
   - `packages/cli`: Unified `exposcope` CLI (`init`, `plan`, `crawl`, `diagnose`, `run`, `fix`, `restart`, `start`, `annotate`, `pause`, `metrics`, `xray`, `trend`, `ui`, `record-server`).
   - `packages/mcp`: Read-only MCP server (`exposcope_list_runs`, `exposcope_get_audit`, `exposcope_explain_finding`, `exposcope_run_audit`).
   - `packages/action`: Composite GitHub Action for CI preview audits (read-only).
   - `packages/seen`: Zero-dependency ~2 KB browser helper `trackSeen` for real-traffic "Exposcope Seen" measurement inside Flagsmith results.
   - `packages/react`: `<Exposure>` and `useExposureOnView` React components.
   - `packages/test`: Playwright custom matchers (`toRecordExposureWhenVisible`, `not.toRecordExposureBeforeVisible`, `toFlushExposuresOnExit`).
   - `apps/brewbox` & `bug-lab/`: Demo e-commerce app with lab switches (`B1`–`B10`), `fixed` branch, traffic seeder, and automated precision/recall harness.

---

## Package Reference (Expanded as Each Phase Ships)

*(Detailed per-file walkthroughs will be added here as Phases 0–10 are implemented.)*
