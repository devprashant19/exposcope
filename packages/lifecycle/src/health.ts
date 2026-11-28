/**
 * @module @exposcope/lifecycle/health
 * What: Reports audited experiment features to Flagsmith Feature Health (`Unhealthy` below threshold,
 *       `Healthy` otherwise) via Flagsmith's `Webhook` Feature Health provider (Development only).
 * Why: Surfaces exposure integrity findings inside Flagsmith's Feature Health tab and system tags behind an opt-in flag and human approval.
 * Flagsmith source: `features/feature_health/views.py`, `providers/webhook/types.py`, `services.py`.
 */

import type { ExperimentAudit, FeatureHealthWebhookPayload, Finding } from '@exposcope/core';
import { appendAuditLog, approve } from '@exposcope/agent';
import type { LifecycleClient } from './actions.js';

const SEVERITY_ORDER: Record<Finding['severity'], number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
  info: 4,
};

export interface ReportFeatureHealthOptions {
  experiments: ExperimentAudit[];
  threshold?: number;
  ciMode?: boolean;
  nonInteractiveYes?: boolean;
  auditLogPath?: string;
  promptFn?: (msg: string) => Promise<string | symbol>;
}

export interface FeatureHealthReportItem {
  feature: string;
  score: number;
  status: 'healthy' | 'unhealthy';
  title: string;
  text: string;
}

export interface ReportFeatureHealthResult {
  executed: boolean;
  environment: string;
  projectId: number;
  providerCreated: boolean;
  results: FeatureHealthReportItem[];
  skippedReason?: string;
}

export function selectTopFinding(findings: Finding[]): Finding | undefined {
  if (findings.length === 0) return undefined;
  const nonInfo = findings.filter((f) => f.severity !== 'info');
  const pool = nonInfo.length > 0 ? nonInfo : findings;
  return [...pool].sort(
    (a, b) => (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9),
  )[0];
}

export function buildFeatureHealthPayload(
  exp: ExperimentAudit,
  environmentName: string,
  threshold: number,
): { payload: FeatureHealthWebhookPayload; item: FeatureHealthReportItem } {
  const top = selectTopFinding(exp.findings);
  const unhealthy = exp.score < threshold;
  const status: 'healthy' | 'unhealthy' = unhealthy ? 'unhealthy' : 'healthy';
  const title = unhealthy
    ? `Exposure Integrity Score: ${exp.score}/100 (below threshold ${threshold})`
    : `Exposure Integrity Score: ${exp.score}/100 (threshold ${threshold})`;
  const topLine = top
    ? `${top.code} (${top.severity}): ${top.explanation.replace(/`/g, '')}`
    : unhealthy
      ? `Exposure Integrity Score ${exp.score}/100 is below threshold ${threshold}.`
      : `Passed exposure integrity checks (${exp.score}/100).`;
  const text = unhealthy ? topLine : top ? `Passed threshold (${topLine})` : topLine;

  return {
    payload: {
      feature: exp.feature,
      environment: environmentName,
      status,
      reason: {
        text_blocks: [{ title, text }],
        url_blocks: [],
      },
    },
    item: {
      feature: exp.feature,
      score: exp.score,
      status,
      title,
      text,
    },
  };
}

/**
 * Reports each audited feature to Flagsmith Feature Health as `unhealthy` when `score < threshold`
 * and `healthy` otherwise. Restricted to the `Development` environment and gated by `approve()`.
 */
export async function reportFeatureHealth(
  client: LifecycleClient,
  opts: ReportFeatureHealthOptions,
): Promise<ReportFeatureHealthResult> {
  const threshold = opts.threshold ?? 80;
  const env = await client.rest.getEnvironment();
  if (env.name.toLowerCase() !== 'development') {
    throw new Error(
      `Feature Health reporting is restricted to the Development environment (got "${env.name}"). Refusing to update non-Development feature health.`,
    );
  }

  const prepared = opts.experiments.map((exp) =>
    buildFeatureHealthPayload(exp, env.name, threshold),
  );
  if (prepared.length === 0) {
    return {
      executed: false,
      environment: env.name,
      projectId: env.project,
      providerCreated: false,
      results: [],
      skippedReason: 'No audited experiments to report.',
    };
  }

  const providers = await client.rest.listFeatureHealthProviders(env.project);
  let webhookProvider = providers.find((p) => p.name.toLowerCase() === 'webhook');

  const previewLines = [
    webhookProvider
      ? `Reuse Webhook Feature Health provider on project #${env.project}`
      : `POST api/v1/projects/${env.project}/feature-health/providers/ {"name": "Webhook"}`,
    ...prepared.map(
      ({ item }) =>
        `POST api/v1/feature-health/[REDACTED] ${JSON.stringify({
          feature: item.feature,
          environment: env.name,
          status: item.status,
          reason: `${item.title} — ${item.text}`,
        })}`,
    ),
  ];

  const decision = await approve({
    kind: 'flagsmith-write',
    title: `Report Feature Health to Flagsmith (${env.name}) for ${prepared.length} feature(s)`,
    preview: previewLines.join('\n'),
    risk: `Sends Feature Health status (${prepared.map((p) => `${p.item.feature}=${p.item.status}`).join(', ')}) to Development.`,
    confirm: 'type-yes',
    ciMode: opts.ciMode,
    nonInteractiveYes: opts.nonInteractiveYes,
    auditLogPath: opts.auditLogPath,
    secrets: [
      client.environmentKey,
      ...(webhookProvider?.webhook_url ? [webhookProvider.webhook_url] : []),
    ],
    promptFn: opts.promptFn,
  });

  if (!decision.approved) {
    return {
      executed: false,
      environment: env.name,
      projectId: env.project,
      providerCreated: false,
      results: [],
      skippedReason: decision.reason,
    };
  }

  let providerCreated = false;
  if (!webhookProvider) {
    webhookProvider = await client.rest.createFeatureHealthProvider(env.project, 'Webhook');
    providerCreated = true;
    appendAuditLog(
      {
        t: new Date().toISOString(),
        action: 'flagsmith-create-health-provider',
        projectId: env.project,
        provider: 'Webhook',
      },
      opts.auditLogPath,
      [client.environmentKey, webhookProvider.webhook_url],
    );
  }

  for (const { payload } of prepared) {
    await client.rest.postFeatureHealthWebhook(webhookProvider.webhook_url, payload);
  }

  appendAuditLog(
    {
      t: new Date().toISOString(),
      action: 'flagsmith-feature-health',
      environment: env.name,
      projectId: env.project,
      features: prepared.map(({ item }) => ({
        feature: item.feature,
        status: item.status,
        score: item.score,
      })),
    },
    opts.auditLogPath,
    [client.environmentKey, webhookProvider.webhook_url],
  );

  return {
    executed: true,
    environment: env.name,
    projectId: env.project,
    providerCreated,
    results: prepared.map((p) => p.item),
  };
}
