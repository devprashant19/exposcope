/**
 * @module exposcope/pipeline
 * What: End-to-end orchestration for `plan`, `crawl`, `diagnose`, and `run`, plus auto-starting
 *       local dev servers, linking warehouse checks, attaching AST code locations, and saving reports.
 * Why: Keeps CLI commands thin and reusable across `exposcope run`, `exposcope start`, `exposcope fix`, and MCP.
 * Flagsmith source: Integrates Flagsmith CLI v2 (`evaluate`), REST API (`/results/`, `/exposures/`), and Postgres events table.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execa, type ResultPromise } from 'execa';
import {
  buildAdHocUrlConfig,
  crawlSessions,
  crossCheckWarehouse,
  detectVariantSelectorMarkerless,
  diagnoseRun,
  eventsApiUrlFor,
  FlagsmithCli,
  FlagsmithRestClient,
  loadConfig,
  normalizeAdminApiUrl,
  normalizeThresholds,
  planIdentities,
  redactKnownSecrets,
  toExperimentContext,
  toProfileList,
  type AuditRunOutput,
  type ExperimentContext,
  type ExposcopeConfig,
  type FlagsmithMetricsSnapshot,
  type PlannedIdentity,
  type ProfileName,
  type Session,
} from '@exposcope/core';
import {
  buildMarkdownSummary,
  buildSarif,
  generateHtmlReport,
  serializeAuditJson,
  writeOutputFile,
} from '@exposcope/report';
import { explainFindingsWithLlm, locateFlagsmithSites } from '@exposcope/agent';
import { collectSecretsFromEnv, loadLocalEnvFiles } from './env.js';
import { loadRecordedServerEvents } from './record-server.js';
import { startWatchServer, type WatchServerHandle } from './watch.js';

export interface RunPipelineOptions {
  cwd?: string;
  configPath?: string;
  runId?: string;
  feature?: string;
  all?: boolean;
  url?: string;
  apiUrl?: string;
  route?: string;
  selector?: string;
  profiles?: ProfileName[];
  browser?: 'chromium' | 'firefox' | 'webkit';
  identitiesPerVariant?: number;
  xray?: boolean;
  watch?: boolean;
  watchPort?: number;
  ciMode?: boolean;
  noLlm?: boolean;
  noStart?: boolean;
  queryExtra?: string;
  serverEventsPath?: string;
  sarifPath?: string;
  markdownPath?: string;
  jsonPath?: string;
  notifyWebhookUrl?: string;
}

export interface RunPipelineResult {
  runId: string;
  runDir: string;
  reportDir: string;
  reportIndexPath: string;
  auditPath: string;
  audit: AuditRunOutput;
  sessions: Session[];
  experiments: ExperimentContext[];
  secrets: string[];
  cliCallsCount: number;
}

export function makeRunId(): string {
  const iso = new Date()
    .toISOString()
    .replace(/[-:T.Z]/g, '')
    .slice(0, 14);
  const rand = Math.random().toString(36).slice(2, 6);
  return `${iso}-${rand}`;
}

export function resolveConfigAndClients(opts: {
  cwd?: string;
  configPath?: string;
  cliLogPath?: string;
  url?: string;
  feature?: string;
  apiUrl?: string;
  route?: string;
  selector?: string;
}): {
  cwd: string;
  cfg: ExposcopeConfig;
  cli: FlagsmithCli;
  rest: FlagsmithRestClient;
  secrets: string[];
} {
  const cwd = path.resolve(opts.cwd ?? process.cwd());
  loadLocalEnvFiles(cwd);
  const cfgPath = opts.configPath
    ? path.resolve(cwd, opts.configPath)
    : path.join(cwd, 'exposcope.yml');
  const hasExplicitConfig = Boolean(opts.configPath && opts.configPath !== 'exposcope.yml');
  let cfg: ExposcopeConfig;
  if (fs.existsSync(cfgPath) || hasExplicitConfig || !opts.url) {
    cfg = loadConfig(cfgPath);
    if (opts.url) {
      cfg = {
        ...cfg,
        app: {
          ...cfg.app,
          baseUrl: opts.url,
          readyUrl: opts.url,
          start: undefined,
        },
      };
    }
    if (opts.apiUrl) {
      const normalized = normalizeAdminApiUrl(opts.apiUrl);
      cfg = {
        ...cfg,
        flagsmith: {
          ...cfg.flagsmith,
          apiUrl: normalized,
          eventsApiUrl: eventsApiUrlFor(normalized),
        },
      };
    }
  } else {
    cfg = buildAdHocUrlConfig({
      url: opts.url,
      feature: opts.feature,
      route: opts.route,
      selector: opts.selector,
      apiUrl: opts.apiUrl,
    });
  }
  const apiKey = cfg.flagsmith.apiKey || process.env.FLAGSMITH_API_KEY;
  const userToken = process.env.EXPOSCOPE_USER_TOKEN;
  const secrets = collectSecretsFromEnv([cfg.flagsmith.environment, apiKey]);

  const cli = new FlagsmithCli({
    apiUrl: cfg.flagsmith.apiUrl,
    apiKey,
    environmentKey: cfg.flagsmith.environment,
    logFile: opts.cliLogPath,
  });

  const rest = new FlagsmithRestClient({
    apiUrl: cfg.flagsmith.apiUrl,
    apiKey,
    userToken,
    environmentKey: cfg.flagsmith.environment,
  });

  return { cwd, cfg, cli, rest, secrets };
}

export async function loadTargetExperiments(params: {
  cfg: ExposcopeConfig;
  rest: FlagsmithRestClient;
  feature?: string;
  all?: boolean;
}): Promise<ExperimentContext[]> {
  const [rawList, allMetrics] = await Promise.all([
    params.rest.listExperiments(),
    params.rest.listMetrics().catch(() => []),
  ]);

  const targetContracts = params.feature
    ? params.cfg.experiments.filter((e) => e.feature === params.feature)
    : params.all || params.cfg.experiments.length > 0
      ? params.cfg.experiments
      : [];

  const contexts: ExperimentContext[] = [];
  for (const contract of targetContracts) {
    const matches = rawList.filter((e) => e.feature?.name === contract.feature);
    const chosen =
      matches.find((e) => e.status === 'running') ??
      matches.find((e) => e.status === 'paused') ??
      matches.find((e) => e.status === 'created') ??
      matches[0];
    if (!chosen) {
      throw new Error(
        `No Flagsmith experiment found for feature "${contract.feature}". Run your Flagsmith setup script or create one first.`,
      );
    }
    const detail = await params.rest.getExperiment(chosen.id);
    contexts.push(
      toExperimentContext(detail, allMetrics, {
        route: contract.route,
        selector: contract.selector,
        visualDiff: contract.visualDiff,
        expectedSplit: contract.expectedSplit,
      }),
    );
  }

  if (contexts.length === 0 && rawList.length > 0) {
    for (const item of rawList.filter((e) => e.status === 'running')) {
      const detail = await params.rest.getExperiment(item.id);
      contexts.push(toExperimentContext(detail, allMetrics));
    }
  }

  return contexts;
}

async function isHttpReady(url: string): Promise<boolean> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    return res.status < 500;
  } catch {
    return false;
  }
}

export async function ensureAppServerRunning(
  cfg: ExposcopeConfig,
  cwd: string,
  noStart = false,
): Promise<{ stop: () => Promise<void> }> {
  const readyUrl = cfg.app.readyUrl || cfg.app.baseUrl;
  if (await isHttpReady(readyUrl)) {
    return { stop: async () => undefined };
  }
  if (noStart || !cfg.app.start) {
    throw new Error(
      `Target app at "${readyUrl}" is not reachable. Start it manually or set \`app.start\` in exposcope.yml.`,
    );
  }

  const envWithKey: Record<string, string> = {
    ...Object.fromEntries(
      Object.entries(process.env).filter((kv): kv is [string, string] => kv[1] !== undefined),
    ),
    VITE_FLAGSMITH_ENVIRONMENT_KEY:
      process.env.VITE_FLAGSMITH_ENVIRONMENT_KEY ?? cfg.flagsmith.environment,
    VITE_FLAGSMITH_API_URL: process.env.VITE_FLAGSMITH_API_URL ?? cfg.flagsmith.apiUrl,
    VITE_FLAGSMITH_EVENTS_URL:
      process.env.VITE_FLAGSMITH_EVENTS_URL ??
      cfg.flagsmith.eventsApiUrl ??
      'http://localhost:8000/api/',
  };

  const child: ResultPromise = execa(cfg.app.start, {
    cwd,
    shell: true,
    env: envWithKey,
    stdout: 'ignore',
    stderr: 'ignore',
    reject: false,
  });

  const deadline = Date.now() + 25000;
  while (Date.now() < deadline) {
    if (await isHttpReady(readyUrl)) {
      return {
        stop: async () => {
          try {
            if (process.platform === 'win32' && child.pid) {
              await execa('taskkill', ['/PID', String(child.pid), '/T', '/F'], { reject: false });
            } else {
              child.kill('SIGTERM');
            }
          } catch {
            // ignore
          }
        },
      };
    }
    await new Promise((r) => setTimeout(r, 400));
  }

  try {
    child.kill('SIGTERM');
  } catch {
    // ignore
  }
  throw new Error(`Timed out waiting for app server command "${cfg.app.start}" at ${readyUrl}`);
}

export async function attachLocationsToAudit(
  audit: AuditRunOutput,
  rootDir: string,
): Promise<AuditRunOutput> {
  const hints = await locateFlagsmithSites(rootDir).catch(() => []);
  if (hints.length === 0) return audit;

  return {
    ...audit,
    experiments: audit.experiments.map((exp) => ({
      ...exp,
      findings: exp.findings.map((f) => {
        if (f.locations && f.locations.length > 0) return f;
        const matching = hints
          .filter((h) => h.feature === f.feature || h.feature === '*' || f.code === 'XS-07')
          .slice(0, 3);
        return matching.length > 0 ? { ...f, locations: matching } : f;
      }),
    })),
  };
}

export async function runAuditPipeline(opts: RunPipelineOptions = {}): Promise<RunPipelineResult> {
  const runId = opts.runId ?? makeRunId();
  const baseCwd = path.resolve(opts.cwd ?? process.cwd());
  const runDir = path.join(baseCwd, '.exposcope', 'runs', runId);
  fs.mkdirSync(runDir, { recursive: true });
  const cliCallsLogPath = path.join(runDir, 'cli-calls.log');

  const { cwd, cfg, cli, rest, secrets } = resolveConfigAndClients({
    cwd: baseCwd,
    configPath: opts.configPath,
    cliLogPath: cliCallsLogPath,
    url: opts.url,
    feature: opts.feature,
    apiUrl: opts.apiUrl,
    route: opts.route,
    selector: opts.selector,
  });

  const experiments = await loadTargetExperiments({
    cfg,
    rest,
    feature: opts.feature,
    all: opts.all ?? true,
  });

  const planned = await planIdentities({
    cli,
    rest,
    options: {
      runId,
      experiments,
      identitiesPerVariant: opts.identitiesPerVariant ?? cfg.plan.identitiesPerVariant,
      maxAttemptsMultiplier: cfg.plan.maxAttemptsMultiplier,
      concurrency: cfg.plan.concurrency,
      cacheDir: runDir,
    },
  });
  fs.writeFileSync(path.join(runDir, 'plan.json'), JSON.stringify(planned, null, 2), 'utf8');

  const profiles = toProfileList(cfg, opts.profiles);
  const appServer = await ensureAppServerRunning(cfg, cwd, Boolean(opts.noStart || opts.url));

  let watchServer: WatchServerHandle | null = null;
  if (opts.watch) {
    watchServer = await startWatchServer(opts.watchPort ?? 4790);
    console.log(`Live audit stream ready at ${watchServer.url}`);
    // Tells live viewers (built-in page and the console's /live) what this run will crawl.
    watchServer.emitEvent({
      type: 'start',
      data: {
        runId,
        features: experiments.map((e) => e.feature),
        profiles,
        plannedSessions: planned.length * profiles.length,
      },
    });
  }

  let sessions: Session[] = [];
  try {
    const markerlessSelectors: Record<string, string> = {};
    for (const exp of experiments) {
      // An explicit `selector:` in exposcope.yml is how apps without `data-flag` markers are tracked
      if (exp.selector) {
        markerlessSelectors[exp.feature] = exp.selector;
        continue;
      }
      const ctrlId = planned.find((p) => p.feature === exp.feature && p.expected === 'control')?.id;
      const treatId = planned.find(
        (p) => p.feature === exp.feature && p.expected !== 'control',
      )?.id;
      if (ctrlId && treatId) {
        const found = await detectVariantSelectorMarkerless({
          cfg,
          route: exp.route,
          controlId: ctrlId,
          treatmentId: treatId,
          queryExtra: opts.queryExtra,
        }).catch(() => null);
        if (found) markerlessSelectors[exp.feature] = found;
      }
    }

    sessions = await crawlSessions({
      runId,
      cfg,
      experiments,
      planned,
      profiles,
      browser: opts.browser,
      outputDir: runDir,
      xray: opts.xray,
      queryExtra: opts.queryExtra,
      markerlessSelectors,
      onProgress: watchServer
        ? (s, completed, total) => watchServer?.emitSession(s, completed, total)
        : undefined,
    });
  } finally {
    await appServer.stop();
  }

  // Merge optional SSR server events collected via `exposcope record-server`
  const serverEventsFile = opts.serverEventsPath
    ? path.resolve(cwd, opts.serverEventsPath)
    : path.join(cwd, '.exposcope', 'server-events.ndjson');
  const serverEvents = loadRecordedServerEvents(serverEventsFile);
  if (serverEvents.length > 0) {
    for (const s of sessions) {
      const matching = serverEvents.filter((ev) => ev.identifier === s.identity.id);
      if (matching.length > 0) {
        s.events.push(...matching);
      }
    }
  }

  fs.writeFileSync(
    path.join(runDir, 'sessions.ndjson'),
    sessions.map((s) => redactKnownSecrets(JSON.stringify(s), secrets)).join('\n') + '\n',
    'utf8',
  );

  // Build Flagsmith snapshots + optional PostgreSQL warehouse verification
  const snapshotsByFeature: Record<string, FlagsmithMetricsSnapshot> = {};
  for (const exp of experiments) {
    const snap = await rest
      .buildSnapshot(exp.experimentId)
      .catch(() => ({}) as FlagsmithMetricsSnapshot);
    // Optional SQL cross-check; Flagsmith Cloud has no direct Postgres, so this degrades to the API.
    const wh = await crossCheckWarehouse({
      databaseUrl: cfg.flagsmith.databaseUrl,
      environmentKey: cfg.flagsmith.environment,
      feature: exp.feature,
      runId,
    });
    snap.warehouseSource = wh.source;
    snap.warehouseNote = wh.note;
    if (wh.rowsByVariant) {
      snap.warehouseRowsByVariant = wh.rowsByVariant;
      snap.warehouseDetails = wh.details;
    }
    snapshotsByFeature[exp.feature] = snap;
  }

  const thresholds = normalizeThresholds(cfg);
  let audit = diagnoseRun({
    runId,
    flagsmithApiUrl: cfg.flagsmith.apiUrl,
    appBaseUrl: cfg.app.baseUrl,
    experiments,
    sessions,
    thresholds,
    snapshotsByFeature,
    cliCallsCount: cli.callsCount,
  });

  audit = await attachLocationsToAudit(audit, cwd);

  const customSummaryByFeature: Record<string, string> = {};
  if (!opts.noLlm && !opts.ciMode) {
    for (const expAudit of audit.experiments) {
      const summary = await explainFindingsWithLlm(expAudit, { noLlm: opts.noLlm }).catch(
        () => null,
      );
      if (summary) customSummaryByFeature[expAudit.feature] = summary;
    }
  }

  const auditPath = path.join(runDir, 'audit.json');
  writeOutputFile(auditPath, serializeAuditJson(audit, secrets), secrets);
  fs.writeFileSync(
    path.join(cwd, '.exposcope', 'latest-audit.json'),
    serializeAuditJson(audit, secrets),
    'utf8',
  );

  const reportDir = path.join(runDir, 'report');
  const reportIndexPath = generateHtmlReport({
    run: audit,
    sessions,
    runDir,
    outDir: reportDir,
    secrets,
    cliCallsLogPath,
    customSummaryByFeature,
  });

  if (opts.sarifPath) {
    writeOutputFile(
      path.resolve(cwd, opts.sarifPath),
      JSON.stringify(buildSarif(audit), null, 2),
      secrets,
    );
  }
  if (opts.markdownPath) {
    writeOutputFile(path.resolve(cwd, opts.markdownPath), buildMarkdownSummary(audit), secrets);
  }
  if (opts.jsonPath) {
    writeOutputFile(path.resolve(cwd, opts.jsonPath), serializeAuditJson(audit, secrets), secrets);
  }

  if (opts.notifyWebhookUrl) {
    const payload = {
      text: redactKnownSecrets(buildMarkdownSummary(audit), secrets),
      runId,
      overallScore: audit.overallScore,
    };
    await fetch(opts.notifyWebhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }).catch(() => undefined);
  }

  if (watchServer) {
    watchServer.emitAudit(audit, reportIndexPath);
    await new Promise((r) => setTimeout(r, 350));
    await watchServer.close();
  }

  return {
    runId,
    runDir,
    reportDir,
    reportIndexPath,
    auditPath,
    audit,
    sessions,
    experiments,
    secrets,
    cliCallsCount: cli.callsCount,
  };
}

export async function runDiagnoseFromRunDir(opts: {
  cwd?: string;
  configPath?: string;
  runId: string;
  sarifPath?: string;
  markdownPath?: string;
  jsonPath?: string;
  noLlm?: boolean;
}): Promise<RunPipelineResult> {
  const baseCwd = path.resolve(opts.cwd ?? process.cwd());
  const runDir = path.join(baseCwd, '.exposcope', 'runs', opts.runId);
  const sessionsPath = path.join(runDir, 'sessions.ndjson');
  if (!fs.existsSync(sessionsPath)) {
    throw new Error(`No sessions found for run "${opts.runId}" at ${sessionsPath}`);
  }

  const { cfg, cli, rest, secrets } = resolveConfigAndClients({
    cwd: baseCwd,
    configPath: opts.configPath,
    cliLogPath: path.join(runDir, 'cli-calls.log'),
  });

  const sessions: Session[] = fs
    .readFileSync(sessionsPath, 'utf8')
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0)
    .map((l) => JSON.parse(l) as Session);

  const experiments = await loadTargetExperiments({ cfg, rest, all: true });
  const snapshotsByFeature: Record<string, FlagsmithMetricsSnapshot> = {};
  for (const exp of experiments) {
    snapshotsByFeature[exp.feature] = await rest.buildSnapshot(exp.experimentId).catch(() => ({}));
  }

  let audit = diagnoseRun({
    runId: opts.runId,
    flagsmithApiUrl: cfg.flagsmith.apiUrl,
    appBaseUrl: cfg.app.baseUrl,
    experiments,
    sessions,
    thresholds: normalizeThresholds(cfg),
    snapshotsByFeature,
    cliCallsCount: cli.callsCount,
  });
  audit = await attachLocationsToAudit(audit, baseCwd);

  const auditPath = path.join(runDir, 'audit.json');
  writeOutputFile(auditPath, serializeAuditJson(audit, secrets), secrets);

  const reportDir = path.join(runDir, 'report');
  const reportIndexPath = generateHtmlReport({
    run: audit,
    sessions,
    runDir,
    outDir: reportDir,
    secrets,
  });

  if (opts.sarifPath) {
    writeOutputFile(
      path.resolve(baseCwd, opts.sarifPath),
      JSON.stringify(buildSarif(audit), null, 2),
      secrets,
    );
  }
  if (opts.markdownPath) {
    writeOutputFile(path.resolve(baseCwd, opts.markdownPath), buildMarkdownSummary(audit), secrets);
  }
  if (opts.jsonPath) {
    writeOutputFile(
      path.resolve(baseCwd, opts.jsonPath),
      serializeAuditJson(audit, secrets),
      secrets,
    );
  }

  return {
    runId: opts.runId,
    runDir,
    reportDir,
    reportIndexPath,
    auditPath,
    audit,
    sessions,
    experiments,
    secrets,
    cliCallsCount: cli.callsCount,
  };
}

export async function runPlanOnly(opts: {
  cwd?: string;
  configPath?: string;
  runId?: string;
  feature?: string;
  identitiesPerVariant?: number;
}): Promise<{
  runId: string;
  planPath: string;
  planned: PlannedIdentity[];
  experiments: ExperimentContext[];
}> {
  const runId = opts.runId ?? makeRunId();
  const baseCwd = path.resolve(opts.cwd ?? process.cwd());
  const runDir = path.join(baseCwd, '.exposcope', 'runs', runId);
  fs.mkdirSync(runDir, { recursive: true });

  const { cfg, cli, rest } = resolveConfigAndClients({
    cwd: baseCwd,
    configPath: opts.configPath,
    cliLogPath: path.join(runDir, 'cli-calls.log'),
  });

  const experiments = await loadTargetExperiments({
    cfg,
    rest,
    feature: opts.feature,
    all: !opts.feature,
  });
  const planned = await planIdentities({
    cli,
    rest,
    options: {
      runId,
      experiments,
      identitiesPerVariant: opts.identitiesPerVariant ?? cfg.plan.identitiesPerVariant,
      maxAttemptsMultiplier: cfg.plan.maxAttemptsMultiplier,
      concurrency: cfg.plan.concurrency,
      cacheDir: runDir,
    },
  });
  const planPath = path.join(runDir, 'plan.json');
  fs.writeFileSync(planPath, JSON.stringify(planned, null, 2), 'utf8');
  return { runId, planPath, planned, experiments };
}
