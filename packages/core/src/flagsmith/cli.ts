/**
 * @module @exposcope/core/flagsmith/cli
 * What: Subprocess wrapper for Flagsmith CLI v2 (`flagsmith evaluate`, `flagsmith api`) with audit logging.
 * Why: Satisfies Track 02 T2-1 ("Flagsmith CLI, API or MCP") and records all real CLI calls to `.exposcope/flagsmith-calls.log`.
 * Flagsmith source: `flagsmith-cli` (`evaluate.go`, `api.go`); host-root URL & `-e` verified in Phase 0 Spike S2.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execa } from 'execa';
import { redactKnownSecrets } from '../redact.js';

export interface CliEvaluateResult {
  name: string;
  enabled: boolean;
  value: unknown;
  variant?: string;
  reason?: string;
}

export interface FlagsmithCliOptions {
  apiUrl: string;
  apiKey?: string;
  environmentKey: string;
  logFile?: string;
}

export function toCliHostUrl(apiUrl: string): string {
  return apiUrl.replace(/\/api\/v1\/?$/i, '').replace(/\/+$/, '');
}

export function buildHostScopedEnv(
  hostUrl: string,
  apiKey?: string,
  environmentKey?: string,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined) env[k] = v;
  }
  env.FLAGSMITH_API_URL = hostUrl;

  let hostSlug = '';
  try {
    const parsed = new URL(hostUrl);
    hostSlug = parsed.host.replace(/[^a-zA-Z0-9]/g, '_');
  } catch {
    hostSlug = 'localhost_8000';
  }

  if (apiKey) {
    env.FLAGSMITH_API_KEY = apiKey;
    env[`FLAGSMITH_API_KEY_${hostSlug}`] = apiKey;
  }
  if (environmentKey) {
    env.FLAGSMITH_ENVIRONMENT = environmentKey;
    env[`FLAGSMITH_ENVIRONMENT_KEY_${hostSlug}`] = environmentKey;
  }
  return env;
}

export class FlagsmithCli {
  private readonly hostUrl: string;
  private readonly apiKey?: string;
  private readonly environmentKey: string;
  private readonly logFile: string;
  public callsCount = 0;

  constructor(opts: FlagsmithCliOptions) {
    this.hostUrl = toCliHostUrl(opts.apiUrl);
    this.apiKey = opts.apiKey;
    this.environmentKey = opts.environmentKey;
    this.logFile = opts.logFile ?? path.resolve('.exposcope', 'flagsmith-calls.log');
  }

  private appendLog(args: string[], ok: boolean, durationMs: number, note?: string): void {
    this.callsCount += 1;
    const secrets = [this.apiKey ?? '', this.environmentKey].filter(Boolean);
    const sanitizedArgs = redactKnownSecrets(args.join(' '), secrets);
    const entry = JSON.stringify({
      t: new Date().toISOString(),
      cmd: `flagsmith ${sanitizedArgs}`,
      ok,
      durationMs,
      ...(note ? { note: redactKnownSecrets(note, secrets) } : {}),
    });
    try {
      fs.mkdirSync(path.dirname(this.logFile), { recursive: true });
      fs.appendFileSync(this.logFile, `${entry}\n`, 'utf8');
    } catch {
      // non-fatal if log dir is read-only
    }
  }

  async isAvailable(): Promise<boolean> {
    try {
      await execa('flagsmith', ['--version'], { timeout: 5000 });
      return true;
    } catch {
      return false;
    }
  }

  async evaluate(
    feature: string,
    identity: string,
    traits?: Record<string, string | number | boolean>,
  ): Promise<CliEvaluateResult> {
    const args = ['evaluate', feature, '--identity', identity, '-e', this.environmentKey, '--json'];
    if (traits) {
      for (const [k, v] of Object.entries(traits)) {
        args.push('--trait', `${k}=${String(v)}`);
      }
    }
    const start = Date.now();
    try {
      const { stdout } = await execa('flagsmith', args, {
        env: buildHostScopedEnv(this.hostUrl, this.apiKey, this.environmentKey),
        timeout: 15000,
      });
      this.appendLog(args, true, Date.now() - start);
      const parsed = JSON.parse(stdout) as Record<string, unknown>;
      const flag = (parsed.flags as Record<string, unknown> | undefined)?.[feature] ?? parsed;
      const obj = flag as Record<string, unknown>;
      return {
        name: String(obj.name ?? feature),
        enabled: Boolean(obj.enabled),
        value: obj.value ?? null,
        variant: typeof obj.variant === 'string' ? obj.variant : undefined,
        reason: typeof obj.reason === 'string' ? obj.reason : undefined,
      };
    } catch (err) {
      this.appendLog(args, false, Date.now() - start, (err as Error).message);
      throw err;
    }
  }

  async api<T = unknown>(
    apiPath: string,
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' = 'GET',
    body?: unknown,
  ): Promise<T> {
    const normalizedPath = apiPath.replace(/^\/+/, '');
    const args = ['api', normalizedPath];
    if (method !== 'GET') {
      args.push('-X', method);
    }
    const input = body !== undefined ? JSON.stringify(body) : undefined;
    if (input !== undefined) {
      args.push('--input', '-');
    }

    const start = Date.now();
    try {
      const { stdout } = await execa('flagsmith', args, {
        input,
        env: buildHostScopedEnv(this.hostUrl, this.apiKey, this.environmentKey),
        timeout: 20000,
      });
      this.appendLog(args, true, Date.now() - start);
      return (stdout.trim() ? JSON.parse(stdout) : null) as T;
    } catch (err) {
      this.appendLog(args, false, Date.now() - start, (err as Error).message);
      throw err;
    }
  }
}
