/**
 * @module console/pages/audit/Findings
 * What: Findings as expandable check cards (Statsig/PostHog/Eppo style): status, measured value vs
 *       threshold in one line, why Flagsmith miscounts it, rate per variant/profile, a CDP-screencast
 *       filmstrip with the exposure timestamp marked, code locations, the fix codemod, and a
 *       "Copy message for engineer" button. Passing checks are listed too, so "clean" is explicit.
 * Why: A finding must be actionable in one glance and forwardable in one click.
 * Data source: `ExperimentAudit.findings` + sessions (frames under `/runs/<id>/frames/...`).
 */
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Check, ChevronDown, CircleCheck, CircleX, ClipboardCopy, TriangleAlert, Wrench } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CodeChip, SeverityChip } from '../../components/Chips';
import { Prose } from '../../components/Prose';
import { artifactUrl } from '../../lib/api';
import { CODEMODS, FINDINGS, findingMeta } from '../../lib/catalog';
import { checkStatus, engineerMessage, filmstripFor, measuredVsThreshold, type CheckStatus } from '../../lib/checks';
import { EASE_OUT_EXPO, VIEW } from '../../lib/motion';
import type { ExperimentAudit, Finding, Session } from '../../lib/types';

const STATUS: Record<CheckStatus, { label: string; cls: string; Icon: typeof CircleX }> = {
  fail: { label: 'Fail', cls: 'chip-crit', Icon: CircleX },
  warn: { label: 'Warn', cls: 'chip-warn', Icon: TriangleAlert },
  pass: { label: 'Pass', cls: 'chip-seen', Icon: CircleCheck },
};

