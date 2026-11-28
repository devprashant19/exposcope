/**
 * @module @exposcope/action
 * What: GitHub Action runner helper that processes read-only CI audits, writes SARIF & markdown summaries,
 *       upserts a sticky PR comment, and fails the check when score falls below threshold (F-30 / Phase 7).
 * Why: Runs in PR workflows without ever mutating Flagsmith state (`--ci` read-only contract).
 * Flagsmith source: Evaluates preview builds against read-only Flagsmith config; no experiment writes in CI.
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import * as core from '@actions/core';
import * as github from '@actions/github';
import { redactKnownSecrets, type AuditRunOutput } from '@exposcope/core';
import { buildMarkdownSummary, buildSarif } from '@exposcope/report';

export const EXPOSCOPE_ACTION_VERSION = '0.1.0';
export const COMMENT_MARKER = '<!-- exposcope-audit-comment -->';

export interface RunActionOptions {
  auditPath: string;
  sarifOutPath?: string;
  markdownOutPath?: string;
  failBelowScore?: number;
  beforeScore?: number;
  secrets?: string[];
  githubToken?: string;
  postComment?: boolean;
  repoOwner?: string;
  repoName?: string;
  prNumber?: number;
  commentUpsertFn?: (body: string) => Promise<void>;
}

export interface RunActionResult {
  passed: boolean;
  score: number;
  findingsCount: number;
  sarifPath: string;
  markdownPath: string;
  summary: string;
}

export async function upsertPrComment(params: {
  token: string;
  owner: string;
  repo: string;
  issueNumber: number;
  body: string;
}): Promise<void> {
  const octokit = github.getOctokit(params.token);
  const fullBody = `${COMMENT_MARKER}\n${params.body}`;
  const { data: comments } = await octokit.rest.issues.listComments({
    owner: params.owner,
    repo: params.repo,
    issue_number: params.issueNumber,
    per_page: 50,
  });
  const existing = comments.find(
    (c) => typeof c.body === 'string' && c.body.includes(COMMENT_MARKER),
  );
  if (existing) {
    await octokit.rest.issues.updateComment({
      owner: params.owner,
      repo: params.repo,
      comment_id: existing.id,
      body: fullBody,
    });
  } else {
    await octokit.rest.issues.createComment({
      owner: params.owner,
      repo: params.repo,
      issue_number: params.issueNumber,
      body: fullBody,
    });
  }
}

export async function runAction(opts: RunActionOptions): Promise<RunActionResult> {
  if (!fs.existsSync(opts.auditPath)) {
    throw new Error(
      `Exposcope audit JSON not found at "${opts.auditPath}". Run \`exposcope run --ci\` first.`,
    );
  }
  const secrets = (
    opts.secrets ?? [
      process.env.FLAGSMITH_ENVIRONMENT_KEY ?? '',
      process.env.FLAGSMITH_API_KEY ?? '',
      process.env.EXPOSCOPE_USER_TOKEN ?? '',
    ]
  ).filter(Boolean);

  const run = JSON.parse(fs.readFileSync(opts.auditPath, 'utf8')) as AuditRunOutput;
  const threshold = opts.failBelowScore ?? 80;
  const score = run.overallScore;
  const findingsCount =
    run.experiments.reduce(
      (sum, e) => sum + e.findings.filter((f) => f.severity !== 'info').length,
      0,
    ) + run.coExposureFindings.filter((f) => f.severity !== 'info').length;

  const sarifPath = path.resolve(
    opts.sarifOutPath ?? path.join(path.dirname(opts.auditPath), 'exposcope.sarif'),
  );
  const markdownPath = path.resolve(
    opts.markdownOutPath ?? path.join(path.dirname(opts.auditPath), 'summary.md'),
  );
  fs.mkdirSync(path.dirname(sarifPath), { recursive: true });
  fs.mkdirSync(path.dirname(markdownPath), { recursive: true });

  const sarifText = redactKnownSecrets(JSON.stringify(buildSarif(run), null, 2), secrets);
  fs.writeFileSync(sarifPath, sarifText, 'utf8');

  const summary = redactKnownSecrets(
    buildMarkdownSummary(run, { beforeScore: opts.beforeScore }),
    secrets,
  );
  fs.writeFileSync(markdownPath, summary, 'utf8');

  if (opts.postComment !== false) {
    if (opts.commentUpsertFn) {
      await opts.commentUpsertFn(`${COMMENT_MARKER}\n${summary}`);
    } else if (opts.githubToken && opts.repoOwner && opts.repoName && opts.prNumber) {
      await upsertPrComment({
        token: opts.githubToken,
        owner: opts.repoOwner,
        repo: opts.repoName,
        issueNumber: opts.prNumber,
        body: summary,
      });
    }
  }

  return {
    passed: score >= threshold,
    score,
    findingsCount,
    sarifPath,
    markdownPath,
    summary,
  };
}

async function mainFromGithubEnv(): Promise<void> {
  const auditPath = core.getInput('audit-path') || '.exposcope/latest-audit.json';
  const threshold = Number.parseFloat(core.getInput('fail-below-score') || '80');
  const postComment = core.getInput('comment-pr') !== 'false';
  const token = core.getInput('github-token') || process.env.GITHUB_TOKEN || '';
  const prNumber = github.context.payload.pull_request?.number;
  const { owner, repo } = github.context.repo;

  const res = await runAction({
    auditPath,
    sarifOutPath: core.getInput('sarif-path') || '.exposcope/exposcope.sarif',
    markdownOutPath: core.getInput('markdown-path') || '.exposcope/summary.md',
    failBelowScore: Number.isNaN(threshold) ? 80 : threshold,
    githubToken: token,
    postComment,
    repoOwner: owner,
    repoName: repo,
    prNumber,
  });

  core.setOutput('score', String(res.score));
  core.setOutput('findings-count', String(res.findingsCount));
  core.setOutput('sarif-path', res.sarifPath);
  core.setOutput('passed', String(res.passed));
  core.summary.addRaw(res.summary);
  await core.summary.write().catch(() => undefined);

  if (!res.passed) {
    core.setFailed(
      `Exposcope Exposure Integrity Score ${res.score}/100 is below threshold ${threshold}.`,
    );
  }
}

const isEntrypoint =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntrypoint) {
  mainFromGithubEnv().catch((err) => {
    core.setFailed((err as Error).message);
  });
}
