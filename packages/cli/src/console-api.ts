/**
 * @module exposcope/console-api
 * What: Pure data-mapping functions behind the Exposcope Console JSON API served by `exposcope ui`:
 *       run summaries (`GET /api/runs`), a single run's audit (`GET /api/runs/:id`), capped + redacted
 *       session timelines (`GET /api/runs/:id/sessions`), and the bug-lab matrix (`GET /api/lab`).
 * Why: Keeps file-system reading and shaping separate from the HTTP server (`ui.ts`) so every mapping is
 *      unit-testable and the console only ever renders real data from `.exposcope/runs/<runId>/`.
 * Data source: `.exposcope/runs/<runId>/{audit.json,sessions.ndjson,screenshots/,report/}` written by
 *              `exposcope run`, plus `bug-lab/ground-truth.json` (same matching rule as `bug-lab/score.ts`).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  redactKnownSecrets,
  type AuditRunOutput,
  type ExperimentAudit,
  type Session,
} from '@exposcope/core';

/** Run ids are directory names; anything else (slashes, dots-only, encoded traversal) is rejected. */
const RUN_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

export const DEFAULT_SESSION_LIMIT = 500;

export type RunKind = 'bug-lab' | 'e2e' | 'benchmark' | 'verify' | 'smoke' | 'run';

export interface ExperimentSummary {
  feature: string;
  experimentName: string;
  experimentId: number;
  score: number;
  codes: string[];
  /** codes of non-info findings, used for pass/fail chips */
  issueCodes: string[];
  worstSeverity: string | null;
  dilutionMax: number;
  variants: string[];
}

export interface RunSummary {
  runId: string;
  generatedAt: string;
  overallScore: number;
  appBaseUrl: string;
  kind: RunKind;
  experiments: ExperimentSummary[];
  hasReport: boolean;
  reportUrl: string | null;
  sessionCount: number;
  screenshotCount: number;
  cliCallsCount: number;
}

export interface TrendPointLite {
  runId: string;
  generatedAt: string;
  score: number;
}

export interface RunsResponse {
  runs: RunSummary[];
  /** per-feature score history, oldest first */
  trend: Record<string, TrendPointLite[]>;
}

export interface SessionsResponse {
  runId: string;
  total: number;
  returned: number;
  truncated: boolean;
  sessions: Session[];
}

export interface LabExpectation {
  code: string;
  feature: string;
  variant?: string;
  minRate?: number;
  profiles?: string[];
}

export interface LabCase {
  lab: string;
  branch?: string;
  expect: LabExpectation[];
}

export interface LabDetected {
  code: string;
  feature: string;
  rate: number;
  severity: string;
}

export interface LabRow {
  lab: string;
  runId: string;
  hasRun: boolean;
  generatedAt: string | null;
  clean: boolean;
  expected: LabExpectation[];
  detected: LabDetected[];
  scoreByFeature: Record<string, number>;
  tp: number;
  fn: number;
  fp: number;
  passed: boolean;
  notes: string[];
}

export interface LabResponse {
  app: string;
  rows: LabRow[];
  totals: {
    cases: number;
    casesWithRuns: number;
    tp: number;
    fn: number;
    fp: number;
    cleanFp: number;
    recall: number;
    precision: number;
    passed: number;
  };
}

export function isValidRunId(runId: string): boolean {
  return RUN_ID_RE.test(runId) && !runId.includes('..');
}

export function classifyRun(runId: string): RunKind {
  if (runId.startsWith('buglab-')) return 'bug-lab';
  if (runId.startsWith('e2e-')) return 'e2e';
  if (runId.startsWith('benchmark')) return 'benchmark';
  if (runId.includes('verify')) return 'verify';
  if (runId.startsWith('smoke')) return 'smoke';
  return 'run';
}

const SEVERITY_ORDER = ['critical', 'high', 'medium', 'low', 'info'];

export function summarizeExperiment(exp: ExperimentAudit): ExperimentSummary {
  const issues = exp.findings.filter((f) => f.severity !== 'info');
  const worst =
    exp.findings
      .map((f) => f.severity)
      .sort((a, b) => SEVERITY_ORDER.indexOf(a) - SEVERITY_ORDER.indexOf(b))[0] ?? null;
  const dil = Object.values(exp.dilution ?? {});
  return {
    feature: exp.feature,
    experimentName: exp.experimentName,
    experimentId: exp.experimentId,
    score: exp.score,
    codes: exp.findings.map((f) => f.code),
    issueCodes: issues.map((f) => f.code),
    worstSeverity: worst,
    dilutionMax: dil.length > 0 ? Math.max(...dil) : 0,
    variants: Object.keys(exp.dilution ?? {}),
  };
}

