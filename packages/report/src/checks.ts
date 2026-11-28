/**
 * @module @exposcope/report/checks
 * What: Pure helpers behind the HTML report's check views: per-variant exposure funnel
 *       (evaluated -> sent -> received by Flagsmith -> actually seen -> converted), the seen-rate gap
 *       between arms, the "SRM passes but exposure is broken" contrast, each finding's status and
 *       measured-value-vs-threshold line, the one-sentence "why Flagsmith miscounts it", and the
 *       screencast filmstrip around the exposure timestamp.
 * Why: Statsig/PostHog/Eppo-style check cards and an Amplitude-style assignment->exposure funnel make
 *      the bias legible offline; the Exposcope Console (apps/console/src/lib/checks.ts) mirrors these rules.
 * Flagsmith source: SDK behaviour per docs/findings.md (`flagsmith-core.ts`, `event-processor.ts`,
 *                   `results_query.py`); counts come from `audit.json` + `sessions.ndjson`.
 *
 * Thresholds: detectors fire on ANY affected session (tolerance 0%) using per-session rules from
 * `thresholdsUsed` (visibleRatio, visibleMs, flickerMs); the experiment fails below `failBelowScore`.
 */

import type { ExperimentAudit, Finding, Session } from '@exposcope/core';

export interface FunnelStage {
  key: 'evaluated' | 'sent' | 'received' | 'seen' | 'converted';
  label: string;
  count: number;
}

export interface FunnelRow {
  variant: string;
  identities: number;
  stages: FunnelStage[];
  flagsmithCounted: number | null;
  warehouseRows: number | null;
  seenRate: number;
}

export function exposureFunnel(exp: ExperimentAudit, sessions: Session[]): FunnelRow[] {
  const feature = exp.feature;
  const convNames = new Set(
    (exp.metricSemantics ?? [])
      .filter((m) => m.direction !== 'informational')
      .map((m) => m.eventName),
  );
  const rows = new Map<string, FunnelRow & { ids: Set<string> }>();
  for (const s of sessions) {
    if (s.identity.feature !== feature) continue;
    const v = s.identity.expected;
    const row = rows.get(v) ?? {
      variant: v,
      identities: 0,
      ids: new Set<string>(),
      stages: [
        { key: 'evaluated', label: 'Evaluated', count: 0 },
        { key: 'sent', label: 'Exposure sent', count: 0 },
        { key: 'received', label: 'Received by Flagsmith', count: 0 },
        { key: 'seen', label: 'Actually seen', count: 0 },
        { key: 'converted', label: 'Converted', count: 0 },
      ],
      flagsmithCounted: exp.crossCheck?.flagsmithCountedByVariant?.[v] ?? null,
      warehouseRows: exp.crossCheck?.warehouseRowsByVariant?.[v] ?? null,
      seenRate: 0,
    };
    row.ids.add(s.identity.id);
    const exps = s.events.filter((e) => e.event === '$flag_exposure' && e.feature_name === feature);
    const received = exps.some((e) => e.delivered);
    const vis = s.visibility.find((x) => x.feature === feature);
    const seen = received && vis?.firstQualifyingVisMs !== undefined;
    const converted =
      seen &&
      s.events.some((e) =>
        convNames.size > 0
          ? convNames.has(e.event)
          : e.event !== '$flag_exposure' && !e.event.startsWith('seen_'),
      );
    row.stages[0]!.count += 1;
    if (exps.length > 0) row.stages[1]!.count += 1;
    if (received) row.stages[2]!.count += 1;
    if (seen) row.stages[3]!.count += 1;
    if (converted) row.stages[4]!.count += 1;
    rows.set(v, row);
  }
  return [...rows.values()]
    .map(({ ids, ...r }) => ({
      ...r,
      identities: ids.size,
      seenRate: r.stages[1]!.count > 0 ? r.stages[3]!.count / r.stages[1]!.count : 0,
    }))
    .sort((a, b) =>
      a.variant === 'control'
        ? -1
        : b.variant === 'control'
          ? 1
          : a.variant.localeCompare(b.variant),
    );
}

/** Prefers Flagsmith's own `Seen: <feature>` metric gap (real traffic); falls back to the crawl. */
export function seenRateGap(
  exp: ExperimentAudit,
  funnel: FunnelRow[],
): { gap: number | null; source: 'flagsmith-seen-metric' | 'crawl' } {
  const fsGap = exp.seenComparison?.differentialDilutionGap;
  if (typeof fsGap === 'number') return { gap: fsGap, source: 'flagsmith-seen-metric' };
  const rates = funnel.filter((r) => r.stages[1]!.count > 0).map((r) => r.seenRate);
  if (rates.length < 2) return { gap: null, source: 'crawl' };
  return { gap: Math.max(...rates) - Math.min(...rates), source: 'crawl' };
}

export const SRM_ALPHA = 0.01;

export function srmContrast(exp: ExperimentAudit): {
  pValue: number | null;
  flagsmithPValue: number | null;
  balanced: boolean | null;
  hiddenByBalance: boolean;
  caption: string;
} {
  const p = exp.srm?.pValue ?? null;
  const balanced = p === null ? null : p >= SRM_ALPHA;
  const failing = exp.score < (exp.thresholdsUsed?.failBelowScore ?? 80);
  const hidden = balanced === true && failing;
  const caption = hidden
    ? 'Both arms are diluted equally, so the split looks healthy. Only checking what was on screen reveals it.'
    : balanced === false
      ? 'The traffic split itself is unbalanced; fix assignment before reading any result.'
      : failing
        ? 'The split check cannot tell you whether users saw the variant; the integrity score can.'
        : 'Split is balanced and exposures match the screen: results can be read as-is.';
  return {
    pValue: p,
    flagsmithPValue: exp.srm?.flagsmithSrmPValue ?? null,
    balanced,
    hiddenByBalance: hidden,
    caption,
  };
}

