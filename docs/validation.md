# Third-Party Validation: Flagsmith PayPal Button Tutorial (`v2 U7`)

We reproduced Flagsmith's official [PayPal Button experimentation example](https://docs.flagsmith.com/experimentation/example-paypal-button) in [`apps/paypal-example/`](../apps/paypal-example/) using plain `flagsmith.getValue('paypal_button')` and `flagsmith.trackEvent('paypal_purchase', { value: 49 })`, without adding any Exposcope SDK helpers or lab switches.

## Measured Exposcope Audit Result

- **Run ID:** `paypal-u7`
- **Target:** `paypal_button` (Flagsmith experiment #4)
- **Sessions Audited:** 24
- **Overall Exposure Integrity Score:** **0/100**
- **Flagsmith CLI / REST Calls:** 12

| Code | Severity | Rate | Explanation | Fix Pattern |
|---|---|---:|---|---|
| `XS-02` | high | 100% | 100% of enrolled sessions with visible `paypal_button` (>=500ms) emitted zero `$flag_exposure` events (even after forced flush). | `CM-2` |
| `XS-07` | high | 100% | 100% of short exit sessions lost their `$flag_exposure` before the SDK's 10s flush timer fired (no `pagehide`/`visibilitychange` `flushEvents()` wiring). | `CM-6` |

## Honest Interpretation

- Why it fired: The upstream tutorial example reads the feature via `flagsmith.getValue('paypal_button')` before Flagsmith's Event-Based Experimentation helpers (`getExperimentFlag` / `trackExposureEvent`) are wired in.
- Even when `getValue` renders the visual blue vs gold PayPal button cleanly in the DOM, **zero** `$flag_exposure` events reach Flagsmith — silently excluding every visitor from the experiment denominator (`XS-02` Missing exposure).
- Applying `exposcope fix` (`CM-2`) converts `getValue('paypal_button')` into a visibility-gated `useExposureOnView` / `trackExposureEvent` flow while leaving the conversion click handler intact.

## Flagsmith Cloud Run

We repeated the Brewbox audit against **Flagsmith Cloud** (`api.flagsmith.com`, `2.295.2`, Free plan, Development environment) on 2026-11-26. The experiment was created by `apps/brewbox/scripts/setup-cloud.sh`, the audit used `exposcope.cloud.yml`, and Brewbox ran on `:5175`. Full evidence: [`docs/evidence/cloud/`](evidence/cloud/README.md).

| Run | Sessions | Score | Findings |
|---|---:|---:|---|
| `cloud-b1` (`?lab=B1`) | 200 | **60/100** | `XS-01` (67%), as expected |
| `cloud-clean` (`?lab=none`) | 200 | **96/100** | `XS-07` (10%), a timing false positive |
| `cloud-clean-v2` (`?lab=none`, after the XS-07 fix) | 200 | **100/100** | none |

- **B1 reproduces on Cloud** with exactly its own finding, as on self-hosted.
- **The clean run's `XS-07` is not a real loss.** In 8 of 80 sessions, Brewbox's 1.5 s flush timer delivered the exposure (`202`) just after the crawler's natural-capture window closed. No bounce session can prove exit flushing in the clean build, because the banner is below the fold.
  - The cause is Cloud's slower Edge flags round trip, which shifts exposure timing by a few hundred milliseconds.
  - We kept the 96 as measured, then fixed the detector and re-ran. The SDK call tracer now also reads the app's real `flushInterval` (`flagsmith.eventProcessor.flushInterval`). When that interval is no longer than the bounce window (3 s), the SDK's own timer delivers before a bouncing visitor leaves, so a forced-flush-only exposure means only that the crawl stopped watching early. Each exposure is judged by its first send attempt, so the SDK retrying a failed batch is not counted as exit loss.
  - Re-run `cloud-clean-v2`: **100/100**. A fresh B7 crawl (`buglab-b7-v2`) read `flushInterval = 10000` and still reports `XS-07` at 100%. Re-scoring every stored bug-lab run with the new rules changed no expected finding.
- **No warehouse SQL on Cloud.** The cross-check ran API-only (`warehouseSource: "api-only"`). After a refresh, Flagsmith's `/exposures/` counted exactly the planned crawl identities plus 300 `SEEDED` visitors: 190 per arm.
- **`/results/` returned inference** for the `SEEDED` data (banner lift +29.4%, CI [−48.5%, +107.3%], 77% chance to win). These are synthetic numbers, shown only to prove the Cloud results pipeline end to end.
