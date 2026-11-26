/**
 * @module console/pages/audit/Contrast
 * What: The "SRM passes, but exposure is broken" contrast panel: the traffic-split check (chi-squared
 *       p-value + Flagsmith's own `srm_p_value`) side by side with the Exposure Integrity Score dial.
 *       Hovering or focusing the dial reveals the per-finding weight breakdown.
 * Why: The key differentiator: when both arms are diluted equally the split looks perfectly healthy,
 *      so standard experiment checks pass; only checking the screen reveals the problem.
 * Data source: `ExperimentAudit.srm`, `.score`, `.scoreBreakdown` (packages/core/src/estimate/score.ts).
 */
import { AnimatePresence, motion } from 'motion/react';
import { CircleCheck, CircleX, CircleHelp } from 'lucide-react';
import { useState } from 'react';
import { ScoreRing } from '../../components/ScoreRing';
import { srmContrast, SRM_ALPHA } from '../../lib/checks';
import { VIEW } from '../../lib/motion';
import type { ExperimentAudit } from '../../lib/types';

function fmtP(p: number | null): string {
  if (p === null) return 'null';
  return p < 0.001 ? '< 0.001' : p.toFixed(p < 0.1 ? 3 : 2);
}

export function ScoreBreakdown({ exp }: { exp: ExperimentAudit }) {
  const total = exp.scoreBreakdown.reduce((s, b) => s + b.penalty, 0);
  const capped = exp.scoreBreakdown.find((b) => b.cappedAt !== undefined);
  return (
    <div style={{ fontSize: 12.5 }}>
      <div style={{ color: 'var(--text)', fontWeight: 600, marginBottom: 6 }}>How {exp.score}/100 is computed</div>
      {exp.scoreBreakdown.length === 0 && <div>No penalties: every check passed.</div>}
      {exp.scoreBreakdown.map((b) => (
        <div key={b.code} className="num" style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
          <span>
            {b.code} · {b.weight} × {Math.round(b.rate * 100)}%
          </span>
          <strong>−{b.penalty.toFixed(1)}</strong>
        </div>
      ))}
      {exp.scoreBreakdown.length > 0 && (
        <div className="num" style={{ borderTop: '1px solid var(--line)', marginTop: 6, paddingTop: 6 }}>
          100 − {total.toFixed(1)}
          {capped ? `, capped at ${capped.cappedAt}` : ''} = <strong>{exp.score}</strong>
        </div>
      )}
      <div style={{ marginTop: 6, color: 'var(--text-3)' }}>weight × rate × 100 per finding · XS-06 / critical XS-12 cap at 20</div>
    </div>
  );
}

export function ContrastPanel({ exp, layoutId }: { exp: ExperimentAudit; layoutId?: string }) {
  const c = srmContrast(exp);
  const [showBreakdown, setShowBreakdown] = useState(false);
  const failBelow = exp.thresholdsUsed?.failBelowScore ?? 80;
  const pass = exp.score >= failBelow;
  return (
    <section className="panel contrast" aria-labelledby="contrast-title">
      <div className="contrast-head">
        <span className="eyebrow" id="contrast-title">
          Split check vs. exposure integrity
        </span>
        {c.hiddenByBalance && <span className="chip chip-warn">Only Exposcope catches this</span>}
      </div>
      <div className="contrast-grid">
        <div className="contrast-cell">
          <div className="k">Traffic split (SRM)</div>
          <div className="verdict">
            {c.balanced === null ? (
              <CircleHelp size={28} color="var(--text-3)" aria-hidden />
            ) : c.balanced ? (
              <CircleCheck size={28} color="var(--seen)" aria-hidden />
            ) : (
              <CircleX size={28} color="var(--crit)" aria-hidden />
            )}
            <div>
              <div className="big">{c.balanced === null ? 'Not computed' : c.balanced ? 'Balanced' : 'Mismatch'}</div>
              <div className="muted num" style={{ fontSize: 13 }}>
                χ² p = {fmtP(c.pValue)} <span className="faint">(alarm below {SRM_ALPHA})</span>
              </div>
            </div>
          </div>
          <div className="faint" style={{ fontSize: 12.5, marginTop: 10 }}>
            Flagsmith <code className="inline">srm_p_value</code>: {c.flagsmithPValue === null ? 'null / not computed' : fmtP(c.flagsmithPValue)}
          </div>
          {exp.srm && (
            <div className="faint num" style={{ fontSize: 12, marginTop: 4 }}>
              observed {Object.entries(exp.srm.observed).map(([k, v]) => `${k} ${v.toLocaleString('en-US')}`).join(' · ')}
            </div>
          )}
        </div>
        <div className="contrast-vs" aria-hidden>
          vs
        </div>
        <div
          className="contrast-cell"
          onMouseEnter={() => setShowBreakdown(true)}
          onMouseLeave={() => setShowBreakdown(false)}
          onFocus={() => setShowBreakdown(true)}
          onBlur={() => setShowBreakdown(false)}
          tabIndex={0}
          aria-describedby="score-breakdown"
          style={{ position: 'relative' }}
        >
          <div className="k">Exposure Integrity Score</div>
          <div className="verdict">
            <ScoreRing score={exp.score} size={112} stroke={7} dial layoutId={layoutId} />
            <div>
              <div className="big" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                {pass ? <CircleCheck size={20} color="var(--seen)" aria-hidden /> : <CircleX size={20} color="var(--crit)" aria-hidden />}
                {pass ? 'Trustworthy' : 'Distorted'}
              </div>
              <div className="muted" style={{ fontSize: 13 }}>
                fails below {failBelow} · {exp.findings.filter((f) => f.severity !== 'info').length} finding(s)
              </div>
              <div className="faint" style={{ fontSize: 12, marginTop: 4 }}>hover or focus for the breakdown</div>
            </div>
          </div>
          <AnimatePresence>
            {showBreakdown && (
              <motion.div
                id="score-breakdown"
                role="tooltip"
                className="tooltip"
                style={{ right: 12, top: 40, minWidth: 260 }}
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.14 }}
              >
                <ScoreBreakdown exp={exp} />
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
      <motion.p className="contrast-cap" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ ...VIEW, delay: 0.4 }}>
        {c.caption}
      </motion.p>
      <style>{`
        .contrast { padding: 18px 20px 16px; }
        .contrast-head { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; }
        .contrast-grid { display: grid; grid-template-columns: minmax(0,1fr) auto minmax(0,1fr); gap: 16px; align-items: stretch; margin-top: 14px; }
        .contrast-cell { border: 1px solid var(--line); border-radius: 10px; padding: 14px 16px; background: rgba(255,255,255,0.015); }
        .contrast-cell .k { font-size: 12.5px; color: var(--text-2); }
        .contrast-cell .verdict { display: flex; gap: 14px; align-items: center; margin-top: 10px; }
        .contrast-cell .big { font-size: 20px; font-weight: 600; }
        .contrast-vs { align-self: center; font-family: var(--font-mono); font-size: 12px; color: var(--text-3); }
        .contrast-cap { margin: 14px 0 0; font-size: 14.5px; color: var(--text); }
        @media (max-width: 760px) { .contrast-grid { grid-template-columns: minmax(0,1fr); } .contrast-vs { display: none; } }
      `}</style>
    </section>
  );
}
