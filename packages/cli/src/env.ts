/**
 * @module exposcope/env
 * What: Loads local environment variables from `.env`, `.env.local`, and `infra/flagsmith.env`
 *       without overwriting already-set shell variables, and gathers secrets for log redaction.
 * Why: Lets `exposcope` work seamlessly out of the box against local self-hosted Flagsmith.
 * Flagsmith source: Maps `FLAGSMITH_ENVIRONMENT_KEY`, `FLAGSMITH_API_KEY`, `EXPOSCOPE_USER_TOKEN`, and `FLAGSMITH_DATABASE_URL`.
 */

import fs from 'node:fs';
import path from 'node:path';

export function loadLocalEnvFiles(cwd = process.cwd()): void {
  const candidates = [
    path.join(cwd, '.env'),
    path.join(cwd, '.env.local'),
    path.join(cwd, 'infra', 'flagsmith.env'),
  ];

  for (const file of candidates) {
    if (!fs.existsSync(file)) continue;
    const raw = fs.readFileSync(file, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const clean = trimmed.startsWith('export ') ? trimmed.slice(7).trim() : trimmed;
      const eq = clean.indexOf('=');
      if (eq === -1) continue;
      const key = clean.slice(0, eq).trim();
      const val = clean.slice(eq + 1).trim().replace(/^['"]|['"]$/g, '');
      if (key && !process.env[key]) {
        process.env[key] = val;
      }
    }
  }

  if (!process.env.FLAGSMITH_API_KEY && process.env.FLAGSMITH_API_KEY_localhost_8000) {
    process.env.FLAGSMITH_API_KEY = process.env.FLAGSMITH_API_KEY_localhost_8000;
  }
}

export function collectSecretsFromEnv(extra: (string | undefined)[] = []): string[] {
  const vals = [
    process.env.FLAGSMITH_ENVIRONMENT_KEY,
    process.env.FLAGSMITH_API_KEY,
    process.env.FLAGSMITH_API_KEY_localhost_8000,
    process.env.EXPOSCOPE_USER_TOKEN,
    process.env.ANTHROPIC_API_KEY,
    process.env.GITHUB_TOKEN,
    ...extra,
  ];
  return Array.from(new Set(vals.filter((v): v is string => Boolean(v && v.length >= 6))));
}
