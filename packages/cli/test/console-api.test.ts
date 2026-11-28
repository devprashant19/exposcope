/**
 * @module exposcope/test/console-api
 * What: Unit + HTTP tests for the Exposcope Console data layer (`console-api.ts`) and the `exposcope ui`
 *       server (`ui.ts`): run summaries, per-feature trend, capped + redacted sessions, bug-lab scoring,
 *       run-id validation / path traversal, SPA fallback, SSE relay status, and the SVG sparkline.
 * Why: The console renders only real `.exposcope/runs` data, so every mapping it relies on is pinned here.
 * Flagsmith source: fixtures mirror `audit.json` / `sessions.ndjson` written by `exposcope run`.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AuditRunOutput, Session } from '@exposcope/core';
import {
  buildFeatureTrend,
  buildLab,
  classifyRun,
  isValidRunId,
  listRuns,
  readSessions,
  scoreLabCase,
} from '../src/console-api.js';
import { startUiServer } from '../src/ui.js';
import { renderSparklineSvg } from '../src/trend.js';

const SECRET = 'ser.TopSecretEnvKey12345'; // gitleaks:allow (fake key: tests that redaction removes it)

function audit(
  runId: string,
  generatedAt: string,
  feature: string,
  score: number,
  codes: string[] = [],
): AuditRunOutput {
  return {
    schemaVersion: '1.0.0',
    runId,
    generatedAt,
    flagsmithApiUrl: 'http://localhost:8000/api/v1/',
    appBaseUrl: 'http://localhost:5173',
    overallScore: score,
    coExposureFindings: [],
    cliCallsCount: 4,
    experiments: [
      {
        schemaVersion: '1.0.0',
        runId,
        timestamp: generatedAt,
        experimentId: 2,
        experimentName: 'Free shipping banner',
        feature,
        score,
        scoreBreakdown: [],
        findings: codes.map((code) => ({
          code: code as 'XS-01',
          title: code,
          severity: 'high' as const,
          feature,
          affectedSessions: ['s1'],
          applicableSessions: 2,
          rate: 0.5,
          evidence: {},
          explanation: 'x',
          fixHint: 'CM-1' as const,
        })),
        dilution: { control: 0.2, banner: 0.8 },
        thresholdsUsed: {
          visibleRatio: 0.5,
          visibleMs: 500,
          flickerMs: 100,
          failBelowScore: 80,
          profileWeights: {},
        },
      },
    ],
  };
}

function session(id: string, runId: string): Session {
  return {
    sessionId: id,
    runId,
    identity: { id: 'xs-1', feature: 'free_shipping_banner', expected: 'banner' },
    profile: 'no-scroll',
    route: '/',
    flagsSource: 'server',
    flagsFetches: [],
    events: [],
    visibility: [],
    frames: [],
    console: [{ t: 1, level: 'log', text: `X-Environment-Key: ${SECRET}` }],
    startedAt: 0,
    endedAt: 1000,
    navigationStartMs: 0,
  };
}

function makeRunsDir(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'xs-console-'));
  const runs = path.join(root, '.exposcope', 'runs');
  const write = (a: AuditRunOutput, sessions: Session[] = []) => {
    const dir = path.join(runs, a.runId);
    fs.mkdirSync(path.join(dir, 'screenshots'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'audit.json'), JSON.stringify(a));
    fs.writeFileSync(
      path.join(dir, 'sessions.ndjson'),
      sessions.map((s) => JSON.stringify(s)).join('\n') + '\n',
    );
    fs.writeFileSync(path.join(dir, 'screenshots', 'a.png'), 'png');
  };
  write(audit('buglab-b1', '2026-11-26T10:00:00Z', 'free_shipping_banner', 57, ['XS-01']), [
    session('s1', 'buglab-b1'),
    session('s2', 'buglab-b1'),
    session('s3', 'buglab-b1'),
  ]);
  write(audit('buglab-none', '2026-11-26T11:00:00Z', 'free_shipping_banner', 100));
  write(audit('e2e-live-b1', '2026-11-26T09:00:00Z', 'free_shipping_banner', 40, ['XS-01']));
  fs.mkdirSync(path.join(root, 'bug-lab'), { recursive: true });
  fs.writeFileSync(
    path.join(root, 'bug-lab', 'ground-truth.json'),
    JSON.stringify({
      app: 'brewbox',
      version: 1,
      cases: [
        { lab: 'B1', expect: [{ code: 'XS-01', feature: 'free_shipping_banner' }] },
        { lab: 'B2', expect: [{ code: 'XS-02', feature: 'free_shipping_banner' }] },
        { lab: 'none', expect: [] },
      ],
    }),
  );
  return runs;
}

describe('console API data mapping', () => {
  it('validates run ids and classifies run kinds', () => {
    expect(isValidRunId('buglab-b1')).toBe(true);
    expect(isValidRunId('../etc')).toBe(false);
    expect(isValidRunId('a/b')).toBe(false);
    expect(isValidRunId('..')).toBe(false);
    expect(classifyRun('buglab-b3')).toBe('bug-lab');
    expect(classifyRun('e2e-live-clean')).toBe('e2e');
    expect(classifyRun('fixed-branch-verify')).toBe('verify');
  });

  it('lists runs newest first with summaries and an oldest-first per-feature trend', () => {
    const runs = makeRunsDir();
    const out = listRuns(runs, [SECRET]);
    expect(out.runs.map((r) => r.runId)).toEqual(['buglab-none', 'buglab-b1', 'e2e-live-b1']);
    const b1 = out.runs.find((r) => r.runId === 'buglab-b1')!;
    expect(b1.kind).toBe('bug-lab');
    expect(b1.sessionCount).toBe(3);
    expect(b1.screenshotCount).toBe(1);
    expect(b1.experiments[0]).toMatchObject({
      score: 57,
      issueCodes: ['XS-01'],
      dilutionMax: 0.8,
      worstSeverity: 'high',
    });
    expect(out.trend.free_shipping_banner!.map((p) => p.score)).toEqual([40, 57, 100]);
    expect(buildFeatureTrend([])).toEqual({});
  });

  it('caps sessions and redacts secrets before they reach the browser', () => {
    const runs = makeRunsDir();
    const out = readSessions(runs, 'buglab-b1', { limit: 2, secrets: [SECRET] })!;
    expect(out.total).toBe(3);
    expect(out.returned).toBe(2);
    expect(out.truncated).toBe(true);
    expect(JSON.stringify(out.sessions)).not.toContain(SECRET);
    expect(readSessions(runs, '../buglab-b1')).toBeNull();
  });

  it('scores bug-lab cases with the bug-lab/score.ts rule', () => {
    const b1 = scoreLabCase(
      { lab: 'B1', expect: [{ code: 'XS-01', feature: 'free_shipping_banner' }] },
      audit('buglab-b1', 't', 'free_shipping_banner', 57, ['XS-01']),
    );
    expect(b1).toMatchObject({ tp: 1, fn: 0, fp: 0, passed: true });
    const extra = scoreLabCase(
      { lab: 'B1', expect: [{ code: 'XS-01', feature: 'free_shipping_banner' }] },
      audit('buglab-b1', 't', 'free_shipping_banner', 30, ['XS-01', 'XS-07']),
    );
    expect(extra).toMatchObject({ tp: 1, fp: 1, passed: true });
    const clean = scoreLabCase(
      { lab: 'none', expect: [] },
      audit('buglab-none', 't', 'free_shipping_banner', 60, ['XS-03']),
    );
    expect(clean).toMatchObject({ fp: 1, passed: false, clean: true });
    const missing = scoreLabCase(
      { lab: 'B9', expect: [{ code: 'XS-09', feature: 'checkout_cta_copy' }] },
      null,
    );
    expect(missing).toMatchObject({ hasRun: false, fn: 1, passed: false });

    const lab = buildLab(
      {
        app: 'brewbox',
        cases: [
          { lab: 'B1', expect: [{ code: 'XS-01', feature: 'f' }] },
          { lab: 'none', expect: [] },
        ],
      },
      (id) => (id === 'buglab-b1' ? audit(id, 't', 'f', 57, ['XS-01']) : audit(id, 't', 'f', 100)),
    );
    expect(lab.totals).toMatchObject({
      tp: 1,
      fn: 0,
      fp: 0,
      recall: 1,
      precision: 1,
      cleanFp: 0,
      passed: 2,
    });
  });

  it('renders an SVG sparkline instead of ASCII blocks', () => {
    const svg = renderSparklineSvg([40, 57, 100], { label: 'Score' });
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg).toContain('<polyline');
    expect(svg).toContain('Score: 40, 57, 100');
    expect(svg).not.toMatch(/[▁▂▃▄▅▆▇█]/);
    expect(renderSparklineSvg([])).toBe('');
  });
});

describe('exposcope ui server', () => {
  it('serves the JSON API, run artifacts, SPA fallback and rejects traversal', async () => {
    const runs = makeRunsDir();
    const consoleDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xs-console-dist-'));
    fs.writeFileSync(
      path.join(consoleDir, 'index.html'),
      '<!doctype html><title>Exposcope Console</title><div id="root"></div>',
    );
    fs.mkdirSync(path.join(consoleDir, 'assets'));
    fs.writeFileSync(path.join(consoleDir, 'assets', 'app.js'), 'console.log(1)');
    const ui = await startUiServer({
      runsDir: runs,
      port: 0,
      consoleDir,
      watchUrl: 'http://127.0.0.1:9',
      secrets: [SECRET],
    });
    try {
      const list = (await (await fetch(`${ui.url}/api/runs`)).json()) as {
        runs: { runId: string }[];
      };
      expect(list.runs).toHaveLength(3);

      const one = (await (await fetch(`${ui.url}/api/runs/buglab-b1`)).json()) as AuditRunOutput;
      expect(one.overallScore).toBe(57);

      const sess = await (await fetch(`${ui.url}/api/runs/buglab-b1/sessions?limit=1`)).text();
      expect(JSON.parse(sess).returned).toBe(1);
      expect(sess).not.toContain(SECRET);

      const lab = (await (await fetch(`${ui.url}/api/lab`)).json()) as {
        totals: { tp: number; fn: number; cases: number };
      };
      expect(lab.totals).toMatchObject({ cases: 3, tp: 1, fn: 1 });

      expect((await fetch(`${ui.url}/api/runs/nope`)).status).toBe(404);
      expect((await fetch(`${ui.url}/api/runs/..%2F..%2Fetc`)).status).toBe(404); // decoded path never matches a run route
      expect((await fetch(`${ui.url}/api/runs/bad%20id`)).status).toBe(400);
      expect((await fetch(`${ui.url}/runs/..%2F..%2Fbug-lab%2Fground-truth.json`)).status).toBe(
        403,
      );
      expect((await fetch(`${ui.url}/runs/buglab-b1/screenshots/a.png`)).status).toBe(200);

      const live = (await (await fetch(`${ui.url}/api/live/status`)).json()) as { active: boolean };
      expect(live.active).toBe(false);
      expect((await fetch(`${ui.url}/api/live/events`)).status).toBe(503);

      const spa = await fetch(`${ui.url}/audits/buglab-b1`);
      expect(spa.status).toBe(200);
      expect(await spa.text()).toContain('Exposcope Console');
      expect((await fetch(`${ui.url}/assets/app.js`)).headers.get('cache-control')).toContain(
        'immutable',
      );
      expect((await fetch(`${ui.url}/assets/missing.js`)).status).toBe(404);
      expect(await (await fetch(`${ui.url}/legacy`)).text()).toContain('<svg');
      expect((await fetch(`${ui.url}/api/runs`, { method: 'POST' })).status).toBe(405);
    } finally {
      await ui.close();
    }
  });
});
