/**
 * @module paypal-example/main
 * What: Reproduction of Flagsmith's published `paypal_button` experimentation docs example (`v2 U7`).
 * Why: Third-party validation target audited unmodified by Exposcope (`docs/validation.md`).
 * Flagsmith source: `docs/docs/experimentation/example-paypal-button.md` (`hasFeature` / `getValue` + `trackEvent`).
 */

import flagsmith from '@flagsmith/flagsmith';

const params = new URLSearchParams(window.location.search);
const identity = params.get('fs_identity') || 'pp-anon-001';
const envKey =
  params.get('env_key') ||
  (import.meta.env.VITE_FLAGSMITH_ENVIRONMENT_KEY as string | undefined) ||
  '';
const apiUrl =
  (import.meta.env.VITE_FLAGSMITH_API_URL as string | undefined) || 'http://localhost:8000/api/v1/';
const eventsUrl =
  (import.meta.env.VITE_FLAGSMITH_EVENTS_URL as string | undefined) || 'http://localhost:8000/api/';

const slot = document.getElementById('paypal-slot')!;
const statusLine = document.getElementById('status-line')!;

function renderButton() {
  const variantValue = String(flagsmith.getValue('paypal_button') ?? 'control');
  const isBlueExpress = variantValue === 'paypal_blue' || variantValue === 'express';

  slot.innerHTML = '';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.setAttribute('data-testid', 'paypal-button');
  btn.setAttribute('data-flag', 'paypal_button');
  btn.setAttribute('data-variant', variantValue);
  btn.className = `pp-btn ${isBlueExpress ? 'pp-blue' : 'pp-gold'}`;
  btn.textContent = isBlueExpress ? 'Express PayPal Checkout' : 'Pay with PayPal';
  btn.addEventListener('click', () => {
    flagsmith.trackEvent('paypal_purchase', { value: 49 });
    statusLine.textContent = `Conversion tracked for ${identity} (${variantValue})`;
  });
  slot.appendChild(btn);
  statusLine.textContent = `Identity=${identity} | source=${flagsmith.loadingState?.source} | variant=${variantValue}`;
}

void flagsmith.init({
  environmentID: envKey,
  api: apiUrl,
  identity,
  enableEvents: true,
  eventProcessorConfig: {
    eventsApiUrl: eventsUrl,
    flushInterval: 1500,
  },
  onChange: () => {
    renderButton();
  },
});
