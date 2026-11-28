/**
 * @module paypal-example/PayPalButton
 * What: Minimal stand-in for the tutorial's undefined `PayPalButton`.
 * Why: Rendered only in the `show-paypal` variation. It carries no Exposcope marker (`data-flag`); Exposcope
 *      finds it through `selector: '.paypal-button'` in this app's exposcope.yml, as it would on a real app.
 */
export function PayPalButton({ onConfirmed }: { onConfirmed: () => void }) {
  return (
    <div className="paypal-wrap">
      <p className="or">or</p>
      <button
        type="button"
        className="paypal-button"
        data-testid="paypal-button"
        onClick={onConfirmed}
      >
        Pay with PayPal
      </button>
    </div>
  );
}
