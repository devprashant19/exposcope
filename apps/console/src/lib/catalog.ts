/**
 * @module console/lib/catalog
 * What: Static reference copy shown in the console: the XS-01..XS-14 findings catalogue, the CM-1..CM-8
 *       codemods, the planted bug-lab defects, and the six pipeline steps.
 * Why: Findings in audit.json carry a code + title; the console adds the one-line "why it biases results"
 *      and the fix name so a PM understands a card in five seconds.
 * Data source: docs/findings.md, README.md (bug-lab table) and docs/how-it-works.md.
 */

import type { Severity } from './types';

export interface FindingMeta {
  code: string;
  name: string;
  severity: Severity;
  short: string;
  why: string;
  fix: string;
}

export const FINDINGS: Record<string, FindingMeta> = {
  'XS-01': {
    code: 'XS-01',
    name: 'Diluted exposure',
    severity: 'high',
    short: 'Exposure sent, element never seen.',
    why: 'Users counted as "exposed" never had the variant on screen, so the measured effect is watered down.',
    fix: 'CM-1 · record exposure on view (useExposureOnView)',
  },
  'XS-02': {
    code: 'XS-02',
    name: 'Missing exposure',
    severity: 'high',
    short: 'Variant visible, no exposure recorded.',
    why: '`getValue()` / `hasFeature()` read flags without calling `trackExposureEvent`, so real viewers are missing from results.',
    fix: 'CM-2 · route the read through getExperimentFlag',
  },
  'XS-03': {
    code: 'XS-03',
    name: 'Cache-sourced render',
    severity: 'medium',
    short: 'Rendered from cache, exposure silently skipped.',
    why: '`getExperimentFlag` only records when `loadingState.source` is SERVER; cached/default renders are skipped without a warning.',
    fix: 'CM-3 · gate exposure on source === SERVER',
  },
  'XS-04': {
    code: 'XS-04',
    name: 'Variant flicker',
    severity: 'medium',
    short: 'Control paints, then flips to treatment.',
    why: 'Users briefly see the wrong variant, so one session mixes both experiences.',
    fix: 'CM-4 · neutral skeleton while flags load',
  },
  'XS-05': {
    code: 'XS-05',
    name: 'Identity mismatch',
    severity: 'critical',
    short: 'Conversion sent under another identity.',
    why: 'Flagsmith joins metrics to exposures on identifier + environment; a different identifier drops the conversion.',
    fix: 'CM-5 · unify identity before exposure',
  },
  'XS-06': {
    code: 'XS-06',
    name: 'Unattributable exposure',
    severity: 'critical',
    short: 'Exposure value is empty or unkeyed.',
    why: 'An unkeyed multivariate option cannot be attributed to a named variation.',
    fix: 'Config · key every variation',
  },
  'XS-07': {
    code: 'XS-07',
    name: 'Lost on exit',
    severity: 'high',
    short: 'Queued exposure dies when the tab closes.',
    why: 'The SDK flushes every 10 s with no unload flush; short visits never reach Flagsmith.',
    fix: 'CM-6 · flush on pagehide / visibilitychange',
  },
  'XS-08': {
    code: 'XS-08',
    name: 'Wrong variant served',
    severity: 'high',
    short: 'Rendered variant disagrees with Flagsmith.',
    why: 'Local evaluation or an edge proxy drifted from the environment document.',
    fix: 'Infra · refresh environment document',
  },
  'XS-09': {
    code: 'XS-09',
    name: 'Conversion before exposure',
    severity: 'medium',
    short: 'Click recorded before the exposure.',
    why: 'Flagsmith only counts conversions at or after first exposure, so early clicks vanish.',
    fix: 'Code · expose before the CTA is interactive',
  },
  'XS-10': {
    code: 'XS-10',
    name: 'Blocked events',
    severity: 'high',
    short: 'POST /api/v1/events failed.',
    why: 'CSP, blockers or a bad key drop the batch; the SDK fails silently.',
    fix: 'Infra · allow eventsApiUrl / first-party proxy',
  },
  'XS-11': {
    code: 'XS-11',
    name: 'Variant flip',
    severity: 'high',
    short: 'Same identity, two variants.',
    why: 'Identities with more than one exposure value are quarantined from Flagsmith results.',
    fix: 'CM-5 · persist one identity across renders',
  },
  'XS-12': {
    code: 'XS-12',
    name: 'Event-name mismatch',
    severity: 'critical',
    short: 'Checkout_Completed ≠ checkout_completed.',
    why: 'Metric joins are exact and case-sensitive, so the conversion never counts.',
    fix: 'CM-7 · typed event constants from experiment-metrics',
  },
  'XS-13': {
    code: 'XS-13',
    name: 'Server-counted, never delivered',
    severity: 'high',
    short: 'SSR counted it, the browser never showed it.',
    why: 'Server exposure fired for a variant the client overwrote or never rendered.',
    fix: 'Code · reconcile SSR and hydration',
  },
  'XS-14': {
    code: 'XS-14',
    name: 'Co-exposure',
    severity: 'info',
    short: 'Two experiments share one metric event.',
    why: 'Metric joins use identity + event name only, so overlapping experiments share conversions.',
    fix: 'Process · sequence overlapping experiments',
  },
};

