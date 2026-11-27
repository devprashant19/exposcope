/**
 * @module console/pages/Lab
 * What: `/lab`, drawn in the Scope material: the Brewbox bug-lab as a calibration run. When the page loads a scan
 *       line passes down the B1–B10 + clean rows in order; as it crosses a row, that row flips from "measuring" to
 *       its result (PASS / missed / extra), with the expected (ground truth) and detected (measured) finding codes
 *       shown as instrument labels. The recall and precision meters fill step by step to their real values as each
 *       planted bug is confirmed, with odometer numbers. Every row links to the audit it was scored from.
 * Why: Shows, from real runs, that each planted bug produces exactly its own finding and the clean build none, the
 *      way an instrument is calibrated against known references. The sweep is this page's one big moment.
 * Data source: `GET /api/lab` = bug-lab/ground-truth.json scored against `.exposcope/runs/buglab-*` with the same
 *              rule as bug-lab/score.ts.
 */
import { useInView, useReducedMotion } from 'motion/react';
import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { Odometer } from '../components/fx/Odometer';
import { ErrorState, LoadingBlock } from '../components/States';
import { useApi } from '../lib/api';
import { LAB_DEFECTS, findingMeta } from '../lib/catalog';
import type { LabResponse, LabRow } from '../lib/types';
import '../styles/pages/lab.css';

type Kind = 'tp' | 'fn' | 'fp';

/** Seconds per row of the sweep: the scan crosses B1..clean at a constant rate. */
const ROW_S = 0.15;

function codesOf(row: LabRow): { code: string; kind: Kind }[] {
  const exp = new Set(row.expected.map((e) => e.code));
  const det = new Set(row.detected.map((d) => d.code));
  return [...new Set([...exp, ...det])].sort().map((code) => ({
    code,
    kind: exp.has(code) && det.has(code) ? 'tp' : exp.has(code) ? 'fn' : 'fp',
  }));
}

function resultOf(row: LabRow): { label: string; tone: 'pass' | 'miss' | 'extra' | 'none' } {
  if (!row.hasRun) return { label: 'no run', tone: 'none' };
  if (row.passed) return { label: 'PASS', tone: 'pass' };
  if (row.fn > 0) return { label: `missed ${row.fn}`, tone: 'miss' };
  if (row.fp > 0) return { label: `extra ${row.fp}`, tone: 'extra' };
  return { label: 'fail', tone: 'miss' };
}

/** Rolls from the previous value each time `value` changes. */
function Readout({
  value,
  label,
  delay = 0,
  className,
}: {
  value: number;
  label: string;
  delay?: number;
  className?: string;
}) {
  const [pair, setPair] = useState({ from: value, to: value });
  if (pair.to !== value) setPair({ from: pair.to, to: value });
  return (
    <Odometer
      value={pair.to}
      from={pair.from}
      trigger={pair.to}
      duration={0.3}
      delay={delay}
      whenInView={false}
      className={className}
      ariaLabel={label}
    />
  );
}

/**
 * Headline counter band: a black label tab in mono caps, a caption, poster digits with a small baseline unit, and an
 * optional meter that fills as the sweep confirms each case.
 */
function Band({
  tone,
  tab,
  caption,
  value,
  unit,
  meter,
  finalPct,
  detail,
  label,
  delay = 0,
}: {
  tone: 'seen' | 'gap' | 'plain';
  tab: string;
  caption: string;
  value: number | null;
  unit: string;
  meter?: number;
  finalPct?: number;
  detail: string;
  label: string;
  delay?: number;
}) {
  return (
    <div className={`lab-band lab-band-${tone}`}>
      <div className="lab-band-top">
        <span className="lab-tab">{tab}</span>
        <span className="lab-caption">{caption}</span>
      </div>
      <div className="lab-band-n">
        {value === null ? (
          <span className="lab-pending">··</span>
        ) : (
          <Readout value={value} delay={delay} className="poster-num" label={label} />
        )}
        <small>{unit}</small>
      </div>
      {meter !== undefined && (
        <div
          className="lab-meter"
          role="meter"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={finalPct}
          aria-label={tab}
        >
          <i style={{ transform: `scaleX(${meter})` }} />
        </div>
      )}
      <div className="lab-foot">{detail}</div>
    </div>
  );
}

