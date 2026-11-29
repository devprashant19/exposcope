/**
 * @module @exposcope/lifecycle/actions
 * What: Human-approved Flagsmith lifecycle actions: Safe Restart (`F-40`, v2 U8), Gated Start (`F-43`, v2 U4),
 *       Exposcope Seen Metric install (`F-71`, v2 U1), Experiment Annotation (`F-41`), and Pause (`F-42`).
 * Why: Contaminated v1 data stays frozen; Exposcope safely resets to control, creates a clean v2 with
 *      a pre-registered readout date, and refuses starting broken experiments.
 * Flagsmith source: `api/experimentation/views.py` (`start`, `pause`, `complete`, `metrics`),
 *                   `serializers.py` (`ExperimentDetailSerializer` includes `experiment_rollout`,
 *                   `ExpectedDirection` choices: `increase|decrease|not_increase|not_decrease`).
 */

import {
  computeReadoutDate,
  FlagsmithCli,
  FlagsmithRestClient,
  type RawExperimentRecord,
} from '@exposcope/core';
import { appendAuditLog, approve } from '@exposcope/agent';
import { execa } from 'execa';

export interface LifecycleClient {
  cli: FlagsmithCli;
  rest: FlagsmithRestClient;
  environmentKey: string;
  projectId?: number;
  apiUrl: string;
}

export interface SafeRestartOptions {
  feature: string;
  beforeScore?: number;
  afterScore: number;
  failBelowScore?: number;
  prNumber?: number;
  forceUnmerged?: boolean;
  dryRun?: boolean;
  relativeMde?: number;
  dailyExposuresEstimate?: number;
  ciMode?: boolean;
  nonInteractiveYes?: boolean;
  auditLogPath?: string;
  promptFn?: (msg: string) => Promise<string | symbol>;
}

export interface SafeRestartPlan {
  oldExperimentId: number;
  oldExperimentName: string;
  readoutDateIso: string;
  requiredPerArm: number;
  calls: { step: number; method: string; path: string; body?: unknown }[];
  executed: boolean;
  newExperimentId?: number;
}

async function isPrMerged(prNumber: number): Promise<boolean> {
  try {
    const { stdout } = await execa('gh', ['pr', 'view', String(prNumber), '--json', 'state'], {
      timeout: 8000,
    });
    const parsed = JSON.parse(stdout) as { state?: string };
    return parsed.state === 'MERGED';
  } catch {
    return false;
  }
}

export async function findExperimentForFeature(
  rest: FlagsmithRestClient,
  feature: string,
  preferredStatuses: RawExperimentRecord['status'][] = ['running', 'paused', 'created'],
): Promise<RawExperimentRecord> {
  const list = await rest.listExperiments();
  const matches = list.filter((e) => e.feature?.name === feature);
  for (const st of preferredStatuses) {
    const found = matches.find((e) => e.status === st);
    if (found) return rest.getExperiment(found.id);
  }
  const latest = matches[0];
  if (!latest) {
    throw new Error(`No Flagsmith experiment found for feature "${feature}".`);
  }
  return rest.getExperiment(latest.id);
}

/**
 * F-40 Safe Restart: complete (rollout_decision: control) -> optional key MV options -> create v2 -> start.
 * Dry-run by default; requires TWO separate `type-name` approvals when `dryRun: false`.
 */
