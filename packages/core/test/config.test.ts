import { describe, expect, it } from 'vitest';
import { parseConfigYaml } from '../src/config.js';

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