function Row({ row, flipped, index }: { row: LabRow; flipped: boolean; index: number }) {
  const codes = codesOf(row);
  const res = resultOf(row);
  const scores = Object.entries(row.scoreByFeature);
  const expCodes = codes.filter((c) => c.kind !== 'fp');
  const detCodes = codes.filter((c) => c.kind !== 'fn');
  const name = row.lab === 'none' ? 'clean' : row.lab;
  const body = (
    <>
      <span className="lab-case">{name}</span>
      <span className="lab-defect">{LAB_DEFECTS[row.lab] ?? ''}</span>
      <span className="lab-codes lab-exp">
        <span className="lab-tag">EXP</span>
        {expCodes.length ? (
          expCodes.map((c) => (
            <span key={c.code} className="lab-label lab-label-exp" title={findingMeta(c.code).name}>
              {c.code}
            </span>
          ))
        ) : (
          <span className="lab-label lab-label-none">none</span>
        )}
      </span>
      <span className="lab-codes lab-det">
        <span className="lab-tag">DET</span>
        {flipped ? (
          detCodes.length ? (
            detCodes.map((c) => (
              <span
                key={c.code}
                className={`lab-label lab-label-${c.kind} lab-flip`}
                title={`${c.code} · ${findingMeta(c.code).name}`}
              >
                {c.code}
                {c.kind === 'fp' && <span className="sr-only"> (not expected)</span>}
              </span>
            ))
          ) : (
            <span className="lab-label lab-label-none lab-flip">none</span>
          )
        ) : (
          <span className="lab-measuring">measuring</span>
        )}
        {flipped &&
          codes
            .filter((c) => c.kind === 'fn')
            .map((c) => (
              <span key={c.code} className="lab-label lab-label-fn lab-flip">
                {c.code} missed
              </span>
            ))}
      </span>
      <span className="lab-score">
        {flipped ? (
          <span className="lab-flip">
            {scores.length
              ? scores.map(([f, s]) => (
                  <span key={f} title={f}>
                    {s}
                  </span>
                ))
              : '—'}
          </span>
        ) : (
          <span className="lab-dim">··</span>
        )}
      </span>
      <span className={`lab-result ${flipped ? `is-${res.tone}` : ''}`}>
        {flipped ? (
          <span className="lab-result-t">{res.label}</span>
        ) : (
          <span className="lab-dim">—</span>
        )}
      </span>
      <span className="lab-go" aria-hidden>
        →
      </span>
    </>
  );
  const cls = `lab-row ${flipped ? 'is-flipped' : ''} tone-${res.tone}`;
  const style = { '--i': index } as unknown as CSSProperties;
  return (
    <li className="lab-li">
      {row.hasRun ? (
        <Link className={cls} style={style} to={`/audits/${encodeURIComponent(row.runId)}`}>
          {body}
        </Link>
      ) : (
        <div className={cls} style={style}>
          {body}
        </div>
      )}
    </li>
  );
}

