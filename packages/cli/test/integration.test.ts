/**
 * @module exposcope/test/integration
 * What: Live Playwright + self-hosted Flagsmith integration tests (enabled when `EXPOSCOPE_LIVE_TEST=1`)
 *       verifying CLI `exposcope run`, offline HTML report generation, X-ray overlays, redaction,
 *       and `@exposcope/test` matchers against Brewbox (`apps/brewbox`).
 * Why: Proves real end-to-end correctness across Flagsmith, CLI v2, browser SDK, and Playwright.
 * Flagsmith source: Live `localhost:8000` Flagsmith `2.295.2` + Brewbox experiments E1 & E2.
 */

import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { describe, expect, it } from 'vitest';
import { loadLocalEnvFiles, collectSecretsFromEnv } from '../src/env.js';
import { ensureAppServerRunning, resolveConfigAndClients, runAuditPipeline } from '../src/pipeline.js';
import { capturePageExposures, exposureMatchers } from '@exposcope/test';

const runLive = process.env.EXPOSCOPE_LIVE_TEST === '1';

describe.skipIf(!runLive)('Live Brewbox + Self-Hosted Flagsmith E2E', () => {
  it(
    'detects B1 diluted exposure, passes ?lab=none cleanly, generates <15MB HTML report with X-ray & redaction, and satisfies @exposcope/test matchers',
    async () => {
      const rootDir = path.resolve(import.meta.dirname, '../../..');
      loadLocalEnvFiles(rootDir);
      const envKey = process.env.FLAGSMITH_ENVIRONMENT_KEY ?? '';
      expect(envKey.length).toBeGreaterThan(5);

      const { cfg } = resolveConfigAndClients({ cwd: rootDir, configPath: path.join(rootDir, 'exposcope.yml') });
      const appSrv = await ensureAppServerRunning(cfg, rootDir, false);
      try {
        // 1. Live buggy audit (B1 diluted exposure)
        const buggy = await runAuditPipeline({
          cwd: rootDir,
          configPath: path.join(rootDir, 'exposcope.yml'),
          runId: 'e2e-live-b1',
          feature: 'free_shipping_banner',
          all: false,
          profiles: ['no-scroll', 'full'],
          identitiesPerVariant: 2,
          xray: true,
          noLlm: true,
          noStart: true,
          queryExtra: 'lab=B1',
        });

        const e1Bug = buggy.audit.experiments[0]!;
        expect(e1Bug.findings.some((f) => f.code === 'XS-01')).toBe(true);
        expect(fs.existsSync(buggy.reportIndexPath)).toBe(true);
        const reportHtml = fs.readFileSync(buggy.reportIndexPath, 'utf8');
        expect(reportHtml).not.toContain(envKey);
        expect(fs.statSync(buggy.reportIndexPath).size).toBeLessThan(15 * 1024 * 1024);

        // Verify X-ray overlay screenshot exists and Flagsmith CLI calls log recorded calls
        expect(buggy.cliCallsCount).toBeGreaterThan(0);
        const anyXray = buggy.sessions.find((s) => s.screenshots?.xrayOverlay);
        expect(anyXray?.screenshots?.xrayOverlay).toBeTruthy();

        // 2. Live clean audit (?lab=none)
        const clean = await runAuditPipeline({
          cwd: rootDir,
          configPath: path.join(rootDir, 'exposcope.yml'),
          runId: 'e2e-live-clean',
          feature: 'free_shipping_banner',
          all: false,
          profiles: ['no-scroll', 'full'],
          identitiesPerVariant: 2,
          xray: false,
          noLlm: true,
          noStart: true,
          queryExtra: 'lab=none',
        });
        expect(clean.audit.overallScore).toBe(100);
        expect(clean.audit.experiments[0]!.findings.filter((f) => f.severity !== 'info')).toHaveLength(0);

        // 3. Real Playwright page check with @exposcope/test matchers
        const secrets = collectSecretsFromEnv();
        expect(secrets.length).toBeGreaterThan(0);
        const browser = await chromium.launch();
        try {
          const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
          const capture = capturePageExposures(page);
          await page.goto(`${cfg.app.baseUrl}/?fs_identity=xs-e2e-matcher-1&lab=none`, {
            waitUntil: 'domcontentloaded',
          });
          await page.waitForSelector('.desktop-promo-section [data-flag="free_shipping_banner"]', {
            state: 'attached',
            timeout: 10000,
          });
          await page.waitForTimeout(700);
          const beforeRes = await exposureMatchers.toRecordExposureBeforeVisible(
            { page, capture },
            'free_shipping_banner',
          );
          expect(beforeRes.pass).toBe(false);

          const afterRes = await exposureMatchers.toRecordExposureWhenVisible(
            { page, capture },
            'free_shipping_banner',
            { dwellMs: 700, timeoutMs: 3000 },
          );
          expect(afterRes.pass).toBe(true);
          capture.dispose();
        } finally {
          await browser.close();
        }
      } finally {
        await appSrv.stop();
      }
    },
    120000,
  );
});
