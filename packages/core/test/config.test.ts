import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildAdHocUrlConfig, parseConfigYaml } from '../src/config.js';

const VALID_YAML = `
flagsmith:
  apiUrl: http://localhost:8000/api/v1/
  environment: \${FLAGSMITH_ENVIRONMENT_KEY}
app:
  baseUrl: http://localhost:5173
  identity:
    adapter: query
    param: fs_identity
experiments:
  - feature: free_shipping_banner
    route: /
    selector: '[data-flag="free_shipping_banner"]'
    metrics: [checkout_completed]
`;

describe('config loader (exposcope.yml)', () => {
  it('interpolates env vars and fills default thresholds/profiles', () => {
    const cfg = parseConfigYaml(VALID_YAML, { FLAGSMITH_ENVIRONMENT_KEY: 'env_key_123' });
    expect(cfg.flagsmith.environment).toBe('env_key_123');
    expect(cfg.plan.identitiesPerVariant).toBe(20);
    expect(cfg.profiles).toEqual(['no-scroll', 'half', 'full', 'bounce-3s']);
    expect(cfg.thresholds.visibleRatio).toBe(0.5);
    expect(cfg.thresholds.visibleMs).toBe(500);
    expect(cfg.thresholds.failBelowScore).toBe(80);
  });

  it('names missing env var and YAML path when interpolation fails', () => {
    expect(() => parseConfigYaml(VALID_YAML, {})).toThrow(/FLAGSMITH_ENVIRONMENT_KEY/);
    expect(() => parseConfigYaml(VALID_YAML, {})).toThrow(/flagsmith\.environment/);
  });

  it('gives field-named example when query param is missing', () => {
    const bad = `
flagsmith:
  environment: env_abc
app:
  baseUrl: http://localhost:5173
  identity:
    adapter: query
experiments:
  - feature: test_flag
`;
    expect(() => parseConfigYaml(bad, {})).toThrow(/app\.identity\.param/);
  });

  it('requires at least one experiment', () => {
    const bad = `
flagsmith:
  environment: env_abc
app:
  baseUrl: http://localhost:5173
  identity:
    adapter: sdk
experiments: []
`;
    expect(() => parseConfigYaml(bad, {})).toThrow(/experiments/);
  });
});

describe('buildAdHocUrlConfig (--url mode, no exposcope.yml)', () => {
  const env = { FLAGSMITH_ENVIRONMENT_KEY: 'env_key_adhoc' };

  it('builds a valid config from --url, --feature, --route and --selector', () => {
    const cfg = buildAdHocUrlConfig({
      url: 'https://preview.example.com',
      feature: 'pricing_banner',
      route: '/pricing',
      selector: '#banner',
      env,
    });
    expect(cfg.flagsmith.environment).toBe('env_key_adhoc');
    expect(cfg.app.baseUrl).toBe('https://preview.example.com');
    expect(cfg.app.readyUrl).toBe('https://preview.example.com');
    expect(cfg.app.identity).toMatchObject({ adapter: 'query', param: 'fs_identity' });
    expect(cfg.experiments).toHaveLength(1);
    expect(cfg.experiments[0]).toMatchObject({
      feature: 'pricing_banner',
      route: '/pricing',
      selector: '#banner',
    });
  });

  it('defaults the route to / and the selector to [data-flag="<feature>"]', () => {
    const cfg = buildAdHocUrlConfig({ url: 'http://localhost:5173', feature: 'hero_cta', env });
    expect(cfg.experiments[0]).toMatchObject({
      feature: 'hero_cta',
      route: '/',
      selector: '[data-flag="hero_cta"]',
    });
  });

  it('uses Flagsmith Cloud URLs for an api.flagsmith.com --api-url', () => {
    const cfg = buildAdHocUrlConfig({
      url: 'https://preview.example.com',
      feature: 'f',
      apiUrl: 'https://api.flagsmith.com',
      env,
    });
    expect(cfg.flagsmith.apiUrl).toBe('https://api.flagsmith.com/api/v1/');
    expect(cfg.flagsmith.eventsApiUrl).toBe('https://events.api.flagsmith.com/');
  });

  it('derives self-hosted URLs from EXPOSCOPE_FLAGSMITH_URL', () => {
    const cfg = buildAdHocUrlConfig({
      url: 'http://host.docker.internal:5173',
      feature: 'f',
      env: { ...env, EXPOSCOPE_FLAGSMITH_URL: 'http://host.docker.internal:8000' },
    });
    expect(cfg.flagsmith.apiUrl).toBe('http://host.docker.internal:8000/api/v1/');
    expect(cfg.flagsmith.eventsApiUrl).toBe('http://host.docker.internal:8000/api/');
  });

  it('prefers the --api-url option over EXPOSCOPE_FLAGSMITH_URL', () => {
    const cfg = buildAdHocUrlConfig({
      url: 'https://x.example.com',
      feature: 'f',
      apiUrl: 'https://flags.acme.dev/api/v1/',
      env: { ...env, EXPOSCOPE_FLAGSMITH_URL: 'http://localhost:8000' },
    });
    expect(cfg.flagsmith.apiUrl).toBe('https://flags.acme.dev/api/v1/');
    expect(cfg.flagsmith.eventsApiUrl).toBe('https://flags.acme.dev/api/');
  });

  it('throws an error naming FLAGSMITH_ENVIRONMENT_KEY when it is missing', () => {
    expect(() =>
      buildAdHocUrlConfig({ url: 'https://x.example.com', feature: 'f', env: {} }),
    ).toThrow(/FLAGSMITH_ENVIRONMENT_KEY/);
  });

  it('parses shipped exposcope.yml configs when FLAGSMITH_API_KEY is unset', () => {
    const repoRoot = path.resolve(import.meta.dirname, '../../..');
    for (const rel of [
      'exposcope.yml',
      'apps/paypal-example/exposcope.yml',
      'apps/ssr-example/exposcope.yml',
    ]) {
      const raw = fs.readFileSync(path.join(repoRoot, rel), 'utf8');
      const cfg = parseConfigYaml(raw, { FLAGSMITH_ENVIRONMENT_KEY: 'env_key_123' });
      expect(cfg.flagsmith.environment).toBe('env_key_123');
      expect(cfg.flagsmith.apiKey).toBe('');
    }
  });
});