export function LabPage() {
  const { data, error, loading } = useApi<LabResponse>('/api/lab');
  const reduce = useReducedMotion();
  const rootRef = useRef<HTMLDivElement>(null);
  const rowsRef = useRef<HTMLOListElement>(null);
  const lineRef = useRef<HTMLDivElement>(null);
  const inView = useInView(rootRef, { once: true });
  const [flipped, setFlipped] = useState(0);
  const [sweeping, setSweeping] = useState(false);
  const [run, setRun] = useState(0);
  const raf = useRef(0);

  const rows = data?.rows ?? [];
  const n = rows.length;

  const sweep = useCallback(() => {
    const list = rowsRef.current;
    const line = lineRef.current;
    if (!list || !line || n === 0) return;
    cancelAnimationFrame(raf.current);
    const items = [...list.querySelectorAll<HTMLElement>('.lab-li')];
    const H = list.offsetHeight;
    const mids = items.map((el) => el.offsetTop + el.offsetHeight / 2);
    const total = ROW_S * n * 1000 + 240;
    const t0 = performance.now();
    setFlipped(0);
    setSweeping(true);
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / total);
      const y = p * H;
      line.style.transform = `translateY(${y}px)`;
      let k = 0;
      while (k < mids.length && mids[k]! <= y) k += 1;
      setFlipped((f) => (k > f ? k : f));
      if (p < 1) raf.current = requestAnimationFrame(tick);
      else {
        setFlipped(n);
        setSweeping(false);
      }
    };
    raf.current = requestAnimationFrame(tick);
  }, [n]);

  useEffect(() => {
    if (!data) return;
    if (reduce) {
      setFlipped(n);
      return;
    }
    if (inView) sweep();
    return () => cancelAnimationFrame(raf.current);
  }, [data, reduce, inView, run, sweep, n]);

  const done = rows.slice(0, flipped);
  const tpSoFar = done.reduce((a, r) => a + r.tp, 0);
  const t = data?.totals;
  const expectedTotal = t ? t.tp + t.fn : 0;
  const detectedTotal = t ? t.tp + t.fp : 0;
  const recallNow = expectedTotal ? tpSoFar / expectedTotal : 0;
  const precisionNow = detectedTotal ? tpSoFar / detectedTotal : 0;
  const passedNow = done.filter((r) => r.passed).length;
  const cleanDone = done.some((r) => r.clean);
  const allDone = flipped >= n && n > 0;

  return (
    <div ref={rootRef} className="container page lab">
      <header className="lab-head">
        <span className="eyebrow">Bug-lab · calibration run</span>
        <h1>Ten planted bugs, one clean build.</h1>
        <p>
          Brewbox ships with ten deliberate exposure bugs behind{' '}
          <code className="inline">?lab=B1…B10</code>. Each was crawled against a real self-hosted
          Flagsmith. A pass means the planted bug produced exactly its own finding, and the clean
          build produced none.
        </p>
      </header>

      {loading && <LoadingBlock rows={3} />}
      {error && <ErrorState title="Could not load the bug-lab" detail={error} />}
      {data && t && (
        <>
          <section className="lab-bands" aria-label="Calibration totals">
            <Band
              tone="seen"
              tab="Recall"
              caption="Planted bugs found"
              value={Math.round((allDone ? t.recall : recallNow) * 100)}
              unit="%"
              meter={allDone ? t.recall : recallNow}
              finalPct={Math.round(t.recall * 100)}
              detail={`${allDone ? t.tp : tpSoFar} of ${expectedTotal} planted bugs detected`}
              label={`Recall ${Math.round(t.recall * 100)}%`}
            />
            <Band
              tone="seen"
              tab="Precision"
              caption="Findings planted"
              value={Math.round((allDone ? t.precision : precisionNow) * 100)}
              unit="%"
              meter={allDone ? t.precision : precisionNow}
              finalPct={Math.round(t.precision * 100)}
              detail={`${t.fp} extra finding${t.fp === 1 ? '' : 's'} across all cases`}
              label={`Precision ${Math.round(t.precision * 100)}%`}
              delay={0.12}
            />
            <Band
              // The colour reports the result: green when the clean build produced no findings, red only if it did.
              tone={!cleanDone ? 'plain' : t.cleanFp === 0 ? 'seen' : 'gap'}
              tab="False pos"
              caption="On the clean build"
              value={cleanDone ? t.cleanFp : null}
              unit="?lab=none"
              detail="the clean build must produce none"
              label={`${t.cleanFp} clean-build false positives`}
              delay={0.24}
            />
            <Band
              tone="plain"
              tab="Passing"
              caption="Own finding only"
              value={allDone ? t.passed : passedNow}
              unit={`/${t.cases}`}
              detail={`${t.casesWithRuns} cases have runs on disk`}
              label={`${t.passed} of ${t.cases} cases passing`}
            />
          </section>

          <p className="lab-statusline">
            <span className={`lab-run-tag ${sweeping ? '' : allDone ? 'is-stop' : 'is-armed'}`}>
              {sweeping ? '▶ SWEEP' : allDone ? '■ DONE' : '◦ ARMED'}
            </span>
            <span>
              <b>{flipped}</b>/{n} cases read
            </span>
            <span>
              ground truth <b>bug-lab/ground-truth.json</b>
            </span>
            <span>
              runs <b>.exposcope/runs/buglab-*</b>
            </span>
          </p>

          <section className="screen lab-sweep" aria-labelledby="lab-sweep-h">
            <div className="lab-sweep-head">
              <h2 id="lab-sweep-h" className="lab-k">
                Cases · expected vs detected
              </h2>
              <span className="lab-sweep-legend readout">
                <span>
                  <b>EXP</b> ground truth
                </span>
                <span>
                  <b>DET</b> measured from the run
                </span>
              </span>
              <button
                type="button"
                className="lab-btn"
                onClick={() => setRun((r) => r + 1)}
                disabled={sweeping || !!reduce}
              >
                {sweeping ? `Sweeping ${Math.min(flipped + 1, n)}/${n}` : 'Re-run sweep'}
              </button>
            </div>
            <div className="lab-cols" aria-hidden>
              <span>Case</span>
              <span>Planted defect</span>
              <span>Expected</span>
              <span>Detected</span>
              <span>Score</span>
              <span>Result</span>
              <span />
            </div>
            <div className="lab-rows-wrap">
              <ol ref={rowsRef} className="lab-rows">
                {rows.map((r, i) => (
                  <Row key={r.lab} row={r} flipped={i < flipped} index={i} />
                ))}
              </ol>
              <div ref={lineRef} className={`lab-scan ${sweeping ? 'is-on' : ''}`} aria-hidden />
            </div>
          </section>
          <p className="lab-note">
            Scored live from each <code className="inline">buglab-*/audit.json</code> against{' '}
            <code className="inline">bug-lab/ground-truth.json</code>: a finding counts when its
            code and feature match (info-level findings ignored), the same rule as{' '}
            <code className="inline">bug-lab/score.ts</code>. Re-run with{' '}
            <code className="inline">pnpm bug-lab</code>.
          </p>
        </>
      )}
    </div>
  );
}
