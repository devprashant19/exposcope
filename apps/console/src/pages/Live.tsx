/**
 * @module console/pages/Live
 * What: `/live` — follows a running `exposcope run --watch` audit. Each crawled session appears as a
 *       tile with its live X-ray state (seen/exposed), plus a running agreement score and counters;
 *       the final Exposure Integrity Scores arrive with the `audit` event. With no run active it shows
 *       the exact command to start one and a "Replay last run" mode that re-animates a recorded run's
 *       sessions from sessions.ndjson.
 * Why: The live, visual moment of the demo: watch exposure claims get checked one browser at a time.
 * Data source: `GET /api/live/status` + `GET /api/live/events` (same-origin relay of the watch server's
 *              SSE: `start`, `session`, `audit` events, packages/cli/src/watch.ts); replay uses
 *              `GET /api/runs/:id/sessions` and `GET /api/runs/:id`.
 */
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ArrowRight, Pause, Play, Radio, RotateCcw } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { CountUp } from '../components/CountUp';
import { XrayChip } from '../components/Chips';
import { ScoreRing } from '../components/ScoreRing';
import { CopyCommand } from '../components/States';
import { fetchJson, runUrl, useApi } from '../lib/api';
import { EASE_OUT_EXPO } from '../lib/motion';
import type { AuditRunOutput, RunsResponse, SessionsResponse, WatchAuditEvent, WatchSessionEvent } from '../lib/types';
import { tallyTiles, tileFromSession, tileFromWatchEvent, type LiveTile } from '../lib/xray';

type Mode = 'idle' | 'live' | 'replay';

interface FinalScores {
  runId: string;
  overall: number;
  experiments: { feature: string; score: number; codes: string[] }[];
}

