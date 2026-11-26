/**
 * @module console/pages/Home
 * What: Landing page (`/`): the interactive hero (HeroDemo), the six-step pipeline drawn as you scroll,
 *       "What it catches" cards with animated illustrations, live bug-lab stats, and a CTA.
 * Why: Demo-video opener: the product explains itself, then the real numbers back it up.
 * Data source: hero = labelled demo data; stats = `GET /api/lab` and `GET /api/runs` (real runs).
 */
import { motion, useMotionValueEvent, useReducedMotion, useScroll, useSpring } from 'motion/react';
import { ArrowRight, FlaskConical, ScanEye, Wrench, Radar, ClipboardCheck, RotateCcw } from 'lucide-react';
import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { HeroDemo } from './home/HeroDemo';
import { Illustration } from './home/Illustrations';
import { CountUp } from '../components/CountUp';
import { CopyCommand } from '../components/States';
import { Spotlight } from '../components/Spotlight';
import { CodeChip } from '../components/Chips';
import { useApi } from '../lib/api';
import { FINDINGS, PIPELINE } from '../lib/catalog';
import { listItem, listParent, VIEW } from '../lib/motion';
import type { LabResponse, RunsResponse } from '../lib/types';

const STEP_ICONS = [ClipboardCheck, Radar, ScanEye, FlaskConical, Wrench, RotateCcw];
const CATCH_CODES = ['XS-01', 'XS-02', 'XS-03', 'XS-04', 'XS-05', 'XS-07', 'XS-11', 'XS-12'];

function Hero() {
  return (
    <section className="hero dot-grid" aria-labelledby="hero-title">
      <div className="container hero-grid">
        <div>
          <span className="chip chip-accent mono">
            <span className="dot" aria-hidden />
            Flagsmith experiment exposure audit
          </span>
          <h1 id="hero-title">
            <span className="claim">Exposure is a claim.</span>
            <br />
            Exposcope checks it.
          </h1>
          <p className="lede">
            Flagsmith counts a user as exposed the moment your code says so. Exposcope crawls your app as real Flagsmith identities and
            checks every <code className="inline">$flag_exposure</code> against what was actually on screen.
          </p>
          <div className="hero-ctas">
            <Link to="/audits" className="btn btn-primary">
              Open the real audits <ArrowRight size={16} aria-hidden />
            </Link>
            <Link to="/lab" className="btn">
              See the bug-lab: 10/10
            </Link>
          </div>
          <div style={{ marginTop: 18 }}>
            <CopyCommand command="npx exposcope run --all --xray --watch" />
          </div>
          <p className="faint" style={{ fontSize: 13, marginTop: 14 }}>
            Scroll inside the store to bring the banner into view. Try it.
          </p>
        </div>
        <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ ...VIEW, delay: 0.08 }}>
          <HeroDemo />
        </motion.div>
      </div>
    </section>
  );
}

