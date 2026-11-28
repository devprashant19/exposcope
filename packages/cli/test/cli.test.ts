/**
 * @module exposcope/test/cli
 * What: Unit and Phase 8 feature tests for the unified `exposcope` CLI, subpath exports (`./seen`, `./react`,
 *       `./test`), `--watch` SSE stream, `trend` sparklines, `record-server` intake, and `ui` server.
 * Why: Verifies CLI help surface, subcommands, and Phase 8 local servers cleanly in Vitest.
 * Flagsmith source: Validates SSR batch intake `{ events: [...] }` and non-mutating CI defaults.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseConfigYaml } from '@exposcope/core';
import * as rootPkg from '../src/index.js';
import { resolveConfigAndClients } from '../src/pipeline.js';
import * as seenSubpath from '../src/seen.js';
import * as reactSubpath from '../src/react.js';
import * as testSubpath from '../src/test.js';
import {
  buildSparklineAscii,
  buildTrendPoints,
  formatTrendTerminal,
  renderTrendSvg,
} from '../src/trend.js';
import { loadRecordedServerEvents, startRecordServer } from '../src/record-server.js';
import { startWatchServer } from '../src/watch.js';
import { startUiServer } from '../src/ui.js';

describe('exposcope CLI and Phase 8 utilities', () => {
  it('exposes complete command list and ./seen, ./react, ./test subpath re-exports', () => {
    const program = rootPkg.buildProgram();
    const names = program.commands.map((c) => c.name());
    expect(names).toEqual(
      expect.arrayContaining([
        'init',
        'plan',
        'crawl',
        'diagnose',
        'run',
        'xray',
        'fix',
        'restart',
        'start',
        'annotate',
        'pause',
        'metrics',
        'drift',
        'trend',
        'ui',
        'record-server',
        'mcp',
      ]),
    );
    expect(program.helpInformation()).toContain('Exposure is a claim. Exposcope checks it.');
    const runHelp = program.commands.find((c) => c.name() === 'run')?.helpInformation() ?? '';
    expect(runHelp).toContain('--report-health');
    expect(runHelp).toContain('--yes');
    for (const flag of ['--url', '--api-url', '--route', '--selector', '--browser'])
      expect(runHelp).toContain(flag);
    expect(typeof seenSubpath.trackSeen).toBe('function');
    expect(typeof reactSubpath.Exposure).toBe('function');
    expect(typeof testSubpath.registerExposureMatchers).toBe('function');
  });

  it('resolveConfigAndClients --url works with no exposcope.yml when FLAGSMITH_ENVIRONMENT_KEY is set', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'xs-cli-url-'));
    const saved = process.env.FLAGSMITH_ENVIRONMENT_KEY;
    process.env.FLAGSMITH_ENVIRONMENT_KEY = 'env-key-adhoc';
    try {
      const { cfg } = resolveConfigAndClients({
        cwd: tmp,
        url: 'https://preview.example.com',
        feature: 'pricing_banner',
      });
      expect(cfg.app.baseUrl).toBe('https://preview.example.com');
      expect(cfg.app.readyUrl).toBe('https://preview.example.com');
      expect(cfg.flagsmith.environment).toBe('env-key-adhoc');
      expect(cfg.experiments[0]).toMatchObject({ feature: 'pricing_banner', route: '/' });
    } finally {
      if (saved === undefined) delete process.env.FLAGSMITH_ENVIRONMENT_KEY;
      else process.env.FLAGSMITH_ENVIRONMENT_KEY = saved;
    }
  });

  it('resolveConfigAndClients --url overrides app.baseUrl/readyUrl and clears app.start when exposcope.yml exists', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'xs-cli-url-'));
    fs.writeFileSync(
      path.join(tmp, 'exposcope.yml'),
      [
        'flagsmith:',
        '  environment: env-key-file',
        'app:',
        '  baseUrl: http://localhost:5173',
        '  start: pnpm dev',
        '  identity:',
        '    adapter: query',
        '    param: fs_identity',
        'experiments:',
        '  - feature: free_shipping_banner',
        '',
      ].join('\n'),
    );
    const { cfg } = resolveConfigAndClients({ cwd: tmp, url: 'https://preview.example.com' });
    expect(cfg.app.baseUrl).toBe('https://preview.example.com');
    expect(cfg.app.readyUrl).toBe('https://preview.example.com');
    expect(cfg.app.start).toBeUndefined();
    expect(cfg.experiments[0]?.feature).toBe('free_shipping_banner');
  });

  it('generates exposcope.yml via `init --non-interactive`', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'xs-cli-init-'));
    const out = path.join(tmp, 'exposcope.yml');
    const prog = rootPkg.buildProgram();
    await prog.parseAsync([
      'node',
      'exposcope',
      'init',
      '--non-interactive',
      '--config',
      out,
      '--feature',
      'hero_cta',
      '--app-url',
      'http://localhost:3000',
    ]);
    const yaml = fs.readFileSync(out, 'utf8');
    expect(yaml).toContain('feature: hero_cta');
    expect(yaml).toContain('baseUrl: http://localhost:3000');
    expect(yaml).toContain('eventsApiUrl: http://localhost:8000/api/');
  });

  it('init writes a commented, parseable config for an external URL without FLAGSMITH_API_KEY', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'xs-cli-init-'));
    const out = path.join(tmp, 'exposcope.yml');
    await rootPkg
      .buildProgram()
      .parseAsync([
        'node',
        'exposcope',
        'init',
        '--non-interactive',
        '--config',
        out,
        '--app-url',
        'https://staging.example.com',
        '--feature',
        'pricing_cta',
        '--route',
        '/pricing',
        '--api-url',
        'https://api.flagsmith.com/api/v1/',
      ]);
    const yaml = fs.readFileSync(out, 'utf8');
    expect(yaml).toContain('# ');
    expect(yaml).toContain('feature: pricing_cta');
    expect(yaml).toContain('route: /pricing');
    expect(yaml).toContain(`selector: '[data-flag="pricing_cta"]'`);
    expect(yaml).toContain('baseUrl: https://staging.example.com');
    expect(yaml).toContain('eventsApiUrl: https://events.api.flagsmith.com/');

    const cfg = parseConfigYaml(yaml, { FLAGSMITH_ENVIRONMENT_KEY: 'env-key-test' });
    expect(cfg.flagsmith.environment).toBe('env-key-test');
    expect(cfg.flagsmith.apiKey).toBe('');
    expect(cfg.app.baseUrl).toBe('https://staging.example.com');
    expect(cfg.experiments[0]).toMatchObject({
      feature: 'pricing_cta',
      route: '/pricing',
      selector: '[data-flag="pricing_cta"]',
    });
  });

  it('init derives the events URL from --api-url (Cloud and self-hosted)', () => {
    expect(rootPkg.eventsApiUrlFor('https://api.flagsmith.com/api/v1/')).toBe(
      'https://events.api.flagsmith.com/',
    );
    expect(rootPkg.eventsApiUrlFor('https://edge.api.flagsmith.com/api/v1/')).toBe(
      'https://events.api.flagsmith.com/',
    );
    expect(rootPkg.eventsApiUrlFor('https://flags.acme.dev/api/v1/')).toBe(
      'https://flags.acme.dev/api/',
    );
    expect(rootPkg.eventsApiUrlFor('http://localhost:8100/api/v1/')).toBe(
      'http://localhost:8100/api/',
    );
  });

  it('init refuses to overwrite an existing config unless --force', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'xs-cli-init-'));
    const out = path.join(tmp, 'exposcope.yml');
    fs.writeFileSync(out, 'mine: true\n');
    const exitCode = process.exitCode;
    try {
      await rootPkg
        .buildProgram()
        .parseAsync(['node', 'exposcope', 'init', '--non-interactive', '--config', out]);
      expect(fs.readFileSync(out, 'utf8')).toBe('mine: true\n');
      expect(process.exitCode).toBe(1);
      await rootPkg
        .buildProgram()
        .parseAsync(['node', 'exposcope', 'init', '--non-interactive', '--force', '--config', out]);
      expect(fs.readFileSync(out, 'utf8')).toContain('flagsmith:');
    } finally {
      process.exitCode = exitCode;
    }
  });

  it('builds historical trend points, ASCII sparkline, and SVG across multiple runs', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'xs-trend-'));
    const r1 = path.join(tmp, 'run-1');
    const r2 = path.join(tmp, 'run-2');
    fs.mkdirSync(r1, { recursive: true });
    fs.mkdirSync(r2, { recursive: true });
    fs.writeFileSync(
      path.join(r1, 'audit.json'),
      JSON.stringify({
        runId: 'run-1',
        generatedAt: '2026-11-25T10:00:00Z',
        overallScore: 52,
        experiments: [
          {
            feature: 'free_shipping_banner',
            score: 52,
            dilution: { banner: 0.7 },
            findings: [{ severity: 'high' }],
          },
        ],
      }),
    );
    fs.writeFileSync(
      path.join(r2, 'audit.json'),
      JSON.stringify({
        runId: 'run-2',
        generatedAt: '2026-11-26T10:00:00Z',
        overallScore: 98,
        experiments: [
          { feature: 'free_shipping_banner', score: 98, dilution: { banner: 0.0 }, findings: [] },
        ],
      }),
    );

    const points = buildTrendPoints(tmp, 'free_shipping_banner');
    expect(points).toHaveLength(2);
    expect(points[1]?.score).toBe(98);
    expect(buildSparklineAscii(points.map((p) => p.score))).toHaveLength(2);
    expect(formatTrendTerminal(points)).toContain('+46 vs previous');
    expect(renderTrendSvg(points)).toContain('<polyline');
  });

  it('records SSR Flagsmith event batches cleanly via `record-server` and serves watch + ui pages', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'xs-srv-'));
    const outPath = path.join(tmp, 'ssr.ndjson');
    const rec = await startRecordServer({ port: 0, outPath, secrets: ['ENV_SECRET_ABC'] });
    const postRes = await fetch(`${rec.url}/v1/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        events: [
          {
            event: '$flag_exposure',
            feature_name: 'ssr_banner',
            identifier: 'xs-ssr-1',
            value: 'treat',
            metadata: { key: 'ENV_SECRET_ABC' },
          },
        ],
      }),
    });
    expect(postRes.status).toBe(202);
    expect(rec.getRecordedCount()).toBe(1);
    const loaded = loadRecordedServerEvents(outPath);
    expect(loaded).toHaveLength(1);
    expect(loaded[0]?.phase).toBe('server');
    expect(JSON.stringify(loaded[0])).not.toContain('ENV_SECRET_ABC');
    await rec.close();

    const watch = await startWatchServer(0);
    const watchHtmlRes = await fetch(watch.url);
    expect(watchHtmlRes.status).toBe(200);
    expect(await watchHtmlRes.text()).toContain('Exposcope Live Audit');
    await watch.close();

    // consoleDir: false = console not built -> the legacy table (now with an SVG sparkline) serves `/`
    const ui = await startUiServer({ runsDir: tmp, port: 0, consoleDir: false });
    const uiRes = await fetch(ui.url);
    expect(uiRes.status).toBe(200);
    expect(await uiRes.text()).toContain('Exposcope Dashboard');
    await ui.close();
  });
});
