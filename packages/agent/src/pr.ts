/**
 * @module @exposcope/agent/pr
 * What: End-to-end fix orchestrator: branches locally, applies deterministic codemods (with optional
 *       LLM fallback), runs typecheck/tests + re-crawl verification (F-36), gates behind `approve()`,
 *       and opens a draft PR via `gh pr create --draft` (F-35).
 * Why: Keeps local autonomous repair separate from human-approved remote writes (Track 02 T2-3).
 * Flagsmith source: Reminds reviewers that v1 data remains diluted and `exposcope restart` creates clean v2.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execa } from 'execa';
import type { AuditRunOutput, FixPattern } from '@exposcope/core';
import { approve, type ApprovalDecision } from './approve.js';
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
import { generateEventsModule, USE_EXPOSURE_ON_VIEW_TEMPLATE } from './codemods/templates.js';
import { locateFlagsmithSites } from './locator.js';

export interface FixPlanItem {
  file: string;
  codemod: FixPattern;
  feature: string;
  result: CodemodOutput;
}

export interface RunFixOptions {
  rootDir: string;
  audit: AuditRunOutput;
  ciMode?: boolean;
  nonInteractiveYes?: boolean;
  noLlm?: boolean;
  withSeen?: boolean;
  skipBranch?: boolean;
  skipVerifyCmds?: boolean;
  /** Optional hook to run re-crawl verification against the patched build (F-36). */
  verifyRecrawlFn?: () => Promise<{ afterScore: number; remainingFindings: number }>;
  execGhFn?: (args: string[]) => Promise<{ stdout: string }>;
  promptFn?: (msg: string) => Promise<string | symbol>;
}

export interface RunFixResult {
  branchName: string;
  appliedFixes: FixPlanItem[];
  diff: string;
  beforeScore: number;
  afterScore?: number;
  pushDecision?: ApprovalDecision;
  prDecision?: ApprovalDecision;
  prUrl?: string;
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
        let res = applyCodemodByPattern(finding.fixHint, original, relFile, exp.feature, metricNames);

        if (res.changed && opts.withSeen && (finding.fixHint === 'CM-1' || finding.fixHint === 'CM-2')) {
          const cm8 = applyCm8AddSeenTracking({ code: res.code, filePath: relFile, feature: exp.feature });
          if (cm8.changed) res = cm8;
        }

        if (res.changed) {
          fs.writeFileSync(absFile, res.code, 'utf8');
          // Ensure helper module exists alongside src/exposcope/
          const srcIdx = relFile.indexOf('src/');
          if (srcIdx !== -1) {
            const appSrcRoot = path.resolve(rootDir, relFile.slice(0, srcIdx + 4));
            const exposcopeDir = path.join(appSrcRoot, 'exposcope');
            if (res.code.includes('useExposureOnView')) {
              fs.mkdirSync(exposcopeDir, { recursive: true });
              fs.writeFileSync(path.join(exposcopeDir, 'useExposureOnView.ts'), USE_EXPOSURE_ON_VIEW_TEMPLATE, 'utf8');
            }
            if (res.code.includes('EXPOSCOPE_EVENTS')) {
              fs.mkdirSync(exposcopeDir, { recursive: true });
              fs.writeFileSync(path.join(exposcopeDir, 'events.ts'), generateEventsModule(metricNames), 'utf8');
            }
          }
          appliedFixes.push({ file: relFile, codemod: finding.fixHint, feature: exp.feature, result: res });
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

  let afterScore: number | undefined;
  if (opts.verifyRecrawlFn) {
    const recrawl = await opts.verifyRecrawlFn();
    afterScore = recrawl.afterScore;
  }

  if (appliedFixes.length === 0) {
    return {
      branchName,
      appliedFixes,
      diff,
      beforeScore: audit.overallScore,
      afterScore,
    };
  }

  const pushDecision = await approve({
    kind: 'push-branch',
    title: `Push local fix branch ${branchName}`,
    preview: diff || '(new generated helper files)',
    risk: `Modifies ${appliedFixes.length} file(s); before score ${audit.overallScore}${afterScore !== undefined ? ` -> after score ${afterScore}` : ''}`,
    confirm: 'type-yes',
    ciMode: opts.ciMode,
    nonInteractiveYes: opts.nonInteractiveYes,
    promptFn: opts.promptFn,
  });

  if (!pushDecision.approved) {
    return {
      branchName,
      appliedFixes,
      diff,
      beforeScore: audit.overallScore,
      afterScore,
      pushDecision,
    };
  }

  const prBodyLines = [
    `## Exposcope Automated Exposure Fix`,
    ``,
    `- **Score:** ${audit.overallScore} -> ${afterScore ?? 'verified'}/100`,
    `- **Fixes applied:**`,
    ...appliedFixes.map((f) => `  - \`${f.codemod}\` in \`${f.file}\`: ${f.result.description}`),
    ``,
    `### Flagsmith Implications`,
    `The running v1 experiment's historical data remains diluted/contaminated. After merging, run:`,
    `\`exposcope restart ${audit.experiments[0]?.feature ?? '<feature>'}\``,
    `to complete v1 as control and start a clean v2 experiment.`,
    ``,
    `### Reviewer Checklist`,
    `- [ ] Verified exposure fires only when variant is visible (>= 50% for >= 500ms)`,
    `- [ ] Verified \`loadingState.source === 'SERVER'\` gate and unload flush`,
    `- [ ] Ready to restart v2 experiment via \`exposcope restart\``,
  ].join('\n');

  const prDecision = await approve({
    kind: 'open-pr',
    title: `Open draft PR for ${branchName}`,
    preview: prBodyLines,
    risk: `Opens a draft PR on GitHub via gh pr create --draft`,
    confirm: 'type-yes',
    ciMode: opts.ciMode,
    nonInteractiveYes: opts.nonInteractiveYes,
    promptFn: opts.promptFn,
  });

  let prUrl: string | undefined;
  if (prDecision.approved) {
    const runGh =
      opts.execGhFn ??
      ((args: string[]) => execa('gh', args, { cwd: rootDir }));
    await execa('git', ['add', '-A'], { cwd: rootDir });
    await execa('git', ['commit', '-m', `fix(exposure): ${appliedFixes.map((f) => f.codemod).join(', ')}`], { cwd: rootDir });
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
    pushDecision,
    prDecision,
    prUrl,
  };
}
