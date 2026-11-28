/**
 * @module console/lib/checks
 * What: Pure builders for the audit page's "check" views: the per-variant exposure funnel
 *       (evaluated -> sent -> received -> seen -> converted), the seen-rate gap between arms, the
 *       "SRM passes but exposure is broken" verdict, each finding's measured-value-vs-threshold line,
 *       the plain-text "message for engineer", and frame filmstrips around the exposure timestamp.
 * Why: Statsig/PostHog/Eppo-style check cards and an Amplitude-style assignment->exposure funnel make
 *      the bias legible; keeping the rules here makes every number unit-testable.
 * Data source: `ExperimentAudit` (audit.json) and `Session` rows (sessions.ndjson) of one run.
 *
 * Thresholds: detectors fire on ANY affected session (tolerance 0%) using per-session rules from
 * `thresholdsUsed` (visibleRatio, visibleMs, flickerMs); the experiment fails below `failBelowScore`.
 */

import type { ExperimentAudit, Finding, Session } from './types';
import { findingMeta, CODEMODS } from './catalog';
import { isSeen } from './xray';

export interface FunnelStage {
  key: 'evaluated' | 'sent' | 'received' | 'seen' | 'converted';
  label: string;
  count: number;
}

export interface FunnelRow {
  variant: string;
  identities: number;
  stages: FunnelStage[];
  /** Flagsmith's own exposure count for this variant (environment-wide, all time), if fetched */
  flagsmithCounted: number | null;
  /** warehouse rows for this run's identities, if the warehouse check ran */
  warehouseRows: number | null;
  /** seen / sent */
  seenRate: number;
}

function conversionEvents(exp: ExperimentAudit): Set<string> {
  const names = new Set<string>();
  for (const m of exp.metricSemantics ?? []) {
    if (m.direction !== 'informational') names.add(m.eventName);
  }
  return names;
}

/**
 * Per-variant funnel over crawled sessions (unweighted). "Converted" counts sessions that were seen
 * AND sent a conversion event named by one of the experiment's (non-informational) metrics; when the
 * audit lists no metrics, any non-exposure, non-seen event counts.
 */
export function exposureFunnel(exp: ExperimentAudit, sessions: Session[]): FunnelRow[] {
  const feature = exp.feature;
  const convNames = conversionEvents(exp);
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
    const sent = exps.length > 0;
    const received = exps.some((e) => e.delivered);
    const seen = received && isSeen(s, feature);
    const converted =
      seen &&
      s.events.some((e) =>
        convNames.size > 0
          ? convNames.has(e.event)
          : e.event !== '$flag_exposure' && !e.event.startsWith('seen_'),
      );
    const st = row.stages;
    st[0]!.count += 1;
    if (sent) st[1]!.count += 1;
    if (received) st[2]!.count += 1;
    if (seen) st[3]!.count += 1;
    if (converted) st[4]!.count += 1;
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

/**
 * Seen-rate gap between arms. Prefers Flagsmith's own `Seen: <feature>` metric
 * (`seenComparison.differentialDilutionGap`, real traffic) and falls back to the crawl.
 */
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

/** SRM p below this is treated as a sample-ratio mismatch (conventional 0.01 alarm level). */
export const SRM_ALPHA = 0.01;

export interface SrmContrast {
  pValue: number | null;
  flagsmithPValue: number | null;
  balanced: boolean | null;
  score: number;
  /** true when the split looks healthy but integrity fails: the case only Exposcope catches */
  hiddenByBalance: boolean;
  caption: string;
}

export function srmContrast(exp: ExperimentAudit): SrmContrast {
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
    score: exp.score,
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

const pctS = (v: number) => `${Math.round(v * 100)}%`;

/** One line: measured value vs the rule/threshold that the detector applies. */
export function measuredVsThreshold(f: Finding, exp: ExperimentAudit): string {
  const th = exp.thresholdsUsed;
  const vr = pctS(th?.visibleRatio ?? 0.5);
  const vms = th?.visibleMs ?? 500;
  const raw = `${pctS(f.rate)} (${f.affectedSessions.length}/${f.applicableSessions})`;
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

export function engineerMessage(
  f: Finding,
  exp: ExperimentAudit,
  runId: string,
  sessions: Session[],
): string {
  const meta = findingMeta(f.code);
  const sample = sessions.find((s) => f.affectedSessions.includes(s.sessionId));
  const shot = sample?.screenshots?.atExposure ?? sample?.screenshots?.fullPage;
  const locs = (f.locations ?? [])
    .slice(0, 3)
    .map(
      (l) =>
        `  - ${l.file}:${l.line} (${l.kind}${l.enclosingComponent ? ` in ${l.enclosingComponent}` : ''})`,
    );
  const lines = [
    `[Exposcope] ${f.code} ${f.title} in \`${exp.feature}\` (Flagsmith experiment #${exp.experimentId}, run ${runId})`,
    `Status: ${checkStatus(f).toUpperCase()} · ${measuredVsThreshold(f, exp)}`,
    `Why Flagsmith miscounts it: ${meta.why.replace(/`/g, '')}`,
    `Evidence: ${f.affectedSessions.length} affected session(s), e.g. ${f.affectedSessions[0] ?? 'n/a'}${shot ? `; screenshot .exposcope/runs/${runId}/${shot}` : ''}`,
  ];
  if (f.ratesByVariant)
    lines.push(
      `By variant: ${Object.entries(f.ratesByVariant)
        .map(([k, v]) => `${k} ${pctS(v)}`)
        .join(', ')}`,
    );
  if (locs.length > 0) lines.push('Code:', ...locs);
  const fix = f.fixHint ?? 'Review';
  lines.push(`Fix: ${fix}${CODEMODS[fix] ? ` · ${CODEMODS[fix]}` : ''}`);
  if (fix.startsWith('CM-'))
    lines.push(
      `Run: exposcope fix ${exp.feature} --run ${runId}   (asks for approval before any change)`,
    );
  return lines.join('\n');
}

export interface FilmFrame {
  t: number;
  src: string;
}

export interface Filmstrip {
  sessionId: string;
  identity: string;
  profile: string;
  frames: FilmFrame[];
  exposureT: number | null;
  visibleT: number | null;
  caption: string;
}

/** Up to `max` frames from the first affected session that has frames, spread across the session. */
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
  const exp = s.events.find((e) => e.event === '$flag_exposure' && e.feature_name === f.feature);
  const exposureT = exp ? Math.max(0, exp.timestamp - s.navigationStartMs) : null;
  const vis = s.visibility.find((v) => v.feature === f.feature);
  const visibleT = vis?.firstQualifyingVisMs ?? null;
  const sec = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
  const caption = [
    exposureT !== null ? `t=${sec(exposureT)} $flag_exposure sent` : 'no $flag_exposure sent',
    visibleT !== null ? `visible at t=${sec(visibleT)}` : `${f.feature} never visible`,
  ].join(' · ');
  return {
    sessionId: s.sessionId,
    identity: s.identity.id,
    profile: s.profile,
    frames: pick.map((fr) => ({ t: fr.t, src: fr.path })),
    exposureT,
    visibleT,
    caption,
  };
}
