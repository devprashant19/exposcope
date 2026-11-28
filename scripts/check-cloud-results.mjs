#!/usr/bin/env node
/**
 * scripts/check-cloud-results.mjs
 * What: Read-only status check of the Exposcope demo experiment on Flagsmith CLOUD: managed warehouse
 *       connection, `/exposures/` and `/results/` (per-arm n, conversions, inference, SRM).
 * Why: Cloud processes events asynchronously (first processing can take hours), so results are
 *      re-checked later instead of being faked. Optional `--refresh` asks Cloud to recompute
 *      (at most once per 5 minutes, enforced from `refresh_requested_at`).
 * Flagsmith source: `GET /api/v1/environments/{key}/warehouse-connections/`,
 *      `GET|POST .../experiments/{id}/exposures/[refresh/]`, `GET|POST .../experiments/{id}/results/[refresh/]`.
 *
 * Usage:
 *   node scripts/check-cloud-results.mjs                 # read only
 *   node scripts/check-cloud-results.mjs --refresh       # also POST refresh/ if >= 5 min since last
 *   node scripts/check-cloud-results.mjs --save          # write docs/evidence/cloud/results-<ts>.json
 * Env: infra/flagsmith.cloud.env (override with EXPOSCOPE_ENV_FILE). Feature defaults to
 *      free_shipping_banner (override with --feature <name> or --experiment <id>).
 * Auth: EXPOSCOPE_USER_TOKEN as `Authorization: Token <token>`. Secrets are never printed or saved.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const opt = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

function loadEnvFile(file) {
  if (!fs.existsSync(file)) throw new Error(`Missing env file ${file}`);
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const clean = t.startsWith('export ') ? t.slice(7).trim() : t;
    const eq = clean.indexOf('=');
    if (eq === -1) continue;
    const k = clean.slice(0, eq).trim();
    const v = clean
      .slice(eq + 1)
      .trim()
      .replace(/^['"]|['"]$/g, '');
    if (k && !process.env[k]) process.env[k] = v;
  }
}

loadEnvFile(path.resolve(repoRoot, process.env.EXPOSCOPE_ENV_FILE || 'infra/flagsmith.cloud.env'));
const envKey = process.env.FLAGSMITH_ENVIRONMENT_KEY;
const token = process.env.EXPOSCOPE_USER_TOKEN;
const restUrl = (process.env.FLAGSMITH_REST_URL || 'https://api.flagsmith.com/api/v1/').replace(
  /\/+$/,
  '',
);
if (!envKey || !token)
  throw new Error('FLAGSMITH_ENVIRONMENT_KEY and EXPOSCOPE_USER_TOKEN must be set.');

const secrets = [envKey, token];
const redact = (s) => secrets.reduce((acc, x) => acc.split(x).join('[REDACTED]'), String(s));
const callsLog = path.join(repoRoot, 'docs', 'evidence', 'cloud', 'calls.log');

async function call(method, apiPath) {
  const res = await fetch(`${restUrl}${apiPath}`, {
    method,
    headers: { Authorization: `Token ${token}`, 'Content-Type': 'application/json' },
    body: method === 'POST' ? '{}' : undefined,
  });
  const text = await res.text();
  try {
    fs.mkdirSync(path.dirname(callsLog), { recursive: true });
    fs.appendFileSync(
      callsLog,
      `${new Date().toISOString().slice(0, 19)}Z check-cloud-results ${method} ${redact(`/api/v1${apiPath}`)} -> ${res.status}\n`,
    );
  } catch {
    // log is best effort
  }
  if (res.status === 402 || res.status === 403) {
    throw new Error(
      `${method} ${redact(apiPath)} -> ${res.status} (plan limit or permission). Stopping.`,
    );
  }
  if (!res.ok)
    throw new Error(`${method} ${redact(apiPath)} -> ${res.status}: ${redact(text).slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

const env = `/environments/${envKey}`;
const feature = opt('--feature') || 'free_shipping_banner';
let experimentId = opt('--experiment') ? Number(opt('--experiment')) : undefined;
if (!experimentId) {
  const list = await call('GET', `${env}/experiments/`);
  const items = (list?.results ?? list ?? []).filter((e) => e.feature?.name === feature);
  const chosen = items.find((e) => e.status === 'running') ?? items[0];
  if (!chosen) throw new Error(`No experiment found for feature ${feature}.`);
  experimentId = chosen.id;
}

const checkedAt = new Date().toISOString();
const [warehouse, exposures, results] = [
  await call('GET', `${env}/warehouse-connections/`),
  await call('GET', `${env}/experiments/${experimentId}/exposures/`),
  await call('GET', `${env}/experiments/${experimentId}/results/`),
];

const refreshed = [];
if (flag('--refresh')) {
  for (const [kind, body] of [
    ['exposures', exposures?.exposures],
    ['results', results?.results],
  ]) {
    const last = body?.refresh_requested_at ? Date.parse(body.refresh_requested_at) : 0;
    const ageMin = (Date.now() - last) / 60000;
    if (last && ageMin < 5) {
      console.log(`Skip ${kind}/refresh/: last requested ${ageMin.toFixed(1)} min ago (< 5 min).`);
      continue;
    }
    await call('POST', `${env}/experiments/${experimentId}/${kind}/refresh/`);
    refreshed.push(kind);
  }
  if (refreshed.length)
    console.log(`Requested refresh: ${refreshed.join(', ')} (re-run in a few minutes to read it).`);
}

const sumPoints = (points) => {
  const out = {};
  for (const p of points ?? [])
    for (const [k, v] of Object.entries(p.new_identities ?? {})) out[k] = (out[k] ?? 0) + v;
  return out;
};

const wh = Array.isArray(warehouse) ? warehouse[0] : warehouse;
const metrics = results?.results?.payload?.metrics ?? [];
const summary = {
  checkedAt,
  experimentId,
  feature,
  warehouse: wh
    ? {
        type: wh.warehouse_type,
        status: wh.status,
        totalEventsReceived: wh.total_events_received,
        uniqueEventsCount: wh.unique_events_count,
        lastEventReceivedAt: wh.last_event_received_at,
      }
    : null,
  exposures: exposures?.exposures
    ? {
        asOf: exposures.exposures.as_of,
        isFinal: exposures.is_final ?? exposures.exposures.is_final ?? null,
        identitiesByVariant: sumPoints(exposures.exposures.payload?.timeseries?.points),
        excludedIdentities: exposures.exposures.payload?.excluded_identities ?? null,
      }
    : null,
  results: results?.results
    ? {
        asOf: results.results.as_of,
        srmPValue: results.results.payload?.srm_p_value ?? null,
        metrics: metrics.map((m) => ({
          metricId: m.metric_id,
          variants: m.variants,
          inference: m.inference,
        })),
      }
    : null,
  refreshRequested: refreshed,
};

const minArm = Math.min(...Object.values(summary.exposures?.identitiesByVariant ?? { none: 0 }));
console.log(JSON.stringify(summary, null, 2));
console.log(
  summary.results
    ? `Results present (as_of ${summary.results.asOf}); smallest arm has ${minArm} exposed identities.`
    : 'Results not computed yet: Cloud is still processing. Re-run later (optionally with --refresh).',
);

if (flag('--save')) {
  const out = path.join(
    repoRoot,
    'docs',
    'evidence',
    'cloud',
    `results-${checkedAt.replace(/[:.]/g, '-')}.json`,
  );
  fs.writeFileSync(
    out,
    `${redact(JSON.stringify({ summary, raw: { warehouse, exposures, results } }, null, 2))}\n`,
  );
  console.log(`Saved ${path.relative(repoRoot, out)}`);
}
