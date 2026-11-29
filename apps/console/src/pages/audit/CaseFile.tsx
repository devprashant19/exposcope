/**
 * @module console/pages/audit/CaseFile
 * What: The first card of the audit page (dark glass), laid out like a case file:
 *       - a quiet freshness pill ("Crawled <date time>", from the run's generatedAt);
 *       - the amber score-history trace (where the list card's trace lands, see `handoff.ts`);
 *       - the case code pill above the title (the main finding's code in red, or "clean" in green);
 *       - a metadata grid of glass cells: Run / URL / Flag · variant / Browser · viewport / Crawled / Sessions and a
 *         Verdict cell the red or green stamp lands in;
 *       - the one amber pen-marked evidence print of the card (the flagged element circled on its measured bounding
 *         box, with the measured rate written beside it) next to a ledger of the key figures in light display
 *         numerals, the measured number highlighted.
 *       The stamp is the page's one big moment: it lands once findings have loaded and, when there is a pen mark,
 *       only after the pen has finished; then the sheet takes a small thud.
 * Why: The answer to "can I trust this Flagsmith result?" in one sheet, with every figure labelled raw/weighted
 *      and every field traceable to the run.
 * Data source: `AuditRunOutput` (run metadata), `ExperimentAudit` (score, findings, thresholds, dilution),
 *              raw lens rows + sessions (`sessions.ndjson`), `RunsResponse.trend` (history). The browser is
 *              Chromium (the crawler launches Playwright's chromium); the viewport is read from the run's own
 *              at-exposure screenshot size.
 */
import { useReducedMotion } from 'motion/react';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Highlight, Stamp, thud } from '../../components/fx/Dossier';
import { Skeleton } from '../../components/States';
import { artifactUrl } from '../../lib/api';
import { shortDate } from '../../lib/format';
import type { AuditRunOutput, ExperimentAudit, Session, TrendPoint } from '../../lib/types';
import type { LensRow } from '../../lib/xray';
import type { OpenFrames } from './ContactSheet';
import { PEN_DONE_S, PenEvidence, pickPenSession } from './PenEvidence';
import { InkTrace } from './Trace';

const PEN_DELAY = 0.3;

export function verdictOf(exp: ExperimentAudit) {
  const failBelow = exp.thresholdsUsed?.failBelowScore ?? 80;
  const main = exp.findings.find((f) => f.severity !== 'info') ?? exp.findings[0];
  return { failBelow, fail: exp.score < failBelow, main };
}

/** Desktop viewport as captured: natural size of the first non-mobile at-exposure screenshot of this feature. */
function useViewport(sessions: Session[], feature: string, runId: string) {
  const shot = useMemo(
    () =>
      sessions.find(
        (s) =>
          s.identity.feature === feature && s.profile !== 'mobile' && s.screenshots?.atExposure,
      )?.screenshots?.atExposure,
    [sessions, feature],
  );
  const [size, setSize] = useState<string | null>(null);
  useEffect(() => {
    setSize(null);
    if (!shot) return;
    const im = new Image();
    im.onload = () => setSize(`${im.naturalWidth}×${im.naturalHeight}`);
    im.src = artifactUrl(runId, shot);
  }, [shot, runId]);
  return size;
}

