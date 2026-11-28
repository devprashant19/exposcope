/**
 * @module bug-lab/score
 * What: Evaluates Exposcope against all ground-truth bug-lab scenarios (`B1`..`B10` + clean `none`/`fixed`)
 *       using real Playwright sessions and real self-hosted Flagsmith.
 * Why: Enforces Phase 4/9 quality bar: 100% recall on B1..B10 and 0 false positives on clean/fixed builds.
 * Flagsmith source: Runs real `flagsmith evaluate` + browser `$flag_exposure` + `/results/` snapshots.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import type { ExperimentAudit, ProfileName } from '@exposcope/core';

interface ExpectItem {
  code: string;
  feature: string;
  variant?: string;
  minRate?: number;
  profiles?: ProfileName[];
}

interface GroundTruthCase {
  lab: string;
  branch?: string;
  expect: ExpectItem[];
}

interface GroundTruthFile {
  app: string;
  version: number;
  cases: GroundTruthCase[];
}

interface CaseScoreRow {
  lab: string;
  expected: string[];
  detected: string[];
  scoreByFeature: Record<string, number>;
  tp: number;
  fn: number;
  fp: number;
  durationMs: number;
  passed: boolean;
  notes: string[];
}

const DEFAULT_PROFILES: ProfileName[] = [
  'no-scroll',
  'half',
  'full',
  'bounce-3s',
  'mobile',
  'repeat-visit',
];

async function main() {
  const rootDir = fs.existsSync(path.join(process.cwd(), 'bug-lab', 'ground-truth.json'))
    ? process.cwd()
    : path.resolve(__dirname, '..');
  const { ensureAppServerRunning, resolveConfigAndClients, runAuditPipeline } =
    await import('../packages/cli/dist/pipeline.js');
  const gtPath = path.join(rootDir, 'bug-lab', 'ground-truth.json');
  const gt = JSON.parse(fs.readFileSync(gtPath, 'utf8')) as GroundTruthFile;

  const { cfg } = resolveConfigAndClients({
    cwd: rootDir,
    configPath: path.join(rootDir, 'exposcope.yml'),
  });
  const appServer = await ensureAppServerRunning(cfg, rootDir, false);

  const rows: CaseScoreRow[] = [];
  let totalTp = 0;
  let totalFn = 0;
  let totalFpClean = 0;
  let totalFpBuggy = 0;

  let currentGitBranch = 'main';
  try {
    currentGitBranch =
      execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
        cwd: rootDir,
        encoding: 'utf8',
      }).trim() || 'main';
  } catch {
    // ignore
  }

  try {
    for (const c of gt.cases) {
      const started = Date.now();
      const targetFeatures =
        c.expect.length > 0
          ? Array.from(new Set(c.expect.map((e) => e.feature)))
          : cfg.experiments.map((e) => e.feature);

      const singleFeature = targetFeatures.length === 1 ? targetFeatures[0] : undefined;
      const runRes = await runAuditPipeline({
        cwd: rootDir,
        configPath: path.join(rootDir, 'exposcope.yml'),
        runId: `buglab-${c.lab.toLowerCase()}`,
        feature: singleFeature,
        all: singleFeature === undefined,
        profiles: DEFAULT_PROFILES,
        identitiesPerVariant: 2,
        xray: c.lab === 'B1' || c.lab === 'none',
        noLlm: true,
        noStart: true,
        queryExtra: `lab=${c.lab}`,
      });

      const nonInfoFindings = runRes.audit.experiments.flatMap((exp: ExperimentAudit) =>
        exp.findings
          .filter((f) => f.severity !== 'info')
          .map((f) => ({ code: f.code, feature: exp.feature, rate: f.rate })),
      );

      let tp = 0;
      let fn = 0;
      let fp = 0;
      const notes: string[] = [];

      for (const expItem of c.expect) {
        const hit = nonInfoFindings.find(
          (f) => f.code === expItem.code && f.feature === expItem.feature,
        );
        if (hit) {
          if (expItem.minRate !== undefined && hit.rate < expItem.minRate) {
            fn += 1;
            notes.push(
              `Rate too low for ${expItem.code} on ${expItem.feature}: ${hit.rate} < ${expItem.minRate}`,
            );
          } else {
            tp += 1;
          }
        } else {
          fn += 1;
          notes.push(`Missed ${expItem.code} on ${expItem.feature}`);
        }
      }

      for (const f of nonInfoFindings) {
        const expected = c.expect.some((e) => e.code === f.code && e.feature === f.feature);
        if (!expected) {
          fp += 1;
          notes.push(`Extra finding ${f.code} on ${f.feature} (${Math.round(f.rate * 100)}%)`);
        }
      }

      totalTp += tp;
      totalFn += fn;
      if (c.expect.length === 0) {
        totalFpClean += fp;
      } else {
        totalFpBuggy += fp;
      }

      const scoreByFeature: Record<string, number> = {};
      for (const e of runRes.audit.experiments) {
        scoreByFeature[e.feature] = e.score;
      }

      const passed = c.expect.length === 0 ? fp === 0 : fn === 0;
      rows.push({
        lab: c.lab,
        expected: c.expect.map((e) => `${e.code}@${e.feature}`),
        detected: nonInfoFindings.map((f) => `${f.code}@${f.feature}`),
        scoreByFeature,
        tp,
        fn,
        fp,
        durationMs: Date.now() - started,
        passed,
        notes,
      });

      const statusIcon = passed ? 'PASS' : 'FAIL';
      console.log(
        `[${statusIcon}] lab=${c.lab.padEnd(4)} expected=[${rows[rows.length - 1]!.expected.join(', ')}] detected=[${rows[rows.length - 1]!.detected.join(', ')}] scores=${JSON.stringify(scoreByFeature)} (${rows[rows.length - 1]!.durationMs}ms)`,
      );
    }
  } finally {
    await appServer.stop();
  }

  const totalFpAll = totalFpClean + totalFpBuggy;
  const recall = totalTp + totalFn > 0 ? totalTp / (totalTp + totalFn) : 1;
  const precision = totalTp + totalFpAll > 0 ? totalTp / (totalTp + totalFpAll) : 1;

  const lines = [
    '# Brewbox Bug-Lab Evaluation Results',
    '',
    `Measured on real Playwright + Flagsmith 2.295.2 (branch \`${currentGitBranch}\`, ${new Date().toISOString()}).`,
    '',
    `- **Recall (\`B1\`..\`B10\`)**: ${totalTp}/${totalTp + totalFn} (${(recall * 100).toFixed(1)}%)`,
    `- **Precision (all cases)**: ${totalTp}/${totalTp + totalFpAll} (${(precision * 100).toFixed(1)}%)`,
    `- **Clean (\`?lab=none\`) False Positives**: ${totalFpClean}`,
    '',
    '| Lab Case | Expected | Detected | Score(s) | TP | FN | FP | Status | Time (ms) | Notes |',
    '|---|---|---|---|---:|---:|---:|---|---:|---|',
    ...rows.map((r) => {
      const scoreText = Object.entries(r.scoreByFeature)
        .map(([k, v]) => `${k}=${v}`)
        .join(', ');
      return `| \`${r.lab}\` | ${r.expected.join(', ') || '_(none)_'} | ${r.detected.join(', ') || '_(none)_'} | ${scoreText} | ${r.tp} | ${r.fn} | ${r.fp} | ${r.passed ? 'PASS' : 'FAIL'} | ${r.durationMs} | ${r.notes.join('; ') || '—'} |`;
    }),
    '',
  ];

  const resultsPath = path.join(rootDir, 'bug-lab', 'RESULTS.md');
  fs.writeFileSync(resultsPath, lines.join('\n'), 'utf8');
  console.log(`\nSaved ${resultsPath}`);
  console.log(
    `Recall=${(recall * 100).toFixed(1)}% Precision=${(precision * 100).toFixed(1)}% CleanFP=${totalFpClean}`,
  );

  if (totalFn > 0 || totalFpClean > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('bug-lab/score.ts error:', err);
  process.exit(1);
});
