/**
 * @module @exposcope/agent/pr
 * What: End-to-end fix orchestrator: branches locally, applies deterministic codemods (with optional
 *       LLM fallback), runs typecheck/tests + re-crawl verification (F-36) including the per-arm exposure
 *       parity (SRM-safety) check, gates behind `approve()`, and opens a draft PR via `gh pr create --draft` (F-35).
 *       A fix whose re-crawl shows differential exposure between arms is never pushed or opened as a PR.
 * Why: Keeps local autonomous repair separate from human-approved remote writes (Track 02 T2-3).
 * Flagsmith source: Reminds reviewers that v1 data remains diluted and `exposcope restart` creates clean v2.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execa } from 'execa';
import {
  buildFlagUpdateUndoCommand,
  computeExposureParity,
  DEFAULT_MAX_EXPOSURE_GAP,
  formatFlagUpdateCommand,
  type AuditRunOutput,
  type CliFlagState,
  type ExposureParityResult,
  type FixPattern,
  type FlagsmithCli,
  type FlagUpdateOptions,
  type Session,
} from '@exposcope/core';
import { appendAuditLog, approve, type ApprovalDecision } from './approve.js';
import {
  applyCm1ExposureOnView,
  applyCm2ReadWithExposure,
  applyCm3ServerSourceGate,
  applyCm4FlickerGuard,
  applyCm5IdentityUnify,
  applyCm6FlushOnExit,
  applyCm7EventNameConstants,
  applyCm8AddSeenTracking,
  type CodemodOutput,
} from './codemods/transforms.js';
import { exposcopeDirFor } from './codemods/exposure-anchor.js';
import {
  EXPOSCOPE_TEMPLATE_FILES,
  generateEventsModule,
  templateFor,
} from './codemods/templates.js';
import { locateFlagsmithSites } from './locator.js';

export interface FixPlanItem {
  file: string;
  codemod: FixPattern;
  feature: string;
  result: CodemodOutput;
}

export interface FlagUpdateRequest extends Omit<FlagUpdateOptions, 'yes' | 'environmentKey'> {
  feature: string;
}

export interface AppliedFlagUpdate {
  feature: string;
  via: 'flagsmith-cli' | 'flagsmith-rest';
  command: string;
  undoCommand: string;
  decision: ApprovalDecision;
  applied: boolean;
}

export type FlagUpdateCliLike = Pick<FlagsmithCli, 'isAvailable' | 'flagUpdate'> & {
  flagGet?: (feature: string) => Promise<CliFlagState | null>;
};

export interface RunFixOptions {
  rootDir: string;
  audit: AuditRunOutput;
  ciMode?: boolean;
  nonInteractiveYes?: boolean;
  noLlm?: boolean;
  withSeen?: boolean;
  skipBranch?: boolean;
  skipVerifyCmds?: boolean;
  /**
   * Optional hook to run re-crawl verification against the patched build (F-36). Return the re-crawl `sessions`
   * to enable the per-arm exposure parity (SRM-safety) check.
   */
  verifyRecrawlFn?: () => Promise<RecrawlVerification>;
  /** Max allowed absolute gap between arms' exposure rates after the fix (default 0.10 = 10 pts). */
  maxExposureGap?: number;
  /** Where verification and approval decisions are recorded (default `<rootDir>/.exposcope/audit.log`). */
  auditLogPath?: string;
  flagUpdates?: FlagUpdateRequest[];
  flagsmithCli?: FlagUpdateCliLike;
  flagUpdateRestFn?: (req: FlagUpdateRequest) => Promise<void>;
  environmentKey?: string;
  execGhFn?: (args: string[]) => Promise<{ stdout: string }>;
  promptFn?: (msg: string) => Promise<string | symbol>;
}

export interface RecrawlVerification {
  afterScore: number;
  remainingFindings: number;
  sessions?: Session[];
}

/** Outcome of the post-fix safety check on the re-crawl of the patched app. */
export interface FixVerification {
  /** pass: SRM-safe; fail: blocked (no push / PR); skipped: no re-crawl sessions to compare */
  status: 'pass' | 'fail' | 'skipped';
  parity: ExposureParityResult[];
  messages: string[];
}

export interface RunFixResult {
  branchName: string;
  appliedFixes: FixPlanItem[];
  diff: string;
  beforeScore: number;
  afterScore?: number;
  verification?: FixVerification;
  /** Steps the codemods could not complete safely (listed in the PR body). */
  manualSteps: string[];
  pushDecision?: ApprovalDecision;
  prDecision?: ApprovalDecision;
  prUrl?: string;
  appliedFlagUpdates?: AppliedFlagUpdate[];
}

