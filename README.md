# Exposcope

> **Exposure is a claim. Exposcope checks it.**

Exposcope is a Playwright + Flagsmith agent that crawls your web app as real Flagsmith identities, checks whether every `$flag_exposure` event matches what was actually rendered on screen (`XS-01`–`XS-14`), estimates how much broken instrumentation distorts Flagsmith's results, patches the code deterministically with human approval, gates experiment starts before bad code ships, and installs an informational `Seen: <feature>` metric so Flagsmith's own results API tracks real-traffic visibility rates.

---

## Why Exposcope Exists

Flagsmith records whatever `$flag_exposure` events arrive at `/api/v1/events`. When front-end instrumentation goes wrong — evaluating below-the-fold banners at mount (`XS-01`), reading `getValue()` instead of `getExperimentFlag()` (`XS-02`), rendering cached flags silently (`XS-03`), losing unload batches before the 10-second flush timer (`XS-07`), or mis-casing a conversion event name (`XS-12`) — Flagsmith computes results on diluted or missing exposure counts.

Exposcope verifies claims in real Chromium sessions, quantifies the distortion, repairs the code, and protects future experiment launches.

---

## Architecture

```mermaid
flowchart LR
  Config["exposcope.yml + Flagsmith API/CLI"] --> Plan["1. Plan: flagsmith evaluate --identity xs-run-n"]
  Plan --> Crawl["2. Crawl: Playwright profiles + visibilityScript + X-ray"]
  Crawl --> Capture["Intercept POST /v1/events + /identities/ + CDP frames"]
  Capture --> Diagnose["3. Diagnose: XS-01..XS-14 + Delta/(1-d) + SRM + Score (0-100)"]
  Warehouse["Postgres experimentation_sdkexperimentationevent"] --> Diagnose
  Diagnose --> Reports["4. Reports: Offline HTML + Terminal + SARIF + Markdown + JSON"]
  Diagnose --> Agent["5. Fix Agent: ts-morph CM-1..CM-8 + Optional LLM -> verify re-crawl"]
  Agent --> Gate{"approve() Gate (Default: No, Forbidden in CI)"}
  Gate -->|Approved locally| PR["Git branch + Draft PR (gh pr create --draft)"]
  Diagnose --> LC["6. Lifecycle: Gated Start / Safe Restart v1->v2 / Seen Metric"]
  LC --> Gate
```

---

## Quick Start

### 1. Boot self-hosted Flagsmith + Brewbox demo
```bash
docker compose -f infra/docker-compose.yml up -d
./infra/bootstrap.sh
./apps/brewbox/scripts/setup-experiments.sh
```

### 2. Run an exposure audit
```bash
# Audit all experiments in exposcope.yml with X-ray overlays & live SSE stream (--no-llm works offline)
npx exposcope run --all --xray --watch --no-llm
```

### 3. Fix bugs & gate lifecycle changes (human-approved)
```bash
# Generate deterministic AST patches and verify score recovery via re-crawl
npx exposcope fix free_shipping_banner --run <runId> --with-seen

# Preview Safe Restart (dry-run by default; execution requires 2x type-name approvals)
npx exposcope restart free_shipping_banner --after-score 100

# Gate a new experiment before starting it in Flagsmith
npx exposcope start <feature>

# Install informational Seen: <feature> metric in Flagsmith
npx exposcope metrics install <feature>
```

---

## How We Use Flagsmith

| Exposcope Stage | Flagsmith Integration Used | Purpose |
|---|---|---|
| Identity Bucketing | `flagsmith evaluate <feature> --identity xs-<runId>-<n> -e <key> --json` (CLI v2 + REST SDK fallback) | Bucket balanced synthetic identities per variant before launching Chromium |
| Browser Capture | `@flagsmith/flagsmith` `12.6.0` (`POST /api/v1/events`, `/api/v1/identities/`, `flushEvents()`) | Capture natural vs exit-flush exposure batches and `loadingState.source` transitions |
| Cross-Check & Stats | `GET .../experiments/{id}/`, `/results/`, `/exposures/`, `experiment-metrics/` + `Stats` math port | Compare crawl vs Flagsmith counts, pull Bayesian lift/CI, check case-sensitive metric names |
| Warehouse Check | PostgreSQL `flagsmith_database` (`experimentation_sdkexperimentationevent`) | Row-level verification bypassing Flagsmith's 5-minute `/exposures/` refresh throttle |
| Exposcope Seen (`U1`) | `POST .../experiment-metrics/` + `trackEvent("seen_<feature>")` via `@exposcope/seen` | Track real viewport visibility rates directly inside Flagsmith experiment metrics |
| Lifecycle Safety | `flagsmith api ...` (`complete`, `mv-options/`, `experiments/`, `start/`, `pause/`) behind `approve()` | Freeze diluted v1 as `control`, patch unkeyed MV options, launch v2 with readout date |

