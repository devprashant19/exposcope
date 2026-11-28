/**
 * @module console/pages/Live
 * What: `/live`, in the story's warm-dark glass. Follows a running `exposcope run --watch` audit: every crawled
 *       session is a small glass channel card that slots into the bank as its SSE event arrives (30 ms stagger, capped
 *       at 8 per burst). In each card the amber line is the `$flag_exposure` claim Flagsmith received and the green
 *       line is how much of the element was on screen; a soft amber blip marks the moment the exposure POST landed
 *       and the chip flips "Exposed · not seen" -> "Seen · exposed" once the element held >= 50 % for 500 ms. Three
 *       glass stat cards (claim, seen, gap; only the number carries colour) roll as odometers.
 *       With no run active it shows the exact command and "Replay last run", which replays a recorded run's sessions
 *       on the data's own clock (each session starts, fires its exposure and becomes visible at the recorded ms).
 * Why: The live, visual moment of the demo: watch exposure claims get checked one browser at a time. Motion follows
 *      the data (the page's one signature motion), so an exposure sent 1.4 s into a session blips 1.4 s into its card.
 * Data source: `GET /api/live/status` + `GET /api/live/events` (same-origin relay of the watch server's SSE: `start`,
 *              `session`, `audit` events, packages/cli/src/watch.ts); replay uses `GET /api/runs/:id/sessions` and
 *              `GET /api/runs/:id`.
 */
import { useReducedMotion } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { Odometer } from '../components/fx/Odometer';
import { CopyCommand } from '../components/States';
import { fetchJson, runUrl, useApi } from '../lib/api';
import { STAGGER } from '../lib/motion';
import type {
  AuditRunOutput,
  RunsResponse,
  Session,
  SessionsResponse,
  WatchAuditEvent,
  WatchSessionEvent,
} from '../lib/types';
import {
  XRAY_LABEL,
  XRAY_TONE,
  exposuresFor,
  stateOf,
  tallyTiles,
  tileFromSession,
  tileFromWatchEvent,
  type LiveTile,
  type XrayState,
} from '../lib/xray';
import '../styles/pages/live.css';

type Mode = 'idle' | 'live' | 'replay';

interface FinalScores {
  runId: string;
  overall: number;
  experiments: { feature: string; score: number; codes: string[] }[];
}

/** The session's own time axis, ms since the session started (replay only; the live stream sends summaries). */
interface Trace {
  dur: number;
  exp: number | null;
  lost: number[];
  visFrom: number | null;
  visTo: number | null;
  ratio: number;
  seenAt: number | null;
}

interface Channel {
  tile: LiveTile;
  /** 1-based channel number in arrival order */
  ch: number;
  trace: Trace | null;
  phase?: string | null;
  exposedNow: boolean;
  seenNow: boolean;
  done: boolean;
  /** entry stagger inside its burst (ms) */
  enter: number;
}

const SPEEDS = [1, 4, 16] as const;

/** CSS custom properties as an inline style. */
const cssVars = (v: Record<`--${string}`, string | number>) => v as unknown as CSSProperties;
const BURST_MS = 240;

function identityLabel(id: string): string {
  // Identities are xs-<runId>-<n>; the run id is already in the header, so show only the identity number
  const n = /-(\d+)$/.exec(id)?.[1];
  return n ? `identity #${n}` : id.replace(/^xs-/, '');
}

function traceOf(s: Session): Trace {
  const dur = Math.max(1000, s.endedAt - s.startedAt);
  const nav = s.navigationStartMs - s.startedAt;
  const clamp = (v: number) => Math.min(dur, Math.max(0, v));
  const ex = exposuresFor(s).sort((a, b) => a.timestamp - b.timestamp);
  const delivered = ex.find((e) => e.delivered);
  const vis = s.visibility.find((v) => v.feature === s.identity.feature);
  const from = vis?.enteredAt ?? (vis && vis.maxRatio > 0 ? vis.firstPaint : undefined);
  const visFrom = from !== undefined && vis && vis.maxRatio > 0 ? clamp(from + nav) : null;
  const visTo = visFrom !== null && vis ? clamp(visFrom + Math.max(vis.inViewMs, 120)) : null;
  return {
    dur,
    exp: delivered ? clamp(delivered.timestamp - s.startedAt) : null,
    lost: ex.filter((e) => !e.delivered).map((e) => clamp(e.timestamp - s.startedAt)),
    visFrom,
    visTo,
    ratio: vis?.maxRatio ?? 0,
    seenAt: vis?.firstQualifyingVisMs !== undefined ? clamp(vis.firstQualifyingVisMs + nav) : null,
  };
}

