/**
 * @module console/pages/AuditDetail
 * What: `/audits/:runId` on the story's dark glass. For the selected experiment:
 *       1. Case file (one large glass card): crawl date, the amber score-history trace (where the list card's trace
 *          lands), case code + title (the page's one title), experiment tabs, a metadata grid whose Verdict cell takes
 *          the red/green stamp (the page's one signature motion, after the amber pen mark is down), the pen-marked
 *          evidence print, the key-figure ledger and "What this means".
 *       2. Measurements: split check vs integrity (SRM p-value vs score), dilution lens, corrected-effect
 *          explainer ("Estimate · not significance-tested"), per-variant exposure funnel, each in its own glass card.
 *       3. Findings as exhibits (A, B, ...) with screencast contact sheets (frame ruler, run/session/t ids).
 *       4. Identity timeline (filters, zoom and scrub in the URL).
 *       5. Evidence contact sheet, Flagsmith cross-check, link to the static report.
 *       Sections sit 96-128 px apart; cards inside a section 24 px apart; normal scrolling.
 *       Every print opens the frame viewer, which grows out of its thumbnail and shrinks back into it.
 * Why: Everything needed to decide "can I trust this Flagsmith result?" and "what do I fix?", as a file someone
 *      can forward.
 * Data source: `GET /api/runs/:id` (audit.json), `GET /api/runs/:id/sessions` (sessions.ndjson),
 *              `GET /api/runs` (summary + per-feature trend; cached from the list, so the trace is ready at once).
 */