export async function safeRestartExperiment(
  client: LifecycleClient,
  opts: SafeRestartOptions,
): Promise<SafeRestartPlan> {
  const threshold = opts.failBelowScore ?? 80;
  if (opts.afterScore < threshold) {
    throw new Error(
      `Refusing safe restart: fixed build score (${opts.afterScore}) is below threshold (${threshold}). Fix exposure issues first.`,
    );
  }
  if (opts.prNumber !== undefined && !opts.forceUnmerged) {
    const merged = await isPrMerged(opts.prNumber);
    if (!merged) {
      throw new Error(
        `Refusing safe restart: PR #${opts.prNumber} is not merged yet. Merge it first or pass --force-unmerged.`,
      );
    }
  }

  const raw = await findExperimentForFeature(client.rest, opts.feature, ['running', 'paused']);
  if (raw.status === 'completed') {
    throw new Error(`Experiment #${raw.id} (${raw.name}) is already completed.`);
  }

  const allMetrics = await client.rest.listMetrics();
  const seenMetric = allMetrics.find(
    (m) => m.definition?.event === `seen_${opts.feature}` || m.name === `Seen: ${opts.feature}`,
  );
  const snap = await client.rest.buildSnapshot(raw.id, raw, allMetrics);

  const readout = computeReadoutDate({
    baselineRate: 0.1,
    dailyExposuresTotal:
      opts.dailyExposuresEstimate ??
      Math.max(
        200,
        Object.values(snap.exposureCountsByVariant ?? {}).reduce((a, b) => a + b, 0),
      ),
    relativeMde: opts.relativeMde ?? 0.1,
    arms: Math.max(2, (raw.feature.multivariate_options?.length ?? 1) + 1),
  });

  const dateTag = new Date().toISOString().slice(0, 10);
  const v2Name = raw.name.endsWith(' v2') ? `${raw.name} (new)` : `${raw.name} v2`;
  const prTag = opts.prNumber ? `PR #${opts.prNumber}; ` : '';
  const scoreTag =
    opts.beforeScore !== undefined
      ? `v1 Exposure Integrity Score ${opts.beforeScore} -> ${opts.afterScore}`
      : `score ${opts.afterScore}`;
  const v2Hypothesis =
    `${(raw.hypothesis ?? '').trim()}\n\n[Exposcope restart ${dateTag}: ${prTag}${scoreTag}. Readout: ${readout.readoutDateIso} (pre-registered; do not stop early)]`.trim();

  const metricsSpec = (raw.metrics ?? []).map((m) => ({
    metric: m.metric,
    expected_direction: m.expected_direction || 'increase',
  }));
  if (seenMetric && !metricsSpec.some((m) => m.metric === seenMetric.id)) {
    metricsSpec.push({ metric: seenMetric.id, expected_direction: 'increase' });
  }

  const baseRollout = raw.experiment_rollout ?? {
    enabled: true,
    rollout_percentage: 100,
    feature_state_value: { type: 'string', value: raw.feature.initial_value ?? 'control' },
    multivariate_feature_state_values: (raw.feature.multivariate_options ?? []).map((mv) => ({
      multivariate_feature_option: mv.id,
      percentage_allocation: Math.round(
        50 / Math.max(1, raw.feature.multivariate_options?.length ?? 1),
      ),
    })),
  };

  // Normalize Flagsmith GET `audience.segments` -> POST `audience.segment_ids` (omit when empty)
  const rawAud = baseRollout.audience as
    | { match?: string; segment_ids?: number[]; segments?: (number | { id?: number })[] }
    | null
    | undefined;
  const segIds: number[] = rawAud?.segment_ids
    ? rawAud.segment_ids
    : Array.isArray(rawAud?.segments)
      ? rawAud.segments
          .map((s) => (typeof s === 'number' ? s : s?.id))
          .filter((id): id is number => typeof id === 'number')
      : [];

  const rollout = {
    enabled: baseRollout.enabled,
    rollout_percentage: baseRollout.rollout_percentage,
    feature_state_value: baseRollout.feature_state_value,
    multivariate_feature_state_values: baseRollout.multivariate_feature_state_values,
    ...(segIds.length > 0
      ? { audience: { match: rawAud?.match ?? 'any', segment_ids: segIds } }
      : {}),
  };

  const calls: SafeRestartPlan['calls'] = [
    {
      step: 1,
      method: 'POST',
      path: `api/v1/environments/${client.environmentKey}/experiments/${raw.id}/complete/`,
      body: { rollout_decision: 'control' },
    },
  ];

  // Step 2: key any unkeyed multivariate options once completion unlocks the flag (XS-06)
  const unkeyed = (raw.feature.multivariate_options ?? []).filter((o) => !o.key);
  if (unkeyed.length > 0 && client.projectId) {
    for (const opt of unkeyed) {
      const derivedKey = (opt.string_value ?? `variant_${opt.id}`)
        .toLowerCase()
        .replace(/[^a-z0-9_-]/g, '_');
      calls.push({
        step: 2,
        method: 'PATCH',
        path: `api/v1/projects/${client.projectId}/features/${raw.feature.id}/mv-options/${opt.id}/`,
        body: {
          feature: raw.feature.id,
          type: 'unicode',
          string_value: opt.string_value ?? derivedKey,
          key: derivedKey,
          default_percentage_allocation: opt.default_percentage_allocation ?? 0,
        },
      });
    }
  }

  const createPayload = {
    name: v2Name,
    feature: raw.feature.id,
    hypothesis: v2Hypothesis,
    metrics: metricsSpec,
    experiment_rollout: rollout,
  };

  calls.push({
    step: 3,
    method: 'POST',
    path: `api/v1/environments/${client.environmentKey}/experiments/`,
    body: createPayload,
  });
  calls.push({
    step: 4,
    method: 'POST',
    path: `api/v1/environments/${client.environmentKey}/experiments/<new_id>/start/`,
    body: {},
  });

  if (opts.dryRun !== false) {
    return {
      oldExperimentId: raw.id,
      oldExperimentName: raw.name,
      readoutDateIso: readout.readoutDateIso,
      requiredPerArm: readout.requiredPerArm,
      calls,
      executed: false,
    };
  }

  // Approval 1: Complete v1 as control (irreversible)
  const d1 = await approve({
    kind: 'flagsmith-write',
    title: `Step 1/2 (IRREVERSIBLE): Complete "${raw.name}" (#${raw.id}) as control`,
    preview: `POST ${calls[0]!.path}\n${JSON.stringify(calls[0]!.body, null, 2)}`,
    risk: 'Freezes v1 results permanently and rolls everyone back to control.',
    confirm: 'type-name',
    expectedName: raw.name,
    ciMode: opts.ciMode,
    nonInteractiveYes: opts.nonInteractiveYes,
    auditLogPath: opts.auditLogPath,
    secrets: [client.environmentKey],
    promptFn: opts.promptFn,
  });

  if (!d1.approved) {
    return {
      oldExperimentId: raw.id,
      oldExperimentName: raw.name,
      readoutDateIso: readout.readoutDateIso,
      requiredPerArm: readout.requiredPerArm,
      calls,
      executed: false,
    };
  }

  const step1Res = await client.cli.api(calls[0]!.path, 'POST', calls[0]!.body);
  appendAuditLog(
    {
      t: new Date().toISOString(),
      action: 'flagsmith-complete',
      path: calls[0]!.path,
      status: 200,
      res: step1Res,
    },
    opts.auditLogPath,
    [client.environmentKey],
  );

  // Execute optional Step 2 unkeyed option fixes
  for (const c of calls.filter((x) => x.step === 2)) {
    const r2 = await client.cli.api(c.path, 'PATCH', c.body);
    appendAuditLog(
      {
        t: new Date().toISOString(),
        action: 'flagsmith-key-variant',
        path: c.path,
        status: 200,
        res: r2,
      },
      opts.auditLogPath,
      [client.environmentKey],
    );
  }

  // Approval 2: Create & start v2
  const d2 = await approve({
    kind: 'flagsmith-write',
    title: `Step 2/2: Create & Start "${v2Name}" (readout ${readout.readoutDateIso})`,
    preview: `POST ${calls.find((c) => c.step === 3)!.path}\n${JSON.stringify(createPayload, null, 2)}\n\nPOST .../experiments/<new_id>/start/`,
    risk: 'Creates and starts v2 experiment; locks feature variations while running.',
    confirm: 'type-name',
    expectedName: raw.name,
    ciMode: opts.ciMode,
    nonInteractiveYes: opts.nonInteractiveYes,
    auditLogPath: opts.auditLogPath,
    secrets: [client.environmentKey],
    promptFn: opts.promptFn,
  });

  if (!d2.approved) {
    return {
      oldExperimentId: raw.id,
      oldExperimentName: raw.name,
      readoutDateIso: readout.readoutDateIso,
      requiredPerArm: readout.requiredPerArm,
      calls,
      executed: false,
    };
  }

  try {
    const created = await client.cli.api<{ id: number }>(
      `api/v1/environments/${client.environmentKey}/experiments/`,
      'POST',
      createPayload,
    );
    appendAuditLog(
      { t: new Date().toISOString(), action: 'flagsmith-create-v2', newId: created.id },
      opts.auditLogPath,
      [client.environmentKey],
    );

    const startPath = `api/v1/environments/${client.environmentKey}/experiments/${created.id}/start/`;
    await client.cli.api(startPath, 'POST', {});
    appendAuditLog(
      { t: new Date().toISOString(), action: 'flagsmith-start-v2', newId: created.id },
      opts.auditLogPath,
      [client.environmentKey],
    );

    return {
      oldExperimentId: raw.id,
      oldExperimentName: raw.name,
      readoutDateIso: readout.readoutDateIso,
      requiredPerArm: readout.requiredPerArm,
      calls,
      executed: true,
      newExperimentId: created.id,
    };
  } catch (err) {
    throw new Error(
      `v1 (#${raw.id}) is safely completed as control, but creating/starting v2 failed: ${(err as Error).message}. Payload:\n${JSON.stringify(createPayload, null, 2)}`,
    );
  }
}