/** Chip state while a channel plays: what is known so far, not the final verdict. */
function chipState(c: Channel): XrayState | 'pending' {
  if (!c.done && !c.exposedNow && !c.seenNow) return 'pending';
  return stateOf(c.exposedNow, c.seenNow);
}

/** Rolls from the previous value to the new one each time `value` changes (counters are not live regions). */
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
      duration={0.34}
      delay={delay}
      whenInView={false}
      className={className}
      ariaLabel={label}
    />
  );
}

/**
 * Headline stat card: a label, a caption, and a large number (the only coloured thing) with a small unit.
 * Claim rolls first, seen 120 ms later, the gap last (in red).
 */
function Counter({
  tone,
  tab,
  caption,
  value,
  unit,
  delay,
  label,
}: {
  tone: 'claim' | 'seen' | 'gap';
  tab: string;
  caption: string;
  value: number;
  unit: string;
  delay: number;
  label: string;
}) {
  return (
    <div className={`glass stat-card lv-counter lv-counter-${tone}`}>
      <div className="lv-counter-top">
        <span className="stat-k">{tab}</span>
        <span className="lv-caption">{caption}</span>
      </div>
      <div className="stat-v lv-counter-n">
        <Readout value={value} delay={delay} className="poster-num" label={label} />
        <small>{unit}</small>
      </div>
    </div>
  );
}

const W = 200;
const H = 60;
// CH1 band (the claim): baseline y 24, raised 10. CH2 band (seen ratio): baseline 54, ratio 1 = 34, threshold 50 % = 44.
const yRatio = (r: number) => 54 - 20 * Math.max(0, Math.min(1, r));

function Plot({ c }: { c: Channel }) {
  const t = c.trace;
  if (!t) {
    // Live stream: the watch server sends a per-session summary, not timings, so draw a summary readout instead of
    // inventing a time axis. CH1 = claim delivered (and its phase), CH2 = the highest visible ratio.
    const ratio = c.tile.maxRatio;
    return (
      <div className="lv-plot lv-plot-sum" aria-hidden>
        <div className="lv-sum-row">
          <span className="ch ch-claim">Claim</span>
          <span
            className="lv-sum-bar"
            data-tone="claim"
            style={cssVars({ '--w': c.tile.exposed ? 1 : 0.03 })}
          />
          <span className="lv-sum-v">{c.tile.exposed ? (c.phase ?? 'sent') : 'none'}</span>
        </div>
        <div className="lv-sum-row">
          <span className="ch ch-seen">Seen</span>
          <span
            className="lv-sum-bar"
            data-tone="seen"
            style={cssVars({ '--w': Math.max(0.03, ratio) })}
          >
            <i />
          </span>
          <span className="lv-sum-v">{Math.round(ratio * 100)}%</span>
        </div>
        {c.tile.exposed && <span className="lv-blip lv-blip-sum" />}
      </div>
    );
  }
  const x = (ms: number) => (ms / t.dur) * W;
  const ch1 = t.exp === null ? `M0 24 H${W}` : `M0 24 H${x(t.exp).toFixed(1)} V10 H${W}`;
  let ch2 = `M0 54 H${W}`;
  if (t.visFrom !== null && t.visTo !== null) {
    const a = x(t.visFrom);
    const b = Math.max(a + 2, x(t.visTo));
    const y = yRatio(t.ratio).toFixed(1);
    ch2 = `M0 54 H${a.toFixed(1)} L${(a + 1.5).toFixed(1)} ${y} H${b.toFixed(1)} L${Math.min(W, b + 1.5).toFixed(1)} 54 H${W}`;
  }
  return (
    <div className="lv-plot" aria-hidden>
      <svg className="lv-grid-svg" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
        <path d={`M0 44 H${W}`} className="lv-thr" />
      </svg>
      <div className="lv-traces">
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
          <path d={ch2} className="lv-ch2" />
          <path d={ch1} className="lv-ch1" />
          {t.lost.map((l, i) => (
            <path
              key={i}
              d={`M${(x(l) - 2.5).toFixed(1)} 13 l5 6 m0 -6 l-5 6`}
              className="lv-lost"
            />
          ))}
        </svg>
        {t.exp !== null && <span className="lv-trig" />}
        {t.seenAt !== null && <span className="lv-seen-tick" />}
      </div>
      <span className="lv-beam" />
      {t.exp !== null && <span className="lv-blip" />}
    </div>
  );
}

