/**
 * @module @exposcope/mcp/server
 * What: Read-only Model Context Protocol (MCP) server exposing `exposcope_list_runs`, `exposcope_get_audit`,
 *       `exposcope_explain_finding`, and `exposcope_run_audit`.
 * Why: Allows AI coding assistants to inspect experiment audits without permitting mutating Flagsmith writes.
 * Flagsmith source: Mirrors Flagsmith's read-only boundary (`Flagsmith/flagsmith-mcp`) where mutations stay gated in CLI.
 */

import fs from 'node:fs';
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { redactKnownSecrets, type AuditRunOutput, type FindingCode } from '@exposcope/core';

export interface FindingGuide {
  code: FindingCode;
  title: string;
  severity: 'critical' | 'high' | 'medium' | 'low' | 'info';
  whatHappened: string;
  distortionFormula: string;
  typicalCause: string;
  remediation: string;
}

export const FINDING_EXPLANATIONS: Record<FindingCode, FindingGuide> = {
  'XS-01': {
    code: 'XS-01',
    title: 'Diluted Exposure (not visible)',
    severity: 'high',
    whatHappened:
      'SDK sent $flag_exposure before the variant element reached >=50% viewport visibility for >=500ms.',
    distortionFormula:
      'Measured lift shrinks toward 0: Delta_measured = (1 - d) * Delta_seen; corrected estimate = Delta / (1 - d).',
    typicalCause:
      'Calling getExperimentFlag() at module/page mount or on a route/section below the fold instead of on view.',
    remediation:
      'Apply codemod CM-1 (useExposureOnView) and optionally add @exposcope/seen tracking.',
  },
  'XS-02': {
    code: 'XS-02',
    title: 'Missing Exposure',
    severity: 'high',
    whatHappened:
      'Enrolled variant was rendered visibly in the DOM, yet no $flag_exposure event was ever sent.',
    distortionFormula:
      'Users are omitted from Flagsmith exposure counts, cutting sample size and creating selection bias.',
    typicalCause:
      'Using plain getValue()/hasFeature()/useFlags() instead of getExperimentFlag() or trackExposureEvent().',
    remediation:
      'Apply codemod CM-2 (replace plain flag read with getExperimentFlag or visibility-gated trackExposureEvent).',
  },
  'XS-03': {
    code: 'XS-03',
    title: 'Stale Cached Flags',
    severity: 'medium',
    whatHappened:
      'App rendered from cached storage (loadingState.source === CACHE) with a different variant than fresh SERVER flags, and skipped exposure.',
    distortionFormula:
      'Users see cached treatment/control silently without corresponding Flagsmith exposure attribution.',
    typicalCause:
      'Reading flags while loadingState.source !== SERVER when cacheFlags: true is enabled.',
    remediation:
      'Apply codemod CM-3 to defer experiment rendering or gate exposure on loadingState.source === "SERVER".',
  },
  'XS-04': {
    code: 'XS-04',
    title: 'Flicker / Variant Swap',
    severity: 'medium',
    whatHappened:
      'Visible UI flipped from default/cached variant to server variant after >100ms, harming UX and skewing behavior.',
    distortionFormula:
      'Visual jarring changes user engagement mid-session, biasing behavioral metrics.',
    typicalCause:
      'Rendering initial cached/default variant before awaiting flagsmith.init() server fetch.',
    remediation: 'Apply codemod CM-4 (render neutral skeleton until SERVER flags arrive).',
  },
  'XS-05': {
    code: 'XS-05',
    title: 'Identity / Trait Churn',
    severity: 'high',
    whatHappened:
      'flagsmith.identify() ran after initial anonymous exposure or switched identities mid-session.',
    distortionFormula:
      'Splits one user session across two identities or records exposures before traits stabilize.',
    typicalCause:
      'Booting anonymous ID first and calling identify(userId) post-render after initial evaluation.',
    remediation:
      'Apply codemod CM-5 to pass known identity upfront or delay experiment exposure until identified.',
  },
  'XS-06': {
    code: 'XS-06',
    title: 'Unattributable / Unkeyed Variant',
    severity: 'critical',
    whatHappened:
      'Flagsmith option has key: null or emitted an empty value or missing identity in $flag_exposure.',
    distortionFormula:
      'Hard-caps Exposure Integrity Score <= 20; Flagsmith results engine cannot attribute events to named arms cleanly.',
    typicalCause:
      'Creating multivariate options via API without setting `key` (Flagsmith PR/issue #8798 area) or dropping identity.',
    remediation:
      'Patch MV option `key` in Flagsmith (handled safely in `exposcope restart`), set non-empty identity before init.',
  },
  'XS-07': {
    code: 'XS-07',
    title: 'Lost Exposure on Exit',
    severity: 'medium',
    whatHappened:
      'User bounced quickly (<3s) before Flagsmith SDK 10s event batch timer fired and page lacked keepalive exit flush.',
    distortionFormula:
      'Differential attrition skews arm denominators when treatment renders faster/slower before exit.',
    typicalCause:
      'Default XHR/unfetch transport in @flagsmith/flagsmith without keepalive fetch and pagehide/visibilitychange flush.',
    remediation:
      'Apply codemod CM-6 to inject keepalive fetch + visibilitychange/pagehide flushEvents().',
  },
  'XS-08': {
    code: 'XS-08',
    title: 'Wrong Variant Rendered',
    severity: 'medium',
    whatHappened:
      'Rendered DOM / copy did not match the variant returned by Flagsmith for that identity.',
    distortionFormula:
      'Inverted or partial cross-over dilutes treatment effect toward zero or reverses measured sign.',
    typicalCause:
      'Swapped control/treatment branch conditions, hardcoded copy, or stale prop mapping.',
    remediation:
      'Inspect DOM vs expected variant in HTML report and fix branch condition in component source.',
  },
  'XS-09': {
    code: 'XS-09',
    title: 'Conversion Before Exposure',
    severity: 'medium',
    whatHappened:
      'Primary conversion metric event fired earlier than the first $flag_exposure event in the same session.',
    distortionFormula:
      'Flagsmith results_query.py excludes conversions whose timestamp precedes first exposure.',
    typicalCause:
      'Deferred exposure (or missing early trigger) while user clicked CTA immediately.',
    remediation:
      'Trigger exposure as soon as target enters viewport (>=50% for <=500ms) or flush before conversion navigation.',
  },
  'XS-10': {
    code: 'XS-10',
    title: 'Blocked / Consent-Suppressed',
    severity: 'medium',
    whatHappened:
      'Tracking requests to /api/v1/events failed due to blocker or consent gate while UI still rendered treatment.',
    distortionFormula:
      'Biases sample toward users without blockers if ad-block rate correlates with user behavior.',
    typicalCause:
      'Direct browser POST to external Flagsmith host blocked by privacy extensions or un-gated UI before consent.',
    remediation:
      'Route events via first-party proxy or suppress experiment enrollment when consent is denied.',
  },
  'XS-11': {
    code: 'XS-11',
    title: 'Mid-Session Variant Flip',
    severity: 'high',
    whatHappened:
      'Shown variant changed between first load and repeat visit or mid-session refetch.',
    distortionFormula: 'Violates SUTVA / stable assignment; mixes user exposure history.',
    typicalCause:
      'Mutating evaluation traits or changing rollout weights while experiment is running.',
    remediation:
      'Freeze evaluation traits for running experiments; safely restart as v2 if split changed.',
  },
  'XS-12': {
    code: 'XS-12',
    title: 'Metric Event Name / Case Mismatch',
    severity: 'critical',
    whatHappened:
      'Metric definition expects exact event name (Flagsmith compares case-sensitively), whereas app emitted a different/wrongly-cased name.',
    distortionFormula:
      'Zero conversions matched -> experiment stays permanently underpowered / blind.',
    typicalCause:
      'Typo or camelCase vs snake_case mismatch between Flagsmith metric JSON definition and trackEvent() call.',
    remediation:
      'Apply codemod CM-7 to generate typed EXPOSCOPE_EVENTS constants from Flagsmith metric definitions.',
  },
  'XS-13': {
    code: 'XS-13',
    title: 'Missing Server-Side Exposure in SSR',
    severity: 'high',
    whatHappened:
      'Server-rendered route rendered variant HTML with no client or server $flag_exposure batch.',
    distortionFormula: 'Entire SSR-rendered traffic segment goes uncounted in Flagsmith exposures.',
    typicalCause:
      'SSR server omitted trackExposureEvent() / flushEvents() before ending HTTP response.',
    remediation:
      'Call server SDK trackExposureEvent() + await flushEvents() or instrument client mount verification.',
  },
  'XS-14': {
    code: 'XS-14',
    title: 'Co-Exposure on Shared Metric',
    severity: 'info',
    whatHappened: 'Multiple active experiments touch routes feeding the same conversion metric.',
    distortionFormula:
      'Non-orthogonal interactions can shift baseline conversion or variance across overlapping cohorts.',
    typicalCause:
      'Concurrent experiments targeting shared checkout/conversion funnel without interaction review.',
    remediation:
      'Informational warning: verify randomization independence or sequence experiments sequentially.',
  },
};

