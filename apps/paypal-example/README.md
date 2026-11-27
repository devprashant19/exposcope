# Flagsmith PayPal Button tutorial (third-party validation)

A faithful rebuild of Flagsmith's [Example: Testing a PayPal Button](https://docs.flagsmith.com/experimentation/example-paypal-button), audited by Exposcope without any Exposcope code. Results: [docs/validation.md](../../docs/validation.md).

- `src/CheckoutPage.tsx`: the tutorial's checkout code, verbatim.
- `src/CardPaymentForm.tsx`, `src/PayPalButton.tsx`: minimal stand-ins for the components the tutorial leaves undefined.
- `apps/paypal-example/scripts/setup-paypal-experiment.mjs`: creates the flag (`show-paypal`), the "Checkout Completion" metric (`checkout_completed`) and the 10% / split-evenly experiment on the local self-hosted Flagsmith, and writes the gitignored `.env.local`.

```bash
node apps/paypal-example/scripts/setup-paypal-experiment.mjs
pnpm --filter paypal-example dev            # :5174 (set PAYPAL_PORT and pass --port to use another)
exposcope run -c apps/paypal-example/exposcope.yml --run-id paypal-tutorial --xray --no-start
```
