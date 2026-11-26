/**
 * @module paypal-example/CardPaymentForm
 * What: Minimal stand-in for the tutorial's undefined `CardPaymentForm`: the existing card checkout.
 * Why: The tutorial only names the component; this renders a plausible card form so the page is real.
 */
export function CardPaymentForm({ onConfirmed }: { onConfirmed: () => void }) {
  return (
    <form
      className="card-form"
      onSubmit={(e) => {
        e.preventDefault();
        onConfirmed();
      }}
    >
      <h2>Pay by card</h2>
      <label>
        Card number
        <input inputMode="numeric" autoComplete="cc-number" defaultValue="4242 4242 4242 4242" />
      </label>
      <div className="row">
        <label>
          Expiry
          <input autoComplete="cc-exp" defaultValue="12/29" />
        </label>
        <label>
          CVC
          <input autoComplete="cc-csc" defaultValue="123" />
        </label>
      </div>
      <button type="submit" className="pay-card" data-testid="card-pay">
        Pay $49.00
      </button>
    </form>
  );
}
