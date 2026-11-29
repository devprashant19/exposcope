/**
 * @module console/pages/audit/Lens
 * What: Three quantitative panels for one experiment:
 *       - DilutionLens: per variant, exposed sessions split into "seen" (green) vs "exposed, never seen"
 *         (amber), plus any "seen, no exposure" (red); raw counts, with the weighted dilution stated beside.
 *       - Funnel: per-variant assignment -> exposure funnel (evaluated, sent, received by Flagsmith,
 *         actually seen, converted) with drop-offs, Flagsmith's own count, and the seen-rate gap.
 *       - EffectExplainer: Δ ÷ (1 − d) with the run's real values, shown as a range with assumptions and
 *         an explicit "estimate, not significance-tested" badge.
 * Why: Makes dilution and its effect on the readout visible, without overclaiming.
 * Data source: sessions (raw counts), `ExperimentAudit.dilution` (weighted), `.correctedEffect`,
 *              `.crossCheck` (Flagsmith /exposures/ + warehouse), `.seenComparison`.
 */
import { motion, useReducedMotion } from 'motion/react';
import { useState } from 'react';
import { Prose } from '../../components/Prose';
import { ViewToggle } from '../../components/ViewToggle';
import { CountUp } from '../../components/CountUp';
import { correctedEffectView, describeProfileMix } from '../../lib/effect';
import { seenRateGap, type FunnelRow } from '../../lib/checks';
import { EASE_OUT_EXPO } from '../../lib/motion';
import type { ExperimentAudit } from '../../lib/types';
import type { LensRow } from '../../lib/xray';

const grow = (delay: number, reduce: boolean | null) => ({
  initial: reduce ? false : { scaleX: 0 },
  whileInView: { scaleX: 1 },
  viewport: { once: true, margin: '0px 0px -40px 0px' }, // bottom only: a scaleX(0) bar at the left edge must still count as in view
  transition: { duration: 0.8, ease: EASE_OUT_EXPO, delay },
});

