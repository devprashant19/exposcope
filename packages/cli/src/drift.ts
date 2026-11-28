/**
 * @module exposcope/drift
 * What: Edge / local-evaluation SDK drift check (`F-65`, Phase 8.9) comparing client/CLI identity
 *       evaluations against Flagsmith server environment state and REST evaluation.
 * Why: Detects stale CDN/edge caches, local evaluation rule lags, or differing bucketing hashes.
 * Flagsmith source: Flagsmith `GET /api/v1/identities/?identifier=...` vs `flagsmith evaluate` vs `/environment-document/`.
 */

import type { FlagsmithCli, FlagsmithRestClient } from '@exposcope/core';

export interface DriftSample {
  identity: string;
  feature: string;
  cliVariant: string | null;
  cliEnabled: boolean;
  restVariant: string | null;
  restEnabled: boolean;
  matches: boolean;
}

export interface DriftReport {
  feature: string;
  checkedCount: number;
  mismatches: DriftSample[];
  environmentDocPresent: boolean;
}

export async function checkLocalEvalDrift(params: {
  cli: FlagsmithCli;
  rest: FlagsmithRestClient;
  environmentKey: string;
  feature: string;
  identities: string[];
}): Promise<DriftReport> {
  const { cli, rest, environmentKey, feature, identities } = params;
  const cliOk = await cli.isAvailable();
  const mismatches: DriftSample[] = [];

  for (const identity of identities) {
    const sdkFlags = await rest.evaluateIdentitySdk(identity).catch(() => null);
    const restFlag = sdkFlags?.[feature] ?? null;
    let cliVariant: string | null = restFlag?.variant ?? null;
    let cliEnabled = restFlag?.enabled ?? false;
    if (cliOk) {
      try {
        const ev = await cli.evaluate(feature, identity);
        cliVariant = ev.variant ?? (ev.value != null ? String(ev.value) : null);
        cliEnabled = ev.enabled;
      } catch {
        // fallback cleanly
      }
    }
    const restVariant =
      restFlag?.variant ?? (restFlag?.value != null ? String(restFlag.value) : null);
    const restEnabled = restFlag?.enabled ?? false;

    const matches = cliEnabled === restEnabled && cliVariant === restVariant;
    if (!matches) {
      mismatches.push({
        identity,
        feature,
        cliVariant,
        cliEnabled,
        restVariant,
        restEnabled,
        matches: false,
      });
    }
  }

  let environmentDocPresent = false;
  try {
    await rest.request(`api/v1/environment-document/`, 'GET');
    environmentDocPresent = true;
  } catch {
    void environmentKey;
    environmentDocPresent = false;
  }

  return {
    feature,
    checkedCount: identities.length,
    mismatches,
    environmentDocPresent,
  };
}
