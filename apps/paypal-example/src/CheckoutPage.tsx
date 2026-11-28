/**
 * @module paypal-example/CheckoutPage
 * What: Flagsmith's PayPal Button tutorial checkout page, copied verbatim (code block in step 4).
 * Why: Third-party validation target audited unmodified by Exposcope (`docs/validation.md`). The only
 *      additions are the imports of the two stand-in components, which the tutorial leaves undefined,
 *      and the default export.
 * Flagsmith source: https://docs.flagsmith.com/experimentation/example-paypal-button
 *      (flagsmith/flagsmith `docs/docs/experimentation/example-paypal-button.md`).
 */
import { CardPaymentForm } from './CardPaymentForm';
import { PayPalButton } from './PayPalButton';

// ---- verbatim from the tutorial ----
import flagsmith from '@flagsmith/flagsmith';
import { useExperiment } from '@flagsmith/flagsmith/react';

const CheckoutPage: React.FC = () => {
  // Evaluates the flag and records the exposure
  const flag = useExperiment('paypal_button');
  const showPaypal = flag?.enabled && flag?.variant === 'show-paypal';

  const onOrderConfirmed = () => {
    // Record the conversion
    flagsmith.trackEvent('checkout_completed');
  };

  return (
    <>
      <CardPaymentForm onConfirmed={onOrderConfirmed} />
      {showPaypal ? <PayPalButton onConfirmed={onOrderConfirmed} /> : null}
    </>
  );
};
// ---- end verbatim ----

export default CheckoutPage;
