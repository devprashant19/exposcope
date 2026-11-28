/**
 * @module console/pages/audit/Findings
 * What: Findings as exhibits on the case paper (Exhibit A, B, ...). Each exhibit: check status and severity, the
 *       measured value vs the threshold in one line, and (expanded) why Flagsmith miscounts it, what the crawler
 *       saw, rate per variant/profile, the screencast frames as a contact sheet (frame ruler with the sampled
 *       timestamps, run/session/t id per frame, the exposure time marked), code
 *       locations, the fix codemod and "Copy message for engineer". Passing checks are listed too, so "clean" is
 *       explicit. Open exhibits live in the URL (`?open=XS-01,XS-07`); with no param the first one is open.
 * Why: A finding must be actionable in one glance and forwardable in one click.
 * Data source: `ExperimentAudit.findings` + sessions (frames under `/runs/<id>/frames/...`).
 */
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  Check,
  ChevronDown,
  CircleCheck,
  CircleX,
  ClipboardCopy,
  TriangleAlert,
} from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CodeChip, SeverityChip } from '../../components/Chips';
import { Prose } from '../../components/Prose';
import { artifactUrl } from '../../lib/api';
import { CODEMODS, FINDINGS, findingMeta } from '../../lib/catalog';
import {
  checkStatus,
  engineerMessage,
  filmstripFor,
  measuredVsThreshold,
  type CheckStatus,
} from '../../lib/checks';
import { DUR, EASE_OUT_EXPO, EXIT, VIEW } from '../../lib/motion';
import type { ExperimentAudit, Finding, Session } from '../../lib/types';
import { ContactSheet, type OpenFrames } from './ContactSheet';

const STATUS: Record<CheckStatus, { label: string; cls: string; Icon: typeof CircleX }> = {
  fail: { label: 'Fail', cls: 'chip-crit', Icon: CircleX },
  warn: { label: 'Warn', cls: 'chip-warn', Icon: TriangleAlert },
  pass: { label: 'Pass', cls: 'chip-seen', Icon: CircleCheck },
};

export const exhibitLetter = (i: number) => (i < 26 ? String.fromCharCode(65 + i) : `A${i - 25}`);

