/**
 * @module @exposcope/core/plan/planner
 * What: Generates synthetic identities `xs-<runId>-<n>` and buckets them per variant using
 *       Flagsmith CLI `evaluate --identity --json` (with REST SDK fallback).
 * Why: Ensures balanced N identities per variant before crawling, without touching real user IDs (Phase 9.5).
 * Flagsmith source: `flagsmith-cli/internal/cmd/evaluate.go` (`evaluate --identity -e <key> --json`).
 */

import fs from 'node:fs';
import path from 'node:path';
import type { FlagsmithCli } from '../flagsmith/cli.js';
import type { FlagsmithRestClient } from '../flagsmith/rest.js';
import type { ExperimentContext, PlannedIdentity } from '../model.js';

export interface PlanOptions {
  runId: string;
  experiments: ExperimentContext[];
  identitiesPerVariant: number;
  maxAttemptsMultiplier?: number;
  concurrency?: number;
  cacheDir?: string;
  explicitIdentities?: string[];
  allowRealIds?: boolean;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function assertSyntheticIdentities(ids: string[], allowRealIds = false): void {
  if (allowRealIds) return;
  for (const id of ids) {
    if (EMAIL_REGEX.test(id)) {
      throw new Error(
        `Refusing identity "${id}": looks like a real email address. Use synthetic identities (xs-<runId>-<n>) or pass --allow-real-ids explicitly.`,
      );
    }
  }
}

async function runPool<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx]!);
    }
  });
  await Promise.all(runners);
  return results;
}

export async function planIdentities(params: {
  cli: FlagsmithCli;
  rest: FlagsmithRestClient;
  options: PlanOptions;
}): Promise<PlannedIdentity[]> {
  const { cli, rest, options } = params;
  const concurrency = options.concurrency ?? 8;
  const maxMult = options.maxAttemptsMultiplier ?? 20;
  const cacheDir = options.cacheDir ?? path.resolve('.exposcope');
  const cachePath = path.join(cacheDir, `plan-${options.runId}.json`);

  if (options.explicitIdentities) {
    assertSyntheticIdentities(options.explicitIdentities, options.allowRealIds);
  }

  const cliOk = await cli.isAvailable();
  const planned: PlannedIdentity[] = [];
  let seq = 1;

  for (const exp of options.experiments) {
    const targetVariants = exp.variants.length >= 2 ? exp.variants : ['control'];
    const buckets = new Map<string, PlannedIdentity[]>();
    for (const v of targetVariants) buckets.set(v, []);

    const maxAttempts = Math.max(
      targetVariants.length * options.identitiesPerVariant * 3,
      options.identitiesPerVariant * maxMult,
    );
    let attempts = 0;

    while (attempts < maxAttempts) {
      const remainingVariants = targetVariants.filter(
        (v) => (buckets.get(v)?.length ?? 0) < options.identitiesPerVariant,
      );
      if (remainingVariants.length === 0) break;

      const batchSize = Math.min(concurrency, maxAttempts - attempts);
      const batchIds: string[] = [];
      for (let i = 0; i < batchSize; i++) {
        if (options.explicitIdentities && seq - 1 < options.explicitIdentities.length) {
          batchIds.push(options.explicitIdentities[seq - 1]!);
        } else {
          batchIds.push(`xs-${options.runId}-${seq}`);
        }
        seq++;
      }
      attempts += batchIds.length;

      const evaluations = await runPool(batchIds, concurrency, async (id) => {
        if (cliOk) {
          try {
            const ev = await cli.evaluate(exp.feature, id);
            const expected =
              ev.variant ||
              (ev.value !== null && ev.value !== undefined ? String(ev.value) : 'control');
            // The CLI reports the variant but not enrolment. With a rollout below 100%, most identities get the
            // control value WITHOUT being in the experiment, so enrolment comes from the SDK flags endpoint's
            // `metadata.experiment.in_experiment` (what the browser SDK itself uses to decide on exposure).
            const sdkFlag = await rest
              .evaluateIdentitySdk(id)
              .then((flags) => flags[exp.feature.toLowerCase().replace(/ /g, '_')])
              .catch(() => undefined);
            const enrolled = sdkFlag?.experiment ? sdkFlag.experiment.inExperiment : ev.enabled;
            return { id, expected, enrolled };
          } catch {
            // Fall through to REST SDK endpoint if CLI evaluate fails
          }
        }
        const flags = await rest.evaluateIdentitySdk(id);
        const f = flags[exp.feature.toLowerCase().replace(/ /g, '_')];
        const expected =
          f?.variant || (f?.value !== null && f?.value !== undefined ? String(f.value) : 'control');
        const enrolled = f?.experiment ? f.experiment.inExperiment : Boolean(f?.enabled);
        return { id, expected, enrolled };
      });

      for (const res of evaluations) {
        // Identities outside the experiment rollout never record exposures; they are not part of any arm
        if (res.enrolled === false) continue;
        const key = buckets.has(res.expected) ? res.expected : targetVariants[0]!;
        const list = buckets.get(key) ?? [];
        if (list.length < options.identitiesPerVariant) {
          list.push({
            id: res.id,
            feature: exp.feature,
            expected: res.expected,
            enrolled: res.enrolled,
          });
          buckets.set(key, list);
        }
      }
    }

    for (const v of targetVariants) {
      planned.push(...(buckets.get(v) ?? []));
    }
  }

  try {
    fs.mkdirSync(cacheDir, { recursive: true });
    fs.writeFileSync(cachePath, JSON.stringify({ runId: options.runId, planned }, null, 2), 'utf8');
  } catch {
    // ignore cache write issues
  }

  return planned;
}
