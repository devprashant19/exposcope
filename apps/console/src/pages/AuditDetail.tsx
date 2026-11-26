/**
 * @module console/pages/AuditDetail
 * What: `/audits/:runId` — the core page. Tabs per experiment; for the selected experiment:
 *       split-check vs integrity contrast (with score dial + breakdown), "What this means", dilution
 *       lens, corrected-effect explainer, per-variant exposure funnel, check cards, identity timeline,
 *       evidence gallery, Flagsmith cross-check, and a link to the static HTML report.
 * Why: Everything needed to decide "can I trust this Flagsmith result?" and "what do I fix?".
 * Data source: `GET /api/runs/:id` (audit.json), `GET /api/runs/:id/sessions` (sessions.ndjson),
 *              `GET /api/runs` (summary: report link, cached for instant header render).
 */
import { motion } from 'motion/react';
import { ArrowLeft, ChevronRight, ExternalLink } from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { Lightbox, type LightboxItem } from '../components/Lightbox';
import { ErrorState, LoadingBlock, Skeleton } from '../components/States';
import { Tabs } from '../components/Tabs';
import { CodeChip, CleanChip } from '../components/Chips';
import { runUrl, useApi } from '../lib/api';
import { exposureFunnel } from '../lib/checks';
import { shortDate } from '../lib/format';
import type { AuditRunOutput, RunsResponse, SessionsResponse } from '../lib/types';
import { dilutionLens } from '../lib/xray';
import { ContrastPanel } from './audit/Contrast';
import { Story } from './audit/Story';
import { DilutionLens, EffectExplainer, Funnel } from './audit/Lens';
import { FindingsSection } from './audit/Findings';
import { IdentityTimeline } from './audit/Timeline';
import { CrossCheck, EvidenceGallery } from './audit/Evidence';

