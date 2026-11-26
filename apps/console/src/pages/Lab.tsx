/**
 * @module console/pages/Lab
 * What: `/lab` — the Brewbox bug-lab matrix: cases B1–B10 + clean (rows) against finding codes
 *       (columns). Each cell says expected/detected (true positive, missed, extra), with precision and
 *       recall meters above. Clicking a case opens its audit.
 * Why: Shows, from real runs, that each planted bug produces exactly its own finding and the clean
 *      build produces none.
 * Data source: `GET /api/lab` = bug-lab/ground-truth.json scored against `.exposcope/runs/buglab-*`
 *              with the same rule as bug-lab/score.ts.
 */
import { motion, useReducedMotion } from 'motion/react';
import { Check, Minus, Plus, X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { CountUp } from '../components/CountUp';
import { ErrorState, LoadingBlock } from '../components/States';
import { useApi } from '../lib/api';
import { LAB_DEFECTS, findingMeta } from '../lib/catalog';
import { EASE_OUT_EXPO, listItem, listParent } from '../lib/motion';
import type { LabResponse, LabRow } from '../lib/types';

function Meter({ label, value, detail }: { label: string; value: number; detail: string }) {
  const reduce = useReducedMotion();
  const tone = value >= 0.9 ? 'var(--seen)' : value >= 0.6 ? 'var(--warn)' : 'var(--crit)';
  return (
    <div className="panel stat">
      <div className="label">{label}</div>
      <div className="value">
        <CountUp value={value} format="pct" />
      </div>
      <div className="meter" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value * 100)} aria-label={label}>
        <motion.span
          style={{ background: tone, width: `${value * 100}%` }}
          initial={reduce ? false : { scaleX: 0 }}
          animate={{ scaleX: 1 }}
          transition={{ duration: 1, ease: EASE_OUT_EXPO, delay: 0.15 }}
        />
      </div>
      <div className="foot">{detail}</div>
    </div>
  );
}

type CellKind = 'tp' | 'fn' | 'fp' | 'none';

function cellFor(row: LabRow, code: string): CellKind {
  const exp = row.expected.some((e) => e.code === code);
  const det = row.detected.some((d) => d.code === code);
  if (exp && det) return 'tp';
  if (exp) return 'fn';
  if (det) return 'fp';
  return 'none';
}

const CELL: Record<CellKind, { bg: string; color: string; label: string }> = {
  tp: { bg: 'var(--seen-soft)', color: 'var(--seen)', label: 'expected and detected' },
  fn: { bg: 'var(--crit-soft)', color: 'var(--crit)', label: 'expected but missed' },
  fp: { bg: 'var(--crit-soft)', color: 'var(--magenta)', label: 'detected but not expected' },
  none: { bg: 'transparent', color: 'var(--text-3)', label: 'not expected, not detected' },
};

