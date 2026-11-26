/**
 * @module @exposcope/core/config
 * What: Loads, interpolates environment variables into, and Zod-validates `exposcope.yml`.
 * Why: Provides clear field-named validation errors with examples (Phase 2.1, F-27).
 * Flagsmith source: Maps environment key, API URL, and events host (`03-flagsmith-integration-reference.md` §1.1, §4).
 */

import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { z } from 'zod';
import type { ProfileName, Thresholds } from './model.js';

export const JourneyStepSchema = z.union([
  z.object({ goto: z.string().min(1) }),
  z.object({ click: z.string().min(1) }),
  z.object({ fill: z.object({ selector: z.string().min(1), value: z.string() }) }),
  z.object({ waitFor: z.string().min(1) }),
  z.object({ waitMs: z.number().int().min(0).max(30000) }),
  z.object({ scroll: z.number().min(0).max(1) }),
]);

export type JourneyStep = z.infer<typeof JourneyStepSchema>;

const ProfileEnum = z.enum([
  'no-scroll',
  'half',
  'full',
  'bounce-3s',
  'repeat-visit',
  'mobile',
  'slow-3g',
  'consent-denied',
  'blocker',
]);

export const IdentityAdapterSchema = z
  .object({
    adapter: z.enum(['query', 'localStorage', 'cookie', 'sdk', 'custom']).default('query'),
    param: z.string().optional(),
    key: z.string().optional(),
    cookieName: z.string().optional(),
    customSnippet: z.string().optional(),
  })
  .superRefine((val, ctx) => {
    if (val.adapter === 'query' && !val.param) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['param'],
        message: 'Field `app.identity.param` is required when adapter is "query". Example: param: fs_identity',
      });
    }
    if (val.adapter === 'localStorage' && !val.key) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['key'],
        message: 'Field `app.identity.key` is required when adapter is "localStorage". Example: key: bb_uid',
      });
    }
    if (val.adapter === 'cookie' && !val.cookieName) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['cookieName'],
        message: 'Field `app.identity.cookieName` is required when adapter is "cookie". Example: cookieName: fs_id',
      });
    }
    if (val.adapter === 'custom' && !val.customSnippet) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['customSnippet'],
        message:
          'Field `app.identity.customSnippet` is required when adapter is "custom". Example: "window.setIdentity(\'{{identity}}\')"',
      });
    }
  });

export const ExperimentContractSchema = z.object({
  feature: z.string().min(1, 'Field `experiments[].feature` is required. Example: feature: free_shipping_banner'),
  route: z.string().min(1).default('/'),
  selector: z.string().optional(),
  visualDiff: z.boolean().default(false),
  metrics: z.array(z.string()).default([]),
  journey: z.array(JourneyStepSchema).optional(),
  serverEvents: z.boolean().default(false),
  expectedSplit: z.record(z.string(), z.number().min(0).max(100)).optional(),
});

export const ExposcopeConfigSchema = z.object({
  flagsmith: z.object({
    apiUrl: z
      .string()
      .url('Field `flagsmith.apiUrl` must be a valid URL. Example: http://localhost:8000/api/v1/')
      .default('http://localhost:8000/api/v1/'),
    environment: z
      .string()
      .min(1, 'Field `flagsmith.environment` is required. Example: ${FLAGSMITH_ENVIRONMENT_KEY}'),
    apiKey: z.string().optional(),
    eventsApiUrl: z.string().url().optional(),
    databaseUrl: z.string().optional(),
  }),
  app: z.object({
    baseUrl: z
      .string()
      .url('Field `app.baseUrl` must be a valid URL. Example: http://localhost:5173'),
    start: z.string().optional(),
    readyUrl: z.string().url().optional(),
    identity: IdentityAdapterSchema,
    consentRejectSelector: z.string().optional(),
    ignore: z.array(z.string()).default([]),
  }),
  experiments: z
    .array(ExperimentContractSchema)
    .min(1, 'Field `experiments` must list at least one experiment. Example: - feature: free_shipping_banner'),
  plan: z
    .object({
      identitiesPerVariant: z.number().int().min(1).max(200).default(20),
      maxAttemptsMultiplier: z.number().int().min(1).max(50).default(20),
      concurrency: z.number().int().min(1).max(16).default(8),
    })
    .default({ identitiesPerVariant: 20, maxAttemptsMultiplier: 20, concurrency: 8 }),
  profiles: z.array(ProfileEnum).min(1).default(['no-scroll', 'half', 'full', 'bounce-3s']),
  thresholds: z
    .object({
      visibleRatio: z.number().min(0.05).max(1).default(0.5),
      visibleMs: z.number().int().min(50).max(10000).default(500),
      flickerMs: z.number().int().min(0).max(5000).default(100),
      failBelowScore: z.number().min(0).max(100).default(80),
      profileWeights: z
        .record(z.string(), z.number().min(0).max(1))
        .default({ 'no-scroll': 0.4, half: 0.4, full: 0.2 }),
    })
    .default({
      visibleRatio: 0.5,
      visibleMs: 500,
      flickerMs: 100,
      failBelowScore: 80,
      profileWeights: { 'no-scroll': 0.4, half: 0.4, full: 0.2 },
    }),
});