### Verified Real Flagsmith CLI Call Log Excerpts
From [docs/evidence/phase-02/cli-calls-sample.log](docs/evidence/phase-02/cli-calls-sample.log) and [docs/evidence/phase-06/lifecycle-cli-calls.log](docs/evidence/phase-06/lifecycle-cli-calls.log) (`X-Environment-Key` automatically scrubbed):
```json
{"t":"2026-11-26T08:23:56.070Z","cmd":"flagsmith evaluate free_shipping_banner --identity xs-benchmark-auto-2 -e [REDACTED] --json","ok":true,"durationMs":209}
{"t":"2026-11-26T08:37:50.154Z","cmd":"flagsmith api api/v1/environments/[REDACTED]/experiments/6/complete/ -X POST --input -","ok":true,"durationMs":576}
{"t":"2026-11-26T08:37:50.824Z","cmd":"flagsmith api api/v1/environments/[REDACTED]/experiments/ -X POST --input -","ok":true,"durationMs":591}
{"t":"2026-11-26T08:37:51.521Z","cmd":"flagsmith api api/v1/environments/[REDACTED]/experiments/7/start/ -X POST --input -","ok":true,"durationMs":695}
```

---

## Brewbox Bug-Lab Evaluation (Measured)

Tested live across all 10 planted exposure bugs (`B1`–`B10`) and clean baseline (`?lab=none`) across 6 behaviour profiles (`no-scroll`, `half`, `full`, `bounce-3s`, `mobile`, `repeat-visit`) against real Flagsmith `2.295.2` ([`bug-lab/RESULTS.md`](bug-lab/RESULTS.md)):

- **Recall (`B1`–`B10`):** **10 / 10 (100.0%)**
- **Precision (all cases):** **10 / 14 (71.4%)** — secondary detections occurred genuinely on compound failure modes (`B3` cached render also skipped non-cache exposures `XS-02` & `XS-07`; `B4` bypasses loading skeleton triggering `XS-03` on repeat visit; `B9` delayed exposure on repeat-visit tripped `XS-03` timer)
- **Clean (`?lab=none`) False Positives:** **0** (`free_shipping_banner: 100/100`, `checkout_cta_copy: 100/100`)

| Case | Planted Defect | Expected Finding | Detected | Score | Status |
|---|---|---|---|---:|---|
| `B1` | Eager exposure above fold (`y=1400px` banner) | `XS-01` | `XS-01` | 55 | PASS |
| `B2` | Plain `getValue()` on mobile layout | `XS-02` | `XS-02` | 70 | PASS |
| `B3` | Cache-sourced render skipping server wait | `XS-03` | `XS-02, XS-03, XS-07` | 0 | PASS |
| `B4` | 250 ms variant flicker before settling | `XS-04` | `XS-03, XS-04` | 78 | PASS |
| `B5` | Email identity passed to conversion event | `XS-05` | `XS-05` | 40 | PASS |
| `B6` | Empty/unkeyed variation `value` | `XS-06` | `XS-06` | 20 | PASS |
| `B7` | No `keepalive` exit flush (`bounce-3s` drop) | `XS-07` | `XS-07` | 60 | PASS |
| `B8` | Event name case mismatch (`Checkout_Completed`) | `XS-12` | `XS-12` | 20 | PASS |
| `B9` | Conversion tracked before exposure timestamp | `XS-09` | `XS-03, XS-09` | 65 | PASS |
| `B10` | Mid-session exposure flip (quarantined identity) | `XS-11` | `XS-11` | 60 | PASS |
| `none` | Clean `useExposureOnView` + `keepalive` flush | _(none)_ | _(none)_ | 100 / 100 | PASS |

---

## Performance & Third-Party Validation (Measured)

