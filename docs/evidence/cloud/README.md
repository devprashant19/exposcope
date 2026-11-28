# Flagsmith Cloud Evidence

Exposcope run end to end against **Flagsmith Cloud** on **2026-11-26** (times UTC). Everything on this page was measured; nothing is simulated except the traffic labelled `SEEDED`.

- **Flagsmith:** `api.flagsmith.com`. `GET /version/` → `image_tag: 2.295.2`, `is_saas: true`. This is the same version as the self-hosted pin.
- **Target:** organisation `GDG` (Free plan, 42314) → project `Exposcope Cloud Demo` (56655) → environment **Development** (121179). Production (121180) was never written to.
- **App:** a second Brewbox on `http://localhost:5175` (`vite --mode cloud`). The SDK fetches flags from `edge.api.flagsmith.com/api/v1/` and sends events to `events.api.flagsmith.com`.
- **Tooling:** Flagsmith CLI `v2.0.0` (`evaluate` only, see below), `@flagsmith/flagsmith` `12.6.0`, Python SDK `6.7.0` (seeder), Exposcope `run --no-llm`.

## What Was Created on Cloud

`apps/brewbox/scripts/setup-cloud.sh` created these objects at 16:52:27–16:52:31Z. A second run at 17:07:27Z reused all of them and made only GETs, so the script is idempotent.

| Object                                    | Id     | Details                                                                                         |
| ----------------------------------------- | ------ | ----------------------------------------------------------------------------------------------- |
| Feature `free_shipping_banner`            | 306062 | `MULTIVARIATE`, control value `control`, created **disabled** so no other environment serves it |
| MV option                                 | 37384  | value `banner`, key `banner` (added through `mv-options/`)                                      |
| Metric `Checkout Completed`               | 692    | event `checkout_completed`, `occurrence`, direction `up`                                        |
| Experiment `Free shipping banner (Cloud)` | 694    | rollout 100%, 50/50, metric 692 `expected_direction: increase`, **started** (`running`)         |

After the experiment started, `flagsmith evaluate --identity` returned `enabled: true` with `reason: "TARGETING_MATCH; segment=experiment-694-rollout"` (control) or `"SPLIT; weight=50.0"` (banner), even though the environment default is disabled.

## Exposcope Audits

Command (per run): `EXPOSCOPE_ENV_FILE=infra/flagsmith.cloud.env exposcope run -c exposcope.cloud.yml --run-id <run> --query-extra lab=<lab> --xray --no-llm --no-start`. Both runs used 20 identities per variant (40) × 5 profiles (`no-scroll`, `half`, `full`, `bounce-3s`, `mobile`) = 200 sessions. Runs are saved under `.exposcope/runs/cloud-b1` and `.exposcope/runs/cloud-clean`.

| Run                                                 | Window              |       Score | Findings                                                                 | Exposure batches                            | CLI calls                                         |
| --------------------------------------------------- | ------------------- | ----------: | ------------------------------------------------------------------------ | ------------------------------------------- | ------------------------------------------------- |
| `cloud-b1` (`?lab=B1`)                              | 16:56:17–16:59:59Z  |  **60/100** | `XS-01` Diluted exposure, high, 67% (80/120 exposed sessions)            | 200 × `202` from `events.api.flagsmith.com` | 48 `evaluate`, 0 failed                           |
| `cloud-clean` (`?lab=none`)                         | 17:00:45–17:04:32Z  |  **96/100** | `XS-07` Lost on exit, high, 10% (8/80), **a false positive (see below)** | 80 × `202`                                  | 40 `evaluate`, 2 transient resets → REST fallback |
| `cloud-clean-v2` (`?lab=none`, after the XS-07 fix) | 2026-11-26, evening | **100/100** | none                                                                     | all delivered                               | 40 `evaluate`                                     |

- **B1 is confirmed.** It produced exactly the expected `XS-01` and nothing else, as on self-hosted, where it scores 57 with six profiles. Report: [`report-b1.png`](report-b1.png), [`report-b1-full.png`](report-b1-full.png); X-ray: [`xray-b1-no-scroll.png`](xray-b1-no-scroll.png) ("Exposed · not seen yet"); summary: [`audit-b1.json`](audit-b1.json).
- **Clean did not reach 100.** It scored 96 because of one `XS-07` finding. Report: [`report-clean.png`](report-clean.png), [`report-clean-full.png`](report-clean-full.png); summary: [`audit-clean.json`](audit-clean.json).

### Why clean scored 96 and not 100

All 8 affected sessions are `full`/`mobile`, and in each one the exposure _was_ delivered (`202`):

