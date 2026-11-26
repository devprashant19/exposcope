# Architecture & Engineering Decisions (`DECISIONS.md`)

This log records every architectural, tooling, scoping, and verification decision I made while building **Exposcope**, along with the rationale and alternatives considered.

---

## D-001: Repository Location & Storage Isolation on `G:\` SSD
- **Context:** My `C:` drive initially had only ~7.58 GB free (under the 15 GB safety threshold needed for Flagsmith Docker images, Postgres data, Playwright Chromium, and `node_modules`), whereas my `G:` SSD had >75 GB free.
- **Decision:** Put the `exposcope` monorepo on `G:\exposcope`, moved Docker Desktop's WSL2 virtual disk to `G:\DockerDesktopWSL`, configured `PLAYWRIGHT_BROWSERS_PATH=G:\ms-playwright`, set pnpm's global store to `G:\.pnpm-store`, and placed CLI binaries (`flagsmith`, `gitleaks`, `rg`) in `G:\tools\bin`.
- **Why:** Prevents `C:` disk exhaustion during image pulls and browser installs while keeping the repo cleanly decoupled from OneDrive desktop sync overhead.
- **Alternatives rejected:** Building inside `OneDrive\Desktop` (risks file locking during `pnpm` installs and bloats `C:`/OneDrive sync).

## D-002: Pinned Flagsmith Image (`v2.295.2`) & Self-Hosted Postgres Warehouse
- **Context:** Upstream `Flagsmith/flagsmith` `docker-compose.yml` uses `:latest`, and Flagsmith docs mention both ClickHouse and `flagsmith_database` (Postgres) for experimentation.
- **Decision:** Pin `docker.flagsmith.com/flagsmith/flagsmith:v2.295.2` and `postgres:15.5-alpine` in `infra/docker-compose.yml`, enable `EXPERIMENTATION_ENABLED='true'`, `USE_POSTGRES_FOR_ANALYTICS='true'`, `ALLOW_REGISTRATION_WITHOUT_INVITE='true'`, and expose Postgres port `5432` locally for warehouse deep checks.
- **Why:** Reproducibility across clean clones, zero external cloud dependency for the demo/CI integration tests, and direct SQL verification of landed `$flag_exposure` rows in `flagsmith_database` without operating a separate ClickHouse cluster.

## D-003: Track 02 Focus & Strict Separation of Autonomous vs Human-Approved Actions
- **Context:** Hackathon Track 02 emphasizes AI agents + feature flags where deciding when an agent acts autonomously vs asks a human is central. Many competing entries generate experiments from prompts.
- **Decision:** Strictly stay out of prompt-to-experiment creation. Keep planning, Playwright crawling, diagnostics, bias estimation, local codemod drafting, testing, and re-crawling autonomous; gate *every* remote/destructive write (`git push`, `gh pr create`, Flagsmith `complete`, `create`, `start`, `pause`, `update_experiment`, `experiment-metrics` install) behind one central `approve()` gate with typed confirmation, default No, CI hard-refusal, and `.exposcope/audit.log` persistence.
- **Why:** Directly satisfies Track 02 criterion T2-3, eliminates accidental corruption of live experiments, and keeps the core story crisp ("Exposure is a claim. Exposcope checks it.").

## D-004: Deterministic Codemods (`ts-morph`) First, Optional LLM (`--no-llm` First-Class)
- **Context:** Rule R8 requires understanding and explaining every piece of code; additionally, deployments/CI often lack a Claude API key (`--no-llm`).
- **Decision:** Implement deterministic `ts-morph` AST codemods (`CM-1`–`CM-8`) for every recurring exposure bug, and treat `@anthropic-ai/sdk` (`F-34` patch drafter and `F-38` explainer) purely as a constrained, test-verified optional layer that degrades cleanly when `--no-llm` is set or no API key is present.
- **Why:** Predictable, reviewable diffs with zero hallucinated APIs; every test and bug-lab run works offline without paid LLM calls.