export interface McpServerOptions {
  runsDir?: string;
  configPath?: string;
  secrets?: string[];
  runAuditFn?: (params: {
    feature?: string;
    configPath?: string;
    profile?: string;
    identities?: number;
    runId?: string;
  }) => Promise<AuditRunOutput>;
}

function listAuditFiles(runsDir: string): { runId: string; auditPath: string; mtimeMs: number }[] {
  if (!fs.existsSync(runsDir)) return [];
  const entries = fs.readdirSync(runsDir, { withFileTypes: true });
  const results: { runId: string; auditPath: string; mtimeMs: number }[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const auditPath = path.join(runsDir, entry.name, 'audit.json');
    if (fs.existsSync(auditPath)) {
      const stat = fs.statSync(auditPath);
      results.push({ runId: entry.name, auditPath, mtimeMs: stat.mtimeMs });
    }
  }
  return results.sort((a, b) => b.mtimeMs - a.mtimeMs);
}

/**
 * Instantiates the read-only Exposcope MCP server with 4 inspection/audit tools and 0 write tools.
 */
export function createExposcopeMcpServer(opts: McpServerOptions = {}): McpServer {
  const runsDir = path.resolve(opts.runsDir ?? path.join('.exposcope', 'runs'));
  const defaultSecrets =
    opts.secrets ??
    [
      process.env.FLAGSMITH_ENVIRONMENT_KEY ?? '',
      process.env.FLAGSMITH_API_KEY ?? '',
      process.env.EXPOSCOPE_USER_TOKEN ?? '',
    ].filter(Boolean);

  const server = new McpServer({
    name: 'exposcope-mcp',
    version: '0.1.0',
  });

  server.registerTool(
    'exposcope_list_runs',
    {
      title: 'List Exposcope Audit Runs',
      description:
        'Lists recent read-only Exposcope audit runs from .exposcope/runs with scores and top finding codes.',
      inputSchema: {
        limit: z.number().int().min(1).max(100).optional(),
      },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async ({ limit }) => {
      const files = listAuditFiles(runsDir).slice(0, limit ?? 20);
      const runs = files.map((f) => {
        const parsed = JSON.parse(fs.readFileSync(f.auditPath, 'utf8')) as AuditRunOutput;
        return {
          runId: parsed.runId,
          generatedAt: parsed.generatedAt,
          overallScore: parsed.overallScore,
          experiments: parsed.experiments.map((e) => ({
            feature: e.feature,
            score: e.score,
            codes: e.findings.map((x) => x.code),
          })),
        };
      });
      return {
        content: [
          {
            type: 'text',
            text: redactKnownSecrets(JSON.stringify({ runs }, null, 2), defaultSecrets),
          },
        ],
      };
    },
  );

  server.registerTool(
    'exposcope_get_audit',
    {
      title: 'Get Exposcope Audit Details',
      description:
        'Reads the full redacted AuditRunOutput JSON for a specific runId or the latest run.',
      inputSchema: {
        runId: z.string().optional(),
      },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async ({ runId }) => {
      const files = listAuditFiles(runsDir);
      const target = runId ? files.find((f) => f.runId === runId) : files[0];
      if (!target) {
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                error: runId ? `Run "${runId}" not found` : 'No audit runs found yet',
              }),
            },
          ],
          isError: true,
        };
      }
      const raw = fs.readFileSync(target.auditPath, 'utf8');
      return {
        content: [{ type: 'text', text: redactKnownSecrets(raw, defaultSecrets) }],
      };
    },
  );

  server.registerTool(
    'exposcope_explain_finding',
    {
      title: 'Explain Exposcope Finding Code',
      description:
        'Explains an XS-01..XS-14 finding code, its mathematical bias formula, typical cause, and codemod fix.',
      inputSchema: {
        code: z.enum([
          'XS-01',
          'XS-02',
          'XS-03',
          'XS-04',
          'XS-05',
          'XS-06',
          'XS-07',
          'XS-08',
          'XS-09',
          'XS-10',
          'XS-11',
          'XS-12',
          'XS-13',
          'XS-14',
        ]),
      },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async ({ code }) => {
      const guide = FINDING_EXPLANATIONS[code];
      return {
        content: [{ type: 'text', text: JSON.stringify(guide, null, 2) }],
      };
    },
  );

  server.registerTool(
    'exposcope_run_audit',
    {
      title: 'Run Read-Only Exposcope Audit',
      description:
        'Triggers a read-only Exposcope exposure audit (never writes Flagsmith, git branches, or PRs).',
      inputSchema: {
        feature: z.string().optional(),
        configPath: z.string().optional(),
        profile: z.string().optional(),
        identities: z.number().int().min(1).max(200).optional(),
        runId: z.string().optional(),
      },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false },
    },
    async (args) => {
      if (!opts.runAuditFn) {
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                error:
                  'No live crawl runner attached to this MCP instance. Run `exposcope run --ci` from CLI or configure `runAuditFn`.',
              }),
            },
          ],
          isError: true,
        };
      }
      const result = await opts.runAuditFn({
        ...args,
        configPath: args.configPath ?? opts.configPath,
      });
      return {
        content: [
          {
            type: 'text',
            text: redactKnownSecrets(JSON.stringify(result, null, 2), defaultSecrets),
          },
        ],
      };
    },
  );

  return server;
}