function countFiles(dir: string, ext: string): number {
  if (!fs.existsSync(dir)) return 0;
  try {
    return fs.readdirSync(dir).filter((f) => f.toLowerCase().endsWith(ext)).length;
  } catch {
    return 0;
  }
}

function countLines(file: string): number {
  if (!fs.existsSync(file)) return 0;
  const text = fs.readFileSync(file, 'utf8');
  return text.split(/\r?\n/).filter((l) => l.trim().length > 0).length;
}

/** Reads and parses one run's audit.json, or null when missing/invalid. Output is redacted. */
export function readAudit(
  runsDir: string,
  runId: string,
  secrets: string[] = [],
): AuditRunOutput | null {
  if (!isValidRunId(runId)) return null;
  const p = path.join(path.resolve(runsDir), runId, 'audit.json');
  if (!fs.existsSync(p)) return null;
  try {
    return JSON.parse(redactKnownSecrets(fs.readFileSync(p, 'utf8'), secrets)) as AuditRunOutput;
  } catch {
    return null;
  }
}

export function summarizeRun(runsDir: string, audit: AuditRunOutput): RunSummary {
  const runDir = path.join(path.resolve(runsDir), audit.runId);
  const hasReport = fs.existsSync(path.join(runDir, 'report', 'index.html'));
  return {
    runId: audit.runId,
    generatedAt: audit.generatedAt,
    overallScore: audit.overallScore,
    appBaseUrl: audit.appBaseUrl,
    kind: classifyRun(audit.runId),
    experiments: audit.experiments.map(summarizeExperiment),
    hasReport,
    reportUrl: hasReport ? `/runs/${encodeURIComponent(audit.runId)}/report/index.html` : null,
    sessionCount: countLines(path.join(runDir, 'sessions.ndjson')),
    screenshotCount: countFiles(path.join(runDir, 'screenshots'), '.png'),
    cliCallsCount: audit.cliCallsCount,
  };
}

/** All runs, newest first, plus per-feature score history (oldest first) for sparklines. */
export function listRuns(runsDir: string, secrets: string[] = []): RunsResponse {
  const abs = path.resolve(runsDir);
  const runs: RunSummary[] = [];
  if (fs.existsSync(abs)) {
    for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
      if (!entry.isDirectory() || !isValidRunId(entry.name)) continue;
      const audit = readAudit(abs, entry.name, secrets);
      if (!audit) continue;
      runs.push(summarizeRun(abs, audit));
    }
  }
  runs.sort((a, b) => b.generatedAt.localeCompare(a.generatedAt));
  return { runs, trend: buildFeatureTrend(runs) };
}

export function buildFeatureTrend(runs: RunSummary[]): Record<string, TrendPointLite[]> {
  const trend: Record<string, TrendPointLite[]> = {};
  const asc = [...runs].sort((a, b) => a.generatedAt.localeCompare(b.generatedAt));
  for (const r of asc) {
    for (const e of r.experiments) {
      (trend[e.feature] ??= []).push({
        runId: r.runId,
        generatedAt: r.generatedAt,
        score: e.score,
      });
    }
  }
  return trend;
}

/**
 * Parses sessions.ndjson for one run, capped at `limit` rows. The text is passed through
 * `redactKnownSecrets` before parsing so environment keys never reach the browser (sessions are
 * already redacted on write; this keeps that guarantee for older or hand-edited runs).
 */
export function readSessions(
  runsDir: string,
  runId: string,
  opts: { limit?: number; secrets?: string[] } = {},
): SessionsResponse | null {
  if (!isValidRunId(runId)) return null;
  const file = path.join(path.resolve(runsDir), runId, 'sessions.ndjson');
  if (!fs.existsSync(file)) return null;
  const limit = Math.max(1, Math.min(opts.limit ?? DEFAULT_SESSION_LIMIT, 5000));
  const lines = fs
    .readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0);
  const sessions: Session[] = [];
  for (const line of lines.slice(0, limit)) {
    try {
      sessions.push(JSON.parse(redactKnownSecrets(line, opts.secrets ?? [])) as Session);
    } catch {
      // skip malformed line
    }
  }
  return {
    runId,
    total: lines.length,
    returned: sessions.length,
    truncated: lines.length > limit,
    sessions,
  };
}