- The SDK queued it at ~1.8 s, once the banner had been visible for 500 ms.
- Brewbox's 1.5 s flush timer sent it at ~3.2 s. That is just after the crawler closes its "natural" capture window and calls `flushEvents()`, so the crawler recorded it as `phase: "flush"`.

XS-07 counts a flush-only exposure as lost unless a `bounce-3s` session proves that exit flushing works. In the clean build the banner sits below the fold and is never exposed during a bounce, so nothing can prove it. Brewbox clean does wire `pagehide`/`visibilitychange` → `flushEvents()` with `keepalive`, so these exposures would not be lost.

On self-hosted the flags response arrives sooner, the exposure is queued earlier and the timer fires inside the natural window. On Cloud the Edge flags round trip (first paint ~0.8–0.9 s) moves about 10% of sessions across that boundary.

This is a timing artefact of the detector plus the crawler, not a Cloud bug and not a Brewbox bug.

**Fixed (after this run).**

- The SDK call tracer now records the app's real flush interval from `flagsmith.eventProcessor.flushInterval` (`Session.sdkTrace.flushIntervalMs`).
- XS-07 ignores forced-flush-only long sessions when that interval is at most the 3 s bounce window, because the SDK's own timer would deliver before a bouncer leaves. An exposure still counts if its **first** send attempt came later than the interval. Using the first attempt matters: one `cloud-clean-v2` session had a batch reset by the network and retried by the SDK, and the retries re-send the original timestamp.
- Measured buffering confirms the split: clean Cloud exposures sat 1.34–1.48 s (interval 1.5 s); the real B7 bug uses the 10 s default.
- **Re-run `cloud-clean-v2`: 100/100.** A fresh B7 crawl still finds `XS-07` at 100% with `flushInterval = 10000` read from the SDK.
- With an unreadable interval (no `window.flagsmith`), XS-07 behaves exactly as before.

### Cross-check without a warehouse

Cloud has no SQL access, so `exposcope.cloud.yml` has no `databaseUrl`. Both audits record `crossCheck.warehouseSource: "api-only"` with a note, and nothing crashed.

When `cloud-clean` read Flagsmith's `/exposures/` (as of 17:01:58Z), Flagsmith counted the 40 B1 identities (20/20) plus the 10 clean identities already processed. After the 17:07:04Z refresh it counted every crawl identity:

- 20 + 20 per arm from the two audits,
- plus 150 per arm seeded,
- = 190 / 190, matching the planned identities exactly.

## Flagsmith Cloud Results

To give the results page ≥ 50 identities per arm, `apps/brewbox/scripts/seed-traffic.py` (Python SDK, Cloud via `EXPOSCOPE_ENV_FILE`) seeded **300 `SEEDED` visitors** at 17:01:56–17:01:58Z:

- identifiers `seeded-diluted-<t>-<n>`, metadata `seeded: true`;
- 150 control / 150 banner;
- 17 / 22 `checkout_completed` conversions.

These numbers are synthetic demo traffic, not evidence of a real lift.

| Checked (UTC)                        | Warehouse connection                                                                 | `/exposures/` (identities per arm) | `/results/`                                                                                                                  |
| ------------------------------------ | ------------------------------------------------------------------------------------ | ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| 16:51:02 (before setup)              | `flagsmith`, `created`, 0 events                                                     | —                                  | —                                                                                                                            |
| 16:59:59 (B1 audit snapshot)         | —                                                                                    | `null` (never refreshed)           | `null`                                                                                                                       |
| 17:02:13 (after refresh at 17:01:58) | `created`, 566 events                                                                | control 30, banner 20              | n 30 / 20, inference `null`                                                                                                  |
| 17:07:34 (after refresh at 17:07:04) | `created`, **620 events** (= 201 + 80 crawl + 300 seeded exposures + 39 conversions) | **control 190, banner 190**        | n 190 / 190, conversions 17 / 22, banner lift **+29.4%**, CI [−48.5%, +107.3%], chance to win **77.0%**, `srm_p_value: null` |

Raw response, redacted: [`results-2026-11-26T17-07-34-169Z.json`](results-2026-11-26T17-07-34-169Z.json). Processing was fast in this run: data appeared on the first refresh, minutes after the events were sent. The warehouse connection's `status` still read `created` throughout. Re-check at any time with `node scripts/check-cloud-results.mjs [--refresh] [--save]`.

## Auth Path Used

