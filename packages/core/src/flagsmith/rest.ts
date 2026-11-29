/**
 * @module @exposcope/core/flagsmith/rest
 * What: Direct Flagsmith REST API client (`fetch` fallback & discovery/snapshot loader).
 * Why: Supports environments without the CLI binary and fetches experiment details, metrics, exposures, and results.
 * Flagsmith source: `api/experimentation/views.py` and `serializers.py`.
 */

import type { FlagsmithMetricsSnapshot } from '../detect/index.js';
import type { ExperimentContext } from '../model.js';

export interface FlagsmithRestOptions {
  apiUrl: string;
  apiKey?: string;
  userToken?: string;
  environmentKey: string;
}

export interface RawExperimentRecord {
  id: number;
  name: string;
  status: 'created' | 'running' | 'paused' | 'completed';
  hypothesis?: string;
  started_at?: string | null;
  ended_at?: string | null;
  updated_at?: string | null;
  feature: {
    id: number;
    name: string;
    initial_value?: string | null;
    multivariate_options?: {
      id: number;
      string_value?: string | null;
      integer_value?: number | null;
      boolean_value?: boolean | null;
      key?: string | null;
      default_percentage_allocation?: number;
    }[];
  };
  metrics?: {
    id: number;
    metric: number;
    metric_name: string;
    aggregation: 'occurrence' | 'mean' | 'count' | 'sum';
    direction: string;
    expected_direction: string;
  }[];
  experiment_rollout?: {
    enabled: boolean;
    rollout_percentage: number;
    feature_state_value: { type: string; value: unknown };
    multivariate_feature_state_values: {
      multivariate_feature_option: number;
      percentage_allocation: number;
    }[];
    audience?: { match: string; segment_ids: number[] } | null;
  } | null;
}

export interface RawMetricRecord {
  id: number;
  name: string;
  aggregation: 'occurrence' | 'mean' | 'count' | 'sum';
  direction: string;
  definition: { version: number; event: string };
}

export interface RawEnvironmentRecord {
  id: number;
  name: string;
  project: number;
  api_key?: string;
}

export interface RawFeatureHealthProvider {
  name: string;
  project: number;
  webhook_url: string;
  created_by?: string | null;
}

export interface FeatureHealthWebhookPayload {
  feature: string;
  environment?: string;
  status: 'healthy' | 'unhealthy';
  reason?: {
    text_blocks: { title?: string; text: string }[];
    url_blocks: { title?: string; url: string }[];
  };
}

export class FlagsmithRestClient {
  private readonly baseUrl: string;
  private readonly apiKey?: string;
  private readonly userToken?: string;
  private readonly environmentKey: string;

  constructor(opts: FlagsmithRestOptions) {
    const clean = opts.apiUrl.replace(/\/+$/, '');
    this.baseUrl = clean.endsWith('/api/v1') ? clean : `${clean}/api/v1`;
    this.apiKey = opts.apiKey;
    this.userToken = opts.userToken;
    this.environmentKey = opts.environmentKey;
  }

  private authHeader(): Record<string, string> {
    if (this.apiKey) return { Authorization: `Api-Key ${this.apiKey}` };
    if (this.userToken) return { Authorization: `Token ${this.userToken}` };
    return {};
  }