function RateBars({ title, rates }: { title: string; rates: Record<string, number> }) {
  const reduce = useReducedMotion();
  const entries = Object.entries(rates);
  if (entries.length === 0) return null;
  return (
    <div>
      <div className="label" style={{ marginBottom: 8 }}>
        {title}
      </div>
      <div className="rate-bars">
        {entries.map(([k, v], i) => (
          <div key={k} className="rate-bar">
            <span className="mono rate-k">{k}</span>
            <div className="rate-track">
              <motion.div
                className={`rate-fill${v >= 0.5 ? ' hot' : ''}`}
                style={{ width: `${Math.max(v * 100, 0.5)}%` }}
                initial={reduce ? false : { scaleX: 0 }}
                whileInView={{ scaleX: 1 }}
                viewport={{ once: true }}
                transition={{ duration: 0.6, ease: EASE_OUT_EXPO, delay: Math.min(i, 8) * 0.03 }}
              />
            </div>
            <span className="num" style={{ textAlign: 'right', fontSize: 12.5 }}>
              {Math.round(v * 100)}%
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function Frames({
  f,
  sessions,
  runId,
  onOpen,
}: {
  f: Finding;
  sessions: Session[];
  runId: string;
  onOpen: OpenFrames;
}) {
  const strip = filmstripFor(f, sessions);
  if (!strip) return null;
  const span = Math.max(
    ...strip.frames.map((x) => x.t),
    strip.exposureT ?? 0,
    strip.visibleT ?? 0,
    1,
  );
  const nearest =
    strip.exposureT === null
      ? -1
      : strip.frames.reduce(
          (b, fr, i, a) =>
            Math.abs(fr.t - strip.exposureT!) < Math.abs(a[b]!.t - strip.exposureT!) ? i : b,
          0,
        );
  const sec = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
  return (
    <div>
      <div className="label" style={{ marginBottom: 8 }}>
        Screencast · {strip.identity} · {strip.profile}
      </div>
      <ContactSheet
        ariaLabel={`Screencast frames of ${strip.identity}`}
        min={120}
        frames={strip.frames.map((fr, i) => ({
          src: artifactUrl(runId, fr.src),
          alt: `frame at ${sec(fr.t)}`,
          caption: `${strip.identity} · ${strip.profile} · t = ${sec(fr.t)}${i === nearest ? ' · nearest frame to $flag_exposure' : ''}`,
          edge: sec(fr.t),
          marked: i === nearest,
          ruler: `t=${(fr.t / 1000).toFixed(2)} s`,
          id: `${runId}/${strip.sessionId}@${Math.round(fr.t)}ms`,
          width: 160,
          height: 100,
        }))}
        onOpen={onOpen}
      />
      <div className="film-axis" aria-hidden>
        {strip.exposureT !== null && (
          <span
            className="film-mark exp"
            style={{ left: `${(strip.exposureT / span) * 100}%` }}
            title="$flag_exposure"
          />
        )}
        {strip.visibleT !== null && (
          <span
            className="film-mark vis"
            style={{ left: `${(strip.visibleT / span) * 100}%` }}
            title="visible"
          />
        )}
      </div>
      <div className="film-cap">
        <span>
          <span className="film-key exp" aria-hidden />{' '}
          {strip.exposureT !== null
            ? `$flag_exposure t = ${sec(strip.exposureT)}`
            : 'no $flag_exposure'}
        </span>
        <span>
          <span className="film-key vis" aria-hidden />{' '}
          {strip.visibleT !== null
            ? `visible t = ${sec(strip.visibleT)}`
            : `${f.feature} never visible`}
        </span>
      </div>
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
  onOpenFrames,
  letter,
}: {
  f: Finding;
  exp: ExperimentAudit;
  sessions: Session[];
  runId: string;
  open: boolean;
  onToggle: () => void;
  onOpenFrames: OpenFrames;
  letter: string;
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
    <motion.article
      layout="position"
      className={`exhibit${open ? ' is-open' : ''}`}
      transition={VIEW}
      aria-labelledby={`${id}-title`}
    >
      <button
        type="button"
        className="exhibit-head"
        aria-expanded={open}
        aria-controls={`${id}-body`}
        onClick={onToggle}
      >
        <span className="exhibit-tag" aria-hidden>
          <small>Exhibit</small>
          {letter}
        </span>
        <span style={{ minWidth: 0 }}>
          <span className="exhibit-title-row">
            <CodeChip code={f.code} severity={f.severity} />
            <span className="exhibit-title" id={`${id}-title`}>
              <span className="sr-only">Exhibit {letter}: </span>
              {f.title}
            </span>
          </span>
          <span className="exhibit-why">{measuredVsThreshold(f, exp)}</span>
        </span>
        <span className="exhibit-state">
          <span className={`chip ${S.cls}`}>
            <S.Icon size={13} aria-hidden />
            {S.label}
          </span>
          <span className="sev">
            <SeverityChip severity={f.severity} />
          </span>
        </span>
        <motion.span
          className="exhibit-chev"
          animate={{ rotate: open ? 180 : 0 }}
          transition={{ duration: DUR.snap * 1.5 }}
        >
          <ChevronDown size={18} aria-hidden />
        </motion.span>
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            id={`${id}-body`}
            key="body"
            initial={{ opacity: 0, clipPath: 'inset(0 0 100% 0)' }}
            animate={{ opacity: 1, clipPath: 'inset(0 0 0% 0)' }}
            exit={{ opacity: 0, transition: EXIT }}
            transition={{ duration: DUR.move, ease: EASE_OUT_EXPO }}
          >
            <div className="exhibit-body">
              <div className="fb-grid">
                <div className="fb-col">
                  <div>
                    <div className="label">Why Flagsmith miscounts it</div>
                    <p className="fb-lead">
                      <Prose text={meta.why} />
                    </p>
                  </div>
                  <div>
                    <div className="label">What the crawler saw</div>
                    <p className="fb-text">
                      <Prose text={f.explanation} />
                    </p>
                  </div>
                  {f.ratesByVariant && (
                    <RateBars title="Rate by variant" rates={f.ratesByVariant} />
                  )}
                  {f.ratesByProfile && (
                    <RateBars title="Rate by profile" rates={f.ratesByProfile} />
                  )}
                  {f.locations && f.locations.length > 0 && (
                    <div>
                      <div className="label">Code locations</div>
                      <ul className="locs">
                        {f.locations.slice(0, 4).map((l) => (
                          <li key={`${l.file}:${l.line}`} className="mono">
                            {l.file}:{l.line}{' '}
                            <span className="faint">
                              · {l.kind}
                              {l.enclosingComponent ? ` in ${l.enclosingComponent}` : ''}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  <div className="fix-slip">
                    <div className="label">Fix</div>
                    <div className="fix-name">
                      <span className="mono">{f.fixHint ?? 'review'}</span> ·{' '}
                      {CODEMODS[f.fixHint ?? ''] ?? meta.fix}
                    </div>
                    {f.fixHint?.startsWith('CM-') && (
                      <code
                        className="inline"
                        style={{ display: 'inline-block', marginTop: 8, whiteSpace: 'normal' }}
                      >
                        exposcope fix {exp.feature} --run {runId}
                      </code>
                    )}
                  </div>
                  <div className="fb-actions">
                    <button type="button" className="btn btn-sm" onClick={copy}>
                      {copied ? (
                        <Check size={14} aria-hidden />
                      ) : (
                        <ClipboardCopy size={14} aria-hidden />
                      )}
                      {copied ? 'Copied' : 'Copy message for engineer'}
                    </button>
                    <span className="faint" style={{ fontSize: 14 }}>
                      {f.affectedSessions.length} affected · {f.applicableSessions} applicable
                      sessions
                    </span>
                  </div>
                </div>
                <div className="fb-col">
                  <Frames f={f} sessions={sessions} runId={runId} onOpen={onOpenFrames} />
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
  onOpenFrames,
}: {
  exp: ExperimentAudit;
  sessions: Session[];
  runId: string;
  onOpenFrames: OpenFrames;
}) {
  const [params, setParams] = useSearchParams();
  const openParam = params.get('open');
  const openSet = new Set(
    openParam === null
      ? exp.findings.slice(0, 1).map((f) => f.code)
      : openParam.split(',').filter(Boolean),
  );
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
    <section aria-labelledby="findings-title" className="ds-findings">
      <div className="ds-sec-head">
        <span className="label">
          Checks · {exp.findings.length} failed · {passed.length} passed
        </span>
        <h2 id="findings-title" className="ds-h2">
          {exp.findings.length === 0
            ? 'Every check passed'
            : `${exp.findings.length} check${exp.findings.length === 1 ? '' : 's'} failed`}
        </h2>
      </div>
      <div className="exhibits">
        {exp.findings.map((f, i) => (
          <FindingCard
            key={f.code}
            letter={exhibitLetter(i)}
            f={f}
            exp={exp}
            sessions={sessions}
            runId={runId}
            open={openSet.has(f.code)}
            onToggle={() => toggle(f.code)}
            onOpenFrames={onOpenFrames}
          />
        ))}
      </div>
      <div className="passed-row" aria-label="Passed checks">
        <span className="label" style={{ marginRight: 4 }}>
          Passed
        </span>
        {passed.map((c) => (
          <span
            key={c}
            className="chip chip-ghost mono"
            title={`${c} · ${findingMeta(c).name}: no affected sessions`}
          >
            <CircleCheck size={12} aria-hidden />
            {c}
          </span>
        ))}
      </div>
    </section>
  );
}