const CHIP_TEXT: Record<XrayState | 'pending', string> = { ...XRAY_LABEL, pending: 'No claim yet' };

function Tile({ c, speed }: { c: Channel; speed: number }) {
  const st = chipState(c);
  const tone = st === 'pending' ? 'ghost' : XRAY_TONE[st];
  const t = c.trace;
  // Every time below is the session's own: CSS animations run on the data clock (divided by the replay speed).
  const vars = cssVars(
    t
      ? {
          '--enter': `${c.enter}ms`,
          '--dur': `${t.dur / speed}ms`,
          '--bd': `${(t.exp ?? 0) / speed}ms`,
          '--x': `${((t.exp ?? 0) / t.dur) * 100}%`,
          '--sx': `${((t.seenAt ?? 0) / t.dur) * 100}%`,
          '--sd': `${(t.seenAt ?? 0) / speed}ms`,
        }
      : { '--enter': `${c.enter}ms`, '--bd': `${c.enter + 200}ms` },
  );
  const blips = t ? t.exp !== null : c.tile.exposed;
  return (
    <article className={`lv-tile tone-${tone} ${blips ? 'has-blip' : ''}`} style={vars}>
      <header className="lv-tile-head">
        <span className="lv-ch-no">{String(c.ch).padStart(2, '0')}</span>
        <span className="lv-ident" title={c.tile.identity}>
          {identityLabel(c.tile.identity)}
        </span>
        <span className="lv-prof">{c.tile.profile}</span>
      </header>
      <Plot c={c} />
      <footer className="lv-tile-foot">
        <span className={`lv-chip lv-chip-${tone}`}>
          <span className="lv-chip-dot" aria-hidden />
          <span key={st} className="lv-chip-t">
            {CHIP_TEXT[st]}
          </span>
        </span>
        <span
          className="lv-var"
          title={`variant ${c.tile.variant} · flags source ${c.tile.source}`}
        >
          {c.tile.variant}
        </span>
      </footer>
    </article>
  );
}

interface Sched {
  at: number;
  run: () => void;
}

