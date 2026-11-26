/**
 * @module console/pages/audit/Story
 * What: "What this means" in plain English. Numbers count up and each carries a small basis tag
 *       ("weighted", "raw", "estimate") so profile-weighted and raw figures are never confused.
 * Why: Fixes the screenshot-review defect where "80% never saw it" and "71% (10/14)" appeared side by
 *      side without saying which was which; inline code renders as code, never literal backticks.
 * Data source: `buildStory()` over the audit + raw lens rows (lib/effect.ts).
 */
import { CountUp } from '../../components/CountUp';
import { Prose } from '../../components/Prose';
import { buildStory } from '../../lib/effect';
import type { ExperimentAudit } from '../../lib/types';
import type { LensRow } from '../../lib/xray';

const TONE: Record<string, string> = {
  good: 'var(--seen)',
  warn: 'var(--warn)',
  crit: 'var(--crit)',
  neutral: 'var(--line-3)',
};

export function Story({ exp, lens }: { exp: ExperimentAudit; lens: LensRow[] }) {
  const lines = buildStory(exp, lens);
  return (
    <section className="panel panel-pad" aria-labelledby="story-title">
      <span className="eyebrow" id="story-title">
        What this means
      </span>
      <div style={{ marginTop: 8 }}>
        {lines.map((l, i) => (
          <div key={i} className="story-line">
            <span className="bar" style={{ background: TONE[l.tone] }} aria-hidden />
            <p style={{ margin: 0 }}>
              {l.parts.map((p, j) =>
                p.kind === 'text' ? (
                  <Prose key={j} text={p.text} />
                ) : (
                  <span key={j} className="story-num">
                    <CountUp value={p.value} format={p.format === 'score' ? 'score' : p.format} />
                    {p.format === 'score' && <span className="faint">/100</span>}
                    {p.note && <span className="story-note">{p.note}</span>}
                  </span>
                ),
              )}
            </p>
          </div>
        ))}
      </div>
    </section>
  );
}
