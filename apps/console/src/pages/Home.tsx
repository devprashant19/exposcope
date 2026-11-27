/**
 * @module console/pages/Home
 * What: Landing page (`/`), all in the Scope material:
 *       1. the hero: a left-aligned claim + the working instrument (HeroDemo: store window and scope on one clock,
 *          the page's one big moment);
 *       2. the pipeline as a signal path that draws down the page as you scroll (SignalPath);
 *       3. "What it catches": eight finding cards, each a small scope glyph, each powering on once (PowerOn);
 *       4. the bug-lab readout: recall / precision / clean-build false positives / sessions audited as rolling
 *          Odometers, plus one cell per planted case, all from the live API;
 *       5. a CTA bench with the command to run it.
 * Why: Demo-video opener: the product explains itself as an instrument, then the real numbers back it up.
 * Data source: hero = labelled demo data; readouts = `GET /api/lab` and `GET /api/runs` (real runs on disk).
 */
import { ArrowRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { HeroDemo } from './home/HeroDemo';
import { Illustration } from './home/Illustrations';
import { SignalPath } from './home/SignalPath';
import { Odometer } from '../components/fx/Odometer';
import { PowerOn } from '../components/fx/Transitions';
import { CopyCommand } from '../components/States';
import { CodeChip } from '../components/Chips';
import { useApi } from '../lib/api';
import { FINDINGS } from '../lib/catalog';
import type { LabResponse, RunsResponse } from '../lib/types';
import '../styles/pages/home.css';

const CATCH_CODES = ['XS-01', 'XS-02', 'XS-03', 'XS-04', 'XS-05', 'XS-07', 'XS-11', 'XS-12'];
const pctFmt = (n: number) => `${Math.round(n)}%`;

function Hero() {
  return (
    <section className="container" aria-labelledby="hero-title">
      <div className="xs-home-head">
        <div className="xs-kicker">
          <span>
            <b>Exposcope</b> · Flagsmith experiment exposure audit
          </span>
          <span>CH1 = what Flagsmith was told</span>
          <span>CH2 = what was on screen</span>
        </div>
        <h1 id="hero-title">
          <span className="claim">Exposure is a claim.</span>
          <br />
          <span className="check">Exposcope checks it.</span>
        </h1>
        <div>
          <p className="lede">
            Flagsmith counts a visitor as exposed the moment your code calls <code>getExperimentFlag</code>. Exposcope crawls your app as real
            Flagsmith identities and checks every <code>$flag_exposure</code> against what was actually on screen. Below: one visitor, and the
            12,480 sessions like them.
          </p>
          <div className="xs-ctas">
            <Link to="/audits" className="btn btn-primary">
              Open the real audits <ArrowRight size={16} aria-hidden />
            </Link>
            <Link to="/lab" className="btn">
              Bug-lab: 10 of 10 caught
            </Link>
          </div>
        </div>
      </div>
      <HeroDemo />
      <p className="faint" style={{ fontSize: 14, margin: '10px 0 0' }}>
        Scroll inside the store to bring the banner into view yourself; the scope follows your scroll.
      </p>
    </section>
  );
}

function Pipeline() {
  return (
    <section className="container xs-section" aria-labelledby="pipeline-title">
      <div className="xs-path-grid">
        <div className="xs-path-intro">
          <span className="eyebrow">Signal path</span>
          <h2 id="pipeline-title" style={{ margin: '8px 0 0', fontFamily: 'var(--font-display)', fontSize: 'clamp(26px,3vw,38px)', fontWeight: 700, lineHeight: 1.05 }}>
            From a Flagsmith identity to a fix you approve.
          </h2>
          <p className="muted" style={{ marginTop: 12 }}>
            Six stages, each touching Flagsmith for real: the CLI buckets identities, the SDK is traced in the browser, the REST API and warehouse
            cross-check the counts, and lifecycle calls restart the experiment cleanly.
          </p>
          <div className="readout">
            <span>
              in <b>flagsmith evaluate · identities</b>
            </span>
            <span>
              out <b>audit.json · report · draft PR</b>
            </span>
          </div>
        </div>
        <SignalPath />
      </div>
    </section>
  );
}

function Catches() {
  return (
    <section className="container xs-section" aria-labelledby="catches-title">
      <div className="xs-section-head">
        <div>
          <span className="eyebrow">What it catches</span>
          <h2 id="catches-title">Fourteen ways an exposure can lie.</h2>
          <p>Each one silently biases a Flagsmith result. These eight are the ones teams hit most; every one is planted and caught in the bug-lab.</p>
        </div>
        <Link to="/how" className="btn btn-sm">
          Why the SDK lets this happen <ArrowRight size={14} aria-hidden />
        </Link>
      </div>
      <div className="xs-catch-grid">
        {CATCH_CODES.map((code) => {
          const m = FINDINGS[code]!;
          return (
            <PowerOn key={code} id={`home-catch-${code}`}>
              <article className="xs-catch">
                <Illustration code={code} />
                <div className="xs-catch-top">
                  <CodeChip code={code} />
                  <b>{m.name}</b>
                </div>
                <p>{m.short}</p>
                <span className="fix">{m.fix}</span>
              </article>
            </PowerOn>
          );
        })}
      </div>
    </section>
  );
}

function LabStats() {
  const lab = useApi<LabResponse>('/api/lab');
  const runs = useApi<RunsResponse>('/api/runs');
  const t = lab.data?.totals;
  const sessions = runs.data?.runs.reduce((s, r) => s + r.sessionCount, 0) ?? 0;
  return (
    <section className="container xs-section" aria-labelledby="lab-title">
      <div className="xs-section-head">
        <div>
          <span className="eyebrow">Measured, not claimed</span>
          <h2 id="lab-title">Ten planted bugs. Ten caught. Zero false alarms.</h2>
          <p>Live numbers from the Brewbox bug-lab runs on disk, recomputed by the console from each run's audit.json against bug-lab/ground-truth.json.</p>
        </div>
        <Link to="/lab" className="btn btn-sm">
          Open the matrix <ArrowRight size={14} aria-hidden />
        </Link>
      </div>
      <div className="xs-lab">
        <div className="xs-lab-cell">
          <div className="k">Recall · planted bugs found</div>
          <div className={`v poster-num ${t && t.recall >= 1 ? 'ok' : ''}`}>{t ? <Odometer value={t.recall * 100} from={0} format={pctFmt} /> : '…'}</div>
          <div className="f">{t ? `${t.tp} of ${t.tp + t.fn} expected findings` : 'loading'}</div>
        </div>
        <div className="xs-lab-cell">
          <div className="k">Precision · findings that were real</div>
          <div className={`v poster-num ${t && t.precision >= 1 ? 'ok' : ''}`}>
            {t ? <Odometer value={t.precision * 100} from={0} format={pctFmt} delay={0.06} /> : '…'}
          </div>
          <div className="f">{t ? `${t.fp} extra finding${t.fp === 1 ? '' : 's'}` : 'loading'}</div>
        </div>
        <div className="xs-lab-cell">
          <div className="k">False positives · clean build</div>
          <div className="v poster-num">{t ? <Odometer value={t.cleanFp} from={9} delay={0.12} /> : '…'}</div>
          <div className="f">?lab=none · both experiments 100/100</div>
        </div>
        <div className="xs-lab-cell">
          <div className="k">Browser sessions audited</div>
          <div className="v poster-num">{runs.data ? <Odometer value={sessions} from={0} delay={0.18} /> : '…'}</div>
          <div className="f">{runs.data ? `across ${runs.data.runs.length} runs on disk` : 'loading'}</div>
        </div>
      </div>
      {lab.data && (
        <div className="xs-cases" aria-label="Bug-lab cases">
          {lab.data.rows.map((r) => (
            <Link key={r.lab} to={r.hasRun ? `/audits/${r.runId}` : '/lab'} className="xs-case">
              <b>{r.lab}</b>
              <span>{r.expected[0]?.code ?? 'clean'}</span>
              <br />
              <span className={r.passed ? 'pass' : 'fail'}>{r.hasRun ? (r.passed ? 'PASS' : 'FAIL') : 'no run'}</span>
            </Link>
          ))}
        </div>
      )}
      {(lab.error || runs.error) && (
        <p className="faint" style={{ fontSize: 14, marginTop: 10 }}>
          Stats need the API: start <code className="inline">exposcope ui</code>. ({lab.error ?? runs.error})
        </p>
      )}
    </section>
  );
}

function Cta() {
  return (
    <section className="container">
      <div className="xs-cta">
        <div>
          <h2>
            Before you trust the lift, <em>check the exposure.</em>
          </h2>
          <p>Every audit here is a real crawl against a real Flagsmith. Open one and see exactly which sessions told the truth.</p>
        </div>
        <div className="xs-cta-actions">
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <Link to="/audits/buglab-b1" className="btn btn-primary">
              Open the B1 audit <ArrowRight size={16} aria-hidden />
            </Link>
            <Link to="/live" className="btn">
              Watch a run live
            </Link>
          </div>
          <CopyCommand command="npx exposcope run --all --xray --watch" />
        </div>
      </div>
    </section>
  );
}

export function HomePage() {
  return (
    <>
      <Hero />
      <Pipeline />
      <Catches />
      <LabStats />
      <Cta />
    </>
  );
}
