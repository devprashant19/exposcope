/**
 * @module console/lib/xray
 * What: Pure mappings from recorded crawl sessions to what the console draws: per-session X-ray state
 *       (seen/exposed), identity timeline marks, the per-variant dilution lens, and live/replay tiles.
 * Why: Keeps every number on screen traceable to `sessions.ndjson` with one documented rule, and makes
 *      those rules unit-testable (apps/console/test/xray.test.ts).
 * Data source: `Session` rows from `GET /api/runs/:id/sessions` and `session` events from the
 *              `exposcope run --watch` SSE stream (relayed at `/api/live/events`).
 *
 * "Seen" uses the crawler's own threshold: the element held >= visibleRatio for >= visibleMs, recorded as
 * `firstQualifyingVisMs`. "Exposed" means a delivered `$flag_exposure` for the session's feature.
 */

import type { Session, WatchSessionEvent } from './types';

export type XrayState = 'seen-exposed' | 'exposed-not-seen' | 'seen-not-exposed' | 'neither';

export function exposuresFor(session: Session, feature = session.identity.feature) {
  return session.events.filter((e) => e.event === '$flag_exposure' && e.feature_name === feature);
}

export function isExposed(session: Session, feature = session.identity.feature): boolean {
  return exposuresFor(session, feature).some((e) => e.delivered);
}

export function isSeen(session: Session, feature = session.identity.feature): boolean {
  const vis = session.visibility.find((v) => v.feature === feature);
  return vis?.firstQualifyingVisMs !== undefined;
}

export function stateOf(exposed: boolean, seen: boolean): XrayState {
  if (exposed && seen) return 'seen-exposed';
  if (exposed) return 'exposed-not-seen';
  if (seen) return 'seen-not-exposed';
  return 'neither';
}

export function xrayState(session: Session, feature = session.identity.feature): XrayState {
  return stateOf(isExposed(session, feature), isSeen(session, feature));
}

export const XRAY_LABEL: Record<XrayState, string> = {
  'seen-exposed': 'Seen · Exposed',
  'exposed-not-seen': 'Exposed · not seen',
  'seen-not-exposed': 'Seen · no exposure',
  neither: 'Not seen · not exposed',
};

/** Chip tone per state: green = honest exposure, amber = diluted, red = missing, neutral otherwise. */
export const XRAY_TONE: Record<XrayState, 'seen' | 'warn' | 'crit' | 'ghost'> = {
  'seen-exposed': 'seen',
  'exposed-not-seen': 'warn',
  'seen-not-exposed': 'crit',
  neither: 'ghost',
};

export type MarkKind =
  | 'fetch'
  | 'paint'
  | 'visible'
  | 'exposure-natural'
  | 'exposure-flush'
  | 'conversion'
  | 'sdk'
  | 'action';

export interface TimelineMark {
  kind: MarkKind;
  /** ms since navigation start */
  t: number;
  label: string;
  detail?: string;
}

export interface SessionTimeline {
  sessionId: string;
  identity: string;
  variant: string;
  profile: string;
  source: string;
  durationMs: number;
  state: XrayState;
  /** span where the element was on screen (enteredAt .. enteredAt + inViewMs), when recorded */
  visibleSpan: { from: number; to: number } | null;
  marks: TimelineMark[];
}

export function sessionTimeline(
  session: Session,
  feature = session.identity.feature,
): SessionTimeline {
  const marks: TimelineMark[] = [];
  const nav = session.navigationStartMs;
  for (const f of session.flagsFetches) {
    marks.push({
      kind: 'fetch',
      t: f.t,
      label: 'Flags fetch',
      detail: `${f.source} · HTTP ${f.status}`,
    });
  }
  const vis = session.visibility.find((v) => v.feature === feature);
  if (vis?.firstPaint !== undefined) {
    marks.push({
      kind: 'paint',
      t: vis.firstPaint,
      label: 'First paint',
      detail: vis.variant ? `variant ${vis.variant}` : undefined,
    });
  }
  if (vis?.firstQualifyingVisMs !== undefined) {
    marks.push({
      kind: 'visible',
      t: vis.firstQualifyingVisMs,
      label: 'Visible',
      detail: `>= ${Math.round(0.5 * 100)}% for 500 ms · max ${Math.round(vis.maxRatio * 100)}%`,
    });
  }
  for (const ev of session.events) {
    const t = Math.max(0, ev.timestamp - nav);
    if (ev.event === '$flag_exposure') {
      marks.push({
        kind: ev.phase === 'flush' ? 'exposure-flush' : 'exposure-natural',
        t,
        label: ev.phase === 'flush' ? '$flag_exposure (exit flush)' : '$flag_exposure',
        detail: `value ${ev.value ?? 'null'} · ${ev.delivered ? `delivered ${ev.status ?? ''}`.trim() : `lost${ev.error ? `: ${ev.error}` : ''}`}`,
      });
    } else {
      marks.push({
        kind: 'conversion',
        t,
        label: ev.event,
        detail: ev.delivered ? 'delivered' : 'not delivered',
      });
    }
  }
  for (const c of session.sdkTrace?.calls ?? []) {
    if (c.feature !== feature) continue;
    marks.push({ kind: 'sdk', t: c.t, label: `${c.method}()`, detail: `SDK source ${c.source}` });
  }
  for (const a of session.userActions ?? []) {
    marks.push({ kind: 'action', t: a.t, label: `User ${a.type}`, detail: a.selector });
  }
  marks.sort((a, b) => a.t - b.t);
  const lastMark = marks.length > 0 ? marks[marks.length - 1]!.t : 0;
  const durationMs = Math.max(1000, session.endedAt - session.startedAt, lastMark + 200);
  const visibleSpan =
    vis && vis.enteredAt !== undefined && vis.inViewMs > 0
      ? { from: vis.enteredAt, to: Math.min(durationMs, vis.enteredAt + vis.inViewMs) }
      : null;
  return {
    sessionId: session.sessionId,
    identity: session.identity.id,
    variant: session.identity.expected,
    profile: session.profile,
    source: session.flagsSource,
    durationMs,
    state: xrayState(session, feature),
    visibleSpan,
    marks,
  };
}