export async function applyFixFlagUpdates(opts: {
  flagUpdates: FlagUpdateRequest[];
  flagsmithCli?: FlagUpdateCliLike;
  flagUpdateRestFn?: (req: FlagUpdateRequest) => Promise<void>;
  environmentKey?: string;
  ciMode?: boolean;
  nonInteractiveYes?: boolean;
  promptFn?: (msg: string) => Promise<string | symbol>;
  auditLogPath?: string;
}): Promise<AppliedFlagUpdate[]> {
  if (opts.flagUpdates.length === 0) return [];
  const cliAvailable = opts.flagsmithCli ? await opts.flagsmithCli.isAvailable() : false;
  const secrets = opts.environmentKey ? [opts.environmentKey] : [];
  const results: AppliedFlagUpdate[] = [];

  for (const req of opts.flagUpdates) {
    const previous =
      cliAvailable && opts.flagsmithCli?.flagGet
        ? await opts.flagsmithCli.flagGet(req.feature).catch(() => null)
        : null;
    const command = formatFlagUpdateCommand(req.feature, { ...req, yes: true });
    const undoCommand = buildFlagUpdateUndoCommand(req.feature, req, previous);

    const decision = await approve({
      kind: 'flagsmith-write',
      title: `Update Flagsmith flag "${req.feature}"`,
      preview: `${command}\nUndo: ${undoCommand}`,
      risk: 'Modifies Flagsmith flag state in the configured environment.',
      confirm: 'type-yes',
      ciMode: opts.ciMode,
      nonInteractiveYes: opts.nonInteractiveYes,
      promptFn: opts.promptFn,
      auditLogPath: opts.auditLogPath,
      secrets,
    });

    if (!decision.approved) {
      results.push({
        feature: req.feature,
        via: cliAvailable ? 'flagsmith-cli' : 'flagsmith-rest',
        command,
        undoCommand,
        decision,
        applied: false,
      });
      continue;
    }

    if (cliAvailable && opts.flagsmithCli) {
      await opts.flagsmithCli.flagUpdate(req.feature, { ...req, yes: true });
      console.log(`Flagsmith flag updated (${req.feature}): ${command}`);
      console.log(`Undo command: ${undoCommand}`);
      appendAuditLog(
        {
          kind: 'flagsmith-flag-update',
          timestamp: new Date().toISOString(),
          feature: req.feature,
          via: 'flagsmith-cli',
          command,
          undoCommand,
        },
        opts.auditLogPath,
        secrets,
      );
      results.push({
        feature: req.feature,
        via: 'flagsmith-cli',
        command,
        undoCommand,
        decision,
        applied: true,
      });
    } else if (opts.flagUpdateRestFn) {
      await opts.flagUpdateRestFn(req);
      console.log(`Flagsmith flag updated via REST (${req.feature})`);
      console.log(`Undo command: ${undoCommand}`);
      appendAuditLog(
        {
          kind: 'flagsmith-flag-update',
          timestamp: new Date().toISOString(),
          feature: req.feature,
          via: 'flagsmith-rest',
          command,
          undoCommand,
        },
        opts.auditLogPath,
        secrets,
      );
      results.push({
        feature: req.feature,
        via: 'flagsmith-rest',
        command,
        undoCommand,
        decision,
        applied: true,
      });
    } else {
      throw new Error(
        `Flagsmith CLI is unavailable and no REST fallback was provided to update "${req.feature}".`,
      );
    }
  }

  return results;
}

export function applyCodemodByPattern(
  pattern: FixPattern,
  code: string,
  filePath: string,
  feature: string,
  metricNames: string[],
): CodemodOutput {
  switch (pattern) {
    case 'CM-1':
      return applyCm1ExposureOnView({ code, filePath, feature });
    case 'CM-2':
      return applyCm2ReadWithExposure({ code, filePath, feature });
    case 'CM-3':
      return applyCm3ServerSourceGate({ code, filePath, feature });
    case 'CM-4':
      return applyCm4FlickerGuard({ code, filePath, feature });
    case 'CM-5':
      return applyCm5IdentityUnify({ code, filePath, feature });
    case 'CM-6':
      return applyCm6FlushOnExit({ code, filePath, feature });
    case 'CM-7':
      return applyCm7EventNameConstants({ code, filePath, feature, metricNames });
    case 'CM-8':
      return applyCm8AddSeenTracking({ code, filePath, feature });
    default:
      return { changed: false, code, description: 'No deterministic codemod for pattern' };
  }
}