export function LabPage() {
  const { data, error, loading } = useApi<LabResponse>('/api/lab');
  const navigate = useNavigate();
  const codes = data
    ? [...new Set(data.rows.flatMap((r) => [...r.expected.map((e) => e.code), ...r.detected.map((d) => d.code)]))].sort()
    : [];
  return (
    <div className="container page">
      <div className="page-head">
        <div>
          <span className="eyebrow">Bug-lab</span>
          <h1>Ten planted bugs, one clean build.</h1>
          <p>
            Brewbox ships with ten deliberate exposure bugs behind <code className="inline">?lab=B1…B10</code>. Each was crawled against a real self-hosted
            Flagsmith. A pass means the planted bug produced exactly its own finding, and the clean build produced none.
          </p>
        </div>
      </div>
      {loading && <LoadingBlock rows={3} />}
      {error && <ErrorState title="Could not load the bug-lab" detail={error} />}
      {data && (
        <>
          <div className="stat-row" style={{ marginBottom: 18 }}>
            <Meter label="Recall" value={data.totals.recall} detail={`${data.totals.tp} of ${data.totals.tp + data.totals.fn} planted bugs detected`} />
            <Meter label="Precision" value={data.totals.precision} detail={`${data.totals.fp} extra finding${data.totals.fp === 1 ? '' : 's'} across all cases`} />
            <div className="panel stat">
              <div className="label">Clean-build false positives</div>
              <div className="value"><CountUp value={data.totals.cleanFp} /></div>
              <div className="foot">?lab=none</div>
            </div>
            <div className="panel stat">
              <div className="label">Cases passing</div>
              <div className="value">
                <CountUp value={data.totals.passed} /> <span className="faint" style={{ fontSize: 16 }}>/ {data.totals.cases}</span>
              </div>
              <div className="foot">{data.totals.casesWithRuns} cases have runs on disk</div>
            </div>
          </div>

          <div className="panel" style={{ overflow: 'hidden' }}>
            <div className="mx-legend">
              {(['tp', 'fn', 'fp', 'none'] as CellKind[]).map((k) => (
                <span key={k}>
                  <span className="mx-dot" style={{ width: 20, height: 20, background: CELL[k].bg, color: CELL[k].color, border: k === 'none' ? '1px solid var(--line)' : 0 }}>
                    {k === 'tp' ? <Check size={12} /> : k === 'fn' ? <X size={12} /> : k === 'fp' ? <Plus size={12} /> : <Minus size={10} />}
                  </span>
                  {CELL[k].label}
                </span>
              ))}
            </div>
            <div className="table-wrap">
              <table className="matrix">
                <caption className="sr-only">Bug-lab cases versus finding codes</caption>
                <thead>
                  <tr>
                    <th scope="col">Case · planted defect</th>
                    {codes.map((c) => (
                      <th key={c} scope="col" title={findingMeta(c).name}>
                        {c}
                      </th>
                    ))}
                    <th scope="col" style={{ textAlign: 'right', paddingRight: 14 }}>
                      Score · result
                    </th>
                  </tr>
                </thead>
                <motion.tbody variants={listParent} initial="hidden" animate="show">
                  {data.rows.map((r) => (
                    <motion.tr key={r.lab} variants={listItem} onClick={() => r.hasRun && navigate(`/audits/${r.runId}`)}>
                      <td className="case">
                        <a
                          href={`/audits/${r.runId}`}
                          onClick={(e) => {
                            e.preventDefault();
                            if (r.hasRun) navigate(`/audits/${r.runId}`);
                          }}
                          style={{ display: 'flex', gap: 10, alignItems: 'baseline' }}
                        >
                          <span className="mono" style={{ fontWeight: 600, color: 'var(--text)', width: 44, flex: 'none' }}>
                            {r.lab}
                          </span>
                          <span className="muted" style={{ fontSize: 13 }}>{LAB_DEFECTS[r.lab] ?? ''}</span>
                        </a>
                      </td>
                      {codes.map((c) => {
                        const k = cellFor(r, c);
                        return (
                          <td key={c} className="cell">
                            <span
                              className="mx-dot"
                              style={{ background: CELL[k].bg, color: CELL[k].color }}
                              aria-label={`${r.lab} ${c}: ${CELL[k].label}`}
                              title={`${c}: ${CELL[k].label}`}
                            >
                              {k === 'tp' ? <Check size={14} /> : k === 'fn' ? <X size={14} /> : k === 'fp' ? <Plus size={14} /> : <span style={{ width: 4, height: 4, borderRadius: 2, background: 'var(--line-2)', display: 'block' }} />}
                            </span>
                          </td>
                        );
                      })}
                      <td style={{ textAlign: 'right', paddingRight: 14, whiteSpace: 'nowrap' }}>
                        <span className="num faint" style={{ fontSize: 12, marginRight: 10 }}>
                          {Object.values(r.scoreByFeature).join(' · ') || '—'}
                        </span>
                        <span className={`chip ${r.passed ? 'chip-seen' : 'chip-crit'}`}>
                          <span className="dot" aria-hidden />
                          {r.passed ? 'pass' : r.hasRun ? 'fail' : 'no run'}
                        </span>
                      </td>
                    </motion.tr>
                  ))}
                </motion.tbody>
              </table>
            </div>
          </div>
          <p className="faint" style={{ fontSize: 12.5, marginTop: 12 }}>
            Scored live from each <code className="inline">buglab-*/audit.json</code> against <code className="inline">bug-lab/ground-truth.json</code>: a finding counts when its code and feature
            match (info-level findings ignored), the same rule as <code className="inline">bug-lab/score.ts</code>. Re-run with <code className="inline">pnpm bug-lab</code>.
          </p>
        </>
      )}
      <style>{`
        .meter { height: 6px; border-radius: 3px; background: rgba(255,255,255,0.06); margin-top: 10px; overflow: hidden; }
        .meter span { display: block; height: 100%; border-radius: 3px; transform-origin: left; }
        .mx-legend { display: flex; gap: 16px; flex-wrap: wrap; padding: 12px 14px; border-bottom: 1px solid var(--line); font-size: 12.5px; color: var(--text-2); }
        .mx-legend > span { display: inline-flex; align-items: center; gap: 8px; }
      `}</style>
    </div>
  );
}
