/**
 * @module console/pages/Audits
 * What: `/audits` in the Scope material. Every run on disk is a small instrument screen: the Exposure Integrity
 *       Score as a mono readout with a PASS/FAIL label, the experiment's score history as an amber phosphor trace
 *       (CH1, the 80 pass line on the graticule, this run as the bright point), and the experiments and finding
 *       codes as instrument labels. A readout strip sums the list; search, kind and pass/fail filters scope it.
 *       Motion: each screen powers on the first time it is seen in a session, staggered 30 ms (capped at 8).
 *       Opening a card hands its trace to the audit page (see `audit/handoff.ts`); hovering or focusing a card
 *       prefetches the audit chunk and the run's audit.json so that handoff has something to land on.
 * Why: The jumping-off point to every real audit; the trace is the same measurement the case file opens with.
 * Data source: `GET /api/runs` (summaries + per-feature trend from `.exposcope/runs/*\/audit.json`).
 */
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Search } from 'lucide-react';
import { useEffect, useMemo, useState, type MouseEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ErrorState } from '../components/States';
import { Tabs } from '../components/Tabs';
import { CountUp } from '../components/CountUp';
import { PowerOn } from '../components/fx/Transitions';
import { fetchJson, runUrl, useApi } from '../lib/api';
import { findingMeta } from '../lib/catalog';
import { shortDate } from '../lib/format';
import { DUR, EASE_OUT_EXPO, EXIT, staggerDelay } from '../lib/motion';
import type { RunKind, RunSummary, RunsResponse } from '../lib/types';
import { startHandoff } from './audit/handoff';
import { normPoints, PhosphorTrace } from './audit/Trace';
import '../styles/pages/audits.css';
import { loadAuditDetail } from '../lib/routes';

const KIND_LABEL: Record<RunKind, string> = {
  'bug-lab': 'bug-lab',
  e2e: 'e2e',
  benchmark: 'benchmark',
  verify: 'fix verify',
  smoke: 'smoke',
  run: 'run',
};

const PASS_LINE = 80;

type Health = 'all' | 'failing' | 'passing';

/** Warm the lazy AuditDetail chunk and the run's audit.json, so opening the card has a page to hand the trace to. */
function prefetch(runId: string) {
  void loadAuditDetail().catch(() => undefined);
  void fetchJson(runUrl(runId)).catch(() => undefined);
}

function RunScreen({ run, trend }: { run: RunSummary; trend: RunsResponse['trend'] }) {
  const main = run.experiments.find((e) => e.issueCodes.length > 0) ?? run.experiments[0];
  const series = main ? (trend[main.feature] ?? []) : [];
  const codes = [...new Set(run.experiments.flatMap((e) => e.issueCodes))];
  const pass = run.overallScore >= PASS_LINE;
  const onClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || !main) return;
    const plot = e.currentTarget.querySelector<HTMLElement>('[data-trace-plot]');
    if (plot && series.length > 0) startHandoff(run.runId, main.feature, plot, normPoints(series));
  };
  const label = `Open audit ${run.runId}: score ${run.overallScore} of 100, ${pass ? 'passing' : `below ${PASS_LINE}`}${codes.length ? `, findings ${codes.join(', ')}` : ', no findings'}`;
  return (
    <Link
      to={`/audits/${encodeURIComponent(run.runId)}`}
      className="sc-link"
      aria-label={label}
      onPointerEnter={() => prefetch(run.runId)}
      onFocus={() => prefetch(run.runId)}
      onClick={onClick}
    >
      <div className="screen sc-card">
        <div className="sc-top readout">
          <span className="sc-case">
            case <b>{run.runId}</b>
          </span>
          <span>{KIND_LABEL[run.kind]}</span>
        </div>
        <div className="sc-main">
          <div className="sc-score">
            <span className="sc-k readout">EIS</span>
            <span className={`sc-num ${pass ? 'ch-seen' : 'ch-gap'}`}>{run.overallScore}</span>
            <span className="sc-of readout">/100</span>
          </div>
          <span className={`sc-verdict ${pass ? 'ok' : 'bad'}`}>{pass ? 'PASS' : `FAIL · <${PASS_LINE}`}</span>
        </div>
        <div className="sc-plot">
          <div className="sc-ch readout">
            <span className="ch ch-claim">CH1</span> score · {main?.feature ?? 'no experiment'}
            <span className="sc-n">
              {series.length} run{series.length === 1 ? '' : 's'}
            </span>
          </div>
          {main && series.length > 0 ? (
            <PhosphorTrace series={series} runId={run.runId} feature={main.feature} />
          ) : (
            <div className="ph-trace ph-empty readout">no history</div>
          )}
        </div>
        <div className="sc-labels">
          {run.experiments.map((e) => (
            <span key={e.feature} className="sc-tag" title={e.experimentName}>
              {e.feature} <b className={e.score >= PASS_LINE ? 'ch-seen' : 'ch-gap'}>{e.score}</b>
            </span>
          ))}
          {codes.length === 0 ? (
            <span className="sc-tag sc-tag-ok">no findings</span>
          ) : (
            codes.map((c) => (
              <span key={c} className={`sc-tag sc-code sev-${findingMeta(c).severity}`} title={`${c} · ${findingMeta(c).name}`}>
                {c}
              </span>
            ))
          )}
        </div>
        <div className="sc-foot readout">
          <span>
            <b>{run.sessionCount}</b> sess
          </span>
          <span>
            <b>{run.screenshotCount}</b> shots
          </span>
          <span className="sc-date">{shortDate(run.generatedAt)}</span>
          <span className="sc-open" aria-hidden>
            open ›
          </span>
        </div>
      </div>
    </Link>
  );
}

