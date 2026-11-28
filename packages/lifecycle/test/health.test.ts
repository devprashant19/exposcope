/**
 * @module @exposcope/lifecycle/test/health
 * What: Verifies `reportFeatureHealth` (`run --report-health`): Development-only guard, provider create/reuse,
 *       healthy/unhealthy webhook payloads, redacted audit log, and the `approve()` gate (CI, declined).
 * Why: Feature Health is a Flagsmith write, so every refusal path must make zero provider/webhook calls.
 * Flagsmith source: `features/feature_health/views.py`, `providers/webhook/types.py`.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  FlagsmithCli,
  FlagsmithRestClient,
  type ExperimentAudit,
  type Finding,
  type RawFeatureHealthProvider,
} from '@exposcope/core';
import { reportFeatureHealth } from '../src/health.js';

const ENV_KEY = 'env_secret_key_9f3a';
const API_URL = 'http://localhost:8000';
const WEBHOOK_URL = 'http://localhost:8000/api/v1/feature-health/SECRETWEBHOOKTOKEN/';

function makeFinding(code: Finding['code'], severity: Finding['severity']): Finding {
  return {
    code,
    title: `${code} finding`,
    severity,
    feature: 'free_shipping_banner',
    affectedSessions: [],
    applicableSessions: 10,
    rate: 0.5,
    evidence: {} as Finding['evidence'],
    explanation: `${code} explanation`,
    fixHint: {} as Finding['fixHint'],
  };
}

function makeAudit(feature: string, score: number, findings: Finding[]): ExperimentAudit {
  return {
    feature,
    experimentName: feature,
    experimentId: 1,
    score,
    findings,
  } as unknown as ExperimentAudit;
}

function setup(envName: string, providers: RawFeatureHealthProvider[] = []) {
  const cli = new FlagsmithCli({ apiUrl: API_URL, environmentKey: ENV_KEY });
  const rest = new FlagsmithRestClient({ apiUrl: API_URL, environmentKey: ENV_KEY });
  vi.spyOn(rest, 'getEnvironment').mockResolvedValue({ id: 1, name: envName, project: 7 });
  const listSpy = vi.spyOn(rest, 'listFeatureHealthProviders').mockResolvedValue(providers);
  const createSpy = vi
    .spyOn(rest, 'createFeatureHealthProvider')
    .mockResolvedValue({ name: 'Webhook', project: 7, webhook_url: WEBHOOK_URL });
  const postSpy = vi.spyOn(rest, 'postFeatureHealthWebhook').mockResolvedValue(undefined);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'xs-health-'));
  const auditLogPath = path.join(tmp, 'audit.log');
  return {
    client: { cli, rest, environmentKey: ENV_KEY, apiUrl: API_URL },
    listSpy,
    createSpy,
    postSpy,
    auditLogPath,
  };
}

const experiments = [
  makeAudit('free_shipping_banner', 55, [
    makeFinding('XS-05', 'medium'),
    makeFinding('XS-01', 'high'),
  ]),
  makeAudit('checkout_cta_copy', 100, []),
];

describe('Feature Health reporting (run --report-health)', () => {
  it('refuses non-Development environments with zero provider/webhook writes', async () => {
    const { client, createSpy, postSpy, auditLogPath } = setup('Production');
    await expect(
      reportFeatureHealth(client, { experiments, auditLogPath, promptFn: async () => 'yes' }),
    ).rejects.toThrow(/Development/);
    expect(createSpy).not.toHaveBeenCalled();
    expect(postSpy).not.toHaveBeenCalled();
  });

  it('creates the Webhook provider and posts unhealthy/healthy payloads with a redacted audit log', async () => {
    const { client, listSpy, createSpy, postSpy, auditLogPath } = setup('Development', []);
    const res = await reportFeatureHealth(client, {
      experiments,
      threshold: 80,
      auditLogPath,
      promptFn: async () => 'yes',
    });

    expect(listSpy).toHaveBeenCalledWith(7);
    expect(res.executed).toBe(true);
    expect(res.providerCreated).toBe(true);
    expect(createSpy).toHaveBeenCalledWith(7, 'Webhook');
    expect(postSpy).toHaveBeenCalledTimes(2);

    const payloads = postSpy.mock.calls.map((c) => c[1]);
    const unhealthy = payloads.find((p) => p.feature === 'free_shipping_banner')!;
    expect(unhealthy.status).toBe('unhealthy');
    const unhealthyText = JSON.stringify(unhealthy.reason?.text_blocks);
    expect(unhealthyText).toContain('55/100');
    expect(unhealthyText).toContain('threshold 80');
    expect(unhealthyText).toContain('XS-01 (high)');
    expect(unhealthyText).not.toContain('XS-05');

    const healthy = payloads.find((p) => p.feature === 'checkout_cta_copy')!;
    expect(healthy.status).toBe('healthy');
    expect(JSON.stringify(healthy.reason?.text_blocks)).toContain('100/100');

    const log = fs.readFileSync(auditLogPath, 'utf8');
    expect(log).toContain('flagsmith-feature-health');
    expect(log).not.toContain(ENV_KEY);
    expect(log).not.toContain('SECRETWEBHOOKTOKEN');
    expect(log).not.toContain(WEBHOOK_URL);
  });

  it('reuses an existing Webhook provider without creating one', async () => {
    const existing: RawFeatureHealthProvider = {
      name: 'Webhook',
      project: 7,
      webhook_url: WEBHOOK_URL,
    };
    const { client, createSpy, postSpy, auditLogPath } = setup('Development', [existing]);
    const res = await reportFeatureHealth(client, {
      experiments,
      auditLogPath,
      promptFn: async () => 'yes',
    });

    expect(res.executed).toBe(true);
    expect(res.providerCreated).toBe(false);
    expect(createSpy).not.toHaveBeenCalled();
    expect(postSpy).toHaveBeenCalledTimes(2);
    expect(postSpy.mock.calls.every((c) => c[0] === WEBHOOK_URL)).toBe(true);
  });

  it('refuses in ciMode even with nonInteractiveYes, and skips when the prompt answer is no', async () => {
    const ci = setup('Development', []);
    const ciPrompt = vi.fn(async () => 'yes');
    const ciRes = await reportFeatureHealth(ci.client, {
      experiments,
      ciMode: true,
      nonInteractiveYes: true,
      auditLogPath: ci.auditLogPath,
      promptFn: ciPrompt,
    });
    expect(ciRes.executed).toBe(false);
    expect(ciPrompt).not.toHaveBeenCalled();
    expect(ci.createSpy).not.toHaveBeenCalled();
    expect(ci.postSpy).not.toHaveBeenCalled();

    const declined = setup('Development', []);
    const noRes = await reportFeatureHealth(declined.client, {
      experiments,
      auditLogPath: declined.auditLogPath,
      promptFn: async () => 'no',
    });
    expect(noRes.executed).toBe(false);
    expect(declined.createSpy).not.toHaveBeenCalled();
    expect(declined.postSpy).not.toHaveBeenCalled();
  });
});
