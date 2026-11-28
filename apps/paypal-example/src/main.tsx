/**
 * @module paypal-example/main
 * What: Boots the tutorial checkout with the SDK set up as the tutorial requires ("initialised with
 *       `enableEvents: true` and the user identified"; anonymous visitors get a persistent GUID).
 * Why: Mirrors a typical integration: the default SDK singleton (which assigns `window.flagsmith` itself),
 *      the SDK default flush interval (10 s) and no exit-flush handler, because the tutorial adds none.
 * Flagsmith source: `@flagsmith/flagsmith/react` `FlagsmithProvider`; Run an Experiment and Identities docs.
 */
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import flagsmith from '@flagsmith/flagsmith';
import { FlagsmithProvider } from '@flagsmith/flagsmith/react';
import CheckoutPage from './CheckoutPage';

// Persistent anonymous GUID (Identities docs). `fs_identity` lets Exposcope plan identities per variant.
const fromQuery = new URLSearchParams(window.location.search).get('fs_identity');
const stored = window.localStorage.getItem('checkout_visitor_id');
const identity = fromQuery || stored || crypto.randomUUID();
window.localStorage.setItem('checkout_visitor_id', identity);

const env = import.meta.env as Record<string, string | undefined>;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <FlagsmithProvider
      flagsmith={flagsmith}
      options={{
        environmentID: env.VITE_FLAGSMITH_ENVIRONMENT_KEY ?? '',
        api: env.VITE_FLAGSMITH_API_URL ?? 'http://localhost:8000/api/v1/',
        identity,
        enableEvents: true,
        // Self-hosted events endpoint; everything else (including the flush interval) stays at SDK defaults.
        eventProcessorConfig: {
          eventsApiUrl: env.VITE_FLAGSMITH_EVENTS_URL ?? 'http://localhost:8000/api/',
        },
      }}
    >
      <main className="checkout">
        <h1>Order summary · $49.00</h1>
        <CheckoutPage />
      </main>
    </FlagsmithProvider>
  </StrictMode>,
);