/**
 * F-71 (v2 U1): Creates the informational `Seen: <feature>` metric and attaches it to the experiment.
 */
export async function installSeenMetric(
  client: LifecycleClient,
  opts: {
    feature: string;
    experimentId?: number;
    ciMode?: boolean;
    nonInteractiveYes?: boolean;
    auditLogPath?: string;
    promptFn?: (msg: string) => Promise<string | symbol>;
  },
): Promise<{ metricId: number; attached: boolean; skippedApproval?: boolean }> {
  const metrics = await client.rest.listMetrics();
  const eventName = `seen_${opts.feature}`;
  let metric = metrics.find(
    (m) => m.definition?.event === eventName || m.name === `Seen: ${opts.feature}`,
  );

  const exp = opts.experimentId
    ? await client.rest.getExperiment(opts.experimentId)
    : await findExperimentForFeature(client.rest, opts.feature, [
        'created',
        'running',
        'paused',
      ]).catch(() => null);

  const metricPayload = {
    name: `Seen: ${opts.feature}`,
    description:
      'Informational Exposcope metric measuring real-traffic viewport visibility (>=50% for >=500ms).',
    aggregation: 'occurrence',
    direction: 'informational',
    definition: { version: 1, event: eventName },
  };

  const previewLines = [
    metric
      ? `Reuse existing metric #${metric.id} (${metric.name})`
      : `POST api/v1/environments/${client.environmentKey}/experiment-metrics/\n${JSON.stringify(metricPayload, null, 2)}`,
    exp
      ? `POST api/v1/environments/${client.environmentKey}/experiments/${exp.id}/metrics/ {"metric": <id>, "expected_direction": "increase"}`
      : '(No active experiment found to attach; metric will be ready for start/restart)',
  ].join('\n\n');

  const decision = await approve({
    kind: 'flagsmith-write',
    title: `Install Exposcope Seen metric for "${opts.feature}"`,
    preview: previewLines,
    risk: 'Creates an informational metric and attaches it to the experiment.',
    confirm: 'type-yes',
    ciMode: opts.ciMode,
    nonInteractiveYes: opts.nonInteractiveYes,
    auditLogPath: opts.auditLogPath,
    secrets: [client.environmentKey],
    promptFn: opts.promptFn,
  });

  if (!decision.approved) {
    return { metricId: metric?.id ?? -1, attached: false, skippedApproval: true };
  }

  if (!metric) {
    metric = await client.cli.api(
      `api/v1/environments/${client.environmentKey}/experiment-metrics/`,
      'POST',
      metricPayload,
    );
    appendAuditLog(
      { t: new Date().toISOString(), action: 'flagsmith-create-seen-metric', metricId: metric!.id },
      opts.auditLogPath,
      [client.environmentKey],
    );
  }

  let attached = false;
  if (exp && !(exp.metrics ?? []).some((m) => m.metric === metric!.id)) {
    try {
      await client.cli.api(
        `api/v1/environments/${client.environmentKey}/experiments/${exp.id}/metrics/`,
        'POST',
        { metric: metric!.id, expected_direction: 'increase' },
      );
      attached = true;
      appendAuditLog(
        {
          t: new Date().toISOString(),
          action: 'flagsmith-attach-seen-metric',
          experimentId: exp.id,
          metricId: metric!.id,
        },
        opts.auditLogPath,
        [client.environmentKey],
      );
    } catch {
      attached = false;
    }
  } else if (exp) {
    attached = true;
  }

  return { metricId: metric!.id, attached };
}