import { ArrowLeft, ChevronRight, ExternalLink } from 'lucide-react';
import { useCallback, useMemo, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { Desk, Paper } from '../components/fx/Dossier';
import { Lightbox, type LightboxItem } from '../components/Lightbox';
import { ErrorState, Skeleton } from '../components/States';
import { Tabs } from '../components/Tabs';
import { runUrl, useApi } from '../lib/api';
import { exposureFunnel } from '../lib/checks';
import type { AuditRunOutput, RunsResponse, SessionsResponse } from '../lib/types';
import { dilutionLens } from '../lib/xray';
import { CaseFile, verdictOf } from './audit/CaseFile';
import type { OpenFrames } from './audit/ContactSheet';
import { ContrastPanel } from './audit/Contrast';
import { CrossCheck, EvidenceGallery } from './audit/Evidence';
import { FindingsSection } from './audit/Findings';
import { DilutionLens, EffectExplainer, Funnel } from './audit/Lens';
import { Story } from './audit/Story';
import { IdentityTimeline } from './audit/Timeline';
import '../styles/pages/audits.css';

interface Viewer {
  items: LightboxItem[];
  index: number;
  origin?: (i: number) => HTMLElement | null;
}

export function AuditDetailPage() {
  const { runId = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const audit = useApi<AuditRunOutput>(runUrl(runId));
  const sess = useApi<SessionsResponse>(`${runUrl(runId)}/sessions`);
  const runs = useApi<RunsResponse>('/api/runs');
  const summary = runs.data?.runs.find((r) => r.runId === runId);
  const sheetRef = useRef<HTMLDivElement>(null);

  const exps = audit.data?.experiments ?? [];
  const featureParam = params.get('exp');
  const exp =
    exps.find((e) => e.feature === featureParam) ??
    exps.find((e) => e.findings.some((f) => f.severity !== 'info')) ??
    exps[0];
  const sessions = useMemo(() => sess.data?.sessions ?? [], [sess.data]);
  const lens = useMemo(() => (exp ? dilutionLens(sessions, exp.feature) : []), [sessions, exp]);
  const funnel = useMemo(() => (exp ? exposureFunnel(exp, sessions) : []), [sessions, exp]);
  const series = exp ? (runs.data?.trend[exp.feature] ?? []) : [];

  const [viewer, setViewer] = useState<Viewer | null>(null);
  const openFrames: OpenFrames = useCallback(
    (items, index, origin) => setViewer({ items, index, origin }),
    [],
  );
  const closeViewer = useCallback(() => setViewer(null), []);
  const pageViewer = useCallback(
    (i: number) => setViewer((cur) => (cur ? { ...cur, index: i } : cur)),
    [],
  );
  const getSheet = useCallback(() => sheetRef.current, []);

  const codes = exp ? [...new Set(exp.findings.map((f) => f.code))] : [];
  const verdict = exp ? verdictOf(exp) : null;

  return (
    <div className="container page dossier">
      <nav aria-label="Breadcrumb" className="crumbs">
        <ol>
          <li>
            <Link to="/audits" className="back-link">
              <ArrowLeft size={15} aria-hidden /> Audits
            </Link>
          </li>
          <li aria-hidden className="sep">
            <ChevronRight size={14} />
          </li>
          <li>
            <Link
              to={`/audits/${encodeURIComponent(runId)}`}
              className="back-link mono"
              aria-current={exp ? undefined : 'page'}
            >
              {runId}
            </Link>
          </li>
          {exp && (
            <>
              <li aria-hidden className="sep">
                <ChevronRight size={14} />
              </li>
              <li aria-current="page" className="mono crumb-current">
                {exp.feature}
              </li>
            </>
          )}
        </ol>
        {summary?.reportUrl && (
          <a
            className="crumb-report mono"
            href={summary.reportUrl}
            target="_blank"
            rel="noreferrer"
          >
            static report <ExternalLink size={12} aria-hidden />
          </a>
        )}
      </nav>

      {audit.error && <ErrorState title={`Could not load run "${runId}"`} detail={audit.error} />}

      <Desk className="audit-desk">
        {!exp && !audit.error && (
          <Paper meta="Opening the case file…">
            <Skeleton h={70} />
            <Skeleton h={34} w="60%" style={{ marginTop: 24 }} />
            <Skeleton h={160} style={{ marginTop: 24 }} />
          </Paper>
        )}

        {exp && audit.data && verdict && (
          <>
            <div ref={sheetRef} className="sheet-wrap">
              <Paper className="case-sheet">
                <CaseFile
                  exp={exp}
                  run={audit.data}
                  runId={runId}
                  series={series}
                  lens={lens}
                  sessions={sessions}
                  sessionsReady={!!sess.data}
                  sessionTotal={sess.data ? sess.data.total : null}
                  sheet={getSheet}
                  onOpen={openFrames}
                  tabs={
                    exps.length > 1 ? (
                      <div className="case-tabs">
                        <Tabs
                          ariaLabel="Experiment"
                          value={exp.feature}
                          onChange={(f) =>
                            setParams({ exp: f }, { replace: true, preventScrollReset: true })
                          }
                          items={exps.map((e) => {
                            const v = verdictOf(e);
                            return {
                              id: e.feature,
                              label: (
                                <span className="case-tab">
                                  <span className="mono">{e.feature}</span>
                                  <span className={`num ${v.fail ? 'is-fail' : 'is-ok'}`}>
                                    {e.score}
                                  </span>
                                </span>
                              ),
                            };
                          })}
                        />
                      </div>
                    ) : null
                  }
                  story={
                    sess.loading && !sess.data ? (
                      <Skeleton h={120} style={{ marginTop: 32 }} />
                    ) : (
                      <Story exp={exp} lens={lens} />
                    )
                  }
                />
              </Paper>
            </div>

            <div
              role={exps.length > 1 ? 'tabpanel' : undefined}
              aria-label={`${exp.feature} details`}
              key={exp.feature}
              className="sheets"
            >
              <section className="ad-sec" aria-label="Measurements">
                <div className="glass ad-card">
                  <ContrastPanel exp={exp} />
                </div>
                <div className="ad-pair">
                  <div className="glass ad-card">
                    {sess.data ? <DilutionLens exp={exp} lens={lens} /> : <Skeleton h={260} />}
                  </div>
                  <div className="glass ad-card">
                    <EffectExplainer exp={exp} />
                  </div>
                </div>
                {sess.data && funnel.length > 0 && (
                  <div className="glass ad-card">
                    <Funnel exp={exp} funnel={funnel} />
                  </div>
                )}
              </section>

              <section
                className="ad-sec"
                aria-label={
                  codes.length
                    ? `Exhibits: ${codes.length} finding${codes.length === 1 ? '' : 's'}`
                    : 'Exhibits: clean'
                }
              >
                <FindingsSection
                  exp={exp}
                  sessions={sessions}
                  runId={runId}
                  onOpenFrames={openFrames}
                />
              </section>

              {sess.data && (
                <section
                  className="ad-sec"
                  aria-label={`Identity timeline: ${sess.data.total} sessions`}
                >
                  <div className="glass ad-card">
                    <IdentityTimeline sessions={sessions} feature={exp.feature} />
                  </div>
                </section>
              )}
              {sess.error && <ErrorState title="Sessions unavailable" detail={sess.error} />}

              <section
                className="ad-sec"
                aria-label={
                  summary ? `Evidence: ${summary.screenshotCount} screenshots` : 'Evidence'
                }
              >
                {sess.data && (
                  <div className="glass ad-card">
                    <EvidenceGallery
                      sessions={sessions}
                      exp={exp}
                      runId={runId}
                      onOpen={openFrames}
                    />
                  </div>
                )}
                <div className="glass ad-card">
                  <CrossCheck exp={exp} />
                </div>
                <div className="glass ad-card offline">
                  <div>
                    <h2 className="panel-title">Share this audit offline</h2>
                    <p className="ds-sub">
                      The self-contained HTML report has the same numbers and evidence
                      {summary ? `, all ${summary.screenshotCount} screenshots,` : ''} no server
                      needed.
                    </p>
                  </div>
                  {summary?.reportUrl ? (
                    <a
                      className="btn btn-primary"
                      href={summary.reportUrl}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Open static report <ExternalLink size={16} aria-hidden />
                    </a>
                  ) : (
                    <span className="ds-sub">No report folder in this run.</span>
                  )}
                </div>
              </section>
            </div>
          </>
        )}
      </Desk>
      <Lightbox
        items={viewer?.items ?? []}
        index={viewer ? viewer.index : null}
        onClose={closeViewer}
        onIndex={pageViewer}
        origin={viewer?.origin}
      />
    </div>
  );
}