export interface LensRow {
  variant: string;
  sessions: number;
  exposed: number;
  /** exposed AND seen */
  seen: number;
  exposedNotSeen: number;
  seenNotExposed: number;
  /** raw share of exposed sessions that never saw the element */
  rawDilution: number;
}

/** Raw per-variant counts across every crawled session of one feature (all profiles, unweighted). */
export function dilutionLens(sessions: Session[], feature: string): LensRow[] {
  const byVariant = new Map<string, LensRow>();
  for (const s of sessions) {
    if (s.identity.feature !== feature) continue;
    const v = s.identity.expected;
    const row =
      byVariant.get(v) ??
      ({
        variant: v,
        sessions: 0,
        exposed: 0,
        seen: 0,
        exposedNotSeen: 0,
        seenNotExposed: 0,
        rawDilution: 0,
      } as LensRow);
    row.sessions += 1;
    const st = xrayState(s, feature);
    if (st === 'seen-exposed') {
      row.exposed += 1;
      row.seen += 1;
    } else if (st === 'exposed-not-seen') {
      row.exposed += 1;
      row.exposedNotSeen += 1;
    } else if (st === 'seen-not-exposed') {
      row.seenNotExposed += 1;
    }
    byVariant.set(v, row);
  }
  const rows = [...byVariant.values()];
  for (const r of rows) r.rawDilution = r.exposed > 0 ? r.exposedNotSeen / r.exposed : 0;
  // control first, then alphabetical: colour/position follow the variant, not its rank
  return rows.sort((a, b) =>
    a.variant === 'control' ? -1 : b.variant === 'control' ? 1 : a.variant.localeCompare(b.variant),
  );
}

export interface LiveTile {
  id: string;
  identity: string;
  feature: string;
  variant: string;
  profile: string;
  source: string;
  exposed: boolean;
  seen: boolean;
  maxRatio: number;
  state: XrayState;
}

export function tileFromSession(s: Session): LiveTile {
  const exposed = isExposed(s);
  const vis = s.visibility.find((v) => v.feature === s.identity.feature);
  const seen = vis?.firstQualifyingVisMs !== undefined;
  return {
    id: s.sessionId,
    identity: s.identity.id,
    feature: s.identity.feature,
    variant: s.identity.expected,
    profile: s.profile,
    source: s.flagsSource,
    exposed,
    seen,
    maxRatio: vis?.maxRatio ?? 0,
    state: stateOf(exposed, seen),
  };
}

/** Older watch servers do not send `seen`; fall back to the visibility ratio threshold. */
export function tileFromWatchEvent(e: WatchSessionEvent, index: number): LiveTile {
  const seen = e.seen ?? (e.maxRatio >= 0.5 && (e.inViewMs ?? 500) >= 500);
  return {
    id: e.sessionId ?? `${e.identity}-${e.profile}-${index}`,
    identity: e.identity,
    feature: e.feature,
    variant: e.expected,
    profile: e.profile,
    source: e.source,
    exposed: e.exposed,
    seen,
    maxRatio: e.maxRatio,
    state: stateOf(e.exposed, seen),
  };
}

export interface LiveTally {
  total: number;
  seenExposed: number;
  exposedNotSeen: number;
  seenNotExposed: number;
  neither: number;
  /** share (0-100) of sessions whose exposure claim matched the screen: seen+exposed or neither */
  agreement: number;
}

export function tallyTiles(tiles: LiveTile[]): LiveTally {
  const t: LiveTally = {
    total: tiles.length,
    seenExposed: 0,
    exposedNotSeen: 0,
    seenNotExposed: 0,
    neither: 0,
    agreement: 100,
  };
  for (const x of tiles) {
    if (x.state === 'seen-exposed') t.seenExposed += 1;
    else if (x.state === 'exposed-not-seen') t.exposedNotSeen += 1;
    else if (x.state === 'seen-not-exposed') t.seenNotExposed += 1;
    else t.neither += 1;
  }
  t.agreement = t.total > 0 ? Math.round(((t.seenExposed + t.neither) / t.total) * 100) : 100;
  return t;
}

/** Screenshot list for the evidence gallery: one entry per session that has an image. */
export function evidenceShots(sessions: Session[], feature: string, affected: Set<string>) {
  const shots: {
    src: string;
    sessionId: string;
    identity: string;
    profile: string;
    variant: string;
    kind: 'at-exposure' | 'full';
    state: XrayState;
    affected: boolean;
  }[] = [];
  for (const s of sessions) {
    if (s.identity.feature !== feature) continue;
    const st = xrayState(s, feature);
    const isAffected = affected.has(s.sessionId);
    if (s.screenshots?.atExposure) {
      shots.push({
        src: s.screenshots.atExposure,
        sessionId: s.sessionId,
        identity: s.identity.id,
        profile: s.profile,
        variant: s.identity.expected,
        kind: 'at-exposure',
        state: st,
        affected: isAffected,
      });
    } else if (s.screenshots?.fullPage) {
      shots.push({
        src: s.screenshots.fullPage,
        sessionId: s.sessionId,
        identity: s.identity.id,
        profile: s.profile,
        variant: s.identity.expected,
        kind: 'full',
        state: st,
        affected: isAffected,
      });
    }
  }
  // affected sessions first so the gallery opens on evidence
  return shots.sort((a, b) => Number(b.affected) - Number(a.affected));
}