export function DilutionLens({ exp, lens }: { exp: ExperimentAudit; lens: LensRow[] }) {
  const reduce = useReducedMotion();
  const [hover, setHover] = useState<string | null>(null);
  const max = Math.max(1, ...lens.map((r) => r.exposed + r.seenNotExposed));
  const xs01 = exp.findings.find((f) => f.code === 'XS-01');
  const [table, setTable] = useState(false);
  return (
    <section className="ds-panel" aria-labelledby="lens-title">
      <div className="panel-head-row">
        <h3 className="panel-title" id="lens-title">
          Dilution lens
        </h3>
        <ViewToggle table={table} onChange={setTable} label="dilution lens" />
      </div>
      <p className="panel-sub">
        Exposed sessions per variant, split by whether the element was ever on screen. Raw crawl
        counts, all profiles.
      </p>
      {exp.exposureQuality && exp.exposureQuality.totalExposures > 0 && (
        <p
          className="lens-callout"
          style={{
            margin: '8px 0 12px',
            fontSize: '0.88rem',
            color: 'var(--amber, #f59e0b)',
            fontWeight: 500,
          }}
        >
          <strong>Exposure quality:</strong>{' '}
          {Math.round(exp.exposureQuality.neverOnScreenRate * 100)}% of exposures never on screen (
          {exp.exposureQuality.neverOnScreenCount}/{exp.exposureQuality.totalExposures})
          {Object.keys(exp.exposureQuality.byArm).length > 0 && (
            <span>
              {' '}
              ·{' '}
              {Object.entries(exp.exposureQuality.byArm)
                .map(([k, v]) => `${k}=${Math.round(v.neverOnScreenRate * 100)}%`)
                .join(', ')}
            </span>
          )}
        </p>
      )}
      <div className="lens-legend" aria-hidden>
        <span>
          <i style={{ background: 'var(--seen)' }} /> Seen · exposed
        </span>
        <span>
          <i className="seg-ens" style={{ background: 'var(--warn)' }} /> Exposed · never seen
        </span>
        <span>
          <i style={{ background: 'var(--crit)' }} /> Seen · no exposure
        </span>
      </div>
      {table ? (
        <div className="table-wrap" style={{ marginTop: 12 }}>
          <table className="table">
            <caption className="sr-only">
              Dilution lens: exposed and seen sessions per variant
            </caption>
            <thead>
              <tr>
                <th scope="col">Variant</th>
                <th scope="col" className="n">
                  Sessions
                </th>
                <th scope="col" className="n">
                  Exposed
                </th>
                <th scope="col" className="n">
                  Seen · exposed
                </th>
                <th scope="col" className="n">
                  Exposed · never seen
                </th>
                <th scope="col" className="n">
                  Seen · no exposure
                </th>
                <th scope="col" className="n">
                  Raw dilution
                </th>
                <th scope="col" className="n">
                  Weighted
                </th>
              </tr>
            </thead>
            <tbody>
              {lens.map((r) => (
                <tr key={r.variant}>
                  <th scope="row" className="mono" style={{ fontWeight: 500 }}>
                    {r.variant}
                  </th>
                  <td className="n">{r.sessions}</td>
                  <td className="n">{r.exposed}</td>
                  <td className="n">{r.seen}</td>
                  <td className="n">{r.exposedNotSeen}</td>
                  <td className="n">{r.seenNotExposed}</td>
                  <td className="n">{Math.round(r.rawDilution * 100)}%</td>
                  <td className="n">
                    {exp.dilution[r.variant] !== undefined
                      ? `${Math.round(exp.dilution[r.variant]! * 100)}%`
                      : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div style={{ display: 'grid', gap: 18, marginTop: 14 }}>
          {lens.map((r, i) => {
            const segs = [
              { key: 'seen', n: r.seen, color: 'var(--seen)', label: 'seen and exposed' },
              {
                key: 'ens',
                n: r.exposedNotSeen,
                color: 'var(--warn)',
                label: 'exposed but never seen',
              },
              {
                key: 'sne',
                n: r.seenNotExposed,
                color: 'var(--crit)',
                label: 'seen with no exposure',
              },
            ].filter((s) => s.n > 0);
            const weighted = exp.dilution[r.variant];
            return (
              <div key={r.variant}>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    gap: 12,
                    fontSize: 13.5,
                    marginBottom: 6,
                  }}
                >
                  <span>
                    <span className="mono" style={{ color: 'var(--text)' }}>
                      {r.variant}
                    </span>{' '}
                    <span className="faint">· {r.sessions} sessions</span>
                  </span>
                  <span className="muted">
                    <span className="num" style={{ color: 'var(--text)' }}>
                      {r.seen}
                    </span>{' '}
                    of <span className="num">{r.exposed}</span> exposed saw it
                  </span>
                </div>
                <div
                  className="lens-track"
                  role="img"
                  aria-label={`${r.variant}: ${segs.map((s) => `${s.n} ${s.label}`).join(', ')}`}
                >
                  {segs.map((s, j) => (
                    <motion.div
                      key={s.key}
                      className={`lens-seg seg-${s.key}`}
                      style={{
                        width: `calc(${(s.n / max) * 100}% - 2px)`,
                        background: s.color,
                        opacity: hover && hover !== `${r.variant}-${s.key}` ? 0.45 : 1,
                      }}
                      {...grow(0.1 + i * 0.12 + j * 0.08, reduce)}
                      onPointerEnter={() => setHover(`${r.variant}-${s.key}`)}
                      onPointerLeave={() => setHover(null)}
                      title={`${s.n} ${s.label}`}
                    >
                      {(s.n / max) * 100 > 9 && <span className="lens-lbl">{s.n}</span>}
                    </motion.div>
                  ))}
                </div>
                <div className="faint" style={{ fontSize: 12.5, marginTop: 6 }}>
                  Raw, all profiles: <span className="num">{Math.round(r.rawDilution * 100)}%</span>{' '}
                  of exposed sessions never saw it
                  {weighted !== undefined && (
                    <>
                      {' · '}Weighted to traffic mix:{' '}
                      <span className="num" style={{ color: 'var(--text-2)' }}>
                        {Math.round(weighted * 100)}%
                      </span>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
      <p className="faint" style={{ fontSize: 12, margin: '14px 0 0' }}>
        Weighted = crawl rates re-weighted to{' '}
        {describeProfileMix(exp.thresholdsUsed?.profileWeights)}; that is the number used for the
        estimate.
        {xs01 && (
          <>
            {' '}
            The XS-01 check counts only {xs01.applicableSessions} exposed sessions (it leaves out
            the full-scroll control and 3-second bounce profiles), so its raw rate is{' '}
            {Math.round(xs01.rate * 100)}% ({xs01.affectedSessions.length}/{xs01.applicableSessions}
            ).
          </>
        )}
      </p>
      <style>{`
        .lens-legend { display: flex; gap: 14px; flex-wrap: wrap; margin-top: 12px; font-size: 12px; color: var(--text-2); }
        .lens-legend span { display: inline-flex; align-items: center; gap: 6px; }
        .lens-legend i { width: 10px; height: 10px; border-radius: 3px; display: inline-block; }
        .lens-track { display: flex; gap: 2px; height: 22px; }
        .lens-seg { height: 100%; border-radius: 4px; transform-origin: left center; display: flex; align-items: center; padding-left: 8px; transition: opacity 140ms var(--ease-out-expo); }
        .lens-lbl { font-family: var(--font-mono); font-size: 12px; font-weight: 600; color: var(--accent-ink); }
      `}</style>
    </section>
  );
}

export function Funnel({ exp, funnel }: { exp: ExperimentAudit; funnel: FunnelRow[] }) {
  const reduce = useReducedMotion();
  const gap = seenRateGap(exp, funnel);
  const [table, setTable] = useState(false);
  return (
    <section className="ds-panel" aria-labelledby="funnel-title">
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          gap: 16,
          flexWrap: 'wrap',
          alignItems: 'flex-start',
        }}
      >
        <div>
          <h3 className="panel-title" id="funnel-title">
            Exposure funnel per variant
          </h3>
          <p className="panel-sub">
            Crawled sessions from evaluation to conversion. Each step shows how many survived and
            how many dropped.
          </p>
          <div style={{ marginTop: 8 }}>
            <ViewToggle table={table} onChange={setTable} label="exposure funnel" />
          </div>
        </div>
        <div className="gap-tile">
          <div className="k">Seen-rate gap between arms</div>
          <div className="v num">
            {gap.gap === null ? 'n/a' : `${Math.round(gap.gap * 100)} pp`}
          </div>
          <div className="faint" style={{ fontSize: 12.5 }}>
            {gap.source === 'flagsmith-seen-metric'
              ? 'from Flagsmith "Seen" metric (real traffic)'
              : 'from this crawl; install the Seen metric for real traffic'}
          </div>
        </div>
      </div>
      {table ? (
        <div className="table-wrap" style={{ marginTop: 14 }}>
          <table className="table">
            <caption className="sr-only">Exposure funnel per variant</caption>
            <thead>
              <tr>
                <th scope="col">Variant</th>
                {funnel[0]?.stages.map((st) => (
                  <th key={st.key} scope="col" className="n">
                    {st.label}
                  </th>
                ))}
                <th scope="col" className="n">
                  Seen rate
                </th>
                <th scope="col" className="n">
                  Flagsmith /exposures/
                </th>
              </tr>
            </thead>
            <tbody>
              {funnel.map((row) => (
                <tr key={row.variant}>
                  <th scope="row" className="mono" style={{ fontWeight: 500 }}>
                    {row.variant}
                  </th>
                  {row.stages.map((st) => (
                    <td key={st.key} className="n">
                      {st.count}
                    </td>
                  ))}
                  <td className="n">{Math.round(row.seenRate * 100)}%</td>
                  <td className="n">
                    {row.flagsmithCounted === null
                      ? '—'
                      : row.flagsmithCounted.toLocaleString('en-US')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="funnel-grid">
          {funnel.map((row, ri) => {
            const base = Math.max(1, row.stages[0]!.count);
            return (
              <div key={row.variant} className="funnel-col">
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'baseline',
                    marginBottom: 10,
                    gap: 8,
                  }}
                >
                  <span className="mono" style={{ color: 'var(--text)', fontSize: 13.5 }}>
                    {row.variant}
                  </span>
                  <span className="faint" style={{ fontSize: 12 }}>
                    {row.identities} identities · seen rate{' '}
                    <span className="num" style={{ color: 'var(--text-2)' }}>
                      {Math.round(row.seenRate * 100)}%
                    </span>
                  </span>
                </div>
                {row.stages.map((st, si) => {
                  const prev = si > 0 ? row.stages[si - 1]!.count : null;
                  const drop = prev !== null ? prev - st.count : 0;
                  const color =
                    st.key === 'seen'
                      ? 'var(--seen)'
                      : st.key === 'converted'
                        ? 'var(--info)'
                        : 'var(--accent)';
                  return (
                    <div key={st.key} className="f-row">
                      <span className="f-label" title={st.label}>
                        {st.label}
                      </span>
                      <div className="f-track">
                        <motion.div
                          className="f-fill"
                          style={{ width: `${(st.count / base) * 100}%`, background: color }}
                          {...grow(0.08 + ri * 0.1 + si * 0.07, reduce)}
                        />
                      </div>
                      <span className="f-n num">{st.count}</span>
                      <span className="f-drop num">{drop > 0 ? `−${drop}` : ''}</span>
                    </div>
                  );
                })}
                <div className="f-fs">
                  <span>Flagsmith /exposures/ count</span>
                  <span className="num" style={{ color: 'var(--text)' }}>
                    {row.flagsmithCounted === null ? (
                      'not fetched'
                    ) : (
                      <CountUp value={row.flagsmithCounted} />
                    )}
                  </span>
                </div>
                {row.warehouseRows !== null && (
                  <div className="f-fs" style={{ marginTop: 2 }}>
                    <span>Warehouse rows, this run's identities</span>
                    <span className="num" style={{ color: 'var(--text)' }}>
                      {row.warehouseRows}
                    </span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      <p className="faint" style={{ fontSize: 12, margin: '12px 0 0' }}>
        "Received" = Flagsmith answered the events POST (HTTP 2xx). Flagsmith's count is
        environment-wide and all-time, so it is shown beside the funnel, not on its scale.
      </p>
      <style>{`
        .gap-tile { border: 1px solid var(--line); border-radius: 10px; padding: 10px 14px; min-width: 200px; }
        .gap-tile .k { font-size: 12px; color: var(--text-2); }
        .gap-tile .v { font-size: 24px; font-weight: 600; margin-top: 2px; }
        .funnel-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(300px, 100%), 1fr)); gap: 22px; margin-top: 16px; }
        .f-row { display: grid; grid-template-columns: 150px minmax(0,1fr) 34px 34px; gap: 10px; align-items: center; height: 28px; font-size: 12.5px; }
        .f-label { color: var(--text-2); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .f-track { position: relative; height: 12px; background: rgba(255,255,255,0.05); border-radius: 4px; }
        .f-fill { height: 100%; border-radius: 0 4px 4px 0; transform-origin: left center; }
        .f-n { text-align: right; color: var(--text); }
        .f-drop { text-align: right; color: var(--warn); font-size: 12px; }
        .f-fs { display: flex; justify-content: space-between; gap: 10px; margin-top: 10px; padding-top: 8px; border-top: 1px solid var(--line); font-size: 12.5px; color: var(--text-2); }
        @media (max-width: 720px) { .f-row { grid-template-columns: 110px minmax(0,1fr) 28px 30px; gap: 6px; } }
      `}</style>
    </section>
  );
}

function RangeBar({
  low,
  high,
  point,
  min,
  max,
  color,
  label,
}: {
  low: number;
  high: number;
  point: number;
  min: number;
  max: number;
  color: string;
  label: string;
}) {
  const reduce = useReducedMotion();
  const x = (v: number) => `${((v - min) / (max - min)) * 100}%`;
  return (
    <div className="rb">
      <div className="rb-label">{label}</div>
      <div className="rb-track">
        <div className="rb-zero" style={{ left: x(0) }} />
        <motion.div
          className="rb-range"
          style={{ left: x(low), width: `calc(${x(high)} - ${x(low)})`, background: color }}
          initial={reduce ? false : { scaleX: 0, opacity: 0 }}
          whileInView={{ scaleX: 1, opacity: 0.35 }}
          viewport={{ once: true }}
          transition={{ duration: 0.8, ease: EASE_OUT_EXPO }}
        />
        <motion.div
          className="rb-point"
          style={{ left: x(point), background: color }}
          initial={reduce ? false : { opacity: 0, scale: 0.4 }}
          whileInView={{ opacity: 1, scale: 1 }}
          viewport={{ once: true }}
          transition={{ duration: 0.4, delay: 0.5, ease: EASE_OUT_EXPO }}
        />
      </div>
      <div className="rb-vals num">
        {fmt(low)} … <strong>{fmt(point)}</strong> … {fmt(high)}
      </div>
    </div>
  );
}

const fmt = (v: number) => `${v < 0 ? '−' : '+'}${Math.abs(Math.round(v * 100))}%`;

export function EffectExplainer({ exp }: { exp: ExperimentAudit }) {
  const ce = exp.correctedEffect;
  if (!ce) {
    const anyDil = Object.values(exp.dilution).some((d) => d > 0);
    return (
      <section className="ds-panel" aria-labelledby="effect-title">
        <h3 className="panel-title" id="effect-title">
          Effect among people who saw it
        </h3>
        <p className="muted" style={{ fontSize: 14, marginTop: 10 }}>
          {anyDil
            ? 'Flagsmith returned no lift for this experiment yet, so there is nothing to re-scale. Once results arrive the estimate appears here.'
            : 'No dilution was measured, so Flagsmith’s number already describes people who saw the variant. Nothing to correct.'}
        </p>
        <pre className="code" style={{ marginTop: 12 }}>
          Δ_seen ≈ Δ_measured ÷ (1 − d) with d ={' '}
          {Math.round(Math.max(0, ...Object.values(exp.dilution)) * 100)}%
        </pre>
      </section>
    );
  }
  const v = correctedEffectView(ce);
  const hasCi =
    ce.ciLow !== undefined && ce.ciHigh !== undefined && v.low !== null && v.high !== null;
  const vals = [
    v.measured,
    v.corrected ?? 0,
    ce.ciLow ?? 0,
    ce.ciHigh ?? 0,
    v.low ?? 0,
    v.high ?? 0,
    0,
  ];
  const min = Math.min(...vals) - 0.1;
  const max = Math.max(...vals) + 0.1;
  return (
    <section className="ds-panel" aria-labelledby="effect-title">
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          gap: 10,
          flexWrap: 'wrap',
          alignItems: 'center',
        }}
      >
        <h3 className="panel-title" id="effect-title">
          Effect among people who saw it
        </h3>
        <span className="chip chip-warn">Estimate · not significance-tested</span>
      </div>
      <pre className="code" style={{ marginTop: 12 }}>
        {`Δ_seen ≈ Δ_measured ÷ (1 − d)\n       ≈ ${fmt(v.measured)} ÷ (1 − ${v.dilution.toFixed(2)})\n       ≈ ${v.corrected === null ? 'not estimable (d too close to 100%)' : fmt(v.corrected)}`}
      </pre>
      {v.corrected !== null && (
        <div style={{ marginTop: 14, display: 'grid', gap: 12 }}>
          {hasCi && (
            <RangeBar
              label="Flagsmith reports (interval)"
              low={ce.ciLow!}
              high={ce.ciHigh!}
              point={v.measured}
              min={min}
              max={max}
              color="var(--text-2)"
            />
          )}
          {hasCi && (
            <RangeBar
              label="Same scaling, among people who saw it"
              low={v.low!}
              high={v.high!}
              point={v.corrected}
              min={min}
              max={max}
              color="var(--warn)"
            />
          )}
          {v.ifLessDiluted !== null && v.ifMoreDiluted !== null && (
            <p className="muted" style={{ fontSize: 13, margin: 0 }}>
              If dilution were 10 pp lower or higher, the point estimate would move to{' '}
              <span className="num">{fmt(v.ifLessDiluted)}</span> or{' '}
              <span className="num">{fmt(v.ifMoreDiluted)}</span>. Read it as a direction, not a
              result.
            </p>
          )}
        </div>
      )}
      <details style={{ marginTop: 12 }}>
        <summary className="muted" style={{ cursor: 'pointer', fontSize: 13 }}>
          Assumptions ({ce.assumptions.length})
        </summary>
        <ul style={{ margin: '8px 0 0', paddingLeft: 18, fontSize: 13, color: 'var(--text-2)' }}>
          {ce.assumptions.map((a) => (
            <li key={a} style={{ marginBottom: 4 }}>
              <Prose text={a} />
            </li>
          ))}
        </ul>
        <p className="faint" style={{ fontSize: 12.5 }}>
          <Prose text={ce.disclaimer} />
        </p>
      </details>
      <style>{`
        .rb { display: grid; grid-template-columns: minmax(0,1fr); gap: 4px; }
        .rb-label { font-size: 12.5px; color: var(--text-2); }
        .rb-track { position: relative; height: 16px; }
        .rb-zero { position: absolute; top: 0; bottom: 0; width: 1px; background: rgba(255,255,255,0.25); }
        .rb-range { position: absolute; top: 5px; height: 6px; border-radius: 3px; transform-origin: left center; }
        .rb-point { position: absolute; top: 2px; width: 12px; height: 12px; margin-left: -6px; border-radius: 50%; box-shadow: 0 0 0 2px var(--panel); }
        .rb-vals { font-size: 12px; color: var(--text-3); }
        .rb-vals strong { color: var(--text); font-weight: 600; }
      `}</style>
    </section>
  );
}
