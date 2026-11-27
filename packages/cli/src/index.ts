#!/usr/bin/env node
/**
 * @module exposcope
 * What: Unified `exposcope` CLI binary (`init`, `plan`, `crawl`, `diagnose`, `run`, `xray`, `fix`,
 *       `restart`, `start`, `annotate`, `pause`, `metrics install`, `drift`, `trend`, `ui`,
 *       `record-server`, `mcp`).
 * Why: Provides one clear, safe operator CLI enforcing human approval on all Flagsmith/git writes.
 * Flagsmith source: Integrates Flagsmith CLI v2, REST API, JS SDK events, and warehouse tables.
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import chalk from 'chalk';
import { Command } from 'commander';
import * as clack from '@clack/prompts';
import {
  crawlSessions,
  normalizeThresholds,
  redactKnownSecrets,
  toProfileList,
  type AuditRunOutput,
  type ProfileName,
} from '@exposcope/core';
import { formatRunTerminal, buildMarkdownSummary } from '@exposcope/report';
import { runFixWorkflow } from '@exposcope/agent';
import {
  annotateExperiment,
  gatedStartExperiment,
  installSeenMetric,
  pauseExperiment,
  safeRestartExperiment,
} from '@exposcope/lifecycle';
import { startMcpStdioServer } from '@exposcope/mcp';
import { checkLocalEvalDrift } from './drift.js';
import { loadLocalEnvFiles } from './env.js';
import {
  ensureAppServerRunning,
  makeRunId,
  resolveConfigAndClients,
  runAuditPipeline,
  runDiagnoseFromRunDir,
  runPlanOnly,
} from './pipeline.js';
import { startRecordServer } from './record-server.js';
import { buildTrendPoints, formatTrendTerminal, renderTrendSvg } from './trend.js';
import { startUiServer } from './ui.js';

export const EXPOSCOPE_CLI_VERSION = '0.1.0';

function parseProfilesArg(raw?: string): ProfileName[] | undefined {
  if (!raw) return undefined;
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean) as ProfileName[];
}

function summarizeSessionCounts(
  run: AuditRunOutput,
  sessions: { identity: { feature: string; id: string }; profile: string }[],
): Record<string, { identities: number; profiles: number }> {
  const out: Record<string, { identities: number; profiles: number }> = {};
  for (const exp of run.experiments) {
    const expSessions = sessions.filter((s) => s.identity.feature === exp.feature);
    const ids = new Set(expSessions.map((s) => s.identity.id));
    const profs = new Set(expSessions.map((s) => s.profile));
    out[exp.feature] = { identities: ids.size, profiles: profs.size };
  }
  return out;
}

/**
 * Where the SDK posts $flag_exposure batches for a given admin API URL: Flagsmith Cloud uses its own events host,
 * self-hosted Flagsmith takes them on the same host under /api/ (the SDKs append v1/events).
 */
export function eventsApiUrlFor(apiUrl: string): string {
  let u: URL;
  try {
    u = new URL(apiUrl);
  } catch {
    return 'http://localhost:8000/api/';
  }
  if (/(^|\.)api\.flagsmith\.com$/.test(u.hostname)) return 'https://events.api.flagsmith.com/';
  return `${u.origin}/api/`;
}

function buildInitYaml(opts: {
  apiUrl: string;
  appUrl: string;
  feature: string;
  route: string;
  selector: string;
}): string {
  return `flagsmith:
  apiUrl: ${opts.apiUrl}
  environment: \${FLAGSMITH_ENVIRONMENT_KEY}
  apiKey: \${FLAGSMITH_API_KEY}
  eventsApiUrl: ${eventsApiUrlFor(opts.apiUrl)}

app:
  baseUrl: ${opts.appUrl}
  readyUrl: ${opts.appUrl}
  identity:
    adapter: query
    param: fs_identity

experiments:
  - feature: ${opts.feature}
    route: ${opts.route}
    selector: '${opts.selector}'
    visualDiff: false

plan:
  identitiesPerVariant: 10
  maxAttemptsMultiplier: 20
  concurrency: 8

profiles:
  - no-scroll
  - half
  - full
  - bounce-3s
  - mobile
  - repeat-visit

thresholds:
  visibleRatio: 0.5
  visibleMs: 500
  flickerMs: 100
  failBelowScore: 80
  profileWeights:
    no-scroll: 0.4
    half: 0.4
    full: 0.2
`;
}