function Cell({ k, children, className }: { k: string; children: ReactNode; className?: string }) {
  return (
    <div className={`mg-cell ${className ?? ''}`}>
      <dt>{k}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function Row({ k, note, children }: { k: string; note?: string; children: ReactNode }) {
  return (
    <div className="ledger-row">
      <dt className="label">
        {k}
        {note && <span className="basis">{note}</span>}
      </dt>
      <dd className="figure">{children}</dd>
    </div>
  );
}

export function CaseFile({
  exp,
  run,
  runId,
  series,
  lens,
  sessions,
  sessionsReady,
  sessionTotal,
  tabs,
  story,
  sheet,
  onOpen,
}: {
  exp: ExperimentAudit;
  run: AuditRunOutput;
  runId: string;
  series: TrendPoint[];
  lens: LensRow[];
  sessions: Session[];
  sessionsReady: boolean;
  sessionTotal: number | null;
  tabs: ReactNode;
  story: ReactNode;
  /** the sheet element the stamp lands on (for the thud) */
  sheet: () => HTMLElement | null;
  onOpen: OpenFrames;
}) {
  const reduce = useReducedMotion();
  const { failBelow, fail, main } = verdictOf(exp);
  const viewport = useViewport(sessions, exp.feature, runId);
  const pen = main && sessionsReady ? pickPenSession(main, sessions) : null;

  // The stamp waits for the sheet (and a travelling trace) to settle, ~0.8 s; with a pen mark, until the pen is down.
  const [settled, setSettled] = useState(!!reduce);
  const [penAt, setPenAt] = useState<number | null>(null);
  const onPlaced = useCallback(() => setPenAt((t) => t ?? performance.now()), []);
  useEffect(() => {
    if (reduce) return;
    const t = window.setTimeout(() => setSettled(true), 820);
    return () => window.clearTimeout(t);
  }, [reduce]);
  const waitingForPen = !reduce && sessionsReady && !!pen;
  const [penDone, setPenDone] = useState(false);
  useEffect(() => {
    if (!waitingForPen) return;
    // if the print never places a circle (image failed / box off-image) the stamp still lands
    const wait =
      penAt === null
        ? 2600
        : Math.max(0, penAt + (PEN_DELAY + PEN_DONE_S) * 1000 - performance.now());
    const t = window.setTimeout(() => setPenDone(true), wait);
    return () => window.clearTimeout(t);
  }, [waitingForPen, penAt]);
  // findings come with audit.json; sessions (for the pen) get 3 s before the stamp stops waiting for them
  const [noSessions, setNoSessions] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setNoSessions(true), 3000);
    return () => window.clearTimeout(t);
  }, []);
  const stampShow = !!reduce || (settled && (sessionsReady || noSessions) && (!pen || penDone));

  const exposed = lens.reduce((s, r) => s + r.exposed, 0);
  const seen = lens.reduce((s, r) => s + r.seen, 0);
  const never = lens.reduce((s, r) => s + r.exposedNotSeen, 0);
  const seenNoExp = lens.reduce((s, r) => s + r.seenNotExposed, 0);
  const variants = lens.length ? lens.map((r) => r.variant) : Object.keys(exp.dilution);
  const dil = Object.entries(exp.dilution);
  const hasMobile = sessions.some(
    (s) => s.identity.feature === exp.feature && s.profile === 'mobile',
  );

  return (
    <div className="case">
      <span className="fresh-tag">Crawled {shortDate(run.generatedAt)}</span>
      {series.length > 0 && <InkTrace series={series} runId={runId} feature={exp.feature} />}

      <header className="case-head">
        <h1 className="case-title">
          <span className={`case-code mono ${main ? '' : 'is-clean'}`}>
            {main ? main.code : 'clean'}
          </span>
          {exp.experimentName}
        </h1>
        <p className="case-sub">
          Flagsmith experiment #{exp.experimentId}
          {exp.sdkVersion ? ` · flagsmith-js ${exp.sdkVersion}` : ''}
        </p>
      </header>
      {tabs}

      <dl className="mgrid" aria-label="Case details">
        <Cell k="Run">
          <span className="mono">{runId}</span>
        </Cell>
        <Cell k="URL">
          <span className="mono">{run.appBaseUrl}</span>
        </Cell>
        <Cell k="Flag · variant">
          <span className="mono">{exp.feature}</span>
          <span className="mg-sub">{variants.join(' / ')}</span>
        </Cell>
        <Cell k="Browser · viewport">
          Chromium · <span className="mono">{viewport ?? (sessionsReady ? 'n/a' : '…')}</span>
          {hasMobile && <span className="mg-sub">+ mobile profile</span>}
        </Cell>
        <Cell k="Crawled">
          <span className="mono">{shortDate(run.generatedAt)}</span>
          <span className="mg-sub">{run.cliCallsCount} Flagsmith CLI calls</span>
        </Cell>
        <Cell k="Sessions">
          <span className="mono">{sessionTotal ?? '…'}</span>
          <span className="mg-sub">
            {exp.findings.length} finding{exp.findings.length === 1 ? '' : 's'} · fails below{' '}
            {failBelow}
          </span>
        </Cell>
        <Cell k="Verdict" className="mg-verdict">
          <Stamp
            key={`${runId}-${exp.feature}`}
            show={stampShow}
            tone={fail ? 'crit' : 'ok'}
            rotate={fail ? -7.5 : -5.5}
            sub={
              fail
                ? main
                  ? `${main.code} · ${main.title}`
                  : `score ${exp.score} / 100`
                : `score ${exp.score} / 100 · ${exp.findings.length === 0 ? 'no findings' : `${exp.findings.length} minor`}`
            }
            onLand={() => thud(sheet())}
          >
            {fail ? 'Claim not supported' : 'Claim verified'}
          </Stamp>
        </Cell>
      </dl>

      <div className={`case-grid${pen ? ' has-print' : ''}`}>
        {pen && main && (
          <div className="case-print">
            <PenEvidence
              f={main}
              sessions={sessions}
              runId={runId}
              onOpen={onOpen}
              delay={PEN_DELAY}
              onPlaced={onPlaced}
            />
          </div>
        )}
        <dl className="ledger" aria-label="Key figures">
          <Row k="Flagsmith was told" note="raw · sessions that sent $flag_exposure">
            {sessionsReady ? (
              <>
                <span className="num-f">{exposed}</span> exposed
              </>
            ) : (
              <Skeleton w={140} h={28} />
            )}
          </Row>
          <Row k="The browser measured" note="raw · ≥50% in view for ≥500 ms">
            {sessionsReady ? (
              <Highlight delay={reduce ? 0 : 0.9}>
                <span className="num-f">{seen}</span> saw it
              </Highlight>
            ) : (
              <Skeleton w={120} h={28} />
            )}
          </Row>
          <Row k="Never on screen" note="raw · share of exposed">
            {sessionsReady ? (
              <>
                <span className="num-f">{never}</span>
                <span className="figure-sub">
                  {' '}
                  ·{' '}
                  {exp.exposureQuality
                    ? Math.round(exp.exposureQuality.neverOnScreenRate * 100)
                    : exposed > 0
                      ? Math.round((never / exposed) * 100)
                      : 0}
                  %
                </span>
              </>
            ) : (
              <Skeleton w={100} h={28} />
            )}
          </Row>
          {sessionsReady && seenNoExp > 0 && (
            <Row k="Seen, no exposure sent" note="raw">
              <span className="num-f">{seenNoExp}</span>
            </Row>
          )}
          <Row k="Exposure Integrity Score" note={`fails below ${failBelow}`}>
            <span className="num-f">{exp.score}</span>
            <span className="figure-sub"> / 100</span>
          </Row>
          {dil.length > 0 && (
            <div className="ledger-foot label">
              weighted dilution · {dil.map(([v, d]) => `${v} ${Math.round(d * 100)}%`).join(' · ')}
            </div>
          )}
        </dl>
      </div>
      {story}
    </div>
  );
}
