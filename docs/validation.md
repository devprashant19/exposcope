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
