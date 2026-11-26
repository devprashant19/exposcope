import { chromium } from 'playwright';
import { loadFlagsmithEnv } from './shared.mjs';

const cfg = loadFlagsmithEnv();
const baseUrl = (cfg.cliApiUrl || 'http://localhost:8000').replace(/\/+$/, '');
const projectId = cfg.projectId || '1';
const targetUrl = `${baseUrl}/project/${projectId}/environment/${cfg.envKey}/experiments/2`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.goto(`${baseUrl}/login`, { waitUntil: 'domcontentloaded', timeout: 15000 });
await page.waitForSelector('input[name="email"], input[type="email"]', { timeout: 10000 });
await page.fill('input[name="email"], input[type="email"]', 'admin@exposcope.local');
await page.fill('input[name="password"], input[type="password"]', 'ExposcopeDevPassword!2026');
await page.click('button[type="submit"]');
await page.waitForTimeout(3000);

await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 15000 });
await page.waitForTimeout(4000);
await page.screenshot({ path: 'docs/evidence/phase-01/flagsmith-e1-results.png', fullPage: true });
await browser.close();
console.log('Saved docs/evidence/phase-01/flagsmith-e1-results.png ->', page.url());
