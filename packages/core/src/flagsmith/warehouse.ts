/**
 * @module @exposcope/core/flagsmith/warehouse
 * What: Direct PostgreSQL warehouse queries over Flagsmith's `experimentation_sdkexperimentationevent` table.
 * Why: Counts exact landed `$flag_exposure` rows per synthetic identity (`xs-<runId>-%`) and performs
 *      Phase 8.8 F-66 deep checks (duplicates, timestamp skew, traits byte size).
 * Flagsmith source: Verified table name `experimentation_sdkexperimentationevent` in Phase 0 (`flagsmith:2.295.2`);
 *                   limits from `api/experimentation/constants.py` (32 KB traits, +24h/-10d skew).
 */

import pg from 'pg';

const { Pool } = pg;

export interface WarehouseRunSummary {
  rowsByVariant: Record<string, number>;
  details: { identifier: string; value: string | null; count: number }[];
  deepCheck?: {
    duplicateExposures: number;
    oversizedTraitsCount: number;
    skewedTimestampsCount: number;
  };
}

export async function queryWarehouseExposures(params: {
  databaseUrl: string;
  environmentKey: string;
  feature: string;
  runId: string;
}): Promise<WarehouseRunSummary | null> {
  const pool = new Pool({ connectionString: params.databaseUrl, connectionTimeoutMillis: 3000 });
  try {
    const prefix = `xs-${params.runId}-%`;
    const res = await pool.query<{ identifier: string; value: string | null; cnt: string }>(
      `SELECT identifier, value, COUNT(*)::text AS cnt
       FROM experimentation_sdkexperimentationevent
       WHERE environment_key = $1
         AND event = '$flag_exposure'
         AND feature_name = $2
         AND identifier LIKE $3
       GROUP BY identifier, value
       ORDER BY identifier`,
      [params.environmentKey, params.feature, prefix],
    );

    const rowsByVariant: Record<string, number> = {};
    const details: { identifier: string; value: string | null; count: number }[] = [];
    let duplicateExposures = 0;

    for (const row of res.rows) {
      const count = Number.parseInt(row.cnt, 10) || 0;
      const key = row.value || '<unkeyed>';
      rowsByVariant[key] = (rowsByVariant[key] ?? 0) + 1;
      if (count > 1) duplicateExposures += count - 1;
      details.push({ identifier: row.identifier, value: row.value, count });
    }

    // Deep check F-66: traits size near 32KB limit & timestamp skew vs collected_at
    const deepRes = await pool.query<{ oversized: string; skewed: string }>(
      `SELECT
         COUNT(*) FILTER (WHERE COALESCE(octet_length(traits), 0) > 30000)::text AS oversized,
         COUNT(*) FILTER (
           WHERE collected_at IS NOT NULL
             AND (timestamp > collected_at + interval '23 hours' OR timestamp < collected_at - interval '9 days')
         )::text AS skewed
       FROM experimentation_sdkexperimentationevent
       WHERE environment_key = $1 AND identifier LIKE $2`,
      [params.environmentKey, prefix],
    );

    return {
      rowsByVariant,
      details,
      deepCheck: {
        duplicateExposures,
        oversizedTraitsCount: Number.parseInt(deepRes.rows[0]?.oversized ?? '0', 10) || 0,
        skewedTimestampsCount: Number.parseInt(deepRes.rows[0]?.skewed ?? '0', 10) || 0,
      },
    };
  } catch {
    return null;
  } finally {
    await pool.end().catch(() => {});
  }
}

export interface WarehouseCrossCheck {
  source: 'postgres' | 'api-only';
  note?: string;
  rowsByVariant?: Record<string, number>;
  details?: { identifier: string; value: string | null; count: number }[];
}

export const WAREHOUSE_NOT_CONFIGURED_NOTE =
  'No direct warehouse connection configured (e.g. Flagsmith Cloud, whose managed warehouse has no SQL access); ' +
  "cross-check uses Flagsmith's /exposures/ and /results/ API only.";

export const WAREHOUSE_UNREACHABLE_NOTE =
  "Warehouse SQL query failed or the database was unreachable; cross-check fell back to Flagsmith's /exposures/ and /results/ API.";

/**
 * Runs the optional row-level warehouse cross-check and degrades to the REST API when it can't.
 * Flagsmith Cloud exposes no Postgres, so `databaseUrl` is normally absent there; a self-hosted
 * database that is down must not fail the audit either. Never throws.
 */
export async function crossCheckWarehouse(params: {
  databaseUrl?: string | null;
  environmentKey: string;
  feature: string;
  runId: string;
  query?: typeof queryWarehouseExposures;
}): Promise<WarehouseCrossCheck> {
  const databaseUrl = params.databaseUrl?.trim();
  if (!databaseUrl) {
    return { source: 'api-only', note: WAREHOUSE_NOT_CONFIGURED_NOTE };
  }
  const query = params.query ?? queryWarehouseExposures;
  const summary = await query({
    databaseUrl,
    environmentKey: params.environmentKey,
    feature: params.feature,
    runId: params.runId,
  }).catch(() => null);
  if (!summary) {
    return { source: 'api-only', note: WAREHOUSE_UNREACHABLE_NOTE };
  }
  return { source: 'postgres', rowsByVariant: summary.rowsByVariant, details: summary.details };
}