/**
 * F-43 (v2 U4) Gated Start: Audits a preview build BEFORE calling `POST .../start/`.
 * Refuses to start if score < `failBelowScore`.
 */
export async function gatedStartExperiment(
  client: LifecycleClient,
  opts: {
    feature: string;
    failBelowScore?: number;
    auditPreviewFn: () => Promise<{ score: number; summary: string }>;
    installSeenIfMissing?: boolean;
    ciMode?: boolean;
    nonInteractiveYes?: boolean;
    auditLogPath?: string;
    promptFn?: (msg: string) => Promise<string | symbol>;
  },
): Promise<{
  started: boolean;
  experimentId: number;
  score: number;
  readoutDateIso?: string;
  reason: string;
}> {
  const exp = await findExperimentForFeature(client.rest, opts.feature, ['created']);
  if (exp.status !== 'created') {
    throw new Error(
      `Experiment #${exp.id} ("${exp.name}") is "${exp.status}", expected "created" for gated start.`,
    );
  }

  if (opts.installSeenIfMissing !== false) {
    const hasSeen = (exp.metrics ?? []).some((m) => m.metric_name.startsWith('Seen:'));
    if (!hasSeen) {
      await installSeenMetric(client, {
        feature: opts.feature,
        experimentId: exp.id,
        ciMode: opts.ciMode,
        nonInteractiveYes: opts.nonInteractiveYes,
        auditLogPath: opts.auditLogPath,
        promptFn: opts.promptFn,
      });
    }
  }

  const audit = await opts.auditPreviewFn();
  const threshold = opts.failBelowScore ?? 80;
  if (audit.score < threshold) {
    return {
      started: false,
      experimentId: exp.id,
      score: audit.score,
      reason: `Blocked start: score ${audit.score}/100 < threshold ${threshold}. Run \`exposcope fix\` first.\n${audit.summary}`,
    };
  }

  const startPath = `api/v1/environments/${client.environmentKey}/experiments/${exp.id}/start/`;
  const decision = await approve({
    kind: 'flagsmith-write',
    title: `Start experiment "${exp.name}" (#${exp.id}) after preview passed (${audit.score}/100)`,
    preview: `POST ${startPath}\n{}`,
    risk: 'Transitions experiment created -> running and locks feature variations.',
    confirm: 'type-name',
    expectedName: exp.name,
    ciMode: opts.ciMode,
    nonInteractiveYes: opts.nonInteractiveYes,
    auditLogPath: opts.auditLogPath,
    secrets: [client.environmentKey],
    promptFn: opts.promptFn,
  });

  if (!decision.approved) {
    return {
      started: false,
      experimentId: exp.id,
      score: audit.score,
      reason: `Start declined by human approval gate (${decision.reason}).`,
    };
  }

  await client.cli.api(startPath, 'POST', {});
  appendAuditLog(
    {
      t: new Date().toISOString(),
      action: 'flagsmith-start',
      experimentId: exp.id,
      score: audit.score,
    },
    opts.auditLogPath,
    [client.environmentKey],
  );
  const readout = computeReadoutDate({ baselineRate: 0.1, dailyExposuresTotal: 400 });

  return {
    started: true,
    experimentId: exp.id,
    score: audit.score,
    readoutDateIso: readout.readoutDateIso,
    reason: `Started experiment #${exp.id} after passing gated preview audit (${audit.score}/100).`,
  };
}