export function LivePage() {
  const reduce = useReducedMotion();
  const runs = useApi<RunsResponse>('/api/runs');
  const [mode, setMode] = useState<Mode>('idle');
  const [watchActive, setWatchActive] = useState<boolean | null>(null);
  const [hosted, setHosted] = useState(false);
  const [command, setCommand] = useState('exposcope run --all --watch --xray');
  const [polls, setPolls] = useState(0);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [total, setTotal] = useState(0);
  const [runId, setRunId] = useState<string | null>(null);
  const [final, setFinal] = useState<FinalScores | null>(null);
  const [replayRun, setReplayRun] = useState('');
  const [speed, setSpeed] = useState<number>(1);
  const [paused, setPaused] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [skipped, setSkipped] = useState(false);
  const [clockT, setClockT] = useState(0);
  const [span, setSpan] = useState(0);
  const [announce, setAnnounce] = useState('');
  const [copied, setCopied] = useState(false);
  const esRef = useRef<EventSource | null>(null);
  const clock = useRef({
    t: 0,
    playing: false,
    events: [] as Sched[],
    i: 0,
    raf: 0,
    last: 0,
    shown: 0,
  });
  const burst = useRef({ start: -1e9, n: 0 });
  const liveCount = useRef(0);
  const speedRef = useRef(speed);
  speedRef.current = speed;

  const defaultReplay = runs.data?.runs[0]; // newest first: the most recent run
  const chosen = replayRun || defaultReplay?.runId || '';

  /** Entry stagger: 30 ms per arrival inside one burst, capped at 8. `now` is wall-clock ms. */
  const nextEnter = (now: number) => {
    const b = burst.current;
    if (now - b.start > BURST_MS) {
      b.start = now;
      b.n = 0;
    }
    const d = Math.min(b.n, 8) * STAGGER * 1000;
    b.n += 1;
    return d;
  };

  const patch = (id: string, p: Partial<Channel>) =>
    setChannels((cur) => cur.map((c) => (c.tile.id === id ? { ...c, ...p } : c)));

  // ---- live connection ------------------------------------------------------------------------
  const connect = useCallback(() => {
    if (esRef.current) return;
    const es = new EventSource('/api/live/events');
    esRef.current = es;
    es.addEventListener('start', (e) => {
      const d = JSON.parse((e as MessageEvent).data) as { runId: string; plannedSessions?: number };
      liveCount.current = 0;
      setMode('live');
      setChannels([]);
      setFinal(null);
      setRunId(d.runId);
      setTotal(d.plannedSessions ?? 0);
      setAnnounce(`Streaming run ${d.runId}.`);
    });
    es.addEventListener('session', (e) => {
      const d = JSON.parse((e as MessageEvent).data) as WatchSessionEvent;
      setMode('live');
      setTotal(d.total);
      if (d.runId) setRunId(d.runId);
      const n = liveCount.current++;
      const tile = tileFromWatchEvent(d, n);
      const enter = nextEnter(performance.now());
      const c: Channel = {
        tile,
        ch: n + 1,
        trace: null,
        phase: d.exposurePhase ?? null,
        exposedNow: tile.exposed,
        seenNow: false,
        done: false,
        enter,
      };
      setChannels((prev) => [...prev, c].slice(-400));
      // the chip flips to its final state one snap after the tile has slotted in
      window.setTimeout(
        () => patch(tile.id, { seenNow: tile.seen, done: true }),
        reduce ? 0 : enter + 240 + 120,
      );
    });
    es.addEventListener('audit', (e) => {
      const d = JSON.parse((e as MessageEvent).data) as WatchAuditEvent;
      setFinal({ runId: d.runId, overall: d.overallScore, experiments: d.experiments });
    });
    es.onerror = () => {
      es.close();
      esRef.current = null;
    };
  }, [reduce]);

  useEffect(() => {
    let alive = true;
    const poll = async () => {
      try {
        const s = await fetchJson<{ active: boolean; command?: string; static?: boolean }>(
          '/api/live/status',
          {
            fresh: true,
          },
        );
        if (!alive) return;
        // a hosted static demo has nothing to stream: say so once and stop polling
        if (s.static) {
          setHosted(true);
          window.clearInterval(id);
        }
        setWatchActive(s.active);
        if (s.command) setCommand(s.command);
        setPolls((n) => n + 1);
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

  // ---- replay: one rAF clock on the data's own time axis --------------------------------------
  const loop = useCallback((now: number) => {
    const c = clock.current;
    if (!c.playing) return;
    const dt = Math.min(100, now - c.last);
    c.last = now;
    if (!document.hidden) {
      c.t += dt * speedRef.current;
      while (c.i < c.events.length && c.events[c.i]!.at <= c.t) {
        c.events[c.i]!.run();
        c.i += 1;
      }
      if (now - c.shown > 100) {
        c.shown = now;
        setClockT(c.t);
      }
    }
    if (c.i >= c.events.length) {
      c.playing = false;
      setClockT(c.t);
      return;
    }
    c.raf = requestAnimationFrame(loop);
  }, []);

  const stopClock = () => {
    cancelAnimationFrame(clock.current.raf);
    clock.current.playing = false;
  };
  const startClock = () => {
    const c = clock.current;
    c.playing = true;
    c.last = performance.now();
    c.raf = requestAnimationFrame(loop);
  };

  const startReplay = async () => {
    if (!chosen) return;
    stopClock();
    setMode('replay');
    setPaused(false);
    setSkipped(false);
    setChannels([]);
    setFinal(null);
    setRunId(chosen);
    setClockT(0);
    const [s, a] = await Promise.all([
      fetchJson<SessionsResponse>(`${runUrl(chosen)}/sessions`),
      fetchJson<AuditRunOutput>(runUrl(chosen)),
    ]);
    const sessions = [...s.sessions].sort((x, y) => x.startedAt - y.startedAt);
    const t0 = sessions[0]?.startedAt ?? 0;
    const end = Math.max(0, ...sessions.map((x) => x.endedAt - t0));
    setTotal(sessions.length);
    setSpan(end);
    setFinal({
      runId: a.runId,
      overall: a.overallScore,
      experiments: a.experiments.map((e) => ({
        feature: e.feature,
        score: e.score,
        codes: e.findings.map((f) => f.code),
      })),
    });
    setAnnounce(
      `Replaying run ${a.runId}: ${sessions.length} sessions over ${(end / 1000).toFixed(1)} seconds of recorded time.`,
    );
    const chans: Channel[] = sessions.map((x, i) => ({
      tile: tileFromSession(x),
      ch: i + 1,
      trace: traceOf(x),
      exposedNow: false,
      seenNow: false,
      done: false,
      enter: 0,
    }));
    if (reduce) {
      // reduced motion: the final frame, every channel as it ended
      setChannels(
        chans.map((c) => ({ ...c, exposedNow: c.tile.exposed, seenNow: c.tile.seen, done: true })),
      );
      clock.current.t = end;
      setClockT(end);
      return;
    }
    const events: Sched[] = [];
    sessions.forEach((x, i) => {
      const ch = chans[i]!;
      const tr = ch.trace!;
      const at = x.startedAt - t0;
      events.push({
        at,
        run: () => {
          const enter = nextEnter(clock.current.t / speedRef.current);
          setChannels((cur) => [...cur, { ...ch, enter }]);
        },
      });
      if (tr.exp !== null)
        events.push({ at: at + tr.exp, run: () => patch(ch.tile.id, { exposedNow: true }) });
      if (tr.seenAt !== null)
        events.push({ at: at + tr.seenAt, run: () => patch(ch.tile.id, { seenNow: true }) });
      events.push({
        at: at + tr.dur,
        run: () =>
          patch(ch.tile.id, { done: true, exposedNow: ch.tile.exposed, seenNow: ch.tile.seen }),
      });
    });
    events.sort((p, q) => p.at - q.at);
    burst.current = { start: -1e9, n: 0 };
    Object.assign(clock.current, { t: 0, events, i: 0, shown: 0 });
    startClock();
  };

  const togglePause = () => {
    if (paused) {
      setPaused(false);
      startClock();
    } else {
      stopClock();
      setPaused(true);
      setClockT(clock.current.t);
    }
  };

  /** Jump to the final frame: nothing important waits for the animation. */
  const skipToEnd = () => {
    const c = clock.current;
    stopClock();
    while (c.i < c.events.length) {
      c.events[c.i]!.run();
      c.i += 1;
    }
    c.t = Math.max(c.t, span);
    setClockT(c.t);
    setPaused(false);
    setSkipped(true);
  };

  const back = () => {
    stopClock();
    setMode('idle');
    setChannels([]);
    setFinal(null);
    setAnnounce('');
  };

  useEffect(() => {
    const onVis = () => setHidden(document.hidden);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      stopClock();
    };
  }, []);

  const doneTiles = useMemo(() => channels.filter((c) => c.done).map((c) => c.tile), [channels]);
  const tally = tallyTiles(doneTiles);
  const finished = mode === 'replay' ? total > 0 && doneTiles.length >= total : final !== null;

  const announced = useRef<string | null>(null);
  useEffect(() => {
    if (!finished || !final) return;
    const key = `${mode}:${final.runId}:${doneTiles.length}`;
    if (announced.current === key) return;
    announced.current = key;
    setAnnounce(
      `${mode === 'replay' ? 'Replay' : 'Audit'} complete: ${doneTiles.length} sessions, ${tally.agreement}% of exposure claims matched the screen, overall score ${final.overall} out of 100.`,
    );
  }, [finished, final, mode, doneTiles.length, tally.agreement]);

  const exposedN = tally.seenExposed + tally.exposedNotSeen;
  const seenN = tally.seenExposed + tally.seenNotExposed;
  const copyReport = () => {
    const out = [
      `Exposcope · run ${runId ?? ''}${mode === 'replay' ? ' (replay)' : ''}`,
      `Sessions: ${doneTiles.length}/${total} · claims that matched the screen: ${tally.agreement}%`,
      `Exposed ${exposedN} · seen ${seenN} · gap ${tally.exposedNotSeen} (counted, never on screen) · seen without exposure ${tally.seenNotExposed}`,
    ];
    if (final) {
      out.push(
        `Overall ${final.overall}/100 · ${final.experiments.map((e) => `${e.feature} ${e.score}/100${e.codes.length ? ` (${e.codes.join(', ')})` : ''}`).join(' · ')}`,
      );
      out.push(`Audit: ${window.location.origin}/audits/${encodeURIComponent(final.runId)}`);
    }
    void navigator.clipboard
      ?.writeText(out.join(String.fromCharCode(10)))
      .then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1400);
      })
      .catch(() => undefined);
  };
  const slots = Math.max(total, channels.length);
  const progress =
    mode === 'replay'
      ? span > 0
        ? Math.min(1, clockT / span)
        : 0
      : total > 0
        ? Math.min(1, doneTiles.length / total)
        : 0;

  return (
    <div className="container page lv">
      <header className="app-head lv-head">
        <span className="eyebrow">Live</span>
        <h1 className="app-title">Watch exposure claims get checked.</h1>
        <p className="app-lede">
          Each card is one session crawled as a real Flagsmith identity. The{' '}
          <span className="ch ch-claim">amber</span> line is the{' '}
          <code className="inline">$flag_exposure</code> claim Flagsmith received; the{' '}
          <span className="ch ch-seen">green</span> line is how much of the element was on screen.
          The chip flips to <b>Seen · exposed</b> once the element held 50% for 500 ms.
        </p>
        <div className={`lv-status ${watchActive ? 'is-on' : ''}`}>
          <span key={polls} className="lv-led" aria-hidden />
          {hosted ? (
            <span>
              Hosted demo · <b>replay a recorded run below</b>
            </span>
          ) : (
            <span>
              Watching <span className="mono">:4790</span> ·{' '}
              <b>
                {watchActive === null ? 'checking' : watchActive ? 'streaming' : 'no run streaming'}
              </b>
            </span>
          )}
        </div>
      </header>

      {mode === 'idle' ? (
        <section className="lv-idle" aria-labelledby="lv-idle-h">
          <div className="lv-standby-wrap">
            <div className="glass lv-standby" aria-hidden>
              <div className="lv-standby-trace lv-st-1" />
              <div className="lv-standby-trace lv-st-2" />
              <div className="lv-standby-read">
                <span>
                  <span className="ch ch-claim">Claim</span> <b>—</b>
                </span>
                <span>
                  <span className="ch ch-seen">Seen</span> <b>—</b>
                </span>
              </div>
              <div className="lv-standby-foot">
                <span>Waiting for the first $flag_exposure</span>
                <span key={polls} className="lv-poll">
                  check #{polls}
                </span>
              </div>
            </div>
            <p className="lv-standby-cap">
              {hosted ? (
                <>
                  Live streaming needs a crawl running on your machine; this hosted demo replays
                  recorded runs.
                </>
              ) : (
                <>
                  Polling <code className="inline">/api/live/status</code> every 3 s. Streams to{' '}
                  <code className="inline">:4790</code>, relayed here by{' '}
                  <code className="inline">exposcope ui</code>.
                </>
              )}
            </p>
          </div>
          <div className="glass lv-idle-body">
            <h2 id="lv-idle-h" className="app-h2">
              {hosted ? 'Live runs stream from your machine.' : 'No audit is streaming right now.'}
            </h2>
            <p>
              {hosted
                ? 'Clone the repo and start a crawl with the command below: each finished session lands here as a channel, in the order the crawler finishes it.'
                : 'Start one in another terminal. Each finished session lands here as a channel, in the order the crawler finishes it.'}
            </p>
            <CopyCommand command={command} />
            <p className="lv-idle-note">Or replay a recorded run from disk on its own clock:</p>
            <div className="lv-replay">
              <label className="lv-field lv-field-run">
                <span className="lv-field-k">Run</span>
                <select
                  className="lv-select"
                  value={chosen}
                  onChange={(e) => setReplayRun(e.target.value)}
                >
                  {(runs.data?.runs ?? []).map((r) => (
                    <option key={r.runId} value={r.runId}>
                      {r.runId} · {r.sessionCount} sessions
                    </option>
                  ))}
                </select>
              </label>
              <fieldset className="lv-field lv-speed">
                <legend className="lv-field-k">Clock</legend>
                <div className="lv-seg">
                  {SPEEDS.map((s) => (
                    <label key={s} className={speed === s ? 'on' : ''}>
                      <input
                        type="radio"
                        name="lv-speed"
                        value={s}
                        checked={speed === s}
                        onChange={() => setSpeed(s)}
                      />
                      {s === 1 ? '1× real time' : `${s}×`}
                    </label>
                  ))}
                </div>
              </fieldset>
              <button
                type="button"
                className="btn btn-primary lv-go"
                onClick={() => void startReplay()}
                disabled={!chosen}
              >
                Replay last run
              </button>
            </div>
          </div>
        </section>
      ) : (
        <>
          <div className="lv-counters" aria-label="Headline counts">
            <Counter
              tone="claim"
              tab="Claim"
              caption="Sessions Flagsmith counted as exposed"
              value={exposedN}
              unit={`/${total || '?'}`}
              delay={0}
              label={`${exposedN} of ${total} sessions counted as exposed`}
            />
            <Counter
              tone="seen"
              tab="Seen"
              caption="Held 50% on screen for 500 ms"
              value={seenN}
              unit={`/${total || '?'}`}
              delay={0.12}
              label={`${seenN} of ${total} sessions actually saw the element`}
            />
            <Counter
              tone="gap"
              tab="Gap"
              caption="Counted, never on screen"
              value={tally.exposedNotSeen}
              unit="sessions"
              delay={0.24}
              label={`${tally.exposedNotSeen} sessions counted but never on screen`}
            />
          </div>

          <p className="lv-statusline">
            <span className={`lv-run-tag ${finished ? 'is-stop' : paused ? 'is-hold' : ''}`}>
              {finished
                ? 'Done'
                : paused
                  ? 'Paused'
                  : mode === 'replay'
                    ? 'Replaying'
                    : 'Streaming'}
            </span>
            <span>
              Run <b className="mono">{runId}</b>
            </span>
            <span>
              <b className="num">{doneTiles.length}</b> of {total || '?'} sessions
            </span>
            {mode === 'replay' && (
              <span>
                <b className="num">{(clockT / 1000).toFixed(1)} s</b> of {(span / 1000).toFixed(1)}{' '}
                s at <b className="num">{speed}×</b>
              </span>
            )}
            <span>Triggered on the first $flag_exposure</span>
          </p>

          <div className="lv-stage">
            <div
              className={`lv-bank ${paused || hidden ? 'is-paused' : ''} ${skipped || reduce ? 'is-final' : ''}`}
              role="list"
              aria-label={`Channels: ${channels.length} of ${slots}`}
            >
              {Array.from({ length: slots }, (_, i) => {
                const c = channels[i];
                return (
                  <div key={c ? c.tile.id : `slot-${i}`} role="listitem" className="lv-cellwrap">
                    {c ? (
                      <Tile c={c} speed={speed} />
                    ) : (
                      <div className="lv-slot" aria-hidden>
                        <span className="mono">{String(i + 1).padStart(2, '0')}</span>
                        <span>Waiting</span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <aside className="glass lv-meas" aria-label="Measurements">
              <h2 className="lv-meas-h">Measurements</h2>
              <dl>
                <div>
                  <dt>Exposed</dt>
                  <dd>
                    {exposedN}
                    <small>sess</small>
                  </dd>
                </div>
                <div>
                  <dt>Seen</dt>
                  <dd>
                    {seenN}
                    <small>sess</small>
                  </dd>
                </div>
                <div className="is-gap">
                  <dt>Gap</dt>
                  <dd>
                    {tally.exposedNotSeen}
                    <small>sess</small>
                  </dd>
                </div>
                <div>
                  <dt>Seen rate</dt>
                  <dd>
                    {exposedN ? Math.round((tally.seenExposed / exposedN) * 100) : '—'}
                    <small>%</small>
                  </dd>
                </div>
                <div>
                  <dt>Matched the screen</dt>
                  <dd>
                    {doneTiles.length ? tally.agreement : '—'}
                    <small>%</small>
                  </dd>
                </div>
                <div>
                  <dt>Seen, no exposure</dt>
                  <dd>
                    {tally.seenNotExposed}
                    <small>sess</small>
                  </dd>
                </div>
                <div>
                  <dt>Neither</dt>
                  <dd>
                    {tally.neither}
                    <small>sess</small>
                  </dd>
                </div>
                <div>
                  <dt>Sessions</dt>
                  <dd>
                    {doneTiles.length}
                    <small>/{total || '?'}</small>
                  </dd>
                </div>
                {finished && final && (
                  <div>
                    <dt>Overall score</dt>
                    <dd>
                      {final.overall}
                      <small>/100</small>
                    </dd>
                  </div>
                )}
              </dl>
              <div className="lv-track" aria-hidden>
                <i style={{ transform: `scaleX(${progress})` }} />
              </div>
              {finished && final && (
                <ul className="lv-final-exps">
                  {final.experiments.map((e) => (
                    <li key={e.feature}>
                      <code>{e.feature}</code> <b>{e.score}</b>
                      {e.codes.length ? (
                        e.codes.map((c) => (
                          <span key={c} className="lv-code">
                            {c}
                          </span>
                        ))
                      ) : (
                        <span className="lv-code lv-code-ok">clean</span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </aside>
          </div>

          <div className="lv-actions">
            {mode === 'replay' && !finished && (
              <>
                <button type="button" className="btn" onClick={togglePause} aria-pressed={paused}>
                  {paused ? 'Resume' : 'Pause'}
                </button>
                <button type="button" className="btn" onClick={skipToEnd}>
                  Skip to end
                </button>
              </>
            )}
            {mode === 'replay' && (
              <button type="button" className="btn" onClick={() => void startReplay()}>
                Replay
              </button>
            )}
            <button
              type="button"
              className="btn"
              onClick={copyReport}
              disabled={doneTiles.length === 0}
            >
              {copied ? 'Copied' : 'Copy report'}
            </button>
            {final && (
              <Link className="btn btn-primary" to={`/audits/${encodeURIComponent(final.runId)}`}>
                Open audit
              </Link>
            )}
            {mode === 'replay' && (
              <button type="button" className="btn btn-ghost" onClick={back}>
                Back
              </button>
            )}
          </div>
        </>
      )}
      <p className="sr-only" aria-live="polite">
        {announce}
      </p>
    </div>
  );
}