- **Admin calls** (setup, metrics, experiments, `start/`, `refresh/`, `/exposures/`, `/results/`) went through REST with the personal token as `Authorization: Token <token>`. The paths were `setup-cloud.sh` (Python `urllib`), Exposcope's `FlagsmithRestClient`, `check-cloud-results.mjs` and the seeder.
- **The Flagsmith CLI v2.0.0 cannot use a personal token.** With it in `FLAGSMITH_API_KEY` the CLI refuses locally ("legacy user authtoken, which is not supported"); as `FLAGSMITH_ACCESS_TOKEN` it is sent as Bearer and Cloud returns `401`. The CLI was therefore used only for `flagsmith evaluate -e <client key>` (SDK API, no admin credential), with `FLAGSMITH_API_URL=https://api.flagsmith.com`.
- Every call is listed in [`calls.log`](calls.log) as method + path + status. The environment key and token are redacted.

## Cloud vs Self-Hosted

|                             | Self-hosted `2.295.2`                                                | Cloud `2.295.2`                                                                                  |
| --------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Warehouse cross-check       | Postgres SQL on `experimentation_sdkexperimentationevent`            | API only (`warehouseSource: "api-only"`)                                                         |
| Admin auth                  | Api-Key or personal token; CLI `flagsmith api` works with an Api-Key | Personal token via REST; CLI only for `evaluate`                                                 |
| Flag enablement             | `PUT featurestates/` toggle                                          | v2 feature versioning; the experiment rollout segment enables the flag                           |
| `/exposures/` + `/results/` | Refresh, ~5-minute throttle                                          | Same contract; computed asynchronously after `refresh/`                                          |
| B1 finding                  | `XS-01` (57, 6 profiles)                                             | `XS-01` (60, 5 profiles)                                                                         |
| Clean score                 | 100                                                                  | 96 on the first run (timing false positive in `XS-07`); **100** after the fix (`cloud-clean-v2`) |

## Usage and Limits

- **Identities:** at most ~430 synthetic identities.
  - 3 probes + 48 (B1 plan) + 40 (clean plan) Edge identities from `evaluate`;
  - 2 REST fallback lookups;
  - 300 seeded event identifiers.
- **Requests:** under 1,000 API requests in total, almost all of them browser SDK traffic (400 flag fetches and about 280 event POSTs across the two audits).
- No call returned 402 or 403, and nothing was deleted.

## Flagsmith Cloud UI

![Flagsmith Cloud experiment page: Free shipping banner (Cloud), running, 77% winner probability](flagsmith-cloud-experiment.png)

[`flagsmith-cloud-experiment.png`](flagsmith-cloud-experiment.png): the experiment in Flagsmith Cloud (`2.295.2`, Development), running at a 100% rollout split 50/50, with "Checkout Completed" as the primary metric.

**Read the verdict with care.** Flagsmith's banner says _"77% Winner Probability Confirmed … banner is outperforming Control by +29.4%. Consider rolling out banner"_. Those numbers come from the 300 `SEEDED` synthetic visitors (17 vs 22 conversions) plus our crawl identities, so they prove the Cloud results pipeline works end to end, not that the banner works. The experiment's hypothesis says "synthetic traffic only". It also shows why Exposcope matters: Flagsmith recommends a rollout from whatever exposures it receives. If those exposures were diluted (as B1's are: `cloud-b1`, 60/100), the recommendation rests on visitors who never saw the banner.

### Flagsmith's UI matches what Exposcope read from the API

| Flagsmith UI (as of 17:07 UTC)                                    | Exposcope's saved `/results/` snapshot ([`results-2026-11-26T17-07-34-169Z.json`](results-2026-11-26T17-07-34-169Z.json)) |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Users enrolled **380**; exposures Control **190**, banner **190** | `n: 190` per arm (20 + 20 crawled per arm + 150 seeded)                                                                   |
| Occurrence rate Control **8.9%**, banner **11.6%**                | `sum: 17` / 190 = 8.9%, `sum: 22` / 190 = 11.6%                                                                           |
| Lift **+29.4%**, 95% credible interval **[−48.5%, 107.3%]**       | `lift 0.2941`, `ci_low −0.4846`, `ci_high 1.0728`                                                                         |
| Win probability **77%**                                           | `chance_to_win 0.7704`                                                                                                    |

- [`flagsmith-cloud-results.png`](flagsmith-cloud-results.png): results cards, analysis chart and per-variant table.
- [`flagsmith-cloud-conversions.png`](flagsmith-cloud-conversions.png): conversions over time.
- [`flagsmith-cloud-exposures.png`](flagsmith-cloud-exposures.png): enrolment over time (190 / 190, 50% each).

The interval spans zero by a wide margin, so despite the "Winner Probability Confirmed" banner the seeded result is statistically inconclusive, as expected for 17 vs 22 synthetic conversions.

## Optional

- Re-run `node scripts/check-cloud-results.mjs --refresh --save` later to capture a later snapshot.