/**
 * F-41 Annotate experiment hypothesis with audit score and PR number.
 */
export async function annotateExperiment(
  client: LifecycleClient,
  opts: {
    feature: string;
    note: string;
    ciMode?: boolean;
    nonInteractiveYes?: boolean;
    auditLogPath?: string;
    promptFn?: (msg: string) => Promise<string | symbol>;
  },
): Promise<{ updated: boolean; experimentId: number; undoCommand: string }> {
  const env = await client.rest.getEnvironment();
  if (env.name.toLowerCase() !== 'development') {
    throw new Error(
      `Experiment annotation is restricted to the Development environment (got "${env.name}"). Refusing to annotate non-Development experiment.`,
    );
  }

  const exp = await findExperimentForFeature(client.rest, opts.feature);
  const previousHypothesis = exp.hypothesis ?? '';
  const nextHypothesis = `${previousHypothesis.trim()}\n\n${opts.note}`.trim();
  const pathUrl = `api/v1/environments/${client.environmentKey}/experiments/${exp.id}/`;
  const payload = { hypothesis: nextHypothesis };
  const undoCommand = `flagsmith api ${pathUrl} -X PATCH -d '${JSON.stringify({ hypothesis: previousHypothesis })}'`;

  const decision = await approve({
    kind: 'flagsmith-write',
    title: `Annotate experiment "${exp.name}" (#${exp.id})`,
    preview: `PATCH ${pathUrl}\n${JSON.stringify({ hypothesis: nextHypothesis }, null, 2)}\nUndo: ${undoCommand}`,
    risk: 'Updates experiment hypothesis text in Flagsmith.',
    confirm: 'type-yes',
    ciMode: opts.ciMode,
    nonInteractiveYes: opts.nonInteractiveYes,
    auditLogPath: opts.auditLogPath,
    secrets: [client.environmentKey],
    promptFn: opts.promptFn,
  });

  if (!decision.approved) return { updated: false, experimentId: exp.id, undoCommand };
  await client.cli.api(pathUrl, 'PATCH', payload);
  appendAuditLog(
    { t: new Date().toISOString(), action: 'flagsmith-annotate', experimentId: exp.id },
    opts.auditLogPath,
    [client.environmentKey],
  );
  return { updated: true, experimentId: exp.id, undoCommand };
}

