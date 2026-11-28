import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AuditRunOutput, Session } from '@exposcope/core';
import {
  buildMarkdownSummary,
  buildSarif,
  generateHtmlReport,
  serializeAuditJson,
} from '../src/index.js';

const SECRET_ENV_KEY = 'ser.SuperSecretEnvKey999';

function makeFixture(): { run: AuditRunOutput; sessions: Session[] } {
  const run: AuditRunOutput = {
    schemaVersion: '1.0.0',
    runId: 'test-run-1',
    generatedAt: '2026-11-26T08:00:00Z',
    flagsmithApiUrl: 'http://localhost:8000/api/v1/',
    appBaseUrl: 'http://localhost:5173',
    overallScore: 34,
    cliCallsCount: 42,
    coExposureFindings: [],
    experiments: [
      {
        schemaVersion: '1.0.0',
        runId: 'test-run-1',
        timestamp: '2026-11-26T08:00:00Z',
        experimentId: 2,
        experimentName: 'Free shipping banner',
        feature: 'free_shipping_banner',
        sdkVersion: '12.6.0',
        score: 34,
        scoreBreakdown: [{ code: 'XS-01', weight: 0.6, rate: 0.58, penalty: 34.8 }],
        findings: [
          {
            code: 'XS-01',
            title: 'Diluted exposure',
            severity: 'high',
            feature: 'free_shipping_banner',
            affectedSessions: ['s1'],
            applicableSessions: 2,
            rate: 0.5,
            ratesByVariant: { banner: 1.0 },
            ratesByProfile: { 'no-scroll': 1.0 },
            evidence: { sessions: ['s1'] },
            explanation: `Exposure fired at load with X-Environment-Key: ${SECRET_ENV_KEY}`,
            fixHint: 'CM-1',
            locations: [
              {
                feature: 'free_shipping_banner',
                kind: 'getExperimentFlag',
                file: 'apps/brewbox/src/pages/HomePage.tsx',
                line: 33,
                column: 5,
              },
            ],
          },
        ],
        dilution: { banner: 0.58, control: 0 },
        correctedEffect: {
          metricName: 'checkout_completed',
          measuredLift: 0.031,
          ciLow: -0.02,
          ciHigh: 0.084,
          chanceToWin: 0.71,
          dilutionRate: 0.58,
          correctedLift: 0.0738,
          assumptions: ['Unexposed users behave like control.'],
          disclaimer: 'Not tested for significance.',
        },
        thresholdsUsed: {
          visibleRatio: 0.5,
          visibleMs: 500,
          flickerMs: 100,
          failBelowScore: 80,
          profileWeights: { 'no-scroll': 0.4, half: 0.4, full: 0.2 },
        },
      },
    ],
  };

  const sessions: Session[] = [
    {
      sessionId: 's1',
      runId: 'test-run-1',
      identity: { id: 'xs-test-1', feature: 'free_shipping_banner', expected: 'banner' },
      profile: 'no-scroll',
      route: '/',
      flagsSource: 'server',
      flagsFetches: [
        {
          t: 100,
          url: 'http://localhost:8000/api/v1/identities/',
          status: 200,
          source: 'server',
          flags: {},
        },
      ],
      events: [
        {
          event: '$flag_exposure',
          feature_name: 'free_shipping_banner',
          identifier: 'xs-test-1',
          value: 'banner',
          traits: null,
          metadata: { experiment_id: 2, sdk_version: '12.6.0' },
          timestamp: 1200,
          sentAt: 1300,
          phase: 'natural',
          delivered: true,
        },
      ],
      visibility: [
        {
          feature: 'free_shipping_banner',
          variant: 'banner',
          firstPaint: 140,
          inViewMs: 0,
          maxRatio: 0,
          existsInDom: true,
        },
      ],
      frames: [],
      console: [],
      startedAt: 1000,
      endedAt: 5000,
      navigationStartMs: 1000,
    },
  ];
  return { run, sessions };
}

describe('Phase 4 reports (HTML, SARIF, Markdown, JSON, redaction)', () => {
  it('generates offline HTML report with redaction and light/dark support', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'exposcope-rep-'));
    const { run, sessions } = makeFixture();
    const htmlPath = generateHtmlReport({ run, sessions, runDir: tmp, secrets: [SECRET_ENV_KEY] });
    const html = fs.readFileSync(htmlPath, 'utf8');
    expect(html).toContain('Free shipping banner');
    expect(html).toContain('34/100');
    expect(html).toContain('toggleTheme()');
    expect(html).not.toContain('https://cdn');
    expect(html).not.toContain(SECRET_ENV_KEY);
  });

  it('produces valid SARIF 2.1.0 with located file and line', () => {
    const { run } = makeFixture();
    const sarif = buildSarif(run);
    expect(sarif.version).toBe('2.1.0');
    expect(sarif.runs[0]?.results[0]?.ruleId).toBe('XS-01');
    expect(sarif.runs[0]?.results[0]?.locations[0]?.physicalLocation.artifactLocation.uri).toBe(
      'apps/brewbox/src/pages/HomePage.tsx',
    );
    expect(sarif.runs[0]?.results[0]?.locations[0]?.physicalLocation.region.startLine).toBe(33);
  });

  it('keeps Markdown PR summary under 25 lines and redacts JSON output', () => {
    const { run } = makeFixture();
    const md = buildMarkdownSummary(run);
    expect(md.split('\n').length).toBeLessThanOrEqual(25);
    expect(md).toContain('XS-01');
    const json = serializeAuditJson(run, [SECRET_ENV_KEY]);
    expect(json).not.toContain(SECRET_ENV_KEY);
  });
});