function Pipeline() {
  const ref = useRef<HTMLDivElement>(null);
  const reduce = useReducedMotion();
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start 75%', 'end 55%'] });
  const progress = useSpring(scrollYProgress, { stiffness: 260, damping: 40, mass: 0.6 });
  const [active, setActive] = useState(reduce ? PIPELINE.length : 0);
  useMotionValueEvent(scrollYProgress, 'change', (v) => {
    if (!reduce) setActive(Math.min(PIPELINE.length, Math.floor(v * PIPELINE.length + 0.35)));
  });
  return (
    <section className="container" style={{ paddingTop: 72 }} aria-labelledby="pipeline-title">
      <div className="pipe-grid">
        <div className="pipe-intro">
          <span className="eyebrow">How it works</span>
          <h2 id="pipeline-title" style={{ margin: '8px 0 0', fontSize: 'clamp(24px,2.8vw,34px)', fontWeight: 650 }}>
            From a Flagsmith identity to a fix you approve.
          </h2>
          <p className="muted" style={{ marginTop: 10 }}>
            Six steps, each one touching Flagsmith for real: the CLI buckets identities, the SDK is traced in the browser, the REST API and
            warehouse cross-check the counts, and lifecycle calls restart the experiment cleanly.
          </p>
        </div>
        <div ref={ref} className="pipe-steps">
          <div className="pipe-rail" aria-hidden>
            <motion.div className="pipe-fill" style={{ scaleY: reduce ? 1 : progress }} />
          </div>
          <ol style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {PIPELINE.map((s, i) => {
              const Icon = STEP_ICONS[i] ?? ClipboardCheck;
              const on = i < active;
              return (
                <li key={s.n} className="pipe-step">
                  <motion.div
                    className="pipe-node"
                    animate={{ borderColor: on ? 'rgba(139,151,255,0.8)' : 'rgba(255,255,255,0.12)', backgroundColor: on ? 'rgba(139,151,255,0.16)' : 'rgba(18,23,34,1)' }}
                    transition={{ duration: 0.25 }}
                  >
                    <Icon size={16} color={on ? 'var(--accent)' : 'var(--text-3)'} aria-hidden />
                  </motion.div>
                  <motion.div className="panel pipe-card" animate={{ opacity: on ? 1 : 0.55 }} transition={{ duration: 0.25 }}>
                    <div style={{ display: 'flex', alignItems: 'baseline', gap: 10 }}>
                      <span className="mono faint" style={{ fontSize: 12 }}>0{s.n}</span>
                      <h3 style={{ margin: 0, fontSize: 17, fontWeight: 600 }}>{s.title}</h3>
                    </div>
                    <p className="muted" style={{ margin: '6px 0 10px', fontSize: 14 }}>{s.body}</p>
                    <code className="pipe-fs">{s.flagsmith}</code>
                  </motion.div>
                </li>
              );
            })}
          </ol>
        </div>
      </div>
      <style>{`
        .pipe-grid { display: grid; grid-template-columns: minmax(0, 0.8fr) minmax(0, 1.2fr); gap: 48px; }
        .pipe-intro { position: sticky; top: 96px; align-self: start; }
        .pipe-steps { position: relative; padding-left: 52px; }
        .pipe-rail { position: absolute; left: 17px; top: 18px; bottom: 18px; width: 2px; background: rgba(255,255,255,0.07); border-radius: 1px; overflow: hidden; }
        .pipe-fill { position: absolute; inset: 0; background: linear-gradient(180deg, var(--accent), var(--seen)); transform-origin: top; }
        .pipe-step { position: relative; margin-bottom: 14px; }
        .pipe-node { position: absolute; left: -52px; top: 14px; width: 36px; height: 36px; border-radius: 10px; border: 1px solid; display: grid; place-items: center; }
        .pipe-card { padding: 16px 18px; }
        .pipe-fs { display: inline-block; max-width: 100%; overflow-x: auto; white-space: nowrap; font-family: var(--font-mono); font-size: 12px; color: var(--accent-text); background: var(--accent-soft); border: 1px solid rgba(139,151,255,0.22); padding: 4px 8px; border-radius: 6px; }
        @media (max-width: 900px) { .pipe-grid { grid-template-columns: minmax(0,1fr); gap: 24px; } .pipe-intro { position: static; } }
      `}</style>
    </section>
  );
}

function Catches() {
  return (
    <section className="container" style={{ paddingTop: 80 }} aria-labelledby="catches-title">
      <div className="section-head">
        <div>
          <span className="eyebrow">What it catches</span>
          <h2 id="catches-title">Fourteen ways an exposure can lie.</h2>
          <p>Each one silently biases a Flagsmith result. These eight are the ones teams hit most; every one is planted and caught in the bug-lab.</p>
        </div>
        <Link to="/how" className="btn btn-sm">
          Why the SDK lets this happen <ArrowRight size={14} aria-hidden />
        </Link>
      </div>
      <motion.div className="catch-grid" variants={listParent} initial="hidden" whileInView="show" viewport={{ once: true, margin: '-60px' }}>
        {CATCH_CODES.map((code) => {
          const m = FINDINGS[code]!;
          return (
            <motion.div key={code} variants={listItem}>
              <Spotlight className="panel catch-card">
                <Illustration code={code} />
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 14 }}>
                  <CodeChip code={code} />
                  <span style={{ fontWeight: 600, fontSize: 14.5 }}>{m.name}</span>
                </div>
                <p className="muted" style={{ margin: '8px 0 0', fontSize: 13.5 }}>{m.short}</p>
                <p className="faint mono" style={{ margin: '10px 0 0', fontSize: 12.5 }}>{m.fix}</p>
              </Spotlight>
            </motion.div>
          );
        })}
      </motion.div>
      <style>{`
        .catch-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 14px; }
        .catch-card { padding: 14px; height: 100%; }
        @media (max-width: 1060px) { .catch-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
        @media (max-width: 560px) { .catch-grid { grid-template-columns: minmax(0, 1fr); } }
      `}</style>
    </section>
  );
}