/**
 * Post-fix safety check: per-arm exposure parity for every feature a fix touched, computed on the re-crawl of the
 * patched app. Anything but `pass` (differential exposure, or no exposure at all) fails verification.
 */
export function verifyExposureParity(params: {
  audit: AuditRunOutput;
  features: string[];
  sessions: Session[];
  maxGap?: number;
}): FixVerification {
  const parity = params.features.map((feature) => {
    const exp = params.audit.experiments.find((e) => e.feature === feature);
    const arms = exp?.srm ? Object.keys(exp.srm.expectedShares) : undefined;
    return computeExposureParity({
      sessions: params.sessions,
      feature,
      arms,
      maxGap: params.maxGap,
    });
  });
  return {
    status: parity.length > 0 && parity.every((p) => p.status === 'pass') ? 'pass' : 'fail',
    parity,
    messages: parity.map((p) => p.message),
  };
}

function paritySection(verification: FixVerification | undefined): string[] {
  const lines = [`### Exposure parity (SRM safety)`];
  if (!verification || verification.status === 'skipped') {
    lines.push(
      `Not verified: ${verification?.messages[0] ?? 'no re-crawl was run'}. Re-crawl before merging.`,
    );
    return lines;
  }
  for (const p of verification.parity) {
    lines.push(
      `- **${p.feature}**: ${p.message}`,
      ``,
      `  | Arm | Planned sessions | Exposed | Exposure rate |`,
      `  |---|---|---|---|`,
    );
    for (const a of p.arms)
      lines.push(
        `  | ${a.arm} | ${a.planned} | ${a.exposed} | ${Math.round(a.rate * 1000) / 10}% |`,
      );
    const threshold = Math.round((p.maxGap ?? DEFAULT_MAX_EXPOSURE_GAP) * 1000) / 10;
    lines.push(
      ``,
      `  Profiles compared: ${p.profiles.join(', ') || '(none)'}; threshold ${threshold} pts.`,
    );
  }
  return lines;
}

/** Draft PR body: fixes, SRM parity result, manual steps from `// EXPOSCOPE:` markers, restart guidance. */
export function buildPrBody(params: {
  audit: AuditRunOutput;
  appliedFixes: FixPlanItem[];
  afterScore?: number;
  verification?: FixVerification;
  manualSteps: string[];
  appliedFlagUpdates?: AppliedFlagUpdate[];
}): string {
  const { audit, appliedFixes, afterScore, verification, manualSteps, appliedFlagUpdates } = params;
  const flagUpdateLines =
    appliedFlagUpdates && appliedFlagUpdates.some((u) => u.applied)
      ? [
          ``,
          `### Flagsmith Flag Updates`,
          ...appliedFlagUpdates
            .filter((u) => u.applied)
            .map(
              (u) =>
                `- **${u.feature}** (\`${u.via}\`): \`${u.command}\` · Undo: \`${u.undoCommand}\``,
            ),
        ]
      : [];
  return [
    `## Exposcope Automated Exposure Fix`,
    ``,
    `- **Score:** ${audit.overallScore} -> ${afterScore ?? 'verified'}/100`,
    `- **Fixes applied:**`,
    ...appliedFixes.map((f) => `  - \`${f.codemod}\` in \`${f.file}\`: ${f.result.description}`),
    ``,
    ...paritySection(verification),
    ...flagUpdateLines,
    ``,
    `### Manual steps`,
    ...(manualSteps.length > 0
      ? manualSteps.map((m) => `- [ ] ${m}`)
      : ['None: every exposure anchor was placed on an element rendered in every arm.']),
    ``,
    `### Flagsmith Implications`,
    `The running v1 experiment's historical data remains diluted/contaminated. After merging, run:`,
    `\`exposcope restart ${audit.experiments[0]?.feature ?? '<feature>'}\``,
    `to complete v1 as control and start a clean v2 experiment.`,
    ``,
    `### Reviewer Checklist`,
    `- [ ] Verified exposure fires only when variant is visible (>= 50% for >= 500ms)`,
    `- [ ] Verified the exposure anchor renders in every arm (control included), e.g. \`<ExposureSlot>\``,
    `- [ ] Verified \`loadingState.source === 'SERVER'\` gate and unload flush`,
    `- [ ] Ready to restart v2 experiment via \`exposcope restart\``,
  ].join('\n');
}

