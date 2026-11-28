/**
 * @module @exposcope/agent/approve
 * What: Central human approval gate (`approve()`) with typed confirmations (`type-yes` / `type-name`),
 *       default-No safety, CI hard-refusal, and immutable `.exposcope/audit.log` persistence (F-37).
 * Why: Satisfies Track 02 T2-3 ("human approves changes"): zero remote writes/pushes/Flagsmith mutations occur unapproved.
 * Flagsmith source: Protects `complete`, `create`, `start`, `pause`, `update_experiment`, and `experiment-metrics`.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import * as clack from '@clack/prompts';
import { execa } from 'execa';
import { redactKnownSecrets } from '@exposcope/core';

export type ApprovalKind = 'open-pr' | 'push-branch' | 'flagsmith-write';

export interface ApprovalRequest {
  kind: ApprovalKind;
  title: string;
  preview: string;
  risk: string;
  confirm: 'type-yes' | 'type-name';
  /** Required when confirm === 'type-name' (e.g. experiment or feature name). */
  expectedName?: string;
  ciMode?: boolean;
  /** Explicit test/automation override; never allowed when ciMode is true. */
  nonInteractiveYes?: boolean;
  auditLogPath?: string;
  secrets?: string[];
  promptFn?: (message: string) => Promise<string | symbol>;
}

export interface ApprovalDecision {
  approved: boolean;
  reason: string;
  timestamp: string;
  gitUser: string;
  kind: ApprovalKind;
  previewHash: string;
}

async function resolveGitUser(): Promise<string> {
  try {
    const { stdout } = await execa('git', ['config', 'user.name'], { timeout: 3000 });
    return stdout.trim() || process.env.USERNAME || process.env.USER || 'unknown';
  } catch {
    return process.env.USERNAME || process.env.USER || 'unknown';
  }
}

export function appendAuditLog(
  entry: Record<string, unknown>,
  logPath = path.resolve('.exposcope', 'audit.log'),
  secrets: string[] = [],
): void {
  fs.mkdirSync(path.dirname(logPath), { recursive: true });
  const line = redactKnownSecrets(JSON.stringify(entry), secrets);
  fs.appendFileSync(logPath, `${line}\n`, 'utf8');
}

export async function approve(req: ApprovalRequest): Promise<ApprovalDecision> {
  const timestamp = new Date().toISOString();
  const gitUser = await resolveGitUser();
  const sanitizedPreview = redactKnownSecrets(req.preview, req.secrets ?? []);
  const previewHash = crypto
    .createHash('sha256')
    .update(sanitizedPreview)
    .digest('hex')
    .slice(0, 16);
  const logPath = req.auditLogPath ?? path.resolve('.exposcope', 'audit.log');

  // Hard guard: CI mode NEVER approves any write
  if (req.ciMode || process.env.EXPOSCOPE_CI === '1') {
    const decision: ApprovalDecision = {
      approved: false,
      reason: 'Refused in CI mode: writes require interactive human approval.',
      timestamp,
      gitUser,
      kind: req.kind,
      previewHash,
    };
    appendAuditLog({ ...decision, title: req.title, risk: req.risk }, logPath, req.secrets);
    return decision;
  }

  const isInteractive = Boolean(process.stdin.isTTY) || Boolean(req.promptFn);
  if (!isInteractive && !req.nonInteractiveYes) {
    const decision: ApprovalDecision = {
      approved: false,
      reason: 'Non-interactive terminal without confirmation; default answer is No.',
      timestamp,
      gitUser,
      kind: req.kind,
      previewHash,
    };
    appendAuditLog({ ...decision, title: req.title, risk: req.risk }, logPath, req.secrets);
    return decision;
  }

  // Print preview explicitly
  if (!req.promptFn) {
    console.log('\n' + '═'.repeat(72));
    console.log(`APPROVAL REQUIRED [${req.kind}]: ${req.title}`);
    console.log(`Risk: ${req.risk}`);
    console.log('─'.repeat(72));
    console.log(sanitizedPreview);
    console.log('═'.repeat(72));
  }

  let approved = false;
  let reason = 'Declined by user (default No)';

  if (!isInteractive && req.nonInteractiveYes) {
    approved = true;
    reason = 'Approved via explicit --yes flag';
  } else {
    const promptMsg =
      req.confirm === 'type-name'
        ? `Type "${req.expectedName ?? ''}" to confirm (anything else cancels / No):`
        : 'Type "yes" to approve (default No):';

    const answer = req.promptFn
      ? await req.promptFn(promptMsg)
      : await clack.text({
          message: promptMsg,
          placeholder: 'no',
          defaultValue: 'no',
        });

    if (typeof answer === 'string') {
      const trimmed = answer.trim();
      if (req.confirm === 'type-name') {
        if (req.expectedName && trimmed === req.expectedName) {
          approved = true;
          reason = `Confirmed by typing "${req.expectedName}"`;
        } else {
          reason = `Input "${trimmed}" did not match "${req.expectedName ?? ''}"`;
        }
      } else {
        if (trimmed.toLowerCase() === 'yes') {
          approved = true;
          reason = 'Confirmed by typing "yes"';
        }
      }
    }
  }

  const decision: ApprovalDecision = {
    approved,
    reason,
    timestamp,
    gitUser,
    kind: req.kind,
    previewHash,
  };
  appendAuditLog({ ...decision, title: req.title, risk: req.risk }, logPath, req.secrets);
  return decision;
}
