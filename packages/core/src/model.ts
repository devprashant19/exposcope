/**
 * @module @exposcope/core/model
 * What: Core domain types for Exposcope: planned identities, captured Flagsmith SDK events,
 *       viewport visibility timelines, screencast frames, XS-01..XS-14 findings, and audit reports.
 * Why: Shared contract across core, report, agent, lifecycle, cli, mcp, and test packages.
 * Flagsmith source: `event-processor.ts` (POST v1/events payload), `flagsmith-core.ts`
 *                   (`loadingState.source`, `experiment.inExperiment`), `api/experimentation/` models.
 */

export type Variant = string;

export type ProfileName =
  | 'no-scroll'
  | 'half'
  | 'full'
  | 'bounce-3s'
  | 'repeat-visit'
  | 'mobile'
  | 'slow-3g'
  | 'consent-denied'
  | 'blocker';

export type FlagsSource = 'server' | 'cache' | 'default' | 'unknown';

export type FindingCode =
  | 'XS-01'
  | 'XS-02'
  | 'XS-03'
  | 'XS-04'
  | 'XS-05'
  | 'XS-06'
  | 'XS-07'
  | 'XS-08'
  | 'XS-09'
  | 'XS-10'
  | 'XS-11'
  | 'XS-12'
  | 'XS-13'
  | 'XS-14';

export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'info';

export type FixPattern =
  'CM-1' | 'CM-2' | 'CM-3' | 'CM-4' | 'CM-5' | 'CM-6' | 'CM-7' | 'CM-8' | 'CONFIG' | 'INFRA' | null;

export interface PlannedIdentity {
  id: string;
  feature: string;
  expected: Variant;
  enrolled?: boolean;
  traits?: Record<string, unknown>;
}

export interface CapturedEvent {
  event: string;
  feature_name: string | null;
  identifier: string | null;
  value: string | null;
  traits: Record<string, unknown> | null;
  metadata: Record<string, unknown> | null;
  timestamp: number;
  sentAt: number;
  phase: 'natural' | 'flush' | 'server';
  delivered: boolean;
  status?: number;
  error?: string;
}

export interface ServerFlagState {
  enabled: boolean;
  value: unknown;
  variant: string | null;
  experiment: {
    id: number;
    name?: string;
    inExperiment: boolean;
  } | null;
}

export interface FlagsFetchRecord {
  t: number;
  url: string;
  status: number;
  source: FlagsSource;
  flags: Record<string, ServerFlagState>;
}

export interface VariantChangeSample {
  t: number;
  variant: string | null;
}

export interface VisibilitySample {
  feature: string;
  variant?: Variant;
  selector?: string;
  firstPaint?: number;
  inViewMs: number;
  maxRatio: number;
  enteredAt?: number;
  /** First timestamp (ms from navigation) when element stayed >= visibleRatio for >= visibleMs. */
  firstQualifyingVisMs?: number;
  occluded?: boolean;
  existsInDom: boolean;
  variantHistory?: VariantChangeSample[];
  boundingBox?: { x: number; y: number; width: number; height: number };
}

export interface Frame {
  t: number;
  path: string;
  regionHash?: string;
  variantShown?: string | null;
  xrayStatus?: 'seen-exposed' | 'exposed-not-seen' | 'seen-not-exposed' | 'not-enrolled';
}

export interface ConsoleRecord {
  t: number;
  level: string;
  text: string;
}

/** One traced call into the app's Flagsmith JS SDK instance (see crawl/inject/visibilityScript.ts). */
export interface SdkCallRecord {
  /** ms since navigation start (same clock as visibility samples) */
  t: number;
  method: 'getExperimentFlag' | 'trackExposureEvent' | 'getValue' | 'hasFeature';
  feature: string;
  /** SDK `loadingState.source` at call time: NONE | DEFAULT_FLAGS | CACHE | SERVER | UNKNOWN */
  source: string;
}

export interface SdkTrace {
  /** false when the app never assigned `window.flagsmith` (detectors then fall back to timing) */
  attached: boolean;
  calls: SdkCallRecord[];
  /** The SDK event processor's flush interval (ms) read at session end; undefined if not readable */
  flushIntervalMs?: number;
}

export interface Session {
  sessionId: string;
  runId: string;
  identity: PlannedIdentity;
  profile: ProfileName;
  route: string;
  flagsSource: FlagsSource;
  hadCachedFlagsAtLoad?: boolean;
  cacheStorageKeys?: string[];
  flagsFetches: FlagsFetchRecord[];
  events: CapturedEvent[];
  visibility: VisibilitySample[];
  frames: Frame[];
  console: ConsoleRecord[];
  screenshots?: {
    atExposure?: string;
    fullPage?: string;
    xrayOverlay?: string;
  };
  startedAt: number;
  endedAt: number;
  navigationStartMs: number;
  userActions?: { t: number; type: string; selector?: string }[];
  /** SDK call tracer output; undefined for sessions recorded before the tracer existed */
  sdkTrace?: SdkTrace;
  staticHints?: {
    hasExitFlushHandler?: boolean;
    hasUnusedTrackEvents?: string[];
  };
}