/**
 * Staggers the power-on: a screen stays dark until its 30 ms slot (index capped at 8), then PowerOn takes over
 * (which plays once per session and only when in view).
 */
function Slot({ i, id, children }: { i: number; id: string; children: ReactNode }) {
  const reduce = useReducedMotion();
  const [armed, setArmed] = useState(() => !!reduce || i === 0);
  useEffect(() => {
    if (armed) return;
    const t = window.setTimeout(() => setArmed(true), staggerDelay(i) * 1000);
    return () => window.clearTimeout(t);
  }, [armed, i]);
  if (armed) return <PowerOn id={id}>{children}</PowerOn>;
  return (
    <div className="power">
      <div className="power-body" style={{ clipPath: 'inset(0 0 100% 0)' }}>
        {children}
      </div>
    </div>
  );
}

export function AuditsPage() {
  const { data, error, loading } = useApi<RunsResponse>('/api/runs');
  const reduce = useReducedMotion();
  const [q, setQ] = useState('');
  const [kind, setKind] = useState<'all' | RunKind>('all');
  const [health, setHealth] = useState<Health>('all');

  const kinds = useMemo(() => {
    const set = new Set((data?.runs ?? []).map((r) => r.kind));
    return (['bug-lab', 'e2e', 'verify', 'benchmark', 'smoke', 'run'] as RunKind[]).filter((k) => set.has(k));
  }, [data]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (data?.runs ?? []).filter((r) => {
      if (kind !== 'all' && r.kind !== kind) return false;
      if (health === 'failing' && r.overallScore >= PASS_LINE) return false;
      if (health === 'passing' && r.overallScore < PASS_LINE) return false;
      if (!needle) return true;
      const hay = [r.runId, ...r.experiments.flatMap((e) => [e.feature, e.experimentName, ...e.codes])].join(' ').toLowerCase();
      return hay.includes(needle);
    });
  }, [data, q, kind, health]);

  const runs = data?.runs ?? [];
  const failing = runs.filter((r) => r.overallScore < PASS_LINE).length;
  const sessions = runs.reduce((s, r) => s + r.sessionCount, 0);
  const avg = runs.length ? runs.reduce((s, r) => s + r.overallScore, 0) / runs.length : 0;

  return (
    <div className="container page audits-page">
      <div className="audits-head">
        <div className="audits-title">
          <span className="eyebrow">Audits · .exposcope/runs</span>
          <h1>Every run, every claim checked.</h1>
          <p>
            One screen per crawl. <span className="ch ch-claim">CH1</span> is that experiment's score across runs, the bright point is this run and
            the dashed level is the {PASS_LINE} pass line. The labels underneath are the findings that cost points.
          </p>
        </div>
        {data && (
          <PowerOn id="audits-readout" className="audits-readout-wrap">
            <dl className="screen audits-readout">
              <div>
                <dt className="readout">runs</dt>
                <dd>
                  <CountUp value={runs.length} />
                </dd>
              </div>
              <div>
                <dt className="readout">below {PASS_LINE}</dt>
                <dd className="ch-gap">
                  <CountUp value={failing} />
                </dd>
              </div>
              <div>
                <dt className="readout">sessions</dt>
                <dd>
                  <CountUp value={sessions} />
                </dd>
              </div>
              <div>
                <dt className="readout">mean eis</dt>
                <dd>
                  <CountUp value={avg} format="score" />
                </dd>
              </div>
            </dl>
          </PowerOn>
        )}
      </div>

      <div className="filters" role="search">
        <label className="search">
          <Search size={15} aria-hidden />
          <span className="sr-only">Search runs</span>
          <input className="input" placeholder="Search run, feature or code (e.g. XS-01)" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        <Tabs
          role="group"
          ariaLabel="Run kind"
          value={kind}
          onChange={(v) => setKind(v as 'all' | RunKind)}
          items={[{ id: 'all', label: 'All' }, ...kinds.map((k) => ({ id: k, label: KIND_LABEL[k] }))]}
        />
        <Tabs
          role="group"
          ariaLabel="Score"
          value={health}
          onChange={(v) => setHealth(v as Health)}
          items={[
            { id: 'all', label: 'Any score' },
            { id: 'failing', label: 'Failing' },
            { id: 'passing', label: 'Passing' },
          ]}
        />
        {data && (
          <span className="filters-count readout" aria-live="polite">
            {filtered.length}/{runs.length} shown
          </span>
        )}
      </div>

      {loading && (
        <div className="sc-grid" role="status" aria-label="Loading runs">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="screen sc-card sc-off" />
          ))}
        </div>
      )}
      {error && <ErrorState title="Could not load runs" detail={<>The console reads runs through <code className="inline">exposcope ui</code>. ({error})</>} />}
      {data && (
        <div className="sc-grid">
          <AnimatePresence initial={false} mode="popLayout">
            {filtered.map((r, i) => (
              <motion.div
                key={r.runId}
                layout={reduce ? false : 'position'}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0, transition: { duration: DUR.move, ease: EASE_OUT_EXPO, delay: staggerDelay(i) } }}
                exit={{ opacity: 0, transition: EXIT }}
                transition={{ layout: { duration: DUR.move, ease: EASE_OUT_EXPO } }}
              >
                <Slot i={i} id={`run-${r.runId}`}>
                  <RunScreen run={r} trend={data.trend} />
                </Slot>
              </motion.div>
            ))}
          </AnimatePresence>
          {filtered.length === 0 && (
            <div className="screen sc-empty readout">
              No runs match. Clear the search or run <code className="inline">exposcope run --all</code>.
            </div>
          )}
        </div>
      )}
    </div>
  );
}
