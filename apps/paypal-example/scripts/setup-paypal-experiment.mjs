/* global fetch, console */
import { loadFlagsmithEnv } from '../../../spikes/shared.mjs';

const cfg = loadFlagsmithEnv();
const api = cfg.apiUrl.replace(/\/+$/, '');
const envKey = cfg.envKey;
const headers = {
  'Content-Type': 'application/json',
  ...(cfg.apiKey ? { Authorization: `Api-Key ${cfg.apiKey}` } : cfg.userToken ? { Authorization: `Token ${cfg.userToken}` } : {}),
};

async function req(p, method = 'GET', body) {
  const res = await fetch(`${api}/${p.replace(/^\/+/, '')}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const txt = await res.text();
  const data = txt ? JSON.parse(txt) : null;
  if (!res.ok) {
    throw new Error(`${method} ${p} -> ${res.status}: ${JSON.stringify(data)}`);
  }
  return data;
}

const projectId = cfg.projectId || '1';
const features = await req(`projects/${projectId}/features/`);
const featList = Array.isArray(features) ? features : features.results ?? [];
let feat = featList.find((f) => f.name === 'paypal_button');

if (!feat) {
  feat = await req(`projects/${projectId}/features/`, 'POST', {
    name: 'paypal_button',
    type: 'MULTIVARIATE',
    initial_value: 'control',
    default_enabled: true,
    description: 'PayPal Checkout Button Color/Copy Experiment (Flagsmith Docs U7)',
  });
  const mv = await req(`projects/${projectId}/features/${feat.id}/mv-options/`, 'POST', {
    feature: feat.id,
    type: 'unicode',
    string_value: 'paypal_blue',
    key: 'paypal_blue',
    default_percentage_allocation: 50,
  });
  if (!mv.key) {
    await req(`projects/${projectId}/features/${feat.id}/mv-options/${mv.id}/`, 'PATCH', {
      feature: feat.id,
      type: 'unicode',
      string_value: 'paypal_blue',
      key: 'paypal_blue',
      default_percentage_allocation: 50,
    });
  }
}

const metricsResp = await req(`environments/${envKey}/experiment-metrics/`);
const metricList = Array.isArray(metricsResp) ? metricsResp : metricsResp.results ?? [];
let metric = metricList.find((m) => m.definition?.event === 'paypal_purchase');
if (!metric) {
  metric = await req(`environments/${envKey}/experiment-metrics/`, 'POST', {
    name: 'PayPal Purchase',
    description: 'PayPal Express checkout conversion click',
    aggregation: 'occurrence',
    direction: 'up',
    definition: { version: 1, event: 'paypal_purchase' },
  });
}

const expsResp = await req(`environments/${envKey}/experiments/`);
const exps = Array.isArray(expsResp) ? expsResp : expsResp.results ?? [];
let exp = exps.find((e) => e.feature?.name === 'paypal_button' && e.status === 'running');
if (!exp) {
  const fullFeat = await req(`projects/${projectId}/features/${feat.id}/`);
  const mvId = fullFeat.multivariate_options?.[0]?.id;
  exp = await req(`environments/${envKey}/experiments/`, 'POST', {
    name: 'PayPal Button Docs Example',
    feature: feat.id,
    hypothesis: 'Reproducing Flagsmith PayPal docs example to verify Exposcope on unmodified third-party code.',
    experiment_rollout: {
      enabled: true,
      rollout_percentage: 100,
      feature_state_value: { type: 'string', value: 'control' },
      multivariate_feature_state_values: mvId
        ? [{ multivariate_feature_option: mvId, percentage_allocation: 50 }]
        : [],
    },
  });
  await req(`environments/${envKey}/experiments/${exp.id}/metrics/`, 'POST', {
    metric: metric.id,
    expected_direction: 'increase',
  });
  await req(`environments/${envKey}/experiments/${exp.id}/start/`, 'POST', {});
}

console.log(JSON.stringify({ featureId: feat.id, metricId: metric.id, experimentId: exp.id }));
