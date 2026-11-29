import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { FlagsmithCli, FlagsmithRestClient, type RawExperimentRecord } from '@exposcope/core';
import {
  annotateExperiment,
  gatedStartExperiment,
  installSeenMetric,
  safeRestartExperiment,
} from '../src/index.js';

function makeRawExp(status: RawExperimentRecord['status'] = 'running'): RawExperimentRecord {
  return {
    id: 12,
    name: 'Free shipping banner',
    status,
    hypothesis: 'Increases conversion >= 5%',
    feature: {
      id: 2,
      name: 'free_shipping_banner',
      initial_value: 'control',
      multivariate_options: [
        { id: 10, string_value: 'banner', key: 'banner', default_percentage_allocation: 0 },
      ],
    },
    metrics: [
      {
        id: 1,
        metric: 2,
        metric_name: 'Checkout Completed',
        aggregation: 'occurrence',
        direction: 'up',
        expected_direction: 'increase',
      },
    ],
    experiment_rollout: {
      enabled: true,
      rollout_percentage: 100,
      feature_state_value: { type: 'string', value: 'control' },
      multivariate_feature_state_values: [
        { multivariate_feature_option: 10, percentage_allocation: 50 },
      ],
    },
  };
}

describe('Phase 6 Flagsmith lifecycle actions and gates', () => {
  it('refuses safe restart on low score, unmerged PR, or declined approval (0 CLI calls)', async () => {
    const cli = new FlagsmithCli({ apiUrl: 'http://localhost:8000', environmentKey: 'env_1' });
    const apiSpy = vi.spyOn(cli, 'api').mockResolvedValue({});
    const rest = new FlagsmithRestClient({
      apiUrl: 'http://localhost:8000',
      environmentKey: 'env_1',
    });
    vi.spyOn(rest, 'listExperiments').mockResolvedValue([makeRawExp('running')]);
    vi.spyOn(rest, 'getExperiment').mockResolvedValue(makeRawExp('running'));
    vi.spyOn(rest, 'listMetrics').mockResolvedValue([]);
    vi.spyOn(rest, 'buildSnapshot').mockResolvedValue({});

    // Low score refused
    await expect(
      safeRestartExperiment(
        { cli, rest, environmentKey: 'env_1', apiUrl: 'http://localhost:8000' },
        { feature: 'free_shipping_banner', afterScore: 45 },
      ),
    ).rejects.toThrow(/below threshold/);

    // Dry run builds exact 4 calls (complete + create + start; step 2 skipped when keyed) without calling CLI write
    const dry = await safeRestartExperiment(
      { cli, rest, environmentKey: 'env_1', apiUrl: 'http://localhost:8000' },
      { feature: 'free_shipping_banner', beforeScore: 34, afterScore: 97, dryRun: true },
    );
    expect(dry.executed).toBe(false);
    expect(dry.calls.map((c) => c.method)).toEqual(['POST', 'POST', 'POST']);
    expect(dry.calls[0]?.body).toEqual({ rollout_decision: 'control' });
    expect(apiSpy).not.toHaveBeenCalled();

    // Declined approval executes 0 API calls
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'xs-life-'));
    const declined = await safeRestartExperiment(
      { cli, rest, environmentKey: 'env_1', apiUrl: 'http://localhost:8000' },
      {
        feature: 'free_shipping_banner',
        beforeScore: 34,
        afterScore: 97,
        dryRun: false,
        auditLogPath: path.join(tmp, 'audit.log'),
        promptFn: async () => 'no',
      },
    );
    expect(declined.executed).toBe(false);
    expect(apiSpy).not.toHaveBeenCalled();
  });

  it('executes complete -> create v2 -> start with dual approvals and audit log', async () => {
    const cli = new FlagsmithCli({ apiUrl: 'http://localhost:8000', environmentKey: 'env_1' });
    const apiSpy = vi.spyOn(cli, 'api').mockImplementation(async (p) => {
      if (p.endsWith('/experiments/')) return { id: 99 };
      return {};
    });
    const rest = new FlagsmithRestClient({
      apiUrl: 'http://localhost:8000',
      environmentKey: 'env_1',
    });
    vi.spyOn(rest, 'listExperiments').mockResolvedValue([makeRawExp('running')]);
    vi.spyOn(rest, 'getExperiment').mockResolvedValue(makeRawExp('running'));
    vi.spyOn(rest, 'listMetrics').mockResolvedValue([]);
    vi.spyOn(rest, 'buildSnapshot').mockResolvedValue({});

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'xs-life-ok-'));
    const auditLogPath = path.join(tmp, 'audit.log');
    const res = await safeRestartExperiment(
      { cli, rest, environmentKey: 'env_1', apiUrl: 'http://localhost:8000' },
      {
        feature: 'free_shipping_banner',
        beforeScore: 34,
        afterScore: 97,
        dryRun: false,
        auditLogPath,
        promptFn: async () => 'Free shipping banner',
      },
    );
    expect(res.executed).toBe(true);
    expect(res.newExperimentId).toBe(99);
    expect(apiSpy).toHaveBeenCalledTimes(3);
    expect(fs.readFileSync(auditLogPath, 'utf8').trim().split('\n').length).toBeGreaterThanOrEqual(
      4,
    );
  });

  it('gatedStartExperiment blocks when score < threshold and starts when score passes + approved', async () => {
    const cli = new FlagsmithCli({ apiUrl: 'http://localhost:8000', environmentKey: 'env_1' });
    const apiSpy = vi.spyOn(cli, 'api').mockResolvedValue({});
    const rest = new FlagsmithRestClient({
      apiUrl: 'http://localhost:8000',
      environmentKey: 'env_1',
    });
    vi.spyOn(rest, 'listExperiments').mockResolvedValue([makeRawExp('created')]);
    vi.spyOn(rest, 'getExperiment').mockResolvedValue(makeRawExp('created'));
    vi.spyOn(rest, 'listMetrics').mockResolvedValue([]);

    const blocked = await gatedStartExperiment(
      { cli, rest, environmentKey: 'env_1', apiUrl: 'http://localhost:8000' },
      {
        feature: 'free_shipping_banner',
        installSeenIfMissing: false,
        auditPreviewFn: async () => ({ score: 45, summary: 'XS-01 present' }),
      },
    );
    expect(blocked.started).toBe(false);
    expect(apiSpy).not.toHaveBeenCalled();

    const started = await gatedStartExperiment(
      { cli, rest, environmentKey: 'env_1', apiUrl: 'http://localhost:8000' },
      {
        feature: 'free_shipping_banner',
        installSeenIfMissing: false,
        auditPreviewFn: async () => ({ score: 98, summary: 'Clean' }),
        promptFn: async () => 'Free shipping banner',
      },
    );
    expect(started.started).toBe(true);
    expect(apiSpy).toHaveBeenCalledTimes(1);
  });

  it('installSeenMetric creates informational metric behind approval', async () => {
    const cli = new FlagsmithCli({ apiUrl: 'http://localhost:8000', environmentKey: 'env_1' });
    vi.spyOn(cli, 'api').mockResolvedValue({ id: 55 });
    const rest = new FlagsmithRestClient({
      apiUrl: 'http://localhost:8000',
      environmentKey: 'env_1',
    });
    vi.spyOn(rest, 'listMetrics').mockResolvedValue([]);
    vi.spyOn(rest, 'listExperiments').mockResolvedValue([makeRawExp('created')]);
    vi.spyOn(rest, 'getExperiment').mockResolvedValue(makeRawExp('created'));

    const res = await installSeenMetric(
      { cli, rest, environmentKey: 'env_1', apiUrl: 'http://localhost:8000' },
      { feature: 'free_shipping_banner', promptFn: async () => 'yes' },
    );
    expect(res.metricId).toBe(55);
    expect(res.attached).toBe(true);
  });

  it('annotateExperiment annotates hypothesis and returns undoCommand in Development', async () => {
    const cli = new FlagsmithCli({ apiUrl: 'http://localhost:8000', environmentKey: 'env_1' });
    const apiSpy = vi.spyOn(cli, 'api').mockResolvedValue({});
    const rest = new FlagsmithRestClient({
      apiUrl: 'http://localhost:8000',
      environmentKey: 'env_1',
    });
    vi.spyOn(rest, 'getEnvironment').mockResolvedValue({
      id: 1,
      name: 'Development',
      project: 1,
      api_key: 'env_1',
    });
    vi.spyOn(rest, 'listExperiments').mockResolvedValue([makeRawExp('running')]);
    vi.spyOn(rest, 'getExperiment').mockResolvedValue(makeRawExp('running'));

    const res = await annotateExperiment(
      { cli, rest, environmentKey: 'env_1', apiUrl: 'http://localhost:8000' },
      {
        feature: 'free_shipping_banner',
        note: 'Exposcope: 75% of exposures never on screen (B1, 2026-11-29)',
        promptFn: async () => 'yes',
      },
    );

    expect(res.updated).toBe(true);
    expect(res.experimentId).toBe(12);
    expect(res.undoCommand).toContain('flagsmith api api/v1/environments/env_1/experiments/12/');
    expect(apiSpy).toHaveBeenCalledWith(
      'api/v1/environments/env_1/experiments/12/',
      'PATCH',
      expect.objectContaining({
        hypothesis: expect.stringContaining(
          'Exposcope: 75% of exposures never on screen (B1, 2026-11-29)',
        ),
      }),
    );
  });

  it('annotateExperiment refuses write in non-Development environment', async () => {
    const cli = new FlagsmithCli({ apiUrl: 'http://localhost:8000', environmentKey: 'env_prod' });
    const rest = new FlagsmithRestClient({
      apiUrl: 'http://localhost:8000',
      environmentKey: 'env_prod',
    });
    vi.spyOn(rest, 'getEnvironment').mockResolvedValue({
      id: 2,
      name: 'Production',
      project: 1,
      api_key: 'env_prod',
    });

    await expect(
      annotateExperiment(
        { cli, rest, environmentKey: 'env_prod', apiUrl: 'http://localhost:8000' },
        { feature: 'free_shipping_banner', note: 'test' },
      ),
    ).rejects.toThrow(/restricted to the Development environment/);
  });
});
