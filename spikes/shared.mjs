import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

/**
 * Loads key=value pairs from infra/flagsmith.env if missing from process.env.
 */
export function loadFlagsmithEnv() {
  const envPath = path.join(repoRoot, 'infra', 'flagsmith.env');
  if (!fs.existsSync(envPath)) {
    throw new Error(`Missing ${envPath}. Run infra/bootstrap.sh first.`);
  }
  const raw = fs.readFileSync(envPath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const clean = trimmed.startsWith('export ') ? trimmed.slice(7) : trimmed;
    const eq = clean.indexOf('=');
    if (eq === -1) continue;
    const key = clean.slice(0, eq).trim();
    const val = clean
      .slice(eq + 1)
      .trim()
      .replace(/^['"]|['"]$/g, '');
    if (!process.env[key]) process.env[key] = val;
  }
  const apiBase = (process.env.FLAGSMITH_API_URL || 'http://localhost:8000').replace(/\/+$/, '');
  const restUrl =
    process.env.FLAGSMITH_REST_URL ||
    (apiBase.endsWith('/api/v1') ? `${apiBase}/` : `${apiBase}/api/v1/`);
  return {
    cliApiUrl: apiBase.replace(/\/api\/v1$/, ''),
    apiUrl: restUrl,
    envKey: process.env.FLAGSMITH_ENVIRONMENT_KEY,
    apiKey: process.env.FLAGSMITH_API_KEY_localhost_8000 || process.env.FLAGSMITH_API_KEY,
    userToken: process.env.EXPOSCOPE_USER_TOKEN,
    projectId: process.env.FLAGSMITH_PROJECT_ID,
  };
}

/**
 * Resolves the browser bundle of @flagsmith/flagsmith from node_modules.
 */
function resolveFlagsmithBundle() {
  const candidates = [
    path.join(repoRoot, 'packages', 'core', 'node_modules', '@flagsmith', 'flagsmith', 'index.mjs'),
    path.join(repoRoot, 'node_modules', '@flagsmith', 'flagsmith', 'index.mjs'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  throw new Error('Could not find @flagsmith/flagsmith index.mjs bundle in node_modules');
}

/**
 * Starts a minimal local HTTP server serving /sdk.mjs and a customizable HTML test harness.
 */
export async function startHarnessServer(getHtml) {
  const sdkPath = resolveFlagsmithBundle();
  const sdkSource = fs.readFileSync(sdkPath, 'utf8');
  const server = http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    if (url.pathname === '/sdk.mjs') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      res.end(sdkSource);
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(getHtml(url));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  return {
    url: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/**
 * Ensures spike_flag and a running 100%-rollout experiment exist in the Development environment.
 */
export async function ensureSpikeExperiment(cfg) {
  const base = cfg.apiUrl.replace(/\/+$/, '');
  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Token ${cfg.userToken}`,
  };

  async function api(method, apiPath, body) {
    const res = await fetch(`${base}${apiPath}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = text;
    }
    if (!res.ok) {
      throw new Error(`${method} ${apiPath} -> ${res.status}: ${JSON.stringify(json)}`);
    }
    return json;
  }

  const featuresRes = await api('GET', `/projects/${cfg.projectId}/features/?search=spike_flag`);
  const features = featuresRes.results || featuresRes;
  let feature = features.find((f) => f.name === 'spike_flag');
  if (!feature) {
    feature = await api('POST', `/projects/${cfg.projectId}/features/`, {
      name: 'spike_flag',
      type: 'MULTIVARIATE',
      initial_value: 'control',
      default_enabled: true,
    });
  }

  // Ensure feature has a keyed MV option via mv-options/ (nested POST drops `key` in Flagsmith 2.295.2)
  const detail = await api('GET', `/projects/${cfg.projectId}/features/${feature.id}/`);
  let optionOn = (detail.multivariate_options || []).find((o) => o.string_value === 'on');
  if (!optionOn) {
    optionOn = await api('POST', `/projects/${cfg.projectId}/features/${feature.id}/mv-options/`, {
      feature: feature.id,
      type: 'unicode',
      string_value: 'on',
      key: 'on',
      default_percentage_allocation: 0,
    });
  } else if (!optionOn.key) {
    optionOn = await api(
      'PATCH',
      `/projects/${cfg.projectId}/features/${feature.id}/mv-options/${optionOn.id}/`,
      {
        feature: feature.id,
        type: 'unicode',
        string_value: 'on',
        key: 'on',
        default_percentage_allocation: 0,
      },
    );
  }

  // Enable feature in the environment
  const envStates = await api(
    'GET',
    `/environments/${cfg.envKey}/featurestates/?feature=${feature.id}`,
  );
  const stateList = envStates.results || envStates;
  const envState = stateList[0];
  if (envState && !envState.enabled) {
    await api('PUT', `/environments/${cfg.envKey}/featurestates/${envState.id}/`, {
      ...envState,
      enabled: true,
      feature_state_value: 'control',
    });
  }

  // Check existing experiments
  const expsRes = await api('GET', `/environments/${cfg.envKey}/experiments/`);
  const exps = expsRes.results || expsRes;
  let exp = exps.find((e) => e.feature?.name === 'spike_flag' || e.feature === feature.id);
  if (!exp) {
    // Ensure a metric exists
    const metricsRes = await api('GET', `/environments/${cfg.envKey}/experiment-metrics/`);
    const metrics = metricsRes.results || metricsRes;
    let metric = metrics.find((m) => m.name === 'Spike Checkout');
    if (!metric) {
      metric = await api('POST', `/environments/${cfg.envKey}/experiment-metrics/`, {
        name: 'Spike Checkout',
        aggregation: 'occurrence',
        direction: 'up',
        definition: { version: 1, event: 'spike_converted' },
      });
    }
    exp = await api('POST', `/environments/${cfg.envKey}/experiments/`, {
      name: 'Spike Flag Experiment',
      feature: feature.id,
      hypothesis: 'Phase 0 verification spike',
      metrics: [{ metric: metric.id, expected_direction: 'increase' }],
      experiment_rollout: {
        enabled: true,
        rollout_percentage: 100,
        feature_state_value: { type: 'string', value: 'control' },
        multivariate_feature_state_values: [
          { multivariate_feature_option: optionOn.id, percentage_allocation: 50 },
        ],
      },
    });
  }

  if (exp.status === 'created') {
    exp = await api('POST', `/environments/${cfg.envKey}/experiments/${exp.id}/start/`, {});
  }

  return { feature, optionOn, experiment: exp };
}
