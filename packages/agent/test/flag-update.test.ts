import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { AuditRunOutput } from '@exposcope/core';
import { applyFixFlagUpdates, buildPrBody, runFixWorkflow } from '../src/index.js';

function makeMinimalAudit(): AuditRunOutput {
  return {
    schemaVersion: '1.0',
    runId: 'flag-update-test',
    timestamp: new Date().toISOString(),
    flagsmithApiUrl: 'http://localhost:8000/api/v1/',
    appBaseUrl: 'http://localhost:5173',
    overallScore: 60,
    experiments: [
      {
        feature: 'free_shipping_banner',
        experimentId: 2,
        experimentName: 'Free shipping banner',
        status: 'running',
        route: '/',
        variants: ['control', 'banner'],
        score: 60,
        scoreBreakdown: [],
        findings: [],
        biasEstimate: { observedLift: 0.03, correctedLift: 0.03, dilutionRate: 0, note: 'none' },
      },
    ],
  };
}

describe('Fix agent Flagsmith flag updates via flagsmith flag update', () => {
  it('routes approved updates through `flagsmith flag update`, prints exact undo command, and logs redacted audit entry', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xs-flag-upd-'));
    const auditLogPath = path.join(tmpDir, 'audit.log');
    const flagUpdate = vi.fn().mockResolvedValue({
      args: ['flag', 'update', 'free_shipping_banner', '--disable', '--yes'],
      command:
        'flagsmith flag update free_shipping_banner -e "$FLAGSMITH_ENVIRONMENT_KEY" --disable --yes',
      stdout: 'Updated',
    });
    const flagGet = vi.fn().mockResolvedValue({
      enabled: true,
      value: 'control',
      variants: [{ key: 'banner', weight: 50 }],
    });
    const restFallback = vi.fn();
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    try {
      const results = await applyFixFlagUpdates({
        flagUpdates: [{ feature: 'free_shipping_banner', disable: true, weights: { banner: 0 } }],
        flagsmithCli: {
          isAvailable: vi.fn().mockResolvedValue(true),
          flagGet,
          flagUpdate,
        },
        flagUpdateRestFn: restFallback,
        environmentKey: 'secret-env-key-999',
        nonInteractiveYes: true,
        auditLogPath,
      });

      expect(results).toHaveLength(1);
      expect(results[0]!.applied).toBe(true);
      expect(results[0]!.via).toBe('flagsmith-cli');
      expect(results[0]!.undoCommand).toBe(
        'flagsmith flag update free_shipping_banner -e "$FLAGSMITH_ENVIRONMENT_KEY" --enable --weight banner=50 --yes',
      );
      expect(flagUpdate).toHaveBeenCalledTimes(1);
      expect(restFallback).not.toHaveBeenCalled();

      const printed = logSpy.mock.calls.flat().join('\n');
      expect(printed).toContain(
        'Undo command: flagsmith flag update free_shipping_banner -e "$FLAGSMITH_ENVIRONMENT_KEY" --enable --weight banner=50 --yes',
      );
      expect(printed).not.toContain('secret-env-key-999');

      const auditLog = fs.readFileSync(auditLogPath, 'utf8');
      expect(auditLog).toContain('flagsmith-flag-update');
      expect(auditLog).not.toContain('secret-env-key-999');
    } finally {
      logSpy.mockRestore();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('refuses flag updates in CI mode even when nonInteractiveYes is true', async () => {
    const flagUpdate = vi.fn();
    const restFallback = vi.fn();
    const results = await applyFixFlagUpdates({
      flagUpdates: [{ feature: 'free_shipping_banner', disable: true }],
      flagsmithCli: {
        isAvailable: vi.fn().mockResolvedValue(true),
        flagUpdate,
      },
      flagUpdateRestFn: restFallback,
      ciMode: true,
      nonInteractiveYes: true,
    });

    expect(results[0]!.applied).toBe(false);
    expect(flagUpdate).not.toHaveBeenCalled();
    expect(restFallback).not.toHaveBeenCalled();
  });

  it('falls back to REST when Flagsmith CLI is unavailable and still prints exact undo command', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xs-flag-rest-'));
    const flagUpdate = vi.fn();
    const restFallback = vi.fn().mockResolvedValue(undefined);
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    try {
      const res = await runFixWorkflow({
        rootDir: tmpDir,
        audit: makeMinimalAudit(),
        skipBranch: true,
        skipVerifyCmds: true,
        nonInteractiveYes: true,
        flagUpdates: [{ feature: 'free_shipping_banner', enable: true }],
        flagsmithCli: {
          isAvailable: vi.fn().mockResolvedValue(false),
          flagUpdate,
        },
        flagUpdateRestFn: restFallback,
      });

      expect(res.appliedFlagUpdates).toHaveLength(1);
      expect(res.appliedFlagUpdates![0]!.applied).toBe(true);
      expect(res.appliedFlagUpdates![0]!.via).toBe('flagsmith-rest');
      expect(res.appliedFlagUpdates![0]!.undoCommand).toBe(
        'flagsmith flag update free_shipping_banner -e "$FLAGSMITH_ENVIRONMENT_KEY" --disable --yes',
      );
      expect(flagUpdate).not.toHaveBeenCalled();
      expect(restFallback).toHaveBeenCalledTimes(1);

      const prBody = buildPrBody({
        audit: makeMinimalAudit(),
        appliedFixes: [],
        manualSteps: [],
        appliedFlagUpdates: res.appliedFlagUpdates,
      });
      expect(prBody).toContain('### Flagsmith Flag Updates');
      expect(prBody).toContain(
        'Undo: `flagsmith flag update free_shipping_banner -e "$FLAGSMITH_ENVIRONMENT_KEY" --disable --yes`',
      );
    } finally {
      logSpy.mockRestore();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
