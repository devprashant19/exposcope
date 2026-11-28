/**
 * @module @exposcope/core/test/cloud
 * What: Flagsmith Cloud support tests: config without `databaseUrl`, warehouse cross-check
 *       degrading to the REST API, and personal-token (`Token`) auth on the REST client.
 * Why: Cloud has no direct Postgres and authenticates admin calls with a personal token, so these
 *      code paths must never crash the audit or send the wrong `Authorization` scheme.
 * Flagsmith source: `api.flagsmith.com` admin API (`Authorization: Token <key>`), managed warehouse.
 */

import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseConfigYaml } from '../src/config.js';
import { diagnoseExperiment } from '../src/detect/index.js';
import { FlagsmithRestClient } from '../src/flagsmith/rest.js';
import {
  crossCheckWarehouse,
  WAREHOUSE_NOT_CONFIGURED_NOTE,
  WAREHOUSE_UNREACHABLE_NOTE,
  type WarehouseRunSummary,
} from '../src/flagsmith/warehouse.js';
import type { ExperimentContext, Thresholds } from '../src/model.js';

const base = { environmentKey: 'env-key', feature: 'free_shipping_banner', runId: 'cloud-b1' };

describe('Flagsmith Cloud: warehouse cross-check degrades to the API', () => {
  it('returns api-only without querying when databaseUrl is absent or blank', async () => {
    const query = vi.fn();
    for (const databaseUrl of [undefined, null, '', '   ']) {
      const res = await crossCheckWarehouse({ ...base, databaseUrl, query });
      expect(res).toEqual({ source: 'api-only', note: WAREHOUSE_NOT_CONFIGURED_NOTE });
    }
    expect(query).not.toHaveBeenCalled();
  });

  it('falls back to api-only when the query returns null or throws', async () => {
    const nullQuery = vi.fn().mockResolvedValue(null);
    const throwing = vi.fn().mockRejectedValue(new Error('ECONNREFUSED'));
    for (const query of [nullQuery, throwing]) {
      const res = await crossCheckWarehouse({
        ...base,
        databaseUrl: 'postgresql://x@localhost/db',
        query,
      });
      expect(res).toEqual({ source: 'api-only', note: WAREHOUSE_UNREACHABLE_NOTE });
    }
    expect(nullQuery).toHaveBeenCalledWith({
      databaseUrl: 'postgresql://x@localhost/db',
      environmentKey: 'env-key',
      feature: 'free_shipping_banner',
      runId: 'cloud-b1',
    });
  });

  it('reports postgres rows when the SQL check succeeds', async () => {
    const summary: WarehouseRunSummary = {
      rowsByVariant: { control: 3, banner: 2 },
      details: [{ identifier: 'xs-cloud-b1-1', value: 'banner', count: 1 }],
    };
    const res = await crossCheckWarehouse({
      ...base,
      databaseUrl: 'postgresql://x@localhost/db',
      query: vi.fn().mockResolvedValue(summary),
    });
    expect(res.source).toBe('postgres');
    expect(res.note).toBeUndefined();
    expect(res.rowsByVariant).toEqual({ control: 3, banner: 2 });
  });

  it('carries warehouseSource/warehouseNote into the audit cross-check', () => {
    const exp: ExperimentContext = {
      experimentId: 694,
      experimentName: 'Free shipping banner (Cloud)',
      feature: 'free_shipping_banner',
      status: 'running',
      variants: ['control', 'banner'],
      expectedWeights: { control: 50, banner: 50 },
      metrics: [],
      startedAt: null,
      rolloutUpdatedAt: null,
      route: '/',
    };
    const thresholds: Thresholds = {
      visibleRatio: 0.5,
      visibleMs: 500,
      flickerMs: 100,
      failBelowScore: 80,
      profileWeights: { 'no-scroll': 0.4, half: 0.4, full: 0.2 },
    };
    const audit = diagnoseExperiment({
      runId: 'cloud-b1',
      exp,
      sessions: [],
      thresholds,
      flagsmithSnapshot: {
        exposureCountsByVariant: null,
        warehouseSource: 'api-only',
        warehouseNote: WAREHOUSE_NOT_CONFIGURED_NOTE,
      },
    });
    expect(audit.crossCheck?.warehouseSource).toBe('api-only');
    expect(audit.crossCheck?.warehouseNote).toBe(WAREHOUSE_NOT_CONFIGURED_NOTE);
    expect(audit.crossCheck?.warehouseRowsByVariant).toBeUndefined();
  });
});

describe('Flagsmith Cloud: config and auth', () => {
  it('parses exposcope.cloud.yml with no databaseUrl and Cloud defaults', () => {
    const yamlText = fs.readFileSync(
      fileURLToPath(new URL('../../../exposcope.cloud.yml', import.meta.url)),
      'utf8',
    );
    const cfg = parseConfigYaml(yamlText, { FLAGSMITH_ENVIRONMENT_KEY: 'env-key' });
    expect(cfg.flagsmith.apiUrl).toBe('https://api.flagsmith.com/api/v1/');
    expect(cfg.flagsmith.eventsApiUrl).toBe('https://events.api.flagsmith.com/');
    expect(cfg.flagsmith.databaseUrl).toBeUndefined();
    expect(cfg.flagsmith.apiKey).toBeUndefined();
    expect(cfg.app.baseUrl).toBe('http://localhost:5175');
  });

  describe('REST client', () => {
    afterEach(() => vi.unstubAllGlobals());

    it('sends a personal token as `Authorization: Token` when no Api-Key is set', async () => {
      const fetchMock = vi.fn().mockResolvedValue(new Response('{"results":[]}', { status: 200 }));
      vi.stubGlobal('fetch', fetchMock);
      const rest = new FlagsmithRestClient({
        apiUrl: 'https://api.flagsmith.com/api/v1/',
        userToken: 'personal-token',
        environmentKey: 'env-key',
      });
      await rest.listExperiments();
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe('https://api.flagsmith.com/api/v1/environments/env-key/experiments/');
      expect((init.headers as Record<string, string>).Authorization).toBe('Token personal-token');
    });
  });
});