function RateBars({ title, rates }: { title: string; rates: Record<string, number> }) {
  const reduce = useReducedMotion();
  const entries = Object.entries(rates);
  if (entries.length === 0) return null;
  return (
    <div>
      <div className="eyebrow" style={{ marginBottom: 8 }}>{title}</div>
      <div className="rate-bars">
        {entries.map(([k, v], i) => (
          <div key={k} className="rate-bar">
            <span className="mono" style={{ fontSize: 12, color: 'var(--text-2)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{k}</span>
            <div className="rate-track">
              <motion.div
                className="rate-fill"
                style={{ width: `${Math.max(v * 100, 0.5)}%`, background: v >= 0.5 ? 'var(--warn)' : 'var(--text-3)' }}
                initial={reduce ? false : { scaleX: 0 }}
                animate={{ scaleX: 1 }}
                transition={{ duration: 0.6, ease: EASE_OUT_EXPO, delay: i * 0.04 }}
              />
            </div>
            <span className="num" style={{ textAlign: 'right', fontSize: 12.5 }}>{Math.round(v * 100)}%</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function FilmstripView({ f, sessions, runId, onOpen }: { f: Finding; sessions: Session[]; runId: string; onOpen: (src: string, caption: string) => void }) {
  const strip = filmstripFor(f, sessions);
  if (!strip) return null;
  const span = Math.max(...strip.frames.map((x) => x.t), strip.exposureT ?? 0, strip.visibleT ?? 0, 1);
  return (
    <div>
      <div className="eyebrow" style={{ marginBottom: 8 }}>
        Screencast · {strip.identity} · {strip.profile}
      </div>
      <div className="film">
        {strip.frames.map((fr) => (
          <button
            key={fr.t}
            type="button"
            className="film-frame"
            onClick={() => onOpen(artifactUrl(runId, fr.src), `${strip.identity} · ${strip.profile} · t=${(fr.t / 1000).toFixed(1)} s`)}
            aria-label={`Open frame at ${(fr.t / 1000).toFixed(1)} seconds`}
          >
            <img src={artifactUrl(runId, fr.src)} alt="" loading="lazy" decoding="async" width={160} height={100} />
            <span className="mono">{(fr.t / 1000).toFixed(1)} s</span>
          </button>
        ))}
      </div>
      <div className="film-axis" aria-hidden>
        {strip.exposureT !== null && (
          <span className="film-mark" style={{ left: `${(strip.exposureT / span) * 100}%`, background: 'var(--warn)' }} title="$flag_exposure" />
        )}
        {strip.visibleT !== null && <span className="film-mark" style={{ left: `${(strip.visibleT / span) * 100}%`, background: 'var(--seen)' }} title="visible" />}
      </div>
      <div className="mono faint" style={{ fontSize: 12.5, marginTop: 6 }}>{strip.caption}</div>
    </div>
  );
}

export function FindingCard({
  f,
  exp,
  sessions,
  runId,
  open,
  onToggle,
  onOpenImage,
}: {
  f: Finding;
  exp: ExperimentAudit;
  sessions: Session[];
  runId: string;
  open: boolean;
  onToggle: () => void;
  onOpenImage: (src: string, caption: string) => void;
}) {
  const [copied, setCopied] = useState(false);
  const meta = findingMeta(f.code);
  const status = checkStatus(f);
  const S = STATUS[status];
  const id = `finding-${f.code}`;
  const copy = () => {
    void navigator.clipboard
      ?.writeText(engineerMessage(f, exp, runId, sessions))
      .then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1600);
      })
      .catch(() => undefined);
  };
  return (
    <motion.article layout="position" className="panel finding-card" transition={VIEW}>
      <button type="button" className="finding-head" aria-expanded={open} aria-controls={`${id}-body`} onClick={onToggle}>
        <span className={`chip ${S.cls}`}>
          <S.Icon size={13} aria-hidden />
          {S.label}
        </span>
        <span style={{ minWidth: 0 }}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <CodeChip code={f.code} severity={f.severity} />
            <span className="title">{f.title}</span>
          </span>
          <span className="why mono" style={{ display: 'block', fontSize: 12.5 }}>{measuredVsThreshold(f, exp)}</span>
        </span>
        <span className="sev">
          <SeverityChip severity={f.severity} />
        </span>
        <motion.span animate={{ rotate: open ? 180 : 0 }} transition={{ duration: 0.2 }} style={{ display: 'grid' }}>
          <ChevronDown size={18} color="var(--text-3)" aria-hidden />
        </motion.span>
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            id={`${id}-body`}
            key="body"
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, transition: { duration: 0.1 } }}
            transition={VIEW}
          >
            <div className="finding-body">
              <div className="fb-grid">
                <div style={{ display: 'grid', gap: 14, alignContent: 'start' }}>
                  <div>
                    <div className="eyebrow" style={{ marginBottom: 6 }}>Why Flagsmith miscounts it</div>
                    <p style={{ margin: 0, fontSize: 14 }}>
                      <Prose text={meta.why} />
                    </p>
                  </div>
                  <div>
                    <div className="eyebrow" style={{ marginBottom: 6 }}>What the crawler saw</div>
                    <p className="muted" style={{ margin: 0, fontSize: 14 }}>
                      <Prose text={f.explanation} />
                    </p>
                  </div>
                  {f.ratesByVariant && <RateBars title="Rate by variant" rates={f.ratesByVariant} />}
                  {f.ratesByProfile && <RateBars title="Rate by profile" rates={f.ratesByProfile} />}
                </div>
                <div style={{ display: 'grid', gap: 14, alignContent: 'start' }}>
                  <FilmstripView f={f} sessions={sessions} runId={runId} onOpen={onOpenImage} />
                  {f.locations && f.locations.length > 0 && (
                    <div>
                      <div className="eyebrow" style={{ marginBottom: 6 }}>Code locations</div>
                      <ul className="locs">
                        {f.locations.slice(0, 4).map((l) => (
                          <li key={`${l.file}:${l.line}`} className="mono">
                            {l.file}:{l.line} <span className="faint">· {l.kind}{l.enclosingComponent ? ` in ${l.enclosingComponent}` : ''}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  <div className="fix-box">
                    <Wrench size={16} color="var(--accent)" aria-hidden style={{ flex: 'none', marginTop: 2 }} />
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 600, fontSize: 14 }}>
                        Fix: <span className="mono">{f.fixHint ?? 'review'}</span>
                      </div>
                      <div className="muted" style={{ fontSize: 13 }}>{CODEMODS[f.fixHint ?? ''] ?? meta.fix}</div>
                      {f.fixHint?.startsWith('CM-') && (
                        <code className="inline" style={{ display: 'inline-block', marginTop: 8, whiteSpace: 'normal' }}>
                          exposcope fix {exp.feature} --run {runId}
                        </code>
                      )}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                    <button type="button" className="btn btn-sm" onClick={copy}>
                      {copied ? <Check size={14} color="var(--seen)" aria-hidden /> : <ClipboardCopy size={14} aria-hidden />}
                      {copied ? 'Copied' : 'Copy message for engineer'}
                    </button>
                    <span className="faint" style={{ fontSize: 12 }}>
                      {f.affectedSessions.length} affected · {f.applicableSessions} applicable sessions
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.article>
  );
}

export function FindingsSection({
  exp,
  sessions,
  runId,
  onOpenImage,
}: {
  exp: ExperimentAudit;
  sessions: Session[];
  runId: string;
  onOpenImage: (src: string, caption: string) => void;
}) {
  // open cards live in the URL (?open=XS-01,XS-07); with no param the first finding starts open
  const [params, setParams] = useSearchParams();
  const openParam = params.get('open');
  const openSet = new Set(openParam === null ? exp.findings.slice(0, 1).map((f) => f.code) : openParam.split(',').filter(Boolean));
  const toggle = (code: string) => {
    const next = new Set(openSet);
    if (next.has(code)) next.delete(code);
    else next.add(code);
    setParams(
      (prev) => {
        const q = new URLSearchParams(prev);
        q.set('open', [...next].join(','));
        return q;
      },
      { replace: true, preventScrollReset: true },
    );
  };
  const found = new Set(exp.findings.map((f) => f.code));
  const passed = Object.keys(FINDINGS).filter((c) => !found.has(c) && c !== 'XS-14');
  return (
    <section aria-labelledby="findings-title">
      <div className="section-head" style={{ marginBottom: 12 }}>
        <div>
          <span className="eyebrow">Checks</span>
          <h2 id="findings-title" style={{ fontSize: 22 }}>
            {exp.findings.length === 0 ? 'Every check passed' : `${exp.findings.length} check${exp.findings.length === 1 ? '' : 's'} failed`}
          </h2>
        </div>
      </div>
      <div className="grid" style={{ gap: 10 }}>
        {exp.findings.map((f) => (
          <FindingCard key={f.code} f={f} exp={exp} sessions={sessions} runId={runId} open={openSet.has(f.code)} onToggle={() => toggle(f.code)} onOpenImage={onOpenImage} />
        ))}
      </div>
      <div className="passed-row" aria-label="Passed checks">
        <span className="faint" style={{ fontSize: 12.5, marginRight: 4 }}>Passed:</span>
        {passed.map((c) => (
          <span key={c} className="chip chip-ghost mono" title={`${c} · ${findingMeta(c).name}: no affected sessions`}>
            <CircleCheck size={12} color="var(--seen)" aria-hidden />
            {c}
          </span>
        ))}
      </div>
      <style>{`
        .fb-grid { display: grid; grid-template-columns: minmax(0,1fr) minmax(0,1fr); gap: 22px; padding-top: 4px; border-top: 1px solid var(--line); padding-top: 16px; }
        @media (max-width: 860px) { .fb-grid { grid-template-columns: minmax(0,1fr); } }
        .film { display: grid; grid-template-columns: repeat(6, minmax(0,1fr)); gap: 6px; }
        .film-frame { position: relative; padding: 0; border: 1px solid var(--line); border-radius: 6px; overflow: hidden; background: var(--bg); cursor: zoom-in; aspect-ratio: 16/10; }
        .film-frame img { width: 100%; height: 100%; object-fit: cover; object-position: top; display: block; }
        .film-frame span { position: absolute; left: 4px; bottom: 3px; font-size: 12px; color: var(--text); background: rgba(0,0,0,0.72); border-radius: 4px; padding: 0 4px; }
        .film-axis { position: relative; height: 10px; margin-top: 6px; border-radius: 3px; background: rgba(255,255,255,0.05); }
        .film-mark { position: absolute; top: 1px; width: 8px; height: 8px; margin-left: -4px; border-radius: 2px; }
        .locs { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; font-size: 12px; color: var(--text); }
        .locs li { overflow-wrap: anywhere; }
        .fix-box { display: flex; gap: 12px; padding: 12px 14px; border-radius: 10px; background: var(--accent-soft); border: 1px solid rgba(139,151,255,0.22); }
        .passed-row { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; margin-top: 12px; }
      `}</style>
    </section>
  );
}