export interface CodeLocationHint {
  feature: string;
  kind:
    | 'getExperimentFlag'
    | 'useExperiment'
    | 'trackExposureEvent'
    | 'getValue'
    | 'hasFeature'
    | 'useFlags'
    | 'trackEvent'
    | 'identify'
    | 'init'
    | 'exitFlush'
    | 'jsxMarker';
  file: string;
  line: number;
  column: number;
  enclosingComponent?: string;
  detail?: string;
}

export interface FindingEvidence {
  frames?: string[];
  events?: number[];
  console?: number[];
  sessions?: string[];
  screenshots?: string[];
  details?: Record<string, unknown>;
}

export interface Finding {
  code: FindingCode;
  title: string;
  severity: Severity;
  feature: string;
  variant?: Variant;
  affectedSessions: string[];
  applicableSessions: number;
  rate: number;
  ratesByVariant?: Record<string, number>;
  ratesByProfile?: Record<string, number>;
  evidence: FindingEvidence;
  explanation: string;
  fixHint: FixPattern;
  locations?: CodeLocationHint[];
}

export interface CorrectedEffectEstimate {
  metricName: string;
  measuredLift: number;
  ciLow?: number;
  ciHigh?: number;
  chanceToWin?: number;
  dilutionRate: number;
  correctedLift: number;
  correctedCiLow?: number;
  correctedCiHigh?: number;
  correctedCiIterations?: number;
  correctedCiCrossesZero?: boolean;
  assumptions: string[];
  disclaimer: string;
}

export interface BounceLossEstimate {
  lostCount: number;
  totalBounceSessions: number;
  lossRate: number;
  directionNote: string;
}

export interface SrmPreview {
  observed: Record<string, number>;
  expectedShares: Record<string, number>;
  pValue: number | null;
  flagsmithSrmPValue: number | null;
  warning: string;
}

export interface MetricSemanticsNote {
  metricName: string;
  eventName: string;
  aggregation: 'occurrence' | 'mean' | 'count' | 'sum';
  direction: string;
  note: string;
}

export interface ArmExposureQuality {
  totalExposures: number;
  neverOnScreenCount: number;
  neverOnScreenRate: number;
  onScreenCount: number;
  onScreenRate: number;
}

export interface ExposureQuality {
  totalExposures: number;
  neverOnScreenCount: number;
  neverOnScreenRate: number;
  onScreenCount: number;
  onScreenRate: number;
  byArm: Record<string, ArmExposureQuality>;
}

export interface SeenMetricComparison {
  metricName: string;
  eventName: string;
  perVariantSeenRate: Record<string, number>;
  crawlPredictedSeenRate: Record<string, number>;
  differentialDilutionGap?: number;
}

export interface CrossCheckSummary {
  crawlSentByVariant: Record<string, number>;
  flagsmithCountedByVariant: Record<string, number> | null;
  flagsmithAsOf?: string | null;
  warehouseRowsByVariant?: Record<string, number>;
  warehouseDetails?: { identifier: string; value: string | null; count: number }[];
  /** `postgres` when row-level SQL ran; `api-only` when no warehouse is reachable (e.g. Flagsmith Cloud). */
  warehouseSource?: 'postgres' | 'api-only';
  warehouseNote?: string;
  pendingNote?: string;
}

export interface Thresholds {
  visibleRatio: number;
  visibleMs: number;
  flickerMs: number;
  failBelowScore: number;
  profileWeights: Record<string, number>;
}

export interface ExperimentContext {
  experimentId: number;
  experimentName: string;
  feature: string;
  status: 'created' | 'running' | 'paused' | 'completed';
  variants: string[];
  expectedWeights: Record<string, number>;
  metrics: {
    id: number;
    name: string;
    eventName: string;
    aggregation: 'occurrence' | 'mean' | 'count' | 'sum';
    direction: string;
  }[];
  startedAt?: string | null;
  rolloutUpdatedAt?: string | null;
  selector?: string;
  route: string;
  visualDiff?: boolean;
}

export interface ExperimentAudit {
  schemaVersion: string;
  runId: string;
  timestamp: string;
  experimentId: number;
  experimentName: string;
  feature: string;
  sdkVersion?: string;
  score: number;
  scoreBreakdown: {
    code: FindingCode;
    weight: number;
    rate: number;
    penalty: number;
    cappedAt?: number;
  }[];
  findings: Finding[];
  exposureQuality?: ExposureQuality;
  dilution: Record<Variant, number>;
  correctedEffect?: CorrectedEffectEstimate;
  bounceLoss?: BounceLossEstimate;
  srm?: SrmPreview;
  crossCheck?: CrossCheckSummary;
  metricSemantics?: MetricSemanticsNote[];
  seenComparison?: SeenMetricComparison;
  thresholdsUsed: Thresholds;
}

export interface AuditRunOutput {
  schemaVersion: string;
  runId: string;
  generatedAt: string;
  flagsmithApiUrl: string;
  appBaseUrl: string;
  experiments: ExperimentAudit[];
  overallScore: number;
  coExposureFindings: Finding[];
  cliCallsCount: number;
}