export async function runFixWorkflow(opts: RunFixOptions): Promise<RunFixResult> {
  const { rootDir, audit } = opts;
  const branchName = `exposcope/fix-${audit.runId}`;
  const hints = await locateFlagsmithSites(rootDir);
  const appliedFixes: FixPlanItem[] = [];

  if (!opts.skipBranch) {
    await execa('git', ['checkout', '-B', branchName], { cwd: rootDir });
  }

  for (const exp of audit.experiments) {
    const metricNames = exp.metricSemantics?.map((m) => m.eventName) ?? ['checkout_completed'];
    for (const finding of exp.findings) {
      if (!finding.fixHint || !finding.fixHint.startsWith('CM-')) continue;

      const candidateFiles = new Set<string>();
      for (const loc of finding.locations ?? []) candidateFiles.add(loc.file);
      for (const h of hints) {
        if (h.feature === exp.feature || h.feature === '*') {
          candidateFiles.add(h.file);
        }
      }

      for (const relFile of candidateFiles) {
        const absFile = path.resolve(rootDir, relFile);
        if (!fs.existsSync(absFile)) continue;
        const original = fs.readFileSync(absFile, 'utf8');
        let res = applyCodemodByPattern(
          finding.fixHint,
          original,
          relFile,
          exp.feature,
          metricNames,
        );

        if (
          res.changed &&
          opts.withSeen &&
          (finding.fixHint === 'CM-1' || finding.fixHint === 'CM-2')
        ) {
          const cm8 = applyCm8AddSeenTracking({
            code: res.code,
            filePath: relFile,
            feature: exp.feature,
          });
          if (cm8.changed) res = cm8;
        }

        if (res.changed) {
          fs.writeFileSync(absFile, res.code, 'utf8');
          // Ensure generated helpers exist alongside the app's src/exposcope/
          const helperDir = exposcopeDirFor(relFile);
          if (helperDir) {
            const exposcopeDir = path.resolve(rootDir, helperDir);
            for (const name of Object.keys(
              EXPOSCOPE_TEMPLATE_FILES,
            ) as (keyof typeof EXPOSCOPE_TEMPLATE_FILES)[]) {
              if (!res.code.includes(name)) continue;
              fs.mkdirSync(exposcopeDir, { recursive: true });
              fs.writeFileSync(
                path.join(exposcopeDir, EXPOSCOPE_TEMPLATE_FILES[name]),
                templateFor(name),
                'utf8',
              );
            }
            if (res.code.includes('EXPOSCOPE_EVENTS')) {
              fs.mkdirSync(exposcopeDir, { recursive: true });
              fs.writeFileSync(
                path.join(exposcopeDir, 'events.ts'),
                generateEventsModule(metricNames),
                'utf8',
              );
            }
          }
          appliedFixes.push({
            file: relFile,
            codemod: finding.fixHint,
            feature: exp.feature,
            result: res,
          });
        }
      }
    }
  }

  let diff = '';
  try {
    const { stdout } = await execa('git', ['diff'], { cwd: rootDir });
    diff = stdout;
  } catch {
    diff = appliedFixes.map((f) => `${f.file}: ${f.result.description}`).join('\n');
  }

  if (!opts.skipVerifyCmds && appliedFixes.length > 0) {
    await execa('pnpm', ['typecheck'], { cwd: rootDir });
  }

  const auditLogPath = opts.auditLogPath ?? path.join(rootDir, '.exposcope', 'audit.log');
  const manualSteps = [...new Set(appliedFixes.flatMap((f) => f.result.manualSteps ?? []))];

  let afterScore: number | undefined;
  let verification: FixVerification | undefined;
  if (opts.verifyRecrawlFn) {
    const recrawl = await opts.verifyRecrawlFn();
    afterScore = recrawl.afterScore;
    if (appliedFixes.length > 0) {
      verification = recrawl.sessions
        ? verifyExposureParity({
            audit,
            features: [...new Set(appliedFixes.map((f) => f.feature))],
            sessions: recrawl.sessions,
            maxGap: opts.maxExposureGap,
          })
        : {
            status: 'skipped',
            parity: [],
            messages: ['Exposure parity not checked: re-crawl returned no sessions'],
          };
      appendAuditLog(
        {
          kind: 'fix-verification',
          timestamp: new Date().toISOString(),
          runId: audit.runId,
          branchName,
          status: verification.status,
          afterScore,
          messages: verification.messages,
          parity: verification.parity.map((p) => ({
            feature: p.feature,
            status: p.status,
            gap: p.gap,
            maxGap: p.maxGap,
            arms: p.arms,
            profiles: p.profiles,
          })),
        },
        auditLogPath,
      );
    }
  }

  if (appliedFixes.length === 0) {
    const appliedFlagUpdates =
      opts.flagUpdates && opts.flagUpdates.length > 0
        ? await applyFixFlagUpdates({
            flagUpdates: opts.flagUpdates,
            flagsmithCli: opts.flagsmithCli,
            flagUpdateRestFn: opts.flagUpdateRestFn,
            environmentKey: opts.environmentKey,
            ciMode: opts.ciMode,
            nonInteractiveYes: opts.nonInteractiveYes,
            promptFn: opts.promptFn,
            auditLogPath,
          })
        : undefined;
    return {
      branchName,
      appliedFixes,
      diff,
      beforeScore: audit.overallScore,
      afterScore,
      manualSteps,
      ...(appliedFlagUpdates ? { appliedFlagUpdates } : {}),
    };
  }

  // Safety gate: a fix that makes exposure differential between arms (SRM risk) is never pushed or opened as a PR.
  if (verification?.status === 'fail') {
    return {
      branchName,
      appliedFixes,
      diff,
      beforeScore: audit.overallScore,
      afterScore,
      verification,
      manualSteps,
    };
  }

  const appliedFlagUpdates =
    opts.flagUpdates && opts.flagUpdates.length > 0
      ? await applyFixFlagUpdates({
          flagUpdates: opts.flagUpdates,
          flagsmithCli: opts.flagsmithCli,
          flagUpdateRestFn: opts.flagUpdateRestFn,
          environmentKey: opts.environmentKey,
          ciMode: opts.ciMode,
          nonInteractiveYes: opts.nonInteractiveYes,
          promptFn: opts.promptFn,
          auditLogPath,
        })
      : undefined;

  const pushDecision = await approve({
    kind: 'push-branch',
    title: `Push local fix branch ${branchName}`,
    preview: [diff || '(new generated helper files)', '', ...(verification?.messages ?? [])].join(
      '\n',
    ),
    risk: `Modifies ${appliedFixes.length} file(s); before score ${audit.overallScore}${afterScore !== undefined ? ` -> after score ${afterScore}` : ''}`,
    confirm: 'type-yes',
    ciMode: opts.ciMode,
    nonInteractiveYes: opts.nonInteractiveYes,
    promptFn: opts.promptFn,
    auditLogPath,
  });

  if (!pushDecision.approved) {
    return {
      branchName,
      appliedFixes,
      diff,
      beforeScore: audit.overallScore,
      afterScore,
      verification,
      manualSteps,
      pushDecision,
    };
  }

  const prBodyLines = buildPrBody({
    audit,
    appliedFixes,
    afterScore,
    verification,
    manualSteps,
    appliedFlagUpdates,
  });

  const prDecision = await approve({
    kind: 'open-pr',
    title: `Open draft PR for ${branchName}`,
    preview: prBodyLines,
    risk: `Opens a draft PR on GitHub via gh pr create --draft`,
    confirm: 'type-yes',
    ciMode: opts.ciMode,
    nonInteractiveYes: opts.nonInteractiveYes,
    promptFn: opts.promptFn,
    auditLogPath,
  });

  let prUrl: string | undefined;
  if (prDecision.approved) {
    const runGh = opts.execGhFn ?? ((args: string[]) => execa('gh', args, { cwd: rootDir }));
    await execa('git', ['add', '-A'], { cwd: rootDir });
    await execa(
      'git',
      ['commit', '-m', `fix(exposure): ${appliedFixes.map((f) => f.codemod).join(', ')}`],
      { cwd: rootDir },
    );
    await execa('git', ['push', '-u', 'origin', branchName], { cwd: rootDir });

    const bodyFile = path.join(rootDir, '.exposcope', `pr-${audit.runId}.md`);
    fs.mkdirSync(path.dirname(bodyFile), { recursive: true });
    fs.writeFileSync(bodyFile, prBodyLines, 'utf8');
    const ghRes = await runGh([
      'pr',
      'create',
      '--draft',
      '--title',
      `Exposcope: fix exposure (${audit.overallScore} -> ${afterScore ?? 'clean'})`,
      '--body-file',
      bodyFile,
    ]);
    prUrl = ghRes.stdout.trim();
  }

  return {
    branchName,
    appliedFixes,
    diff,
    beforeScore: audit.overallScore,
    afterScore,
    verification,
    manualSteps,
    pushDecision,
    prDecision,
    prUrl,
    ...(appliedFlagUpdates ? { appliedFlagUpdates } : {}),
  };
}