export function AuditDetailPage() {
  const { runId = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const audit = useApi<AuditRunOutput>(runUrl(runId));
  const sess = useApi<SessionsResponse>(`${runUrl(runId)}/sessions`);
  const runs = useApi<RunsResponse>('/api/runs');
  const summary = runs.data?.runs.find((r) => r.runId === runId);

  const exps = audit.data?.experiments ?? [];
  const featureParam = params.get('exp');
  const exp = exps.find((e) => e.feature === featureParam) ?? exps.find((e) => e.findings.some((f) => f.severity !== 'info')) ?? exps[0];
  const sessions = useMemo(() => sess.data?.sessions ?? [], [sess.data]);
  const lens = useMemo(() => (exp ? dilutionLens(sessions, exp.feature) : []), [sessions, exp]);
  const funnel = useMemo(() => (exp ? exposureFunnel(exp, sessions) : []), [sessions, exp]);

  const [lb, setLb] = useState<{ items: LightboxItem[]; index: number } | null>(null);
  const openImage = useCallback((src: string, caption: string) => setLb({ items: [{ src, alt: caption, caption }], index: 0 }), []);
  const closeLb = useCallback(() => setLb(null), []);
  const pageLb = useCallback((i: number) => setLb((cur) => (cur ? { ...cur, index: i } : cur)), []);

  return (
    <div className="container page">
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
            <Link to={`/audits/${encodeURIComponent(runId)}`} className="back-link mono" aria-current={exp ? undefined : 'page'}>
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
      </nav>
      <div className="page-head" style={{ marginTop: 10 }}>
        <div style={{ minWidth: 0 }}>
          <span className="eyebrow">Audit</span>
          <h1 style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <motion.span layoutId={`title-${runId}`} className="mono" style={{ fontSize: '0.82em', fontWeight: 600, letterSpacing: '-0.02em' }}>
              {runId}
            </motion.span>
          </h1>
          <p style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            {audit.data ? (
              <>
                <span>{shortDate(audit.data.generatedAt)}</span>
                <span className="faint">·</span>
                <span className="mono" style={{ fontSize: 13 }}>{audit.data.appBaseUrl}</span>
                <span className="faint">·</span>
                <span>{sess.data ? `${sess.data.total} sessions` : '… sessions'}</span>
                <span className="faint">·</span>
                <span>{audit.data.cliCallsCount} Flagsmith CLI calls</span>
              </>
            ) : (
              <Skeleton w={320} h={18} />
            )}
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {summary?.reportUrl && (
            <a className="btn btn-sm" href={summary.reportUrl} target="_blank" rel="noreferrer">
              Static HTML report <ExternalLink size={13} aria-hidden />
            </a>
          )}
        </div>
      </div>

      {audit.error && <ErrorState title={`Could not load run "${runId}"`} detail={audit.error} />}
      {audit.loading && !audit.data && <LoadingBlock rows={4} />}

      {exp && audit.data && (
        <>
          {exps.length > 1 && (
            <div style={{ marginBottom: 16 }}>
              <Tabs
                ariaLabel="Experiment"
                value={exp.feature}
                onChange={(f) => setParams({ exp: f }, { replace: true })}
                items={exps.map((e) => ({
                  id: e.feature,
                  label: (
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                      <span className="mono" style={{ fontSize: 12.5 }}>{e.feature}</span>
                      <span className="num" style={{ fontSize: 12, color: e.score >= 80 ? 'var(--seen)' : e.score >= 50 ? 'var(--warn)' : 'var(--crit)' }}>{e.score}</span>
                    </span>
                  ),
                }))}
              />
            </div>
          )}

          <div role={exps.length > 1 ? 'tabpanel' : undefined} key={exp.feature} className="grid" style={{ gap: 16 }}>
            <div className="exp-head">
              <div>
                <h2 style={{ margin: 0, fontSize: 22, fontWeight: 650 }}>{exp.experimentName}</h2>
                <div className="muted" style={{ fontSize: 13.5, marginTop: 4, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                  <span className="mono">{exp.feature}</span>
                  <span className="faint">·</span>
                  <span>Flagsmith experiment #{exp.experimentId}</span>
                  {exp.sdkVersion && (
                    <>
                      <span className="faint">·</span>
                      <span>flagsmith-js {exp.sdkVersion}</span>
                    </>
                  )}
                </div>
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {exp.findings.length === 0 ? <CleanChip label="no findings" /> : exp.findings.map((f) => <CodeChip key={f.code} code={f.code} severity={f.severity} />)}
              </div>
            </div>

            <ContrastPanel exp={exp} layoutId={exps.indexOf(exp) === 0 ? `ring-${runId}` : undefined} />

            {sess.loading && !sess.data ? (
              <Skeleton h={180} />
            ) : (
              <Story exp={exp} lens={lens} />
            )}

            <div className="detail-grid">
              {sess.data ? <DilutionLens exp={exp} lens={lens} /> : <Skeleton h={260} />}
              <EffectExplainer exp={exp} />
            </div>

            {sess.data && funnel.length > 0 && <Funnel exp={exp} funnel={funnel} />}

            <FindingsSection exp={exp} sessions={sessions} runId={runId} onOpenImage={openImage} />

            {sess.data && <IdentityTimeline sessions={sessions} feature={exp.feature} />}
            {sess.error && <ErrorState title="Sessions unavailable" detail={sess.error} />}

            {sess.data && <EvidenceGallery sessions={sessions} exp={exp} runId={runId} onOpen={(items, index) => setLb({ items, index })} />}

            <CrossCheck exp={exp} />

            <div className="panel panel-pad" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              <div>
                <div style={{ fontWeight: 600 }}>Share this audit offline</div>
                <div className="muted" style={{ fontSize: 13.5 }}>The self-contained HTML report has the same numbers and evidence, no server needed.</div>
              </div>
              {summary?.reportUrl ? (
                <a className="btn" href={summary.reportUrl} target="_blank" rel="noreferrer">
                  Open static report <ExternalLink size={14} aria-hidden />
                </a>
              ) : (
                <span className="faint" style={{ fontSize: 13 }}>No report folder in this run.</span>
              )}
            </div>
          </div>
        </>
      )}
      <Lightbox items={lb?.items ?? []} index={lb ? lb.index : null} onClose={closeLb} onIndex={pageLb} />
      <style>{`
        .crumbs ol { list-style: none; margin: 0; padding: 0; display: flex; align-items: center; gap: 6px; flex-wrap: wrap; font-size: 13.5px; }
        .crumbs .sep { color: var(--text-3); display: inline-flex; }
        .crumb-current { color: var(--text); font-size: 13px; }
        .back-link { display: inline-flex; align-items: center; gap: 6px; font-size: 13.5px; color: var(--text-2); min-height: 24px; }
        .back-link:hover { color: var(--text); }
        .exp-head { display: flex; justify-content: space-between; align-items: flex-end; gap: 12px; flex-wrap: wrap; }
      `}</style>
    </div>
  );
}
