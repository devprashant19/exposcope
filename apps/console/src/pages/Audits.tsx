/**
 * @module console/pages/Audits
 * What: `/audits` — every run on disk as a card: score ring (shared layout with the detail dial),
 *       per-experiment chips, finding codes, and a per-feature score sparkline with this run marked.
 *       Search, kind filter and pass/fail filter in one row above the list; cards stagger in.
 * Why: The jumping-off point to every real audit; filters scope the whole list.
 * Data source: `GET /api/runs` (summaries + per-feature trend from `.exposcope/runs/*\/audit.json`).
 */
import { AnimatePresence, motion } from 'motion/react';
import { ArrowUpRight, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ScoreRing } from '../components/ScoreRing';
import { Sparkline } from '../components/Sparkline';
import { CleanChip, CodeChip } from '../components/Chips';
import { ErrorState, LoadingBlock } from '../components/States';
import { Tabs } from '../components/Tabs';
import { CountUp } from '../components/CountUp';
import { useApi } from '../lib/api';
import { shortDate } from '../lib/format';
import { listItem, listParent } from '../lib/motion';
import type { RunKind, RunSummary, RunsResponse } from '../lib/types';

const KIND_LABEL: Record<RunKind, string> = {
  'bug-lab': 'bug-lab',
  e2e: 'e2e',
  benchmark: 'benchmark',
  verify: 'fix verify',
  smoke: 'smoke',
  run: 'run',
};

type Health = 'all' | 'failing' | 'passing';

function RunCard({ run, trend }: { run: RunSummary; trend: RunsResponse['trend'] }) {
  const main = run.experiments.find((e) => e.issueCodes.length > 0) ?? run.experiments[0];
  const series = main ? (trend[main.feature] ?? []) : [];
  const idx = series.findIndex((p) => p.runId === run.runId);
  const codes = [...new Set(run.experiments.flatMap((e) => e.issueCodes))];
  return (
    <Link to={`/audits/${encodeURIComponent(run.runId)}`} className="panel run-card" aria-label={`Open audit ${run.runId}, score ${run.overallScore}`}>
      <ScoreRing score={run.overallScore} size={58} stroke={5} layoutId={`ring-${run.runId}`} label={`${run.runId} overall score`} />
      <div style={{ minWidth: 0 }}>
        <div className="run-title">
          <motion.span className="id" layoutId={`title-${run.runId}`}>
            {run.runId}
          </motion.span>
          <span className="chip">{KIND_LABEL[run.kind]}</span>
          {codes.length === 0 ? <CleanChip /> : codes.map((c) => <CodeChip key={c} code={c} />)}
        </div>
        <div className="run-meta">
          <span>{shortDate(run.generatedAt)}</span>
          <span>
            <span className="num">{run.sessionCount}</span> sessions
          </span>
          <span>
            <span className="num">{run.screenshotCount}</span> screenshots
          </span>
        </div>
        <div className="exp-chips">
          {run.experiments.map((e) => (
            <span key={e.feature} className="exp-chip" title={e.experimentName}>
              <span className="mono" style={{ fontSize: 12.5 }}>{e.feature}</span>
              <span className="s" style={{ color: e.score >= 80 ? 'var(--seen)' : e.score >= 50 ? 'var(--warn)' : 'var(--crit)' }}>
                {e.score}
              </span>
            </span>
          ))}
        </div>
      </div>
      <div className="spark-col" style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
        {series.length > 1 && main && (
          <div onClick={(e) => e.preventDefault()} style={{ cursor: 'default' }}>
            <div className="faint mono" style={{ fontSize: 12.5, marginBottom: 2 }}>
              {main.feature} · history
            </div>
            <Sparkline
              points={series.map((p) => ({ label: `${p.runId} · ${shortDate(p.generatedAt)}`, value: p.score }))}
              highlight={idx >= 0 ? idx : undefined}
              width={150}
              height={36}
              label={`${main.feature} score history`}
            />
          </div>
        )}
        <ArrowUpRight size={18} color="var(--text-3)" aria-hidden />
      </div>
    </Link>
  );
}

export function AuditsPage() {
  const { data, error, loading } = useApi<RunsResponse>('/api/runs');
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
      if (health === 'failing' && r.overallScore >= 80) return false;
      if (health === 'passing' && r.overallScore < 80) return false;
      if (!needle) return true;
      const hay = [r.runId, ...r.experiments.flatMap((e) => [e.feature, e.experimentName, ...e.codes])].join(' ').toLowerCase();
      return hay.includes(needle);
    });
  }, [data, q, kind, health]);

  const runs = data?.runs ?? [];
  const failing = runs.filter((r) => r.overallScore < 80).length;
  const sessions = runs.reduce((s, r) => s + r.sessionCount, 0);
  const avg = runs.length ? runs.reduce((s, r) => s + r.overallScore, 0) / runs.length : 0;

  return (
    <div className="container page">
      <div className="page-head">
        <div>
          <span className="eyebrow">Audits</span>
          <h1>Every run, every claim checked.</h1>
          <p>Each card is a real crawl from <code className="inline">.exposcope/runs</code>. The ring is the Exposure Integrity Score; chips are the findings that cost points.</p>
        </div>
      </div>

      {data && (
        <div className="stat-row" style={{ marginBottom: 22 }}>
          <div className="panel stat">
            <div className="label">Runs on disk</div>
            <div className="value"><CountUp value={runs.length} /></div>
          </div>
          <div className="panel stat">
            <div className="label">Below the 80 pass line</div>
            <div className="value"><CountUp value={failing} /></div>
          </div>
          <div className="panel stat">
            <div className="label">Sessions audited</div>
            <div className="value"><CountUp value={sessions} /></div>
          </div>
          <div className="panel stat">
            <div className="label">Mean overall score</div>
            <div className="value"><CountUp value={avg} format="score" /></div>
          </div>
        </div>
      )}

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
      </div>

      {loading && <LoadingBlock rows={4} />}
      {error && <ErrorState title="Could not load runs" detail={<>The console reads runs through <code className="inline">exposcope ui</code>. ({error})</>} />}
      {data && (
        <motion.div className="grid" style={{ gap: 10 }} variants={listParent} initial="hidden" animate="show" key={`${kind}-${health}`}>
          <AnimatePresence initial={false}>
            {filtered.map((r) => (
              <motion.div key={r.runId} variants={listItem} layout="position" exit={{ opacity: 0, transition: { duration: 0.12 } }}>
                <RunCard run={r} trend={data.trend} />
              </motion.div>
            ))}
          </AnimatePresence>
          {filtered.length === 0 && (
            <div className="panel panel-pad muted" style={{ textAlign: 'center' }}>
              No runs match. Clear the search or run <code className="inline">exposcope run --all</code>.
            </div>
          )}
        </motion.div>
      )}
      <style>{`
        .filters { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; margin-bottom: 16px; }
        .search { position: relative; display: flex; align-items: center; flex: 1 1 260px; max-width: 380px; }
        .search svg { position: absolute; left: 11px; color: var(--text-3); }
        .search .input { width: 100%; padding-left: 32px; }
      `}</style>
    </div>
  );
}