function LabStats() {
  const lab = useApi<LabResponse>('/api/lab');
  const runs = useApi<RunsResponse>('/api/runs');
  const t = lab.data?.totals;
  const sessions = runs.data?.runs.reduce((s, r) => s + r.sessionCount, 0) ?? 0;
  return (
    <section className="container" style={{ paddingTop: 80 }} aria-labelledby="lab-title">
      <div className="section-head">
        <div>
          <span className="eyebrow">Measured, not claimed</span>
          <h2 id="lab-title">Ten planted bugs. Ten caught. Zero false alarms.</h2>
          <p>Live numbers from the Brewbox bug-lab runs on disk, recomputed by the console from each run's audit.json against bug-lab/ground-truth.json.</p>
        </div>
        <Link to="/lab" className="btn btn-sm">
          Open the matrix <ArrowRight size={14} aria-hidden />
        </Link>
      </div>
      <div className="stat-row">
        <div className="panel stat">
          <div className="label">Recall · planted bugs found</div>
          <div className="value">{t ? <CountUp value={t.recall} format="pct" /> : '…'}</div>
          <div className="foot">{t ? `${t.tp} of ${t.tp + t.fn} expected findings` : 'loading'}</div>
        </div>
        <div className="panel stat">
          <div className="label">Precision · findings that were real</div>
          <div className="value">{t ? <CountUp value={t.precision} format="pct" /> : '…'}</div>
          <div className="foot">{t ? `${t.fp} extra finding${t.fp === 1 ? '' : 's'}` : 'loading'}</div>
        </div>
        <div className="panel stat">
          <div className="label">False positives on the clean build</div>
          <div className="value">{t ? <CountUp value={t.cleanFp} /> : '…'}</div>
          <div className="foot">?lab=none · both experiments 100/100</div>
        </div>
        <div className="panel stat">
          <div className="label">Browser sessions audited</div>
          <div className="value">{runs.data ? <CountUp value={sessions} /> : '…'}</div>
          <div className="foot">{runs.data ? `across ${runs.data.runs.length} runs on disk` : 'loading'}</div>
        </div>
      </div>
      {(lab.error || runs.error) && (
        <p className="faint" style={{ fontSize: 13, marginTop: 10 }}>
          Stats need the API: start <code className="inline">exposcope ui</code>. ({lab.error ?? runs.error})
        </p>
      )}
    </section>
  );
}

function Cta() {
  return (
    <section className="container" style={{ paddingTop: 88 }}>
      <Spotlight className="panel dot-grid" style={{ padding: '40px 32px', textAlign: 'center', overflow: 'hidden' }}>
        <h2 style={{ margin: 0, fontSize: 'clamp(24px,3vw,36px)', fontWeight: 650 }}>Before you trust the lift, check the exposure.</h2>
        <p className="muted" style={{ margin: '10px auto 0', maxWidth: 560 }}>
          Every audit here is a real crawl against a real Flagsmith. Open one and see exactly which sessions told the truth.
        </p>
        <div className="hero-ctas" style={{ justifyContent: 'center' }}>
          <Link to="/audits/buglab-b1" className="btn btn-primary">
            Open the B1 audit <ArrowRight size={16} aria-hidden />
          </Link>
          <Link to="/live" className="btn">
            Watch a run live
          </Link>
        </div>
      </Spotlight>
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
