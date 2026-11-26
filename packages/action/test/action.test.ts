/**
 * @module @exposcope/action/test
 * What: Unit tests for GitHub Action read-only CI gate (`runAction`), SARIF output, secret redaction, and PR comment marker.
 * Why: Ensures CI pipelines accurately pass/fail on score threshold and never leak keys in PR comments/SARIF.
 * Flagsmith source: Validates read-only `--ci` artifact generation contract.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { COMMENT_MARKER, runAction } from '../src/index.js';
import type { AuditRunOutput } from '@exposcope/core';

function sampleRun(score: number): AuditRunOutput {
  return {
    schemaVersion: '1.0.0',
    runId: 'ci-1',
    generatedAt: '2026-11-26T00:00:00.000Z',
    flagsmithApiUrl: 'http://localhost:8000/api/v1/',
    appBaseUrl: 'http://localhost:5173',
    overallScore: score,
    coExposureFindings: [],
    cliCallsCount: 4,
    experiments: [
      {
        schemaVersion: '1.0.0',
        runId: 'ci-1',
        timestamp: '2026-11-26T00:00:00.000Z',
        experimentId: 2,
        experimentName: 'Banner',
        feature: 'free_shipping_banner',
        score,
        scoreBreakdown: [],
        findings:
          score < 80
            ? [
                {
                  code: 'XS-01',
                  title: 'Diluted Exposure',
                  severity: 'high',
                  feature: 'free_shipping_banner',
                  affectedSessions: ['s1'],
                  applicableSessions: 1,
                  rate: 0.7,
                  evidence: { sessions: ['s1'] },
                  explanation: 'Diluted exposure carrying SECRET_KEY_TO_HIDE',
                  fixHint: 'CM-1',
                },
              ]
            : [],
        dilution: { banner: score < 80 ? 0.7 : 0 },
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
}

describe('@exposcope/action', () => {
  it('writes redacted SARIF & markdown PR comment and fails below threshold', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'xs-action-'));
    const auditPath = path.join(tmp, 'audit.json');
    fs.writeFileSync(auditPath, JSON.stringify(sampleRun(58)), 'utf8');

    let postedComment = '';
    const failRes = await runAction({
      auditPath,
      failBelowScore: 80,
      secrets: ['SECRET_KEY_TO_HIDE'],
      commentUpsertFn: async (body) => {
        postedComment = body;
      },
    });

    expect(failRes.passed).toBe(false);
    expect(failRes.score).toBe(58);
    expect(failRes.findingsCount).toBe(1);
    expect(postedComment).toContain(COMMENT_MARKER);
    expect(postedComment).toContain('XS-01');
    const sarif = fs.readFileSync(failRes.sarifPath, 'utf8');
    expect(sarif).not.toContain('SECRET_KEY_TO_HIDE');
    expect(sarif).toContain('[REDACTED]');

    fs.writeFileSync(auditPath, JSON.stringify(sampleRun(96)), 'utf8');
    const passRes = await runAction({ auditPath, failBelowScore: 80, postComment: false });
    expect(passRes.passed).toBe(true);
    expect(passRes.findingsCount).toBe(0);
  });
});
