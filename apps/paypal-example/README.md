# PayPal Button Experiment Reference (`v2 U7`)

Faithful browser reproduction of Flagsmith's published PayPal Button experimentation tutorial (`docs/docs/experimentation/example-paypal-button.md`).

- **Feature:** `paypal_button` (`control` vs `paypal_blue`)
- **Primary Metric:** `PayPal Purchase` (`paypal_purchase`)
- **Purpose in Exposcope:** Audited unmodified (`apps/paypal-example/exposcope.yml`) as a third-party validation check in [docs/validation.md](../../docs/validation.md) to observe what real-world Flagsmith tutorial apps emit before adding Exposcope or `trackExposureEvent`.