export function findingMeta(code: string): FindingMeta {
  return (
    FINDINGS[code] ?? { code, name: code, severity: 'info', short: '', why: '', fix: '' }
  );
}

export const CODEMODS: Record<string, string> = {
  'CM-1': 'Move exposure recording to useExposureOnView (IntersectionObserver).',
  'CM-2': 'Replace getValue/hasFeature with getExperimentFlag + trackExposureEvent.',
  'CM-3': 'Record exposure only once loadingState.source === SERVER.',
  'CM-4': 'Render a neutral placeholder while flags load.',
  'CM-5': 'Use one identity for exposure and conversion events.',
  'CM-6': 'Flush the event queue on pagehide / visibilitychange with keepalive.',
  'CM-7': 'Generate typed event-name constants from experiment metrics.',
  'CM-8': 'Wrap the variant in <Exposure> so exposure and seen fire together.',
  CONFIG: 'Configuration change in Flagsmith (key every multivariate option).',
  INFRA: 'Infrastructure change (CSP, proxy, environment document).',
};

/** Planted defects in the Brewbox bug-lab (README.md, bug-lab/RESULTS.md). */
export const LAB_DEFECTS: Record<string, string> = {
  B1: 'Eager exposure for a banner 1,400 px below the fold',
  B2: 'Plain getValue() on the mobile layout',
  B3: 'getExperimentFlag on mount, before server flags',
  B4: '250 ms control flicker before the server variant',
  B5: 'Email identity passed to the conversion event',
  B6: 'Empty / unkeyed variation value',
  B7: 'No keepalive exit flush (bounce drops events)',
  B8: 'Event name case mismatch (Checkout_Completed)',
  B9: 'Conversion tracked before the exposure',
  B10: 'Mid-session exposure flip (quarantined identity)',
  none: 'Clean build: useExposureOnView + keepalive flush',
};

export interface PipelineStep {
  n: number;
  title: string;
  body: string;
  flagsmith: string;
}

export const PIPELINE: PipelineStep[] = [
  {
    n: 1,
    title: 'Plan',
    body: 'Reads running experiments and buckets synthetic identities (xs-<run>-<n>) evenly per variant.',
    flagsmith: 'flagsmith evaluate <feature> --identity xs-run-1 --json',
  },
  {
    n: 2,
    title: 'Crawl',
    body: 'Playwright drives each identity through real behaviour profiles: no-scroll, half, full, bounce, mobile, repeat visit.',
    flagsmith: 'POST /api/v1/events · GET /api/v1/identities/',
  },
  {
    n: 3,
    title: 'See',
    body: 'An injected visibility script and SDK tracer record what was on screen, for how long, and which SDK call fired.',
    flagsmith: 'loadingState.source · getExperimentFlag · trackExposureEvent',
  },
  {
    n: 4,
    title: 'Diagnose',
    body: 'Fourteen detectors compare every exposure claim with the screen, then score integrity and estimate bias.',
    flagsmith: 'GET …/experiments/{id}/results/ · /exposures/ · warehouse rows',
  },
  {
    n: 5,
    title: 'Fix, with approval',
    body: 'Deterministic codemods CM-1…CM-8 patch the call sites; a re-crawl verifies; nothing ships without a typed yes.',
    flagsmith: 'approve() gate · draft PR · re-crawl verify',
  },
  {
    n: 6,
    title: 'Restart in Flagsmith',
    body: 'Completes the diluted v1 as control and starts a clean v2 with a pre-registered readout date.',
    flagsmith: 'flagsmith api …/experiments/{id}/complete/ → /start/',
  },
];