/**
 * F-42 Pause running experiment when score is critical (< 40).
 */
export async function pauseExperiment(
  client: LifecycleClient,
  opts: {
    feature: string;
    reason?: string;
    ciMode?: boolean;
    nonInteractiveYes?: boolean;
    auditLogPath?: string;
    promptFn?: (msg: string) => Promise<string | symbol>;
  },
): Promise<{ paused: boolean; experimentId: number }> {
  const exp = await findExperimentForFeature(client.rest, opts.feature, ['running']);
  const pathUrl = `api/v1/environments/${client.environmentKey}/experiments/${exp.id}/pause/`;
  const decision = await approve({
    kind: 'flagsmith-write',
    title: `Pause running experiment "${exp.name}" (#${exp.id})`,
    preview: `POST ${pathUrl}\n{}`,
    risk: `Stops new enrolment while preserving existing data. Reason: ${opts.reason ?? 'Exposure Integrity Score below 40'}`,
    confirm: 'type-name',
    expectedName: exp.name,
    ciMode: opts.ciMode,
    nonInteractiveYes: opts.nonInteractiveYes,
    auditLogPath: opts.auditLogPath,
    secrets: [client.environmentKey],
    promptFn: opts.promptFn,
  });

  if (!decision.approved) return { paused: false, experimentId: exp.id };
  await client.cli.api(pathUrl, 'POST', {});
  appendAuditLog(
    { t: new Date().toISOString(), action: 'flagsmith-pause', experimentId: exp.id },
    opts.auditLogPath,
    [client.environmentKey],
  );
  return { paused: true, experimentId: exp.id };
}