  async request<T>(
    apiPath: string,
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' = 'GET',
    body?: unknown,
  ): Promise<T> {
    const pathClean = apiPath.replace(/^\/?api\/v1/i, '').replace(/^\/+/, '');
    const url = `${this.baseUrl}/${pathClean}`;
    let res: Response | null = null;
    let lastErr: unknown = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        res = await fetch(url, {
          method,
          headers: {
            'Content-Type': 'application/json',
            Connection: 'close',
            ...this.authHeader(),
          },
          body: body !== undefined ? JSON.stringify(body) : undefined,
        });
        break;
      } catch (err) {
        lastErr = err;
        await new Promise((r) => setTimeout(r, 150 * (attempt + 1)));
      }
    }
    if (!res) {
      throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
    }
    const text = await res.text();
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = text;
    }
    if (!res.ok) {
      throw new Error(
        `Flagsmith API ${method} ${pathClean} -> ${res.status}: ${JSON.stringify(parsed)}`,
      );
    }
    return parsed as T;
  }

  async listExperiments(status?: string): Promise<RawExperimentRecord[]> {
    const query = status ? `?status=${encodeURIComponent(status)}` : '';
    const data = await this.request<{ results?: RawExperimentRecord[] } | RawExperimentRecord[]>(
      `environments/${this.environmentKey}/experiments/${query}`,
    );
    return Array.isArray(data) ? data : (data.results ?? []);
  }

  async getExperiment(id: number): Promise<RawExperimentRecord> {
    return this.request<RawExperimentRecord>(
      `environments/${this.environmentKey}/experiments/${id}/`,
    );
  }

  async listMetrics(): Promise<RawMetricRecord[]> {
    const data = await this.request<{ results?: RawMetricRecord[] } | RawMetricRecord[]>(
      `environments/${this.environmentKey}/experiment-metrics/`,
    );
    return Array.isArray(data) ? data : (data.results ?? []);
  }

  async getEnvironment(environmentKey = this.environmentKey): Promise<RawEnvironmentRecord> {
    return this.request<RawEnvironmentRecord>(`environments/${environmentKey}/`);
  }

  async listFeatureHealthProviders(projectId: number): Promise<RawFeatureHealthProvider[]> {
    const data = await this.request<
      { results?: RawFeatureHealthProvider[] } | RawFeatureHealthProvider[]
    >(`projects/${projectId}/feature-health/providers/`);
    return Array.isArray(data) ? data : (data.results ?? []);
  }

  async createFeatureHealthProvider(
    projectId: number,
    name: 'Webhook' | 'Grafana' = 'Webhook',
  ): Promise<RawFeatureHealthProvider> {
    return this.request<RawFeatureHealthProvider>(
      `projects/${projectId}/feature-health/providers/`,
      'POST',
      {
        name,
      },
    );
  }

  async postFeatureHealthWebhook(
    webhookUrl: string,
    payload: FeatureHealthWebhookPayload,
  ): Promise<void> {
    const baseOrigin = new URL(this.baseUrl).origin;
    const targetUrl = webhookUrl.startsWith('/')
      ? `${baseOrigin}${webhookUrl}`
      : `${baseOrigin}${new URL(webhookUrl).pathname}${new URL(webhookUrl).search}`;
    let res: Response | null = null;
    let lastErr: unknown = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        res = await fetch(targetUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Connection: 'close',
          },
          body: JSON.stringify(payload),
        });
        break;
      } catch (err) {
        lastErr = err;
        await new Promise((r) => setTimeout(r, 150 * (attempt + 1)));
      }
    }
    if (!res) {
      throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Flagsmith Feature Health webhook POST -> ${res.status}: ${text}`);
    }
  }

  async getExposures(
    experimentId: number,
  ): Promise<{ exposures: { as_of?: string; payload?: unknown } | null }> {
    return this.request(
      `environments/${this.environmentKey}/experiments/${experimentId}/exposures/`,
    );
  }

  async getResults(
    experimentId: number,
  ): Promise<{ results: { as_of?: string; payload?: unknown } | null }> {
    return this.request(`environments/${this.environmentKey}/experiments/${experimentId}/results/`);
  }

  async refreshExposures(experimentId: number): Promise<void> {
    try {
      await this.request(
        `environments/${this.environmentKey}/experiments/${experimentId}/exposures/refresh/`,
        'POST',
        {},
      );
    } catch {
      // Respect 5-minute refresh throttle or pre-start restrictions silently
    }
  }

  async refreshResults(experimentId: number): Promise<void> {
    try {
      await this.request(
        `environments/${this.environmentKey}/experiments/${experimentId}/results/refresh/`,
        'POST',
        {},
      );
    } catch {
      // Respect throttling or pre-start restrictions silently
    }
  }

  async evaluateIdentitySdk(identity: string): Promise<
    Record<
      string,
      {
        enabled: boolean;
        value: unknown;
        variant?: string | null;
        experiment?: { id: number; name?: string; inExperiment: boolean } | null;
      }
    >
  > {
    const url = `${this.baseUrl}/identities/?identifier=${encodeURIComponent(identity)}`;
    const res = await fetch(url, {
      headers: { 'X-Environment-Key': this.environmentKey },
    });
    if (!res.ok) {
      throw new Error(`SDK identities fetch failed (${res.status})`);
    }
    const json = (await res.json()) as {
      flags?: {
        feature: { name: string };
        enabled: boolean;
        feature_state_value: unknown;
        variant?: string | null;
        metadata?: { experiment?: { id: number; name?: string; in_experiment?: boolean } };
      }[];
    };
    const out: Record<
      string,
      {
        enabled: boolean;
        value: unknown;
        variant?: string | null;
        experiment?: { id: number; name?: string; inExperiment: boolean } | null;
      }
    > = {};
    for (const f of json.flags ?? []) {
      const key = f.feature.name.toLowerCase().replace(/ /g, '_');
      out[key] = {
        enabled: f.enabled,
        value: f.feature_state_value,
        variant: f.variant ?? null,
        experiment: f.metadata?.experiment
          ? {
              id: f.metadata.experiment.id,
              name: f.metadata.experiment.name,
              inExperiment: Boolean(f.metadata.experiment.in_experiment),
            }
          : null,
      };
    }
    return out;
  }

  async buildSnapshot(
    expId: number,
    rawExp?: RawExperimentRecord,
    allMetrics?: RawMetricRecord[],
  ): Promise<FlagsmithMetricsSnapshot> {
    const [expResp, resResp] = await Promise.all([
      this.getExposures(expId).catch(() => ({ exposures: null })),
      this.getResults(expId).catch(() => ({ results: null })),
    ]);

    const expPayload = (expResp.exposures?.payload ?? null) as {
      timeseries?: { points?: { new_identities?: Record<string, number> }[] };
    } | null;

    let exposureCountsByVariant: Record<string, number> | null = null;
    if (expPayload?.timeseries?.points) {
      exposureCountsByVariant = {};
      for (const pt of expPayload.timeseries.points) {
        for (const [k, count] of Object.entries(pt.new_identities ?? {})) {
          const normKey = k || '<unkeyed>';
          exposureCountsByVariant[normKey] = (exposureCountsByVariant[normKey] ?? 0) + count;
        }
      }
    }

    const resPayload = (resResp.results?.payload ?? null) as {
      srm_p_value?: number | null;
      metrics?: {
        metric_id?: number;
        metric_name?: string;
        event_name?: string;
        variants?: Record<string, { n?: number; sum?: number; sum_squares?: number }>;
        inference?: Record<
          string,
          { lift?: number; ci_low?: number; ci_high?: number; chance_to_win?: number }
        >;
      }[];
    } | null;

    const metricLookup = new Map((allMetrics ?? []).map((m) => [m.id, m]));
    const expMetricLookup = new Map((rawExp?.metrics ?? []).map((em) => [em.metric, em]));

    let measuredLift: number | undefined;
    let ciLow: number | undefined;
    let ciHigh: number | undefined;
    let chanceToWin: number | undefined;
    let metricName: string | undefined;
    let seenRatesByVariant: Record<string, number> | undefined;
    let seenMetricName: string | undefined;
    let seenEventName: string | undefined;

    for (const m of resPayload?.metrics ?? []) {
      const meta = m.metric_id !== undefined ? metricLookup.get(m.metric_id) : undefined;
      const expMeta = m.metric_id !== undefined ? expMetricLookup.get(m.metric_id) : undefined;
      const resolvedEvent = m.event_name ?? meta?.definition?.event ?? '';
      const resolvedName =
        m.metric_name ?? meta?.name ?? expMeta?.metric_name ?? `Metric ${m.metric_id ?? ''}`;
      const isSeen = resolvedEvent.startsWith('seen_') || resolvedName.startsWith('Seen:');

      if (isSeen && m.variants) {
        seenMetricName = resolvedName;
        seenEventName = resolvedEvent;
        seenRatesByVariant = {};
        for (const [variantKey, stats] of Object.entries(m.variants)) {
          if (
            stats &&
            typeof stats.n === 'number' &&
            stats.n > 0 &&
            typeof stats.sum === 'number'
          ) {
            seenRatesByVariant[variantKey] = Math.round((stats.sum / stats.n) * 1000) / 1000;
          }
        }
      } else if (measuredLift === undefined && m.inference) {
        const entry = Object.entries(m.inference).find(
          ([k, inf]) => k !== 'control' && typeof inf?.lift === 'number',
        );
        if (entry) {
          const [, inf] = entry;
          measuredLift = inf.lift;
          ciLow = inf.ci_low;
          ciHigh = inf.ci_high;
          chanceToWin = inf.chance_to_win;
          metricName = resolvedName;
        }
      }
    }

    return {
      exposureCountsByVariant,
      asOf: expResp.exposures?.as_of ?? null,
      flagsmithSrmPValue: resPayload?.srm_p_value ?? null,
      measuredLift,
      ciLow,
      ciHigh,
      chanceToWin,
      metricName,
      seenRatesByVariant,
      seenMetricName,
      seenEventName,
    };
  }
}

export function toExperimentContext(
  raw: RawExperimentRecord,
  allMetrics: RawMetricRecord[],
  contractOverride?: {
    route?: string;
    selector?: string;
    visualDiff?: boolean;
    expectedSplit?: Record<string, number>;
  },
): ExperimentContext {
  const metricById = new Map(allMetrics.map((m) => [m.id, m]));
  const mvOptions = raw.feature.multivariate_options ?? [];
  const mvIdToKey = new Map<number, string>();
  const variantKeys: string[] = ['control'];
  for (const o of mvOptions) {
    const key = o.key || (o.string_value ?? String(o.id));
    mvIdToKey.set(o.id, key);
    if (!variantKeys.includes(key)) variantKeys.push(key);
  }

  const expectedWeights: Record<string, number> = { ...(contractOverride?.expectedSplit ?? {}) };
  if (Object.keys(expectedWeights).length === 0 && raw.experiment_rollout) {
    let treatmentSum = 0;
    for (const mvVal of raw.experiment_rollout.multivariate_feature_state_values ?? []) {
      const k = mvIdToKey.get(mvVal.multivariate_feature_option);
      if (k) {
        expectedWeights[k] = mvVal.percentage_allocation;
        treatmentSum += mvVal.percentage_allocation;
      }
    }
    expectedWeights.control = Math.max(0, 100 - treatmentSum);
  }

  return {
    experimentId: raw.id,
    experimentName: raw.name,
    feature: raw.feature.name,
    status: raw.status,
    variants: variantKeys,
    expectedWeights,
    metrics: (raw.metrics ?? []).map((em) => {
      const full = metricById.get(em.metric);
      return {
        id: em.metric,
        name: em.metric_name,
        eventName: full?.definition?.event ?? em.metric_name,
        aggregation: em.aggregation,
        direction: em.direction,
      };
    }),
    startedAt: raw.started_at ?? null,
    rolloutUpdatedAt: raw.updated_at ?? null,
    route: contractOverride?.route ?? '/',
    selector: contractOverride?.selector,
    visualDiff: contractOverride?.visualDiff,
  };
}
