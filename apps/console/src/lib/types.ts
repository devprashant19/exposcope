/**
 * @module console/lib/types
 * What: TypeScript shapes for everything the console reads from the `exposcope ui` JSON API.
 * Why: The console is a standalone Vite app, so it mirrors (rather than imports) the subset of
 *      `@exposcope/core` model types it renders; this keeps the browser bundle free of Node code.
 * Data source: `packages/core/src/model.ts` (Session, ExperimentAudit, ...) and
 *              `packages/cli/src/console-api.ts` (RunSummary, LabResponse, ...).
 */

export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'info';

export interface CapturedEvent {
  event: string;
  feature_name: string | null;
  identifier: string | null;
  value: string | null;
  timestamp: number;
  sentAt: number;
  phase: 'natural' | 'flush' | 'server';
  delivered: boolean;
  status?: number;
  error?: string;
}

export interface VisibilitySample {
  feature: string;
  variant?: string;
  selector?: string;
  firstPaint?: number;
  inViewMs: number;
  maxRatio: number;
  enteredAt?: number;
  firstQualifyingVisMs?: number;
  occluded?: boolean;
  existsInDom: boolean;
  variantHistory?: { t: number; variant: string | null }[];
}

export interface FlagsFetchRecord {
  t: number;
  url: string;
  status: number;
  source: 'server' | 'cache' | 'default' | 'unknown';
}

export interface SdkCallRecord {
  t: number;
  method: 'getExperimentFlag' | 'trackExposureEvent' | 'getValue' | 'hasFeature';
  feature: string;
  source: string;
}

export interface Session {
  sessionId: string;
  runId: string;
  identity: { id: string; feature: string; expected: string; enrolled?: boolean };
  profile: string;
  route: string;
  flagsSource: 'server' | 'cache' | 'default' | 'unknown';
  flagsFetches: FlagsFetchRecord[];
  events: CapturedEvent[];
  visibility: VisibilitySample[];
  frames: { t: number; path: string; variantShown?: string | null; xrayStatus?: string }[];
  screenshots?: { atExposure?: string; fullPage?: string; xrayOverlay?: string };
  startedAt: number;
  endedAt: number;
  navigationStartMs: number;
  userActions?: { t: number; type: string; selector?: string }[];
  sdkTrace?: { attached: boolean; calls: SdkCallRecord[] };
}

export interface Finding {
  code: string;
  title: string;
  severity: Severity;
  feature: string;
  variant?: string;
  affectedSessions: string[];
  applicableSessions: number;
  rate: number;
  ratesByVariant?: Record<string, number>;
  ratesByProfile?: Record<string, number>;
  evidence: {
    frames?: string[];
    sessions?: string[];
    screenshots?: string[];
    details?: Record<string, unknown>;
  };
  explanation: string;
  fixHint: string | null;
  locations?: {
    feature: string;
    kind: string;
    file: string;
    line: number;
    column: number;
    enclosingComponent?: string;
  }[];
}

export interface CorrectedEffect {
  metricName: string;
  measuredLift: number;
  ciLow?: number;
  ciHigh?: number;
  chanceToWin?: number;
  dilutionRate: number;
  correctedLift: number;
  assumptions: string[];
  disclaimer: string;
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

export interface ExperimentAudit {
  runId: string;
  timestamp: string;
  experimentId: number;
  experimentName: string;
  feature: string;
  sdkVersion?: string;
  score: number;
  scoreBreakdown: {
    code: string;
    weight: number;
    rate: number;
    penalty: number;
    cappedAt?: number;
  }[];
  findings: Finding[];
  exposureQuality?: ExposureQuality;
  dilution: Record<string, number>;
  correctedEffect?: CorrectedEffect;
  bounceLoss?: {
    lostCount: number;
    totalBounceSessions: number;
    lossRate: number;
    directionNote: string;
  };
  srm?: {
    observed: Record<string, number>;
    expectedShares: Record<string, number>;
    pValue: number | null;
    flagsmithSrmPValue: number | null;
    warning: string;
  };
  crossCheck?: {
    crawlSentByVariant: Record<string, number>;
    flagsmithCountedByVariant: Record<string, number> | null;
    flagsmithAsOf?: string | null;
    warehouseRowsByVariant?: Record<string, number>;
    warehouseDetails?: { identifier: string; value: string | null; count: number }[];
    pendingNote?: string;
  };
  metricSemantics?: {
    metricName: string;
    eventName: string;
    aggregation: string;
    direction: string;
    note: string;
  }[];
  seenComparison?: {
    metricName: string;
    perVariantSeenRate: Record<string, number>;
    crawlPredictedSeenRate: Record<string, number>;
    differentialDilutionGap?: number;
  };
  thresholdsUsed: {
    visibleRatio: number;
    visibleMs: number;
    flickerMs: number;
    failBelowScore: number;
    profileWeights: Record<string, number>;
  };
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

export type RunKind = 'bug-lab' | 'e2e' | 'benchmark' | 'verify' | 'smoke' | 'run';

export interface ExperimentSummary {
  feature: string;
  experimentName: string;
  experimentId: number;
  score: number;
  codes: string[];
  issueCodes: string[];
  worstSeverity: Severity | null;
  dilutionMax: number;
  variants: string[];
}

export interface RunSummary {
  runId: string;
  generatedAt: string;
  overallScore: number;
  appBaseUrl: string;
  kind: RunKind;
  experiments: ExperimentSummary[];
  hasReport: boolean;
  reportUrl: string | null;
  sessionCount: number;
  screenshotCount: number;
  cliCallsCount: number;
}

export interface TrendPoint {
  runId: string;
  generatedAt: string;
  score: number;
}

export interface RunsResponse {
  runs: RunSummary[];
  trend: Record<string, TrendPoint[]>;
}

export interface SessionsResponse {
  runId: string;
  total: number;
  returned: number;
  truncated: boolean;
  sessions: Session[];
}

export interface LabRow {
  lab: string;
  runId: string;
  hasRun: boolean;
  generatedAt: string | null;
  clean: boolean;
  expected: { code: string; feature: string; profiles?: string[] }[];
  detected: { code: string; feature: string; rate: number; severity: Severity }[];
  scoreByFeature: Record<string, number>;
  tp: number;
  fn: number;
  fp: number;
  passed: boolean;
  notes: string[];
}

export interface LabResponse {
  app: string;
  rows: LabRow[];
  totals: {
    cases: number;
    casesWithRuns: number;
    tp: number;
    fn: number;
    fp: number;
    cleanFp: number;
    recall: number;
    precision: number;
    passed: number;
  };
}

/** Payload of the `session` SSE event emitted by `exposcope run --watch` (packages/cli/src/watch.ts). */
export interface WatchSessionEvent {
  completed: number;
  total: number;
  identity: string;
  feature: string;
  expected: string;
  profile: string;
  source: string;
  exposed: boolean;
  maxRatio: number;
  runId?: string;
  sessionId?: string;
  inViewMs?: number;
  seen?: boolean;
  exposurePhase?: string | null;
  durationMs?: number;
}

export interface WatchAuditEvent {
  runId: string;
  overallScore: number;
  reportUrl: string | null;
  experiments: { feature: string; score: number; codes: string[] }[];
}