function Tile({ t }: { t: LiveTile }) {
  const tone = t.state === 'seen-exposed' ? 'var(--seen)' : t.state === 'exposed-not-seen' ? 'var(--warn)' : t.state === 'seen-not-exposed' ? 'var(--crit)' : 'var(--line-3)';
  return (
    <motion.div
      layout
      className="panel live-tile"
      initial={{ opacity: 0, scale: 0.94, y: 6 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      transition={{ duration: 0.3, ease: EASE_OUT_EXPO }}
      style={{ boxShadow: `inset 0 1px 0 rgba(255,255,255,0.05), inset 3px 0 0 ${tone}` }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
        <span
          className="mono"
          title={t.identity}
          style={{ fontSize: 12, color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
        >
          {/* Identities are xs-<runId>-<n>; the run id is already in the header, so show only the identity number */}
          {(() => {
            const n = /-(\d+)$/.exec(t.identity)?.[1];
            return n ? `identity #${n}` : t.identity.replace(/^xs-/, '');
          })()}
        </span>
        <span className="mono faint" style={{ fontSize: 12 }}>{t.source}</span>
      </div>
      <div className="faint" style={{ fontSize: 12, marginTop: 2 }}>
        {t.variant} · {t.profile}
      </div>
      <div className="vis-meter" aria-hidden>
        <motion.span initial={{ scaleX: 0 }} animate={{ scaleX: Math.max(0.02, t.maxRatio) }} transition={{ duration: 0.6, ease: EASE_OUT_EXPO }} style={{ background: tone }} />
        <i style={{ left: '50%' }} />
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 8, gap: 6 }}>
        <XrayChip state={t.state} />
        <span className="num faint" style={{ fontSize: 12 }}>{Math.round(t.maxRatio * 100)}%</span>
      </div>
    </motion.div>
  );
}

export function LivePage() {
  const reduce = useReducedMotion();
  const runs = useApi<RunsResponse>('/api/runs');
  const [mode, setMode] = useState<Mode>('idle');
  const [watchActive, setWatchActive] = useState<boolean | null>(null);
  const [tiles, setTiles] = useState<LiveTile[]>([]);
  const [total, setTotal] = useState(0);
  const [runId, setRunId] = useState<string | null>(null);
  const [final, setFinal] = useState<FinalScores | null>(null);
  const [replayRun, setReplayRun] = useState<string>('');
  const [paused, setPaused] = useState(false);
  const esRef = useRef<EventSource | null>(null);
  const replayTimer = useRef<number | null>(null);
  const replayQueue = useRef<LiveTile[]>([]);

  const defaultReplay = runs.data?.runs[0]; // newest first: the most recent run
  const chosen = replayRun || defaultReplay?.runId || '';

  // ---- live connection ------------------------------------------------------------------------
  const connect = useCallback(() => {
    if (esRef.current) return;
    const es = new EventSource('/api/live/events');
    esRef.current = es;
    es.addEventListener('start', (e) => {
      const d = JSON.parse((e as MessageEvent).data) as { runId: string; plannedSessions?: number };
      setMode('live');
      setTiles([]);
      setFinal(null);
      setRunId(d.runId);
      setTotal(d.plannedSessions ?? 0);
    });
    es.addEventListener('session', (e) => {
      const d = JSON.parse((e as MessageEvent).data) as WatchSessionEvent;
      setMode('live');
      setTotal(d.total);
      if (d.runId) setRunId(d.runId);
      setTiles((prev) => [tileFromWatchEvent(d, prev.length), ...prev].slice(0, 400));
    });
    es.addEventListener('audit', (e) => {
      const d = JSON.parse((e as MessageEvent).data) as WatchAuditEvent;
      setFinal({ runId: d.runId, overall: d.overallScore, experiments: d.experiments });
    });
    es.onerror = () => {
      es.close();
      esRef.current = null;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    const poll = async () => {
      try {
        const s = await fetchJson<{ active: boolean }>('/api/live/status', { fresh: true });
        if (!alive) return;
        setWatchActive(s.active);
        if (s.active) connect();
      } catch {
        if (alive) setWatchActive(false);
      }
    };
    void poll();
    const id = window.setInterval(poll, 3000);
    return () => {
      alive = false;
      window.clearInterval(id);
      esRef.current?.close();
      esRef.current = null;
    };
  }, [connect]);

  // ---- replay ---------------------------------------------------------------------------------
  const stopReplay = () => {
    if (replayTimer.current !== null) window.clearInterval(replayTimer.current);
    replayTimer.current = null;
  };
  const tick = useCallback(() => {
    const next = replayQueue.current.shift();
    if (!next) {
      stopReplay();
      return;
    }
    setTiles((prev) => [next, ...prev]);
  }, []);

  const startReplay = async () => {
    if (!chosen) return;
    stopReplay();
    setMode('replay');
    setPaused(false);
    setTiles([]);
    setFinal(null);
    setRunId(chosen);
    const [s, a] = await Promise.all([fetchJson<SessionsResponse>(`${runUrl(chosen)}/sessions`), fetchJson<AuditRunOutput>(runUrl(chosen))]);
    const queue = s.sessions.map(tileFromSession);
    setTotal(queue.length);
    setFinal({ runId: a.runId, overall: a.overallScore, experiments: a.experiments.map((e) => ({ feature: e.feature, score: e.score, codes: e.findings.map((f) => f.code) })) });
    if (reduce) {
      setTiles(queue.reverse());
      return;
    }
    replayQueue.current = queue;
    replayTimer.current = window.setInterval(tick, 260);
  };

  const togglePause = () => {
    if (paused) {
      replayTimer.current = window.setInterval(tick, 260);
      setPaused(false);
    } else {
      stopReplay();
      setPaused(true);
    }
  };

  useEffect(() => () => stopReplay(), []);

  const tally = tallyTiles(tiles);
  const done = mode === 'replay' ? tiles.length >= total && total > 0 : final !== null;
  const progress = total > 0 ? Math.min(1, tiles.length / total) : 0;

  return (
    <div className="container page">
      <div className="page-head">
        <div>
          <span className="eyebrow" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <Radio size={13} aria-hidden /> Live
          </span>
          <h1>Watch exposure claims get checked.</h1>
          <p>Every tile is one browser session crawled as a real Flagsmith identity. Green: the user saw what was counted. Amber: counted, never seen. Red: seen, never counted.</p>
        </div>
        <span className={`chip ${watchActive ? 'chip-seen' : ''}`} aria-live="polite">
          <span className="dot" aria-hidden />
          {watchActive === null ? 'checking…' : watchActive ? 'watch server streaming' : 'no run streaming'}
        </span>
      </div>

      {mode === 'idle' ? (
        <div className="idle panel dot-grid">
          <div className="idle-art" aria-hidden>
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <motion.div
                key={i}
                className="ghost-tile"
                animate={reduce ? undefined : { opacity: [0.25, 0.7, 0.25] }}
                transition={{ duration: 2.4, repeat: Infinity, delay: i * 0.25 }}
              />
            ))}
          </div>
          <h2 style={{ margin: 0, fontSize: 24, fontWeight: 650 }}>No audit is running right now.</h2>
          <p className="muted" style={{ margin: '8px auto 0', maxWidth: 520 }}>
            Start one in another terminal and this page fills in as each browser session finishes. Or replay a recorded run from disk.
          </p>
          <div style={{ display: 'grid', gap: 8, justifyItems: 'center', marginTop: 18 }}>
            <CopyCommand command="exposcope run --watch" />
            <span className="faint" style={{ fontSize: 12.5 }}>
              e.g. <code className="inline">exposcope run --all --watch --xray</code> · streams to :4790, relayed here by <code className="inline">exposcope ui</code>
            </span>
          </div>
          <div className="replay-row">
            <label>
              <span className="sr-only">Run to replay</span>
              <select className="input" value={chosen} onChange={(e) => setReplayRun(e.target.value)} aria-label="Run to replay">
                {(runs.data?.runs ?? []).map((r) => (
                  <option key={r.runId} value={r.runId}>
                    {r.runId} · {r.sessionCount} sessions
                  </option>
                ))}
              </select>
            </label>
            <button type="button" className="btn btn-primary" onClick={() => void startReplay()} disabled={!chosen}>
              <Play size={15} aria-hidden /> Replay last run
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="live-head panel">
            <div className="lh-cell">
              <div className="k">{mode === 'replay' ? 'Replaying' : 'Streaming'}</div>
              <div className="mono" style={{ fontSize: 14, marginTop: 4 }}>{runId}</div>
              <div className="prog" aria-hidden>
                <motion.span animate={{ scaleX: progress }} transition={{ duration: 0.3, ease: EASE_OUT_EXPO }} />
              </div>
            </div>
            <div className="lh-cell">
              <div className="k">Sessions</div>
              <div className="v">
                <CountUp value={tiles.length} duration={0.3} /> <span className="faint" style={{ fontSize: 15 }}>/ {total || '?'}</span>
              </div>
            </div>
            <div className="lh-cell">
              <div className="k">Claims that matched the screen</div>
              <div className="v">
                <CountUp value={tally.agreement / 100} format="pct" duration={0.4} />
              </div>
            </div>
            <div className="lh-cell states">
              <span><i style={{ background: 'var(--seen)' }} />seen · exposed <b className="num">{tally.seenExposed}</b></span>
              <span><i style={{ background: 'var(--warn)' }} />exposed · not seen <b className="num">{tally.exposedNotSeen}</b></span>
              <span><i style={{ background: 'var(--crit)' }} />seen · no exposure <b className="num">{tally.seenNotExposed}</b></span>
              <span><i style={{ background: 'var(--line-3)' }} />neither <b className="num">{tally.neither}</b></span>
            </div>
            <div className="lh-actions">
              {mode === 'replay' && !done && (
                <button type="button" className="btn btn-sm" onClick={togglePause}>
                  {paused ? <Play size={14} aria-hidden /> : <Pause size={14} aria-hidden />}
                  {paused ? 'Resume' : 'Pause'}
                </button>
              )}
              {mode === 'replay' && (
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={() => {
                    stopReplay();
                    setMode('idle');
                    setTiles([]);
                  }}
                >
                  <RotateCcw size={14} aria-hidden /> Back
                </button>
              )}
            </div>
          </div>

          <AnimatePresence>
            {done && final && (
              <motion.div className="panel final" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.32, ease: EASE_OUT_EXPO }}>
                <ScoreRing score={final.overall} size={64} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 600 }}>{mode === 'replay' ? 'Replay complete' : 'Audit complete'} · overall {final.overall}/100</div>
                  <div className="muted" style={{ fontSize: 13.5 }}>
                    {final.experiments.map((e) => `${e.feature} ${e.score}/100${e.codes.length ? ` (${e.codes.join(', ')})` : ' (clean)'}`).join(' · ')}
                  </div>
                </div>
                <Link className="btn btn-primary btn-sm" to={`/audits/${encodeURIComponent(final.runId)}`}>
                  Open audit <ArrowRight size={14} aria-hidden />
                </Link>
              </motion.div>
            )}
          </AnimatePresence>

          <motion.div className="live-grid" layout>
            <AnimatePresence initial={false}>
              {tiles.map((t) => (
                <Tile key={t.id} t={t} />
              ))}
            </AnimatePresence>
          </motion.div>
        </>
      )}
      <p className="sr-only" aria-live="polite">
        {done && final ? `${mode === 'replay' ? 'Replay' : 'Audit'} complete: ${tiles.length} sessions, ${tally.agreement}% of exposure claims matched the screen, overall score ${final.overall} out of 100.` : ''}
      </p>
      <style>{`
        .idle { text-align: center; padding: 40px 24px 32px; }
        .idle-art { display: grid; grid-template-columns: repeat(6, 46px); gap: 8px; justify-content: center; margin-bottom: 22px; }
        .ghost-tile { height: 34px; border-radius: 8px; border: 1px solid var(--line-2); background: var(--panel-2); }
        .replay-row { display: flex; gap: 8px; justify-content: center; flex-wrap: wrap; margin-top: 22px; }
        .replay-row select { height: 38px; min-width: 240px; }
        .live-head { display: grid; grid-template-columns: 1.2fr 0.8fr 1fr 1.6fr auto; gap: 0; align-items: stretch; margin-bottom: 14px; }
        .lh-cell { padding: 14px 18px; border-right: 1px solid var(--line); min-width: 0; }
        .lh-cell .k { font-size: 12.5px; color: var(--text-2); }
        .lh-cell .v { font-size: 26px; font-weight: 600; margin-top: 2px; }
        .lh-cell.states { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 12px; font-size: 12px; color: var(--text-2); align-content: center; }
        .lh-cell.states span { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; }
        .lh-cell.states i { width: 8px; height: 8px; border-radius: 2px; display: inline-block; }
        .lh-cell.states b { color: var(--text); font-weight: 600; margin-left: auto; }
        .lh-actions { display: flex; gap: 6px; align-items: center; padding: 0 14px; }
        .prog { height: 4px; border-radius: 2px; background: rgba(255,255,255,0.06); margin-top: 10px; overflow: hidden; }
        .prog span { display: block; height: 100%; background: var(--accent); transform-origin: left; }
        .final { display: flex; gap: 16px; align-items: center; padding: 14px 18px; margin-bottom: 14px; flex-wrap: wrap; }
        .live-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 10px; }
        .live-tile { padding: 12px 14px; }
        .vis-meter { position: relative; height: 5px; border-radius: 3px; background: rgba(255,255,255,0.06); margin-top: 10px; }
        .vis-meter span { position: absolute; inset: 0; border-radius: 3px; transform-origin: left; }
        .vis-meter i { position: absolute; top: -2px; bottom: -2px; width: 1px; background: rgba(255,255,255,0.35); }
        @media (max-width: 980px) {
          .live-head { grid-template-columns: 1fr 1fr; }
          .lh-cell { border-bottom: 1px solid var(--line); }
          .lh-cell.states { grid-column: 1 / -1; }
          .lh-actions { padding: 12px 18px; grid-column: 1 / -1; }
        }
        @media (max-width: 560px) { .idle-art { grid-template-columns: repeat(6, 36px); } .live-grid { grid-template-columns: repeat(2, minmax(0,1fr)); } }
      `}</style>
    </div>
  );
}