/**
 * Scores one bug-lab case against its run with the same rule as `bug-lab/score.ts`:
 * an expectation is a TP when a non-info finding has the same code + feature (and meets `minRate`);
 * every other non-info finding is an FP. Clean cases pass with zero FPs; buggy cases pass with zero FNs.
 */
export function scoreLabCase(c: LabCase, audit: AuditRunOutput | null): LabRow {
  const runId = `buglab-${c.lab.toLowerCase()}`;
  const clean = c.expect.length === 0;
  if (!audit) {
    return {
      lab: c.lab,
      runId,
      hasRun: false,
      generatedAt: null,
      clean,
      expected: c.expect,
      detected: [],
      scoreByFeature: {},
      tp: 0,
      fn: c.expect.length,
      fp: 0,
      passed: false,
      notes: [`No run found at .exposcope/runs/${runId}`],
    };
  }
  const detected: LabDetected[] = audit.experiments.flatMap((exp) =>
    exp.findings
      .filter((f) => f.severity !== 'info')
      .map((f) => ({ code: f.code, feature: exp.feature, rate: f.rate, severity: f.severity })),
  );
  let tp = 0;
  let fn = 0;
  let fp = 0;
  const notes: string[] = [];
  for (const e of c.expect) {
    const hit = detected.find((d) => d.code === e.code && d.feature === e.feature);
    if (hit && (e.minRate === undefined || hit.rate >= e.minRate)) {
      tp += 1;
    } else {
      fn += 1;
      notes.push(hit ? `Rate too low for ${e.code}` : `Missed ${e.code} on ${e.feature}`);
    }
  }
  for (const d of detected) {
    if (!c.expect.some((e) => e.code === d.code && e.feature === d.feature)) {
      fp += 1;
      notes.push(`Extra ${d.code} on ${d.feature}`);
    }
  }
  const scoreByFeature: Record<string, number> = {};
  for (const e of audit.experiments) scoreByFeature[e.feature] = e.score;
  return {
    lab: c.lab,
    runId,
    hasRun: true,
    generatedAt: audit.generatedAt,
    clean,
    expected: c.expect,
    detected,
    scoreByFeature,
    tp,
    fn,
    fp,
    passed: clean ? fp === 0 : fn === 0,
    notes,
  };
}

export function buildLab(
  groundTruth: { app?: string; cases: LabCase[] },
  getAudit: (runId: string) => AuditRunOutput | null,
): LabResponse {
  const rows = groundTruth.cases.map((c) =>
    scoreLabCase(c, getAudit(`buglab-${c.lab.toLowerCase()}`)),
  );
  const tp = rows.reduce((s, r) => s + r.tp, 0);
  const fn = rows.reduce((s, r) => s + r.fn, 0);
  const fp = rows.reduce((s, r) => s + r.fp, 0);
  const cleanFp = rows.filter((r) => r.clean).reduce((s, r) => s + r.fp, 0);
  return {
    app: groundTruth.app ?? 'unknown',
    rows,
    totals: {
      cases: rows.length,
      casesWithRuns: rows.filter((r) => r.hasRun).length,
      tp,
      fn,
      fp,
      cleanFp,
      recall: tp + fn > 0 ? tp / (tp + fn) : 1,
      precision: tp + fp > 0 ? tp / (tp + fp) : 1,
      passed: rows.filter((r) => r.passed).length,
    },
  };
}

/** Finds bug-lab/ground-truth.json next to the `.exposcope/runs` directory, relative to bundle, else under cwd. */
export function resolveGroundTruthPath(runsDir: string, explicit?: string): string | null {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    explicit,
    path.resolve(here, 'bug-lab', 'ground-truth.json'),
    path.resolve(here, '..', 'bug-lab', 'ground-truth.json'),
    path.resolve(runsDir, '..', '..', 'bug-lab', 'ground-truth.json'),
    path.resolve('bug-lab', 'ground-truth.json'),
  ].filter((p): p is string => Boolean(p));
  return candidates.find((p) => fs.existsSync(p)) ?? null;
}

export function loadLab(
  runsDir: string,
  groundTruthPath?: string,
  secrets: string[] = [],
): LabResponse | null {
  const gtPath = resolveGroundTruthPath(runsDir, groundTruthPath);
  if (!gtPath) return null;
  const gt = JSON.parse(fs.readFileSync(gtPath, 'utf8')) as { app?: string; cases: LabCase[] };
  return buildLab(gt, (runId) => readAudit(runsDir, runId, secrets));
}
