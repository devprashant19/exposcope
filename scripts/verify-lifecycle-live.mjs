/**
 * @module scripts/verify-lifecycle-live
 * What: Verifies live Safe Restart (F-40), Gated Start (F-43/U4), and Seen Metric attachment
 *       on a dedicated sandbox `spike_flag` experiment inside self-hosted Flagsmith 2.295.2.
 * Why: Exercises the real Flagsmith REST/CLI lifecycle mutations with audit logging without disturbing Brewbox E1/E2.
 * Flagsmith source: `api/experimentation/views.py` (`start`, `complete`, `create`, `metrics`) + `results/`.
 */

import path from 'node:path';
import fs from 'node:fs';
import { loadFlagsmithEnv } from '../spikes/shared.mjs';
import { loadLocalEnvFiles, collectSecretsFromEnv } from '../packages/cli/dist/env.js';
import { resolveConfigAndClients } from '../packages/cli/dist/pipeline.js';
import { redactKnownSecrets } from '../packages/core/dist/index.js';
import { gatedStartExperiment, safeRestartExperiment } from '../packages/lifecycle/dist/index.js';

async function main() {
  const rootDir = process.cwd();
  loadLocalEnvFiles(rootDir);
  const secrets = collectSecretsFromEnv();
  const fsEnv = loadFlagsmithEnv();
  const { cli, rest } = resolveConfigAndClients({
    cwd: rootDir,
    configPath: path.join(rootDir, 'exposcope.yml'),
    cliLogPath: path.join(rootDir, 'docs', 'evidence', 'phase-06', 'lifecycle-cli-calls.log'),
  });

  // 1. Inspect E1 (id=2) results payload to check Seen metric state
  const e1Results = await rest.getResults(2);
  fs.writeFileSync(
    path.join(rootDir, 'docs', 'evidence', 'phase-08', 'e1-results-snapshot.json'),
    redactKnownSecrets(JSON.stringify(e1Results, null, 2), secrets),
    'utf8',
  );

  // 2. Ensure `spike_flag` exists cleanly in Project 1 for isolated lifecycle E2E test
  const projectId = fsEnv.projectId || '1';
  const featsResp = await rest.request(`projects/${projectId}/features/`);
  const featList = Array.isArray(featsResp) ? featsResp : (featsResp.results ?? []);
  let spikeFeat = featList.find((f) => f.name === 'spike_flag');
  if (!spikeFeat) {
    spikeFeat = await rest.request(`projects/${projectId}/features/`, 'POST', {
      name: 'spike_flag',
      type: 'MULTIVARIATE',
      initial_value: 'control',
      default_enabled: true,
    });
  }
  const spikeDetail = await rest.request(`projects/${projectId}/features/${spikeFeat.id}/`);
  let mv = (spikeDetail.multivariate_options ?? [])[0];
  if (!mv) {
    mv = await rest.request(`projects/${projectId}/features/${spikeFeat.id}/mv-options/`, 'POST', {
      feature: spikeFeat.id,
      type: 'unicode',
      string_value: 'variant_b',
      key: 'variant_b',
      default_percentage_allocation: 50,
    });
  } else if (!mv.key) {
    mv = await rest.request(
      `projects/${projectId}/features/${spikeFeat.id}/mv-options/${mv.id}/`,
      'PATCH',
      {
        feature: spikeFeat.id,
        type: 'unicode',
        string_value: mv.string_value || 'variant_b',
        key: mv.string_value || 'variant_b',
        default_percentage_allocation: 50,
      },
    );
  }

  // Create a fresh `created` experiment on spike_flag
  const metrics = await rest.listMetrics();
  const primaryMetric = metrics[0];
  const createdExp = await rest.request(`environments/${fsEnv.envKey}/experiments/`, 'POST', {
    name: `Exposcope Lifecycle Verify ${Date.now()}`,
    feature: spikeFeat.id,
    hypothesis: 'Live verification of gated start + safe restart against Flagsmith 2.295.2.',
    ...(primaryMetric
      ? { metrics: [{ metric: primaryMetric.id, expected_direction: 'increase' }] }
      : {}),
    experiment_rollout: {
      enabled: true,
      rollout_percentage: 100,
      feature_state_value: { type: 'string', value: 'control' },
      multivariate_feature_state_values: [
        { multivariate_feature_option: mv.id, percentage_allocation: 50 },
      ],
    },
  });

  const lcClient = { cli, rest, environmentKey: fsEnv.envKey, apiUrl: fsEnv.apiUrl };
  const auditLogPath = path.join(rootDir, 'docs', 'evidence', 'phase-06', 'lifecycle-audit.log');

  // 3a. Gated Start refuses when preview score < 80
  const blocked = await gatedStartExperiment(lcClient, {
    feature: 'spike_flag',
    failBelowScore: 80,
    installSeenIfMissing: true,
    nonInteractiveYes: true,
    auditLogPath,
    auditPreviewFn: async () => ({ score: 45, summary: 'Simulated broken preview (XS-01)' }),
  });

  // 3b. Gated Start approves and starts when score >= 80
  const started = await gatedStartExperiment(lcClient, {
    feature: 'spike_flag',
    failBelowScore: 80,
    installSeenIfMissing: false,
    nonInteractiveYes: true,
    auditLogPath,
    auditPreviewFn: async () => ({ score: 100, summary: 'Clean preview passed' }),
  });

  // 3c. Safe Restart completes v1 as control and launches v2 with readout date
  const restarted = await safeRestartExperiment(lcClient, {
    feature: 'spike_flag',
    beforeScore: 45,
    afterScore: 100,
    forceUnmerged: true,
    dryRun: false,
    nonInteractiveYes: true,
    auditLogPath,
  });

  // Clean up: complete the synthetic v2 sandbox experiment as control so E1/E2 remain the primary showcase
  if (restarted.newExperimentId) {
    await rest
      .request(
        `environments/${fsEnv.envKey}/experiments/${restarted.newExperimentId}/complete/`,
        'POST',
        { rollout_decision: 'control' },
      )
      .catch(() => undefined);
  }

  const report = { createdExperimentId: createdExp.id, blocked, started, restarted };
  fs.writeFileSync(
    path.join(rootDir, 'docs', 'evidence', 'phase-06', 'lifecycle-live-verify.json'),
    redactKnownSecrets(JSON.stringify(report, null, 2), secrets),
    'utf8',
  );
  console.log(
    JSON.stringify({
      blockedStart: blocked.started,
      gatedStart: started.started,
      safeRestartExecuted: restarted.executed,
      newV2Id: restarted.newExperimentId,
    }),
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