## D-005: Submission Cut + High-Leverage v2 Upgrades (`Exposcope Seen`, X-Ray Overlay, Gated Start)
- **Context:** Full scope includes core audit/fix/lifecycle plus v2 research insights and Phase 8 advanced detectors.
- **Decision:** Build the full submission-ready core (`phases 0–7a`) alongside the highest-leverage v2 upgrades (`U1 Exposcope Seen`, `U2 X-ray overlay`, `U4 Gated start`, `U5 XS-14`, `U6 Metric semantics`, `U7 PayPal validation`, `U8 Readout date`) and the Phase 8 extensions (`F-09` marker-free diff, `F-07` journeys, `F-63` `--all`, `F-08` profiles, `F-69` Playwright matchers, `F-61` SSR mode, `F-64` React library, `F-62`/`F-67` trend & UI, `F-65`/`F-66` drift/warehouse, `F-73` live watch).
- **Why:** Having Flagsmith's own results page display a real-traffic `Seen: <feature>` metric (`U1`) alongside the automated X-ray visual proof (`U2`) and pre-start gate (`U4`) turns Exposcope from a diagnostic script into an end-to-end experimentation integrity loop.

## D-006: Event Pipeline Envelope `{ events: [...] }` & Keyed Multivariate Options (Spike S1)
- **Context:** Early planning notes assumed `POST /api/v1/events` sent a bare JSON array and that `POST /features/` saved `multivariate_options[].key`.
- **Decision:** Parse both `{ events: [...] }` (the verified `@flagsmith/flagsmith` `12.6.0` and `sdk_events.py` schema) and bare arrays defensively in capture, and always create/update multivariate keys via `mv-options/` (passing `"feature": <id>` on PATCH) or `flagsmith feature variant add/update`.
- **Why:** In Spike S1, nested `key` came back `null` on `POST /features/`, which immediately produced an unattributable `value: ""` exposure in Flagsmith's own exposures endpoint — literally reproducing XS-06 in live Flagsmith.

## D-007: Flagsmith CLI v2 Host URL & Flag Routing (Spike S2)
- **Context:** Passing `/api/v1/` inside `FLAGSMITH_API_URL` or `--sdk-api-url` caused Flagsmith CLI `v2.0.0` to return `405` / `<` HTML errors.
- **Decision:** Keep `FLAGSMITH_API_URL=http://localhost:8000` (host root without `/api/v1/`), always pass `-e <environment_key>` to `evaluate`, and pass `api/v1/...` paths to `flagsmith api`. Keep REST `fetch` as fallback when the binary is absent.
- **Why:** With host-root URL and `-e`, `flagsmith evaluate` matched the browser SDK `50/50` times (`25 on / 25 control`), validating CLI-based planning without needing the headless-SDK fallback.

## D-008: Unload Flush Strategy (`keepalive: true` + `visibilitychange` + `pagehide`) (Spike S4)
- **Context:** `@flagsmith/flagsmith` uses `unfetch` (`XMLHttpRequest`) by default with `DEFAULT_FLUSH_INTERVAL = 10000`. In Spike S4, XHR during `pagehide` lost events on page close/navigation, while `fetch(..., { keepalive: true })` and `visibilitychange` (`hidden`) delivered rows all the way into Postgres `experimentation_sdkexperimentationevent`.
- **Decision:** Codemod CM-6 wires `visibilitychange` (`hidden`) + `pagehide` to `flagsmith.flushEvents()`, lowers `flushInterval`, and wraps `fetch` with `keepalive: true` for `/v1/events`. In Exposcope's crawler (`bounce-3s` profile), dispatch `visibilitychange` (`hidden`) before closing so Playwright's route recorder observes what the browser would flush on hide/unload.
- **Why:** `keepalive: true` is required for real browser unload survival, while `visibilitychange` ensures Playwright route interception observes exit-flush wiring cleanly.

## D-009: Verified Warehouse Table `experimentation_sdkexperimentationevent`
- **Context:** The Postgres events table name for `flagsmith_database` warehouse deep checks was initially unverified.
- **Decision:** Verified `\d+ experimentation_sdkexperimentationevent` directly in Postgres (`environment_key`, `event`, `feature_name`, `timestamp`, `collected_at`, `identifier`, `value`, `traits`, `metadata`, `sdk_language`, `sdk_version`).
- **Why:** Enables exact SQL row-level cross-checking in Phase 3/8 without relying solely on Flagsmith's 5-minute-throttled `/exposures/` refresh.
