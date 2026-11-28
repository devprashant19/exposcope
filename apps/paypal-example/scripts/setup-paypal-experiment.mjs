/* global fetch, console */
/**
 * Sets up Flagsmith's PayPal Button tutorial experiment on the LOCAL self-hosted Flagsmith, exactly as the
 * tutorial describes (https://docs.flagsmith.com/experimentation/example-paypal-button):
 *   1. multivariate flag `paypal_button`; current behaviour (no PayPal) is control; one variation `show-paypal`
 *   2. metric "Checkout Completion": occurrence, higher is better, event `checkout_completed`
 *   3. experiment: rollout 10%, split evenly (5% PayPal / 5% control / 90% out), primary metric expected to increase
 * Idempotent. An older running experiment on `paypal_button` with a different setup is completed with
 * `rollout_decision: control` first (completion is what unlocks the variation key for editing).
 * Writes apps/paypal-example/.env.local (gitignored) so `vite` serves the app against this environment.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadFlagsmithEnv } from '../../../spikes/shared.mjs';

const cfg = loadFlagsmithEnv();
const api = cfg.apiUrl.replace(/\/+$/, '');
const envKey = cfg.envKey;
const projectId = cfg.projectId || '1';
const headers = {
  'Content-Type': 'application/json',
  ...(cfg.apiKey
    ? { Authorization: `Api-Key ${cfg.apiKey}` }
    : cfg.userToken
      ? { Authorization: `Token ${cfg.userToken}` }
      : {}),
};
if (!/localhost|127\.0\.0\.1/.test(api)) {
  throw new Error(
    `Refusing to run against ${api}: this script only targets the local self-hosted Flagsmith.`,
  );
}

async function req(p, method = 'GET', body) {
  const res = await fetch(`${api}/${p.replace(/^\/+/, '')}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const txt = await res.text();
  const data = txt ? JSON.parse(txt) : null;
  if (!res.ok) throw new Error(`${method} ${p} -> ${res.status}: ${JSON.stringify(data)}`);
  return data;
}
const list = (d) => (Array.isArray(d) ? d : (d?.results ?? []));

const VARIATION = 'show-paypal';
const ROLLOUT = 10;
const HYPOTHESIS =
  'Offering PayPal at checkout will increase checkout completion by at least 10% within 30 days.';

// 1. Flag
let feat = list(await req(`projects/${projectId}/features/`)).find(
  (f) => f.name === 'paypal_button',
);
if (!feat) {
  feat = await req(`projects/${projectId}/features/`, 'POST', {
    name: 'paypal_button',
    type: 'MULTIVARIATE',
    initial_value: 'control',
    default_enabled: true,
    description: 'Flagsmith docs tutorial: Testing a PayPal Button',
  });
}

// 3a. Complete any active experiment on the flag that is not the tutorial setup
const isTutorialSetup = (e) =>
  e.experiment_rollout?.rollout_percentage === ROLLOUT &&
  (e.feature?.multivariate_options ?? []).some((o) => o.key === VARIATION);
const active = list(await req(`environments/${envKey}/experiments/`)).filter(
  (e) =>
    (e.feature?.id ?? e.feature) === feat.id &&
    ['running', 'paused', 'created', 'draft'].includes(e.status),
);
let exp = null;
for (const e of active) {
  const full = await req(`environments/${envKey}/experiments/${e.id}/`);
  if (isTutorialSetup(full) && !exp) {
    exp = full;
    continue;
  }
  if (full.status === 'running' || full.status === 'paused') {
    await req(`environments/${envKey}/experiments/${e.id}/complete/`, 'POST', {
      rollout_decision: 'control',
    });
    console.error(`completed old experiment #${e.id} (${full.name}) with rollout_decision=control`);
  }
}

if (!exp) {
  // 1b. Exactly one variation, keyed `show-paypal`; non-experiment traffic keeps the control behaviour
  const fullFeat = await req(`projects/${projectId}/features/${feat.id}/`);
  const opts = fullFeat.multivariate_options ?? [];
  const body = {
    feature: feat.id,
    type: 'unicode',
    string_value: VARIATION,
    key: VARIATION,
    default_percentage_allocation: 0,
  };
  let mvId;
  if (opts.length === 0) {
    mvId = (await req(`projects/${projectId}/features/${feat.id}/mv-options/`, 'POST', body)).id;
  } else {
    mvId = opts[0].id;
    await req(`projects/${projectId}/features/${feat.id}/mv-options/${mvId}/`, 'PATCH', body);
    for (const extra of opts.slice(1)) {
      await req(`projects/${projectId}/features/${feat.id}/mv-options/${extra.id}/`, 'DELETE');
    }
  }

  // 2. Metric
  const metrics = list(await req(`environments/${envKey}/experiment-metrics/`));
  let metric = metrics.find((m) => m.name === 'Checkout Completion');
  if (!metric) {
    metric = await req(`environments/${envKey}/experiment-metrics/`, 'POST', {
      name: 'Checkout Completion',
      description: 'Flagsmith PayPal Button tutorial primary metric',
      aggregation: 'occurrence',
      direction: 'up',
      definition: { version: 1, event: 'checkout_completed' },
    });
  }

  // 3b. Experiment: 10% rollout split evenly, launched
  exp = await req(`environments/${envKey}/experiments/`, 'POST', {
    name: 'PayPal Button (Flagsmith tutorial)',
    feature: feat.id,
    hypothesis: HYPOTHESIS,
    metrics: [{ metric: metric.id, expected_direction: 'increase' }],
    experiment_rollout: {
      enabled: true,
      rollout_percentage: ROLLOUT,
      feature_state_value: { type: 'string', value: 'control' },
      multivariate_feature_state_values: [
        { multivariate_feature_option: mvId, percentage_allocation: 50 },
      ],
    },
  });
  await req(`environments/${envKey}/experiments/${exp.id}/start/`, 'POST', {});
  exp = await req(`environments/${envKey}/experiments/${exp.id}/`);
}

// App env (gitignored)
const here = path.dirname(fileURLToPath(import.meta.url));
fs.writeFileSync(
  path.join(here, '..', '.env.local'),
  [
    `VITE_FLAGSMITH_ENVIRONMENT_KEY=${envKey}`,
    `VITE_FLAGSMITH_API_URL=${api}/`,
    `VITE_FLAGSMITH_EVENTS_URL=${api.replace(/\/v1$/, '')}/`,
    '',
  ].join('\n'),
);

console.log(
  JSON.stringify({
    featureId: feat.id,
    experimentId: exp.id,
    status: exp.status,
    rollout: exp.experiment_rollout?.rollout_percentage,
    variations: (exp.feature?.multivariate_options ?? []).map((o) => o.key),
  }),
);
