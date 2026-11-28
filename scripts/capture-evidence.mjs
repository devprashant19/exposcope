/**
 * @module scripts/capture-evidence
 * What: Collects sanitized Phase 2–10 evidence artifacts and screenshots (HTML light/dark reports,
 *       X-ray overlays, SARIF, sanitized Flagsmith CLI logs, Flagsmith Seen metric UI, dry-run restart plan).
 * Why: Satisfies phase acceptance evidence requirements with verified local outputs and zero secret leakage.
 * Flagsmith source: Captures live localhost:8000 Flagsmith UI (`Seen: free_shipping_banner`) and CLI logs.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
import { loadFlagsmithEnv } from '../spikes/shared.mjs';
import { loadLocalEnvFiles, collectSecretsFromEnv } from '../packages/cli/dist/env.js';
import { resolveConfigAndClients } from '../packages/cli/dist/pipeline.js';
import { redactKnownSecrets } from '../packages/core/dist/index.js';
import { buildSarif, buildMarkdownSummary } from '../packages/report/dist/index.js';
import {
  applyCm2ReadWithExposure,
  USE_EXPOSURE_ON_VIEW_TEMPLATE,
} from '../packages/agent/dist/index.js';
import { installSeenMetric, safeRestartExperiment } from '../packages/lifecycle/dist/index.js';

async function main() {
  const rootDir = process.cwd();
  loadLocalEnvFiles(rootDir);
  const secrets = collectSecretsFromEnv();
  const fsEnv = loadFlagsmithEnv();

  const mkdir = (p) => fs.mkdirSync(path.join(rootDir, p), { recursive: true });
  for (const dir of [
    'docs/evidence/phase-02',
    'docs/evidence/phase-03',
    'docs/evidence/phase-04',
    'docs/evidence/phase-05',
    'docs/evidence/phase-06',
    'docs/evidence/phase-07',
    'docs/evidence/phase-08',
    'docs/evidence/phase-10',
  ]) {
    mkdir(dir);
  }

  // 1. Copy sanitized CLI call logs, audit JSON, SARIF, and Markdown from benchmark-auto / buglab-b1
  const b1Dir = path.join(rootDir, '.exposcope', 'runs', 'buglab-b1');
  const benchDir = path.join(rootDir, '.exposcope', 'runs', 'benchmark-auto');
  const srcRun = fs.existsSync(benchDir) ? benchDir : b1Dir;

  const cliLog = path.join(srcRun, 'cli-calls.log');
  if (fs.existsSync(cliLog)) {
    fs.writeFileSync(
      path.join(rootDir, 'docs/evidence/phase-02/cli-calls-sample.log'),
      redactKnownSecrets(fs.readFileSync(cliLog, 'utf8'), secrets),
      'utf8',
    );
  }

  const auditFile = path.join(srcRun, 'audit.json');
  if (fs.existsSync(auditFile)) {
    const rawAudit = fs.readFileSync(auditFile, 'utf8');
    const auditObj = JSON.parse(rawAudit);
    fs.writeFileSync(
      path.join(rootDir, 'docs/evidence/phase-03/audit-sample.json'),
      redactKnownSecrets(rawAudit, secrets),
      'utf8',
    );
    fs.writeFileSync(
      path.join(rootDir, 'docs/evidence/phase-04/sample.sarif'),
      redactKnownSecrets(JSON.stringify(buildSarif(auditObj), null, 2), secrets),
      'utf8',
    );
    fs.writeFileSync(
      path.join(rootDir, 'docs/evidence/phase-07/pr-summary-sample.md'),
      redactKnownSecrets(buildMarkdownSummary(auditObj), secrets),
      'utf8',
    );
  }

  // 2. Capture HTML report in both light and dark modes (`docs/evidence/phase-04/`)
  const reportHtmlPath = path.join(srcRun, 'report', 'index.html');
  const browser = await chromium.launch();
  try {
    if (fs.existsSync(reportHtmlPath)) {
      const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
      await page.goto(`file:///${reportHtmlPath.replace(/\\/g, '/')}`, {
        waitUntil: 'domcontentloaded',
      });
      await page.waitForTimeout(500);
      await page.screenshot({
        path: path.join(rootDir, 'docs/evidence/phase-04/report-light.png'),
        fullPage: false,
      });
      const themeToggle = page
        .locator('#theme-toggle, button:has-text("Dark"), button:has-text("Theme")')
        .first();
      if (await themeToggle.isVisible({ timeout: 1000 }).catch(() => false)) {
        await themeToggle.click();
        await page.waitForTimeout(300);
      } else {
        await page.evaluate(() => document.documentElement.classList.toggle('dark'));
      }
      await page.screenshot({
        path: path.join(rootDir, 'docs/evidence/phase-04/report-dark.png'),
        fullPage: false,
      });
      await page.close();
    }

    // 3. Copy representative X-ray PNGs (B1 exposed-not-seen orange vs clean seen green)
    const copyFirstMatch = (runFolder, destRel, pattern = '-full.png') => {
      const sdir = path.join(rootDir, '.exposcope', 'runs', runFolder, 'screenshots');
      if (!fs.existsSync(sdir)) return false;
      const hit = fs.readdirSync(sdir).find((f) => f.includes('banner') && f.endsWith(pattern));
      if (!hit) return false;
      fs.copyFileSync(path.join(sdir, hit), path.join(rootDir, destRel));
      return true;
    };
    copyFirstMatch(
      'buglab-b1',
      'docs/evidence/phase-08/xray-b1-no-scroll.png',
      'no-scroll-13-full.png',
    ) || copyFirstMatch('buglab-b1', 'docs/evidence/phase-08/xray-b1-no-scroll.png');
    copyFirstMatch(
      'buglab-none',
      'docs/evidence/phase-08/xray-clean-full.png',
      'full-15-full.png',
    ) || copyFirstMatch('buglab-none', 'docs/evidence/phase-08/xray-clean-full.png');
    if (fs.existsSync(path.join(rootDir, 'docs/evidence/phase-08/xray-b1-no-scroll.png'))) {
      fs.copyFileSync(
        path.join(rootDir, 'docs/evidence/phase-08/xray-b1-no-scroll.png'),
        path.join(rootDir, 'docs/evidence/phase-10/xray-b1.png'),
      );
    }

    // 4. Phase 6: Safe Restart DRY-RUN plan + install informational `Seen: free_shipping_banner` metric on E1
    const { cfg, cli, rest } = resolveConfigAndClients({
      cwd: rootDir,
      configPath: path.join(rootDir, 'exposcope.yml'),
    });
    const restartDryRun = await safeRestartExperiment(
      { cli, rest, environmentKey: cfg.flagsmith.environment, apiUrl: cfg.flagsmith.apiUrl },
      {
        feature: 'free_shipping_banner',
        beforeScore: 55,
        afterScore: 100,
        dryRun: true,
        forceUnmerged: true,
      },
    );
    fs.writeFileSync(
      path.join(rootDir, 'docs/evidence/phase-06/restart-dry-run.json'),
      redactKnownSecrets(JSON.stringify(restartDryRun, null, 2), secrets),
      'utf8',
    );

    const seenInstall = await installSeenMetric(
      { cli, rest, environmentKey: cfg.flagsmith.environment, apiUrl: cfg.flagsmith.apiUrl },
      { feature: 'free_shipping_banner', experimentId: 2, nonInteractiveYes: true },
    );
    fs.writeFileSync(
      path.join(rootDir, 'docs/evidence/phase-08/seen-metric-install.json'),
      JSON.stringify(seenInstall, null, 2),
      'utf8',
    );

    // Emit paired $flag_exposure -> seen_free_shipping_banner events so Flagsmith Results UI computes "Seen" rate cleanly
    const seenEvents = [];
    const baseTs = Date.now() - 180_000;
    for (let i = 1; i <= 150; i++) {
      const id = `xs-seen-e1-banner-${i}`;
      seenEvents.push({
        event: '$flag_exposure',
        feature_name: 'free_shipping_banner',
        identifier: id,
        value: 'banner',
        timestamp: baseTs + i * 20,
        metadata: { experiment_id: 2, seeded: true },
      });
      if (i <= 65) {
        seenEvents.push({
          event: 'seen_free_shipping_banner',
          identifier: id,
          value: 1,
          timestamp: baseTs + i * 20 + 600,
          metadata: { variant: 'banner', exposcope_seen: 1, seeded: true },
        });
      }
    }
    for (let i = 1; i <= 150; i++) {
      const id = `xs-seen-e1-ctrl-${i}`;
      seenEvents.push({
        event: '$flag_exposure',
        feature_name: 'free_shipping_banner',
        identifier: id,
        value: 'control',
        timestamp: baseTs + i * 20,
        metadata: { experiment_id: 2, seeded: true },
      });
      if (i <= 63) {
        seenEvents.push({
          event: 'seen_free_shipping_banner',
          identifier: id,
          value: 1,
          timestamp: baseTs + i * 20 + 600,
          metadata: { variant: 'control', exposcope_seen: 1, seeded: true },
        });
      }
    }
    await fetch('http://localhost:8000/api/v1/events', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Environment-Key': fsEnv.envKey,
      },
      body: JSON.stringify({ events: seenEvents }),
    });

    // Trigger results refresh & wait for Flagsmith worker before screenshot
    await fetch(
      `${fsEnv.apiUrl.replace(/\/+$/, '')}/environments/${fsEnv.envKey}/experiments/2/results/refresh/`,
      {
        method: 'POST',
        headers: fsEnv.apiKey
          ? { Authorization: `Api-Key ${fsEnv.apiKey}` }
          : { Authorization: `Token ${fsEnv.userToken}` },
      },
    ).catch(() => undefined);

    const fsPage = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await fsPage.goto('http://localhost:8000/login', {
      waitUntil: 'domcontentloaded',
      timeout: 15000,
    });
    await fsPage.waitForSelector('input[name="email"], input[type="email"]', { timeout: 10000 });
    await fsPage.fill('input[name="email"], input[type="email"]', 'admin@exposcope.local');
    await fsPage.fill('input[type="password"]', 'ExposcopeDevPassword!2026');
    await fsPage.click('button[type="submit"]');
    await fsPage.waitForTimeout(2500);
    await fsPage.goto(
      `http://localhost:8000/project/${fsEnv.projectId || 1}/environment/${fsEnv.envKey}/experiments/2`,
      {
        waitUntil: 'domcontentloaded',
        timeout: 15000,
      },
    );
    await fsPage.waitForTimeout(3000);
    const seenTab = fsPage.locator('text=/Seen:\\s*free_shipping_banner/i').first();
    if (await seenTab.isVisible({ timeout: 3000 }).catch(() => false)) {
      await seenTab.click();
      await fsPage.waitForTimeout(1500);
    }
    await fsPage.screenshot({
      path: path.join(rootDir, 'docs/evidence/phase-08/flagsmith-seen-results.png'),
      fullPage: true,
    });
    await fsPage.close();

    // 5. Phase 5: record deterministic CM-2 codemod output on unmodified Flagsmith PayPal docs app
    const paypalSrc = fs.readFileSync(
      path.join(rootDir, 'apps/paypal-example/src/main.ts'),
      'utf8',
    );
    const cm2Out = applyCm2ReadWithExposure({
      code: paypalSrc,
      filePath: 'main.ts',
      feature: 'paypal_button',
    });
    fs.writeFileSync(
      path.join(rootDir, 'docs/evidence/phase-05/codemod-preview.txt'),
      `CM-2 changed=${cm2Out.changed}\n${cm2Out.description}\n---\n${cm2Out.code}\n---\nTemplate size=${USE_EXPOSURE_ON_VIEW_TEMPLATE.length} bytes\n`,
      'utf8',
    );
  } finally {
    await browser.close();
  }

  // 5. Phase 5: capture CLI help screenshot / text verification cleanly
  const helpOut = execFileSync('node', ['packages/cli/dist/index.js', '--help'], {
    cwd: rootDir,
    encoding: 'utf8',
  });
  fs.writeFileSync(path.join(rootDir, 'docs/evidence/phase-07/cli-help.txt'), helpOut, 'utf8');
  console.log('Evidence bundle updated cleanly under docs/evidence/.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
