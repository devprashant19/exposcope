/**
 * @module console/pages/Audits
 * What: `/audits` in the story's warm-dark material. One page title, a strip of four glass stat cards (runs, below the
 *       pass line, sessions, mean score), then "All runs": a search and two filters on their own row and a grid of
 *       glass run cards. Each card shows the experiment name, the run id, the Exposure Integrity Score (green when it
 *       passes, red below 80) with a pass/fail pill, the experiment's score history as one amber line (dashed 80 pass
 *       level, this run as the bright point), the finding codes as chips and one footer line.
 *       Motion (the page's one signature): each card reveals once per session as it scrolls in, staggered 30 ms
 *       (capped at 8). Opening a card hands its trace to the audit page (see `audit/handoff.ts`); hovering or
 *       focusing a card prefetches the audit chunk and the run's audit.json so that handoff has something to land on.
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
  'bug-lab': 'Bug-lab',
  e2e: 'End-to-end',
  benchmark: 'Benchmark',
  verify: 'Fix verify',
  smoke: 'Smoke',
  run: 'Run',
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
    if (
      e.defaultPrevented ||
      e.button !== 0 ||
      e.metaKey ||
      e.ctrlKey ||
      e.shiftKey ||
      e.altKey ||
      !main
    )
      return;
    const plot = e.currentTarget.querySelector<HTMLElement>('[data-trace-plot]');
    if (plot && series.length > 0) startHandoff(run.runId, main.feature, plot, normPoints(series));
  };
  const label = `Open audit ${run.runId}: score ${run.overallScore} of 100, ${pass ? 'passing' : `below ${PASS_LINE}`}${codes.length ? `, findings ${codes.join(', ')}` : ', no findings'}`;
  const title = main ? main.experimentName : run.runId;
  const more = run.experiments.length - 1;
  return (
    <Link
      to={`/audits/${encodeURIComponent(run.runId)}`}
      className="sc-link"
      aria-label={label}
      onPointerEnter={() => prefetch(run.runId)}
      onFocus={() => prefetch(run.runId)}
      onClick={onClick}
    >
      <div className="glass sc-card">
        <div className="sc-top">
          <h3 className="sc-title">
            {title}
            {more > 0 && <span className="sc-more"> +{more}</span>}
          </h3>
          <p className="sc-sub">
            <span className="mono">{run.runId}</span>
            <span className="sc-kind">
              {KIND_LABEL[run.kind]} · {shortDate(run.generatedAt)}
            </span>
          </p>
        </div>
        <div className="sc-main">
          <span className={`sc-num ${pass ? 'is-pass' : 'is-fail'}`}>
            {run.overallScore}
            <small>/100</small>
          </span>
          <span className={`sc-verdict ${pass ? 'ok' : 'bad'}`}>
            {pass ? 'Pass' : `Below ${PASS_LINE}`}
          </span>
        </div>
        <div className="sc-plot">
          {main && series.length > 0 ? (
            <PhosphorTrace series={series} runId={run.runId} feature={main.feature} />
          ) : (
            <div className="ph-trace ph-empty">No history yet</div>
          )}
          <p className="sc-cap">
            <span className="mono">{main?.feature ?? 'no experiment'}</span> across {series.length}{' '}
            run{series.length === 1 ? '' : 's'}
          </p>
        </div>
        <div className="sc-labels">
          {more > 0 &&
            run.experiments.map((e) => (
              <span key={e.feature} className="sc-tag" title={e.experimentName}>
                <span className="mono">{e.feature}</span>{' '}
                <b className={e.score >= PASS_LINE ? 'ch-seen' : 'ch-gap'}>{e.score}</b>
              </span>
            ))}
          {codes.length === 0 ? (
            <span className="sc-tag sc-tag-ok">No findings</span>
          ) : (
            codes.map((c) => (
              <span
                key={c}
                className={`sc-tag sc-code sev-${findingMeta(c).severity}`}
                title={`${c} · ${findingMeta(c).name}`}
              >
                {c}
              </span>
            ))
          )}
        </div>
        <div className="sc-foot">
          <span>
            {run.sessionCount} sessions · {run.screenshotCount} screenshots
          </span>
          <span className="sc-open" aria-hidden>
            Open →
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
      <div className="power-body" style={{ opacity: 0 }}>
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
    return (['bug-lab', 'e2e', 'verify', 'benchmark', 'smoke', 'run'] as RunKind[]).filter((k) =>
      set.has(k),
    );
  }, [data]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (data?.runs ?? []).filter((r) => {
      if (kind !== 'all' && r.kind !== kind) return false;
      if (health === 'failing' && r.overallScore >= PASS_LINE) return false;
      if (health === 'passing' && r.overallScore < PASS_LINE) return false;
      if (!needle) return true;
      const hay = [
        r.runId,
        ...r.experiments.flatMap((e) => [e.feature, e.experimentName, ...e.codes]),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(needle);
    });
  }, [data, q, kind, health]);

  const runs = data?.runs ?? [];
  const failing = runs.filter((r) => r.overallScore < PASS_LINE).length;
  const sessions = runs.reduce((s, r) => s + r.sessionCount, 0);
  const avg = runs.length ? runs.reduce((s, r) => s + r.overallScore, 0) / runs.length : 0;

  return (
    <div className="container page audits-page">
      <header className="app-head">
        <span className="eyebrow">Audits</span>
        <h1 className="app-title">Every run, every claim checked.</h1>
        <p className="app-lede">
          One card per crawl of your app. The amber line is that experiment&rsquo;s score across
          runs: the bright point is this run and the dashed line is the {PASS_LINE} pass mark. The
          chips are the findings that cost points.
        </p>
      </header>

      {data && (
        <section className="app-sec" aria-label="Totals">
          <PowerOn id="audits-readout">
            <dl className="stat-strip">
              <div className="glass stat-card">
                <dt>Runs on disk</dt>
                <dd>
                  <CountUp value={runs.length} />
                </dd>
              </div>
              <div className="glass stat-card">
                <dt>Below {PASS_LINE}</dt>
                <dd className="ch-gap">
                  <CountUp value={failing} />
                </dd>
              </div>
              <div className="glass stat-card">
                <dt>Sessions crawled</dt>
                <dd>
                  <CountUp value={sessions} />
                </dd>
              </div>
              <div className="glass stat-card">
                <dt>Mean score</dt>
                <dd>
                  <CountUp value={avg} format="score" />
                  <small>/100</small>
                </dd>
              </div>
            </dl>
          </PowerOn>
        </section>
      )}

      <section className="app-sec" aria-labelledby="runs-h">
        <div className="app-sec-head">
          <h2 className="app-h2" id="runs-h">
            All runs
          </h2>
          {data && (
            <span className="filters-count" aria-live="polite">
              {filtered.length} of {runs.length} shown
            </span>
          )}
        </div>

        <div className="filters" role="search">
          <label className="search">
            <Search size={18} aria-hidden />
            <span className="sr-only">Search runs</span>
            <input
              className="input"
              placeholder="Search a run, feature or code (e.g. XS-01)"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </label>
          <Tabs
            role="group"
            ariaLabel="Run kind"
            value={kind}
            onChange={(v) => setKind(v as 'all' | RunKind)}
            items={[
              { id: 'all', label: 'All kinds' },
              ...kinds.map((k) => ({ id: k, label: KIND_LABEL[k] })),
            ]}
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
        </div>

        {loading && (
          <div className="sc-grid" role="status" aria-label="Loading runs">
            {Array.from({ length: 6 }, (_, i) => (
              <div key={i} className="glass sc-card sc-off" />
            ))}
          </div>
        )}
        {error && (
          <ErrorState
            title="Could not load runs"
            detail={
              <>
                The console reads runs through <code className="inline">exposcope ui</code>. (
                {error})
              </>
            }
          />
        )}
        {data && (
          <div className="sc-grid">
            <AnimatePresence initial={false} mode="popLayout">
              {filtered.map((r, i) => (
                <motion.div
                  key={r.runId}
                  layout={reduce ? false : 'position'}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{
                    opacity: 1,
                    y: 0,
                    transition: { duration: DUR.move, ease: EASE_OUT_EXPO, delay: staggerDelay(i) },
                  }}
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
              <div className="glass sc-empty">
                No runs match. Clear the search or run{' '}
                <code className="inline">exposcope run --all</code>.
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