export type CheckStatus = 'pass' | 'warn' | 'fail';

export function checkStatus(f: Finding): CheckStatus {
  if (f.severity === 'info') return 'warn';
  if (f.severity === 'critical' || f.severity === 'high') return 'fail';
  return f.rate >= 0.25 ? 'fail' : 'warn';
}

/** One sentence per code: the SDK/engine behaviour that makes Flagsmith count it wrong (docs/findings.md). */
export const WHY_FLAGSMITH_MISCOUNTS: Record<string, string> = {
  'XS-01':
    '`getExperimentFlag` records `$flag_exposure` at evaluation time, so users who never scroll to the element still count as exposed.',
  'XS-02':
    '`getValue()` / `hasFeature()` read flags without calling `trackExposureEvent`, so viewers are missing from results.',
  'XS-03':
    '`getExperimentFlag` skips exposure silently unless `loadingState.source === SERVER`, so cached/default renders are never counted.',
  'XS-04':
    'Control paints before the server variant arrives, so one session mixes both experiences.',
  'XS-05':
    '`results_query.py` joins metrics to exposures on `identifier + environment`; a different identifier drops the conversion.',
  'XS-06':
    'An unkeyed multivariate option cannot be attributed to a named variation in `results_query.py`.',
  'XS-07':
    '`event-processor.ts` flushes every 10 s (`DEFAULT_FLUSH_INTERVAL = 10000`) with no unload flush, so short visits lose queued exposures.',
  'XS-08':
    'Local evaluation / Edge Proxy drifted from the environment document, so the rendered variant differs from Flagsmith’s bucket.',
  'XS-09':
    '`results_query.py` only counts conversions at or after `first_exposure`, so earlier clicks vanish.',
  'XS-10':
    '`event-processor.ts` drops the buffer on 401/403 and fails silently on blocked requests.',
  'XS-11':
    'Identities with more than one distinct exposure value are quarantined from results (`exposures_cte`).',
  'XS-12':
    'Metric joins on `definition.event` are exact and case-sensitive, so the conversion never counts.',
  'XS-13': 'The server SDK counted an exposure for a variant the browser never rendered.',
  'XS-14':
    'Metric joins use identity + event name only, so overlapping experiments share conversions.',
};

export function measuredVsThreshold(f: Finding, exp: ExperimentAudit): string {
  const th = exp.thresholdsUsed;
  const pct = (v: number) => `${Math.round(v * 100)}%`;
  const vr = pct(th?.visibleRatio ?? 0.5);
  const vms = th?.visibleMs ?? 500;
  const raw = `${pct(f.rate)} (${f.affectedSessions.length}/${f.applicableSessions})`;
  switch (f.code) {
    case 'XS-01':
      return `Measured ${raw} of exposed sessions never visible ≥${vr} for ≥${vms} ms · fails above 0%`;
    case 'XS-02':
      return `Measured ${raw} of sessions visible ≥${vr} for ≥${vms} ms with no exposure · fails above 0%`;
    case 'XS-03':
      return `Measured ${raw} of sessions rendered before source = SERVER, exposure skipped · fails above 0%`;
    case 'XS-04':
      return `Measured ${raw} of loads painted another variant for ≥${th?.flickerMs ?? 100} ms · fails above 0%`;
    case 'XS-05':
      return `Measured ${raw} of conversions sent under a different identifier · fails above 0%`;
    case 'XS-06':
      return `Measured ${raw} of exposures with an empty/unkeyed value · any caps the score at 20`;
    case 'XS-07':
      return `Measured ${raw} of short visits lost their queued exposure on exit · fails above 0%`;
    case 'XS-09':
      return `Measured ${raw} of sessions converted before first exposure · fails above 0%`;
    case 'XS-11':
      return `Measured ${raw} of identities with more than one exposure value · fails above 0%`;
    case 'XS-12':
      return `Measured ${raw} of conversion events with a case-mismatched name · any caps the score at 20`;
    default:
      return `Measured ${raw} of applicable sessions affected · fails above 0%`;
  }
}

export interface Filmstrip {
  sessionId: string;
  label: string;
  frames: { t: number; path: string }[];
  exposureT: number | null;
  visibleT: number | null;
  caption: string;
}

export function filmstripFor(f: Finding, sessions: Session[], max = 6): Filmstrip | null {
  const affected = new Set(f.affectedSessions);
  const s = sessions.find((x) => affected.has(x.sessionId) && x.frames.length > 0);
  if (!s) return null;
  const sorted = [...s.frames].sort((a, b) => a.t - b.t);
  const pick: typeof sorted = [];
  if (sorted.length <= max) pick.push(...sorted);
  else
    for (let i = 0; i < max; i++)
      pick.push(sorted[Math.round((i * (sorted.length - 1)) / (max - 1))]!);
  const ev = s.events.find((e) => e.event === '$flag_exposure' && e.feature_name === f.feature);
  const exposureT = ev ? Math.max(0, ev.timestamp - s.navigationStartMs) : null;
  const visibleT = s.visibility.find((v) => v.feature === f.feature)?.firstQualifyingVisMs ?? null;
  const sec = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
  return {
    sessionId: s.sessionId,
    label: `${s.identity.id} · ${s.profile}`,
    frames: pick.map((fr) => ({ t: fr.t, path: fr.path })),
    exposureT,
    visibleT,
    caption: [
      exposureT !== null ? `t=${sec(exposureT)} $flag_exposure sent` : 'no $flag_exposure sent',
      visibleT !== null ? `visible at t=${sec(visibleT)}` : `${f.feature} never visible`,
    ].join(' · '),
  };
}
