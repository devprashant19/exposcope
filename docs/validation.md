# Third-Party Validation: Flagsmith's PayPal Button Tutorial

We rebuilt Flagsmith's [Example: Testing a PayPal Button](https://docs.flagsmith.com/experimentation/example-paypal-button) in [`apps/paypal-example/`](../apps/paypal-example/) and audited it **without adding any Exposcope code**.

- **Checkout page:** [`CheckoutPage.tsx`](../apps/paypal-example/src/CheckoutPage.tsx) is the tutorial's code block copied character for character from the docs source (`flagsmith/flagsmith`, [`docs/docs/experimentation/example-paypal-button.md`](https://github.com/Flagsmith/flagsmith/blob/main/docs/docs/experimentation/example-paypal-button.md)): `useExperiment('paypal_button')`, branch on `flag?.variant === 'show-paypal'`, `flagsmith.trackEvent('checkout_completed')`.
- **Stand-ins:** the tutorial leaves `CardPaymentForm` and `PayPalButton` undefined, so we added minimal versions. Neither carries an Exposcope marker; Exposcope finds the PayPal button through `selector: '.paypal-button'` in the app's `exposcope.yml`, as it would on any real app.
- **SDK setup:** `enableEvents: true` and an identified user, as the tutorial requires. Everything else uses SDK defaults (`@flagsmith/flagsmith` 12.6.0): the 10 s flush interval and no exit-flush handler, because the tutorial adds none.
- **Flagsmith setup** (self-hosted 2.295.2, [`setup-paypal-experiment.mjs`](../apps/paypal-example/scripts/setup-paypal-experiment.mjs)):
  - multivariate flag `paypal_button`, with control = no PayPal and one variation `show-paypal`
  - metric "Checkout Completion" (occurrence, higher is better, event `checkout_completed`)
  - experiment with the tutorial's hypothesis and a 10% rollout split evenly
- **Enrolment check:** a sample of 300 identities matched the tutorial's step 5. 34 (11%) were enrolled, 16 `show-paypal` and 18 control; the other 266 got the default control.

## Measured Result

- **Run:** `paypal-tutorial-2`, experiment #8
- **Sample:** 5 enrolled identities per arm × 4 profiles = 40 sessions
- **Score:** **60/100**

| Code                 | Severity |         Rate | What happened                                                                                                                                                                                                       |
| -------------------- | -------- | -----------: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `XS-07` Lost on exit | high     | 100% (40/40) | Every exposure and conversion was still in the SDK's 10 s buffer when the visit ended. Bounce visits (left after 3 s) lost them; longer visits delivered them only because Exposcope forced a flush at session end. |

What did **not** fire matters as much:

- **No dilution (`XS-01`):** the PayPal button sits right under the card form, so it is on screen when `useExperiment` records the exposure, on desktop and mobile.
- **No missing exposures (`XS-02`) and no split problem:** both arms recorded their exposure (15/15 delivered sessions each; Exposcope's SRM check p = 1.0).

So the tutorial's exposure _placement_ is sound. The risk is _delivery_: with SDK defaults, anyone who leaves within 10 seconds is never counted, and neither is their conversion. Real traffic has many such visits, and it skews results toward engaged visitors. The fix is `CM-6`: call `flagsmith.flushEvents()` on `pagehide` / `visibilitychange: hidden` (or lower `flushInterval`). The tutorial doesn't mention this.

## What this validation fixed in Exposcope

Running a faithful third-party app found three Exposcope bugs that our own demo app had hidden. All three are now fixed:

1. **Partial rollouts.** The planner put identities that were _outside_ the experiment into the control arm. With the tutorial's 10% rollout, 90% of identities get the control value without being enrolled. The planner now uses the SDK endpoint's `in_experiment` and skips non-enrolled identities. (Brewbox uses 100% rollouts, so it never hit this.)
2. **Apps without markers.** An experiment's `selector:` in `exposcope.yml` was never passed to the browser, and elements matched by selector were picked up only at page load. React renders the PayPal button after flags arrive, so it was never measured. Selector-matched elements are now tracked on every DOM change.
3. **No reachable SDK handle.** If an app builds its own SDK instance (no `window.flagsmith`), Exposcope can't force a flush. It now waits for the SDK's own flush timer, so buffered exposures aren't misreported as missing. The tutorial app doesn't need this: the default SDK singleton sets `window.flagsmith` itself.

## Earlier, superseded run

An earlier reproduction (run `paypal-u7`, 0/100 with `XS-02` and `XS-07`) read the flag with `getValue()`, tracked `paypal_purchase` and used a 100% rollout. **None of that is in the tutorial**, so its `XS-02` came from our reproduction, not from Flagsmith's code. We replaced it with the faithful rebuild above.

## Flagsmith Cloud Run

We repeated the Brewbox audit against **Flagsmith Cloud** (`api.flagsmith.com`, `2.295.2`, Free plan, Development environment) on 2026-11-26. The experiment was created by `apps/brewbox/scripts/setup-cloud.sh`, the audit used `exposcope.cloud.yml`, and Brewbox ran on `:5175`. Full evidence: [`docs/evidence/cloud/`](evidence/cloud/README.md).

| Run                                                 | Sessions |       Score | Findings                               |
| --------------------------------------------------- | -------: | ----------: | -------------------------------------- |
| `cloud-b1` (`?lab=B1`)                              |      200 |  **60/100** | `XS-01` (67%), as expected             |
| `cloud-clean` (`?lab=none`)                         |      200 |  **96/100** | `XS-07` (10%), a timing false positive |
| `cloud-clean-v2` (`?lab=none`, after the XS-07 fix) |      200 | **100/100** | none                                   |

- **B1 reproduces on Cloud** with exactly its own finding, as on self-hosted.
- **The clean run's `XS-07` is not a real loss.** In 8 of 80 sessions, Brewbox's 1.5 s flush timer delivered the exposure (`202`) just after the crawler's natural-capture window closed. No bounce session can prove exit flushing in the clean build, because the banner is below the fold.
  - The cause is Cloud's slower Edge flags round trip, which shifts exposure timing by a few hundred milliseconds.
  - We kept the 96 as measured, then fixed the detector and re-ran. The SDK call tracer now also reads the app's real `flushInterval` (`flagsmith.eventProcessor.flushInterval`). When that interval is no longer than the bounce window (3 s), the SDK's own timer delivers before a bouncing visitor leaves, so a forced-flush-only exposure means only that the crawl stopped watching early. Each exposure is judged by its first send attempt, so the SDK retrying a failed batch is not counted as exit loss.
  - Re-run `cloud-clean-v2`: **100/100**. A fresh B7 crawl (`buglab-b7-v2`) read `flushInterval = 10000` and still reports `XS-07` at 100%. Re-scoring every stored bug-lab run with the new rules changed no expected finding.
- **No warehouse SQL on Cloud.** The cross-check ran API-only (`warehouseSource: "api-only"`). After a refresh, Flagsmith's `/exposures/` counted exactly the planned crawl identities plus 300 `SEEDED` visitors: 190 per arm.
- **`/results/` returned inference** for the `SEEDED` data (banner lift +29.4%, CI [−48.5%, +107.3%], 77% chance to win). These are synthetic numbers, shown only to prove the Cloud results pipeline end to end.