export type ExposcopeConfig = z.infer<typeof ExposcopeConfigSchema>;
export type ExperimentContract = z.infer<typeof ExperimentContractSchema>;

const ENV_VAR_PATTERN = /\$\{([A-Z0-9_]+)(?::-([^}]*))?\}/g;

/**
 * Recursively interpolates `${VAR}` and `${VAR:-fallback}` placeholders in YAML values.
 */
export function interpolateEnv(
  value: unknown,
  env: Record<string, string | undefined> = process.env,
  pathPrefix = '',
): unknown {
  if (typeof value === 'string') {
    return value.replace(ENV_VAR_PATTERN, (_full, varName: string, fallback?: string) => {
      const resolved = env[varName];
      if (resolved !== undefined && resolved !== '') {
        return resolved;
      }
      if (fallback !== undefined) {
        return fallback;
      }
      throw new Error(
        `Missing environment variable \`${varName}\` referenced at \`${pathPrefix || 'exposcope.yml'}\`. ` +
          `Set ${varName} in your shell or infra/flagsmith.env before running Exposcope.`,
      );
    });
  }
  if (Array.isArray(value)) {
    return value.map((item, idx) => interpolateEnv(item, env, `${pathPrefix}[${idx}]`));
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const nextPath = pathPrefix ? `${pathPrefix}.${k}` : k;
      out[k] = interpolateEnv(v, env, nextPath);
    }
    return out;
  }
  return value;
}

export function formatZodError(err: z.ZodError): string {
  return err.issues
    .map((issue) => {
      const field = issue.path.length > 0 ? issue.path.join('.') : '<root>';
      return `Invalid field \`${field}\`: ${issue.message}`;
    })
    .join('\n');
}

export function parseConfigYaml(
  yamlText: string,
  env: Record<string, string | undefined> = process.env,
): ExposcopeConfig {
  const raw = YAML.parse(yamlText);
  if (!raw || typeof raw !== 'object') {
    throw new Error(
      'Invalid exposcope.yml: expected a YAML mapping. Example:\nflagsmith:\n  environment: ${FLAGSMITH_ENVIRONMENT_KEY}\napp:\n  baseUrl: http://localhost:5173\n  identity:\n    adapter: query\n    param: fs_identity\nexperiments:\n  - feature: free_shipping_banner\n    route: /',
    );
  }
  const interpolated = interpolateEnv(raw, env);
  const parsed = ExposcopeConfigSchema.safeParse(interpolated);
  if (!parsed.success) {
    throw new Error(`Configuration error in exposcope.yml:\n${formatZodError(parsed.error)}`);
  }
  return parsed.data;
}

export function loadConfig(
  configPath = 'exposcope.yml',
  env: Record<string, string | undefined> = process.env,
): ExposcopeConfig {
  const abs = path.resolve(configPath);
  if (!fs.existsSync(abs)) {
    throw new Error(
      `Contract file not found at \`${abs}\`. Run \`exposcope init\` to generate exposcope.yml or pass --config <path>.`,
    );
  }
  const content = fs.readFileSync(abs, 'utf8');
  return parseConfigYaml(content, env);
}

export function normalizeThresholds(cfg: ExposcopeConfig): Thresholds {
  return {
    visibleRatio: cfg.thresholds.visibleRatio,
    visibleMs: cfg.thresholds.visibleMs,
    flickerMs: cfg.thresholds.flickerMs,
    failBelowScore: cfg.thresholds.failBelowScore,
    profileWeights: cfg.thresholds.profileWeights,
  };
}

export function toProfileList(cfg: ExposcopeConfig, override?: string[]): ProfileName[] {
  if (!override || override.length === 0) return cfg.profiles;
  return override.map((p) => ProfileEnum.parse(p));
}