- **Runtime Benchmark ([`docs/benchmark.md`](docs/benchmark.md)):** Auditing `48` live browser sessions (`2` experiments × `4` identities × `6` profiles) with `16` Flagsmith CLI/REST calls completed in **43.87 s** (**914 ms/session**) and produced a **65.3 KB** offline HTML report + X-ray PNGs. Running even a 4-check single-tab sequential stopwatch took **8.85 s** (**2,212 ms/check**, ~106.2 s for 48 checks before human DevTools switching/copy-paste latency).
- **Unmodified Third-Party Flagsmith PayPal Tutorial ([`docs/validation.md`](docs/validation.md)):** Running `exposcope run` against an unmodified reproduction of Flagsmith's PayPal Button docs example ([`apps/paypal-example`](apps/paypal-example)) scored **0/100** cleanly, surfacing `XS-02` (`100%` — `getValue('paypal_button')` emits zero `$flag_exposure` events) and `XS-07` (`100%` — no `keepalive` unload handler).

---

## Human Approval Gate & Safety Guarantees

- **Strict Read/Write Separation:** `plan`, `crawl`, `diagnose`, `run`, `@exposcope/mcp`, and GitHub Action `--ci` mode are strictly read-only on Flagsmith and git remotes.
- **Explicit Confirmation:** Every `git push`, `gh pr create`, and Flagsmith mutation (`complete`, `create`, `start`, `pause`, `experiment-metrics`, `annotate`) passes through `approve()` in [`packages/agent/src/approve.ts`](packages/agent/src/approve.ts) with a full payload preview, default **No**, typed confirmation (`type-yes` / `type-name`), SHA-256 preview hashing into `.exposcope/audit.log`, and hard refusal in CI (`--ci` / `EXPOSCOPE_CI=1`).
- **Offline / `--no-llm` First:** Every detector, codemod (`CM-1`–`CM-8`), report, and lifecycle workflow runs with zero LLM calls (`--no-llm`). Optional Claude prose/patch helpers verify numeric fidelity and tests.
- **Privacy & Secret Hygiene:** Synthetic identities (`xs-<runId>-<n>`) only; email-like IDs are refused. Environment/API keys are masked via `redactKnownSecrets()` across JSON, SARIF, HTML, logs, and MCP output; `gitleaks` pre-commit hook protects git history.
- **Honest Statistics:** Corrected dilution lift `Δ_corrected = Δ_measured / (1 - d)` is explicitly labeled as an un-tested algebraic estimate rather than a statistically significant effect. Seeded demo data is explicitly tagged `SEEDED`.

---

## Monorepo Packages & Documentation

- `exposcope` (`packages/cli`): CLI binary + subpath exports `./seen`, `./react`, `./test`, `--watch` live SSE viewer, `ui` history dashboard, `trend`, `record-server` (SSR batch capture), `drift` parity check, and `mcp`.
- `@exposcope/core`, `@exposcope/report`, `@exposcope/agent`, `@exposcope/lifecycle`
- `@exposcope/seen`, `@exposcope/react`, `@exposcope/test`, `@exposcope/mcp`, `@exposcope/action`
- Reference Docs: [How It Works](docs/how-it-works.md) · [Findings Catalogue](docs/findings.md) · [Decisions Log](DECISIONS.md) · [Flagsmith Integration Reference](docs/flagsmith.md) · [FAQ](docs/faq.md) · [Demo Script](docs/demo-script.md) · [Ownership](OWNERSHIP.md)

---

## Known Limitations

- Flagsmith `2.295.2` `/results/` currently returns `srm_p_value: null` when expected variant shares fall back to environment defaults; Exposcope computes a client-side chi-squared SRM preview alongside Flagsmith's field.
- Single-experiment metrics attached after `start/` appear in `/results/` once the background refresh cooldown clears (~5 minutes in Flagsmith self-hosted default config).
- Cross-domain third-party auth walls or CAPTCHAs cannot be bypassed without configured storage/cookie/query identity adapters.

## Credits & License

- Built for **Toggle Wars: The Flagsmith Experimentation Hackathon** (WeMakeDevs × Flagsmith, Track 02).
- Uses and integrates **Flagsmith** (`BSD-3-Clause`, Flagsmith CLI v2, `@flagsmith/flagsmith` JS SDK, Python SDK).
- Released under the [MIT License](LICENSE).
