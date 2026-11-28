/**
 * @module ssr-example/server
 * What: Minimal Node HTTP Server-Side Rendered (SSR) storefront evaluating Flagsmith on the server,
 *       forwarding `$flag_exposure` events to `exposcope record-server`, and returning SSR HTML.
 * Why: Demonstrates and measures Exposcope's `record-server` + `XS-13` ("Server-counted, never delivered")
 *      verification on a non-React SSR app against self-hosted Flagsmith.
 * Flagsmith source: Server-side `/api/v1/identities/` + `POST /v1/events` exposure batch schema.
 */

/* global fetch */
import console from 'node:console';
import http from 'node:http';
import process from 'node:process';
import { URL } from 'node:url';

const PORT = Number.parseInt(process.env.SSR_PORT || '5176', 10);
const RAW_API = (process.env.FLAGSMITH_API_URL || 'http://localhost:8000/api/v1').replace(
  /\/+$/,
  '',
);
const FLAGSMITH_API_URL = /\/api\/v1$/i.test(RAW_API) ? RAW_API : `${RAW_API}/api/v1`;
const ENV_KEY = process.env.FLAGSMITH_ENVIRONMENT_KEY || '';
const RECORD_URL = (process.env.EXPOSCOPE_RECORD_URL || 'http://127.0.0.1:4792/v1/events').trim();

async function evaluateAndRecord(identity) {
  let variant = 'control';
  let experimentId = 2;
  let inExperiment = false;

  try {
    if (ENV_KEY && identity) {
      const res = await fetch(
        `${FLAGSMITH_API_URL}/identities/?identifier=${encodeURIComponent(identity)}`,
        {
          headers: { 'X-Environment-Key': ENV_KEY },
        },
      );
      if (res.ok) {
        const data = await res.json();
        const flag = (data.flags || []).find((f) => f.feature?.name === 'free_shipping_banner');
        if (flag) {
          variant =
            flag.variant ||
            (flag.feature_state_value ? String(flag.feature_state_value) : 'control');
          experimentId = flag.metadata?.experiment?.id ?? 2;
          inExperiment = Boolean(flag.metadata?.experiment?.in_experiment);
        }
      }
    }

    if (inExperiment && RECORD_URL) {
      await fetch(RECORD_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          events: [
            {
              event: '$flag_exposure',
              identifier: identity,
              feature_name: 'free_shipping_banner',
              value: variant,
              metadata: { experiment_id: experimentId },
              timestamp: new Date().toISOString(),
            },
          ],
        }),
      });
    }
  } catch {
    // Keep SSR response resilient even if analytics intake is unavailable
  }

  return { variant, inExperiment };
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);
  if (url.pathname === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  const identity = url.searchParams.get('fs_identity') || 'ssr-anon';
  const ssrBug = url.searchParams.get('ssr_bug') === '1';
  const { variant } = await evaluateAndRecord(identity);

  // When ssr_bug=1, simulate an SSR error boundary / dropped fragment: server counted exposure, browser never received variant HTML (XS-13).
  const fragment = ssrBug
    ? `<div class="notice">Standard store header (experiment fragment dropped on server)</div>`
    : `<div class="promo" data-flag="free_shipping_banner" data-variant="${variant}">${
        variant === 'banner'
          ? '<strong>Free Express Shipping</strong> on your first order.'
          : 'Standard shipping ($6.50) applies to single-bag orders.'
      }</div>`;

  const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Brewbox SSR Demo</title></head>
<body style="font-family: system-ui, sans-serif; max-width: 720px; margin: 40px auto; padding: 0 20px;">
  <h1>Brewbox SSR Storefront</h1>
  <p>Server-rendered HTML with Flagsmith evaluation for <code>${identity}</code>.</p>
  ${fragment}
</body>
</html>`;

  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(html);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`SSR demo listening on http://127.0.0.1:${PORT}`);
});
