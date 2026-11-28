/**
 * @module exposcope/test/env
 * What: Tests `loadLocalEnvFiles` with and without `EXPOSCOPE_ENV_FILE`.
 * Why: A Flagsmith Cloud run must not pick up the self-hosted `infra/flagsmith.env` Api-Key or
 *      Postgres URL (they would be sent to Cloud or used for a warehouse that isn't there).
 * Flagsmith source: `FLAGSMITH_API_KEY` (`Api-Key`) vs `EXPOSCOPE_USER_TOKEN` (`Token`) auth.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadLocalEnvFiles } from '../src/env.js';

const KEYS = [
  'FLAGSMITH_API_KEY',
  'FLAGSMITH_API_KEY_localhost_8000',
  'FLAGSMITH_DATABASE_URL',
  'FLAGSMITH_ENVIRONMENT_KEY',
  'EXPOSCOPE_USER_TOKEN',
  'EXPOSCOPE_ENV_FILE',
];

describe('loadLocalEnvFiles', () => {
  let saved: Record<string, string | undefined>;
  let dir: string;

  beforeEach(() => {
    saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
    for (const k of KEYS) delete process.env[k];
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xs-env-'));
    fs.mkdirSync(path.join(dir, 'infra'));
    fs.writeFileSync(
      path.join(dir, 'infra', 'flagsmith.env'),
      [
        'export FLAGSMITH_API_KEY_localhost_8000=self-hosted-key',
        'export FLAGSMITH_ENVIRONMENT_KEY=self-env',
        'export FLAGSMITH_DATABASE_URL=postgresql://postgres:pw@localhost:5432/flagsmith',
      ].join('\n'),
    );
    fs.writeFileSync(
      path.join(dir, 'infra', 'flagsmith.cloud.env'),
      [
        'export FLAGSMITH_ENVIRONMENT_KEY=cloud-env',
        'export EXPOSCOPE_USER_TOKEN=cloud-token',
        'export FLAGSMITH_API_KEY=',
      ].join('\n'),
    );
  });

  afterEach(() => {
    for (const k of KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('loads the self-hosted infra/flagsmith.env by default', () => {
    loadLocalEnvFiles(dir, undefined);
    expect(process.env.FLAGSMITH_ENVIRONMENT_KEY).toBe('self-env');
    expect(process.env.FLAGSMITH_API_KEY).toBe('self-hosted-key');
    expect(process.env.FLAGSMITH_DATABASE_URL).toContain('localhost:5432');
  });

  it('loads only the explicit env file instead of the self-hosted one', () => {
    loadLocalEnvFiles(dir, 'infra/flagsmith.cloud.env');
    expect(process.env.FLAGSMITH_ENVIRONMENT_KEY).toBe('cloud-env');
    expect(process.env.EXPOSCOPE_USER_TOKEN).toBe('cloud-token');
    expect(process.env.FLAGSMITH_API_KEY ?? '').toBe('');
    expect(process.env.FLAGSMITH_API_KEY_localhost_8000).toBeUndefined();
    expect(process.env.FLAGSMITH_DATABASE_URL).toBeUndefined();
  });

  it('reads EXPOSCOPE_ENV_FILE from the environment', () => {
    process.env.EXPOSCOPE_ENV_FILE = 'infra/flagsmith.cloud.env';
    loadLocalEnvFiles(dir);
    expect(process.env.FLAGSMITH_ENVIRONMENT_KEY).toBe('cloud-env');
    expect(process.env.FLAGSMITH_DATABASE_URL).toBeUndefined();
  });

  it('throws a clear error when the explicit env file is missing', () => {
    expect(() => loadLocalEnvFiles(dir, 'infra/missing.env')).toThrow(
      /EXPOSCOPE_ENV_FILE points at/,
    );
  });
});