export function buildProgram(): Command {
  const program = new Command();

  program
    .name('exposcope')
    .description('Exposure is a claim. Exposcope checks it. Verify Flagsmith experiment exposures in real browsers.')
    .version(EXPOSCOPE_CLI_VERSION);

  program
    .command('init')
    .description('Create exposcope.yml interactively or with flags (--non-interactive)')
    .option('-c, --config <path>', 'Config output path', 'exposcope.yml')
    .option('--non-interactive', 'Skip interactive prompts and use defaults/flags')
    .option('--api-url <url>', 'Flagsmith API URL', 'http://localhost:8000/api/v1/')
    .option('--app-url <url>', 'Target web app base URL', 'http://localhost:5173')
    .option('--feature <name>', 'Initial Flagsmith feature name', 'free_shipping_banner')
    .option('--route <path>', 'Route where feature renders', '/')
    .option('--selector <css>', 'Optional CSS selector for variant element', '[data-flag="free_shipping_banner"]')
    .option('--force', 'Overwrite the config file if it already exists')
    .action(async (cmd) => {
      const targetPath = path.resolve(cmd.config);
      if (fs.existsSync(targetPath) && !cmd.force) {
        console.error(chalk.red(`✖ ${targetPath} already exists. Pass --force to overwrite it.`));
        process.exitCode = 1;
        return;
      }
      let apiUrl = String(cmd.apiUrl);
      let appUrl = String(cmd.appUrl);
      let feature = String(cmd.feature);
      let route = String(cmd.route);
      let selector = String(cmd.selector);

      if (!cmd.nonInteractive && process.stdin.isTTY) {
        const res = await clack.group({
          apiUrl: () => clack.text({ message: 'Flagsmith API URL:', initialValue: apiUrl }),
          appUrl: () => clack.text({ message: 'Target App Base URL:', initialValue: appUrl }),
          feature: () => clack.text({ message: 'Experiment Feature Name:', initialValue: feature }),
          route: () => clack.text({ message: 'Route Path:', initialValue: route }),
          selector: () => clack.text({ message: 'Variant CSS Selector:', initialValue: `[data-flag="${feature}"]` }),
        });
        apiUrl = String(res.apiUrl);
        appUrl = String(res.appUrl);
        feature = String(res.feature);
        route = String(res.route);
        selector = String(res.selector);
      }

      fs.writeFileSync(targetPath, buildInitYaml({ apiUrl, appUrl, feature, route, selector }), 'utf8');
      console.log(chalk.green(`✔ Wrote ${targetPath}`));
    });

  program
    .command('plan')
    .description('Generate balanced synthetic xs-<runId>-<n> identities via Flagsmith CLI/REST')
    .option('-c, --config <path>', 'Path to exposcope.yml', 'exposcope.yml')
    .option('-f, --feature <name>', 'Single feature to plan')
    .option('-n, --identities <count>', 'Identities per variant')
    .option('--run-id <id>', 'Explicit run ID')
    .action(async (cmd) => {
      const res = await runPlanOnly({
        configPath: cmd.config,
        feature: cmd.feature,
        identitiesPerVariant: cmd.identities ? Number.parseInt(String(cmd.identities), 10) : undefined,
        runId: cmd.runId,
      });
      console.log(
        chalk.green(`✔ Planned ${res.planned.length} identities across ${res.experiments.length} experiment(s) -> ${res.planPath}`),
      );
    });

  program
    .command('crawl')
    .description('Crawl web app sessions using planned identities without running full diagnosis')
    .option('-c, --config <path>', 'Path to exposcope.yml', 'exposcope.yml')
    .option('-f, --feature <name>', 'Filter to single feature')
    .option('-p, --profile <profiles>', 'Comma-separated profiles (e.g. no-scroll,half,full)')
    .option('-n, --identities <count>', 'Identities per variant')
    .option('--run-id <id>', 'Run ID to store sessions under')
    .option('--xray', 'Capture X-ray annotated overlay frames')
    .option('--watch', 'Start live SSE browser stream at http://127.0.0.1:4790')
    .option('--no-start', 'Do not auto-start cfg.app.start if app is down')
    .option('--query-extra <qs>', 'Extra query string appended to target URLs (e.g. lab=B1)')
    .action(async (cmd) => {
      const runId = cmd.runId ?? makeRunId();
      const plan = await runPlanOnly({
        configPath: cmd.config,
        feature: cmd.feature,
        identitiesPerVariant: cmd.identities ? Number.parseInt(String(cmd.identities), 10) : undefined,
        runId,
      });
      const { cwd, cfg, secrets } = resolveConfigAndClients({ configPath: cmd.config });
      const appServer = await ensureAppServerRunning(cfg, cwd, cmd.start === false);
      const outDir = path.join(cwd, '.exposcope', 'runs', runId);
      try {
        const sessions = await crawlSessions({
          runId,
          cfg,
          experiments: plan.experiments,
          planned: plan.planned,
          profiles: toProfileList(cfg, parseProfilesArg(cmd.profile)),
          outputDir: outDir,
          xray: Boolean(cmd.xray),
          queryExtra: cmd.queryExtra,
        });
        fs.writeFileSync(
          path.join(outDir, 'sessions.ndjson'),
          sessions.map((s) => redactKnownSecrets(JSON.stringify(s), secrets)).join('\n') + '\n',
          'utf8',
        );
        console.log(chalk.green(`✔ Crawled ${sessions.length} sessions -> ${path.join(outDir, 'sessions.ndjson')}`));
      } finally {
        await appServer.stop();
      }
    });

  program
    .command('diagnose')
    .description('Run XS-01..XS-14 detectors and report generators on an existing run directory')
    .requiredOption('--run-id <id>', 'Run ID inside .exposcope/runs/')
    .option('-c, --config <path>', 'Path to exposcope.yml', 'exposcope.yml')
    .option('--sarif <path>', 'Write SARIF 2.1.0 report')
    .option('--md <path>', 'Write Markdown summary')
    .option('--json <path>', 'Write JSON audit file')
    .option('--no-llm', 'Disable optional Claude explanations')
    .action(async (cmd) => {
      const res = await runDiagnoseFromRunDir({
        configPath: cmd.config,
        runId: String(cmd.runId),
        sarifPath: cmd.sarif,
        markdownPath: cmd.md,
        jsonPath: cmd.json,
        noLlm: cmd.llm === false,
      });
      console.log(
        formatRunTerminal(res.audit, summarizeSessionCounts(res.audit, res.sessions), res.reportIndexPath),
      );
    });

  program
    .command('run')
    .description('Run full audit pipeline: plan -> crawl -> diagnose -> reports (read-only on Flagsmith)')
    .option('-c, --config <path>', 'Path to exposcope.yml', 'exposcope.yml')
    .option('-f, --feature <name>', 'Audit single experiment feature')
    .option('--all', 'Audit all experiments configured in exposcope.yml')
    .option('-p, --profile <profiles>', 'Comma-separated crawl profiles')
    .option('-n, --identities <count>', 'Identities per variant')
    .option('--run-id <id>', 'Custom run ID')
    .option('--xray', 'Capture X-ray overlay screenshots per session')
    .option('--watch', 'Launch live SSE browser stream (http://127.0.0.1:4790)')
    .option('--ci', 'CI read-only mode (sets exit code 1 if score < failBelowScore)')
    .option('--sarif <path>', 'Write SARIF 2.1.0 output')
    .option('--md <path>', 'Write Markdown summary output')
    .option('--json <path>', 'Write JSON output')
    .option('--no-llm', 'Disable optional Claude API calls')
    .option('--no-start', 'Skip auto-starting app server if not running')
    .option('--query-extra <qs>', 'Extra URL query string passed to target routes')
    .option('--server-events <path>', 'Path to NDJSON recorded by `exposcope record-server`')
    .option('--check-drift', 'Compare Flagsmith CLI evaluation vs REST API for identity parity')
    .option('--notify <webhookUrl>', 'POST redacted summary to webhook URL')
    .action(async (cmd) => {
      if (cmd.ci) process.env.EXPOSCOPE_CI = '1';
      const res = await runAuditPipeline({
        configPath: cmd.config,
        runId: cmd.runId,
        feature: cmd.feature,
        all: Boolean(cmd.all || !cmd.feature),
        profiles: parseProfilesArg(cmd.profile),
        identitiesPerVariant: cmd.identities ? Number.parseInt(String(cmd.identities), 10) : undefined,
        xray: Boolean(cmd.xray),
        watch: Boolean(cmd.watch),
        ciMode: Boolean(cmd.ci),
        noLlm: cmd.llm === false,
        noStart: cmd.start === false,
        queryExtra: cmd.queryExtra,
        serverEventsPath: cmd.serverEvents,
        sarifPath: cmd.sarif,
        markdownPath: cmd.md,
        jsonPath: cmd.json,
        notifyWebhookUrl: cmd.notify,
      });

      console.log(
        formatRunTerminal(res.audit, summarizeSessionCounts(res.audit, res.sessions), res.reportIndexPath),
      );

      if (cmd.checkDrift && res.experiments[0]) {
        const { cfg, cli, rest } = resolveConfigAndClients({ configPath: cmd.config });
        const sampleIds = res.sessions
          .filter((s) => s.identity.feature === res.experiments[0]!.feature)
          .slice(0, 10)
          .map((s) => s.identity.id);
        const drift = await checkLocalEvalDrift({
          cli,
          rest,
          environmentKey: cfg.flagsmith.environment,
          feature: res.experiments[0].feature,
          identities: sampleIds,
        });
        console.log(
          drift.mismatches.length === 0
            ? chalk.green(`✔ Local-eval drift check: ${drift.checkedCount}/${drift.checkedCount} identities match`)
            : chalk.red(`✖ Local-eval drift check: ${drift.mismatches.length} mismatch(es) across ${drift.checkedCount}`),
        );
      }

      const { cfg } = resolveConfigAndClients({ configPath: cmd.config });
      const threshold = normalizeThresholds(cfg).failBelowScore;
      if (cmd.ci && res.audit.overallScore < threshold) {
        process.exitCode = 1;
      }
    });

  program
    .command('xray <feature>')
    .description('Capture a single diagnostic session with live X-ray DOM overlay screenshot')
    .option('-c, --config <path>', 'Path to exposcope.yml', 'exposcope.yml')
    .option('--profile <profile>', 'Crawl profile', 'no-scroll')
    .option('--identity <id>', 'Synthetic identity', `xs-xray-${Date.now()}`)
    .option('--query-extra <qs>', 'Extra query string')
    .action(async (feature, cmd) => {
      const res = await runAuditPipeline({
        configPath: cmd.config,
        feature: String(feature),
        all: false,
        profiles: [cmd.profile as ProfileName],
        identitiesPerVariant: 1,
        xray: true,
        noLlm: true,
        queryExtra: cmd.queryExtra,
      });
      const shot = res.sessions.find((s) => s.screenshots?.xrayOverlay)?.screenshots?.xrayOverlay;
      console.log(
        formatRunTerminal(res.audit, summarizeSessionCounts(res.audit, res.sessions), res.reportIndexPath),
      );
      if (shot) {
        console.log(chalk.cyan(`X-ray screenshot: ${path.join(res.runDir, shot)}`));
      }
    });

  program
    .command('fix [feature]')
    .description('Generate deterministic codemod patches on a fix branch; push/PR requires human approval')
    .option('-c, --config <path>', 'Path to exposcope.yml', 'exposcope.yml')
    .requiredOption('--run <runId>', 'Audit runId containing findings to fix')
    .option('--with-seen', 'Also insert @exposcope/seen tracking (U1)', false)
    .option('--no-llm', 'Deterministic codemods only')
    .option('--ci', 'CI mode: never push or create PR')
    .option('--yes', 'Non-interactive test approval bypass (forbidden in --ci)')
    .option('--skip-branch', 'Apply edits in current working tree instead of checkout -B')
    .option('--skip-verify', 'Skip typecheck/test verification step')
    .option('--query-extra <qs>', 'Extra query string for the verification re-crawl (e.g. lab=B1)')
    .option('--max-exposure-gap <pts>', 'Max per-arm exposure-rate gap after the fix, in points (default 10)')
    .action(async (feature, cmd) => {
      loadLocalEnvFiles();
      const auditFile = path.resolve('.exposcope', 'runs', String(cmd.run), 'audit.json');
      if (!fs.existsSync(auditFile)) {
        throw new Error(`Run audit file not found at "${auditFile}". Run \`exposcope run\` first.`);
      }
      let audit = JSON.parse(fs.readFileSync(auditFile, 'utf8')) as AuditRunOutput;
      if (feature) {
        audit = { ...audit, experiments: audit.experiments.filter((e) => e.feature === feature) };
      }

      const result = await runFixWorkflow({
        rootDir: process.cwd(),
        audit,
        withSeen: Boolean(cmd.withSeen),
        noLlm: cmd.llm === false,
        ciMode: Boolean(cmd.ci),
        nonInteractiveYes: Boolean(cmd.yes),
        skipBranch: Boolean(cmd.skipBranch),
        skipVerifyCmds: Boolean(cmd.skipVerify),
        maxExposureGap: cmd.maxExposureGap !== undefined ? Number(cmd.maxExposureGap) / 100 : undefined,
        verifyRecrawlFn: async () => {
          const check = await runAuditPipeline({
            configPath: cmd.config,
            feature: feature ? String(feature) : undefined,
            noLlm: true,
            identitiesPerVariant: 4,
            queryExtra: cmd.queryExtra,
          });
          const remainingFindings = check.audit.experiments.reduce(
            (n, e) => n + e.findings.filter((f) => f.severity !== 'info').length,
            0,
          );
          // sessions enable the per-arm exposure parity (SRM-safety) check in runFixWorkflow
          return { afterScore: check.audit.overallScore, remainingFindings, sessions: check.sessions };
        },
      });

      console.log(chalk.green(`✔ Applied ${result.appliedFixes.length} fix(es) on branch ${result.branchName}`));
      console.log(`Score: ${result.beforeScore} -> ${result.afterScore ?? 'not re-crawled'}`);
      for (const step of result.manualSteps) console.log(chalk.yellow(`Manual step: ${step}`));
      for (const msg of result.verification?.messages ?? []) {
        console.log(result.verification?.status === 'pass' ? chalk.green(`✔ ${msg}`) : chalk.red(`✖ ${msg}`));
      }
      if (result.verification?.status === 'fail') {
        console.log(chalk.red('Fix verification failed: no branch was pushed and no PR was opened.'));
        process.exitCode = 1;
      }
      if (result.prUrl) {
        console.log(chalk.cyan(`Draft PR opened: ${result.prUrl}`));
      }
    });

  program
    .command('restart <feature>')
    .description('Safe Restart (F-40): complete contaminated experiment as control and launch v2 (dry-run by default)')
    .option('-c, --config <path>', 'Path to exposcope.yml', 'exposcope.yml')
    .requiredOption('--after-score <score>', 'Verified post-fix Exposure Integrity Score (0-100)')
    .option('--before-score <score>', 'Pre-fix baseline score')
    .option('--pr <number>', 'Fix PR number (must be MERGED unless --force-unmerged)')
    .option('--force-unmerged', 'Allow Safe Restart without merged PR check')
    .option('--execute', 'Execute calls after 2x type-name human approvals (default is dry-run preview)')
    .option('--relative-mde <mde>', 'Relative minimum detectable effect for readout date (default 0.1)')
    .option('--daily-exposures <count>', 'Estimated daily exposures for readout date (default: observed exposures, at least 200)')
    .option('--ci', 'CI mode: refuses all Flagsmith writes')
    .option('--yes', 'Non-interactive test approval override (never works in --ci)')
    .action(async (feature, cmd) => {
      const { cfg, cli, rest } = resolveConfigAndClients({ configPath: cmd.config });
      const plan = await safeRestartExperiment(
        { cli, rest, environmentKey: cfg.flagsmith.environment, apiUrl: cfg.flagsmith.apiUrl },
        {
          feature: String(feature),
          beforeScore: cmd.beforeScore ? Number.parseFloat(String(cmd.beforeScore)) : undefined,
          afterScore: Number.parseFloat(String(cmd.afterScore)),
          failBelowScore: normalizeThresholds(cfg).failBelowScore,
          prNumber: cmd.pr ? Number.parseInt(String(cmd.pr), 10) : undefined,
          forceUnmerged: Boolean(cmd.forceUnmerged),
          dryRun: !cmd.execute,
          relativeMde: cmd.relativeMde ? Number.parseFloat(String(cmd.relativeMde)) : undefined,
          dailyExposuresEstimate: cmd.dailyExposures ? Number.parseInt(String(cmd.dailyExposures), 10) : undefined,
          ciMode: Boolean(cmd.ci),
          nonInteractiveYes: Boolean(cmd.yes),
        },
      );
      console.log(JSON.stringify(plan, null, 2));
    });

  program
    .command('start <feature>')
    .description('Gated Start (U4 / F-43): audit preview app BEFORE starting a created Flagsmith experiment')
    .option('-c, --config <path>', 'Path to exposcope.yml', 'exposcope.yml')
    .option('--score <score>', 'Supply precomputed score instead of running live preview crawl')
    .option('--min-score <threshold>', 'Minimum score required to start', '80')
    .option('--ci', 'CI mode: refuses start')
    .option('--yes', 'Non-interactive test approval override')
    .action(async (feature, cmd) => {
      const { cfg, cli, rest } = resolveConfigAndClients({ configPath: cmd.config });
      const out = await gatedStartExperiment(
        { cli, rest, environmentKey: cfg.flagsmith.environment, apiUrl: cfg.flagsmith.apiUrl },
        {
          feature: String(feature),
          failBelowScore: Number.parseFloat(String(cmd.minScore)),
          ciMode: Boolean(cmd.ci),
          nonInteractiveYes: Boolean(cmd.yes),
          auditPreviewFn: async () => {
            if (cmd.score !== undefined) {
              return { score: Number.parseFloat(String(cmd.score)), summary: 'Supplied via --score flag' };
            }
            const res = await runAuditPipeline({
              configPath: cmd.config,
              feature: String(feature),
              all: false,
              identitiesPerVariant: 4,
              noLlm: true,
            });
            return {
              score: res.audit.overallScore,
              summary: buildMarkdownSummary(res.audit),
            };
          },
        },
      );
      console.log(JSON.stringify(out, null, 2));
      if (!out.started) process.exitCode = 1;
    });

  program
    .command('annotate <feature>')
    .description('Append an audit note to an experiment hypothesis in Flagsmith (requires approval)')
    .option('-c, --config <path>', 'Path to exposcope.yml', 'exposcope.yml')
    .requiredOption('--notes <text>', 'Text to append to experiment hypothesis')
    .option('--ci', 'CI mode: refuses write')
    .option('--yes', 'Non-interactive test approval override')
    .action(async (feature, cmd) => {
      const { cfg, cli, rest } = resolveConfigAndClients({ configPath: cmd.config });
      const res = await annotateExperiment(
        { cli, rest, environmentKey: cfg.flagsmith.environment, apiUrl: cfg.flagsmith.apiUrl },
        { feature: String(feature), note: String(cmd.notes), ciMode: Boolean(cmd.ci), nonInteractiveYes: Boolean(cmd.yes) },
      );
      console.log(JSON.stringify(res, null, 2));
    });

  program
    .command('pause <feature>')
    .description('Pause a running Flagsmith experiment (requires type-name human approval)')
    .option('-c, --config <path>', 'Path to exposcope.yml', 'exposcope.yml')
    .option('--reason <text>', 'Audit reason', 'Exposure Integrity Score below threshold')
    .option('--ci', 'CI mode: refuses write')
    .option('--yes', 'Non-interactive test approval override')
    .action(async (feature, cmd) => {
      const { cfg, cli, rest } = resolveConfigAndClients({ configPath: cmd.config });
      const res = await pauseExperiment(
        { cli, rest, environmentKey: cfg.flagsmith.environment, apiUrl: cfg.flagsmith.apiUrl },
        { feature: String(feature), reason: String(cmd.reason), ciMode: Boolean(cmd.ci), nonInteractiveYes: Boolean(cmd.yes) },
      );
      console.log(JSON.stringify(res, null, 2));
    });

  const metricsCmd = program.command('metrics').description('Manage Flagsmith Exposcope Seen metrics (U1)');
  metricsCmd
    .command('install <feature>')
    .description('Create and attach informational `Seen: <feature>` metric (`seen_<feature>`) in Flagsmith')
    .option('-c, --config <path>', 'Path to exposcope.yml', 'exposcope.yml')
    .option('--experiment-id <id>', 'Target experiment ID')
    .option('--ci', 'CI mode: refuses write')
    .option('--yes', 'Non-interactive test approval override')
    .action(async (feature, cmd) => {
      const { cfg, cli, rest } = resolveConfigAndClients({ configPath: cmd.config });
      const res = await installSeenMetric(
        { cli, rest, environmentKey: cfg.flagsmith.environment, apiUrl: cfg.flagsmith.apiUrl },
        {
          feature: String(feature),
          experimentId: cmd.experimentId ? Number.parseInt(String(cmd.experimentId), 10) : undefined,
          ciMode: Boolean(cmd.ci),
          nonInteractiveYes: Boolean(cmd.yes),
        },
      );
      console.log(JSON.stringify(res, null, 2));
    });

  program
    .command('drift <feature>')
    .description('Compare Flagsmith CLI evaluation against REST evaluation for local-eval/edge drift (F-65)')
    .option('-c, --config <path>', 'Path to exposcope.yml', 'exposcope.yml')
    .option('-n, --identities <count>', 'Sample identity count', '10')
    .action(async (feature, cmd) => {
      const { cfg, cli, rest } = resolveConfigAndClients({ configPath: cmd.config });
      const n = Number.parseInt(String(cmd.identities), 10) || 10;
      const ids = Array.from({ length: n }, (_, i) => `xs-drift-${i + 1}`);
      const report = await checkLocalEvalDrift({
        cli,
        rest,
        environmentKey: cfg.flagsmith.environment,
        feature: String(feature),
        identities: ids,
      });
      console.log(JSON.stringify(report, null, 2));
      if (report.mismatches.length > 0) process.exitCode = 1;
    });

  program
    .command('trend')
    .description('Plot historical Exposure Integrity Score & dilution trends across runs (F-62)')
    .option('-f, --feature <name>', 'Filter trend to one feature')
    .option('--runs-dir <dir>', 'Directory holding audit runs', '.exposcope/runs')
    .option('-l, --limit <count>', 'Max runs to display', '20')
    .option('--svg <path>', 'Optional SVG sparkline output path')
    .option('--json', 'Print trend points as JSON')
    .action((cmd) => {
      const points = buildTrendPoints(cmd.runsDir, cmd.feature, Number.parseInt(String(cmd.limit), 10) || 20);
      if (cmd.svg) {
        fs.mkdirSync(path.dirname(path.resolve(cmd.svg)), { recursive: true });
        fs.writeFileSync(path.resolve(cmd.svg), renderTrendSvg(points, cmd.feature ? `Exposcope · ${cmd.feature}` : 'Exposcope Score Trend'), 'utf8');
      }
      console.log(cmd.json ? JSON.stringify(points, null, 2) : formatTrendTerminal(points, cmd.feature));
    });

  program
    .command('ui')
    .description('Launch the Exposcope Console: audits, live stream, bug-lab and explainer (F-67)')
    .option('-p, --port <port>', 'Port to listen on', '4791')
    .option('--runs-dir <dir>', 'Runs directory', '.exposcope/runs')
    .option('--watch-url <url>', 'Live `run --watch` SSE server relayed at /live', 'http://127.0.0.1:4790')
    .option('--host <host>', 'Interface to bind (0.0.0.0 inside Docker)', process.env.EXPOSCOPE_UI_HOST || '127.0.0.1')
    .action(async (cmd) => {
      const srv = await startUiServer({
        port: Number.parseInt(String(cmd.port), 10) || 4791,
        host: String(cmd.host),
        runsDir: cmd.runsDir,
        watchUrl: cmd.watchUrl,
      });
      console.log(chalk.cyan(`Exposcope Console running at ${srv.url} (Ctrl+C to stop)`));
      if (!srv.consoleDir) {
        console.log(chalk.yellow('Console build not found (apps/console/dist); serving the legacy table. Run `pnpm build` first.'));
      }
      await new Promise(() => undefined);
    });

  program
    .command('record-server')
    .description('Start HTTP collector capturing SSR server-side Flagsmith `/v1/events` batches (F-61)')
    .option('-p, --port <port>', 'Port to listen on', '4792')
    .option('-o, --out <path>', 'NDJSON output file', '.exposcope/server-events.ndjson')
    .option('--forward <url>', 'Optional upstream Flagsmith events URL to proxy batches to')
    .action(async (cmd) => {
      loadLocalEnvFiles();
      const srv = await startRecordServer({
        port: Number.parseInt(String(cmd.port), 10) || 4792,
        outPath: cmd.out,
        forwardUrl: cmd.forward,
      });
      console.log(chalk.cyan(`Exposcope SSR collector listening at ${srv.url} -> ${srv.outPath}`));
      await new Promise(() => undefined);
    });

  program
    .command('mcp')
    .description('Start the read-only Exposcope MCP server over stdio')
    .option('-c, --config <path>', 'Path to exposcope.yml', 'exposcope.yml')
    .option('--runs-dir <dir>', 'Runs directory', '.exposcope/runs')
    .action(async (cmd) => {
      loadLocalEnvFiles();
      await startMcpStdioServer({
        configPath: cmd.config,
        runsDir: cmd.runsDir,
        runAuditFn: async (p) => {
          const r = await runAuditPipeline({
            configPath: p.configPath ?? cmd.config,
            feature: p.feature,
            identitiesPerVariant: p.identities,
            profiles: p.profile ? parseProfilesArg(p.profile) : undefined,
            runId: p.runId,
            ciMode: true,
            noLlm: true,
          });
          return r.audit;
        },
      });
    });

  return program;
}

const isEntrypoint =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntrypoint) {
  buildProgram()
    .parseAsync(process.argv)
    .catch((err) => {
      console.error(chalk.red(`Error: ${(err as Error).message}`));
      process.exit(1);
    });
}
