/**
 * @module console/pages/audit/Timeline
 * What: Interactive identity timeline. One row per crawled session: flags fetch, first paint, the
 *       on-screen span, "visible" (qualifying), `$flag_exposure` (natural / exit flush), conversions,
 *       SDK calls and user actions. Filter by variant, profile and X-ray state; zoom (1–8×) and scrub
 *       (drag the track or use the slider / arrow keys); a time cursor follows the pointer.
 * Why: The per-session evidence behind every number: you can see the exposure fire before the element
 *      is ever on screen.
 * Data source: `sessionTimeline()` over sessions from `GET /api/runs/:id/sessions`.
 */
import { AnimatePresence, motion } from 'motion/react';
import { ZoomIn, ZoomOut } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ViewToggle } from '../../components/ViewToggle';
import { XrayChip } from '../../components/Chips';
import { ms } from '../../lib/format';
import { listItem, listParent } from '../../lib/motion';
import type { Session } from '../../lib/types';
import {
  sessionTimeline,
  XRAY_LABEL,
  type MarkKind,
  type TimelineMark,
  type XrayState,
} from '../../lib/xray';

const MARK: Record<MarkKind, { color: string; label: string; shape?: 'round' | 'diamond' }> = {
  fetch: { color: 'var(--mark-fetch)', label: 'Flags fetch' },
  paint: { color: 'var(--info)', label: 'First paint' },
  visible: { color: 'var(--seen)', label: 'Visible (qualifying)' },
  'exposure-natural': { color: 'var(--warn)', label: '$flag_exposure', shape: 'diamond' },
  'exposure-flush': {
    color: 'var(--flush)',
    label: '$flag_exposure (exit flush)',
    shape: 'diamond',
  },
  conversion: { color: 'var(--crit)', label: 'Conversion event', shape: 'round' },
  sdk: { color: 'var(--mark-sdk, rgba(255,255,255,0.55))', label: 'SDK call', shape: 'round' },
  action: { color: 'var(--mark-action)', label: 'User action', shape: 'round' },
};
/** paint order: exposures on top so a $flag_exposure is never hidden under a fetch/paint mark */
const Z: Record<MarkKind, number> = {
  fetch: 1,
  sdk: 1,
  action: 1,
  paint: 2,
  conversion: 3,
  visible: 4,
  'exposure-natural': 5,
  'exposure-flush': 5,
};
const LEGEND_KINDS: MarkKind[] = [
  'fetch',
  'paint',
  'visible',
  'exposure-natural',
  'exposure-flush',
  'conversion',
  'sdk',
];

export function IdentityTimeline({ sessions, feature }: { sessions: Session[]; feature: string }) {
  const all = useMemo(
    () =>
      sessions
        .filter((s) => s.identity.feature === feature)
        .map((s) => sessionTimeline(s, feature)),
    [sessions, feature],
  );
  const variants = [...new Set(all.map((t) => t.variant))];
  const profiles = [...new Set(all.map((t) => t.profile))];
  const states = [...new Set(all.map((t) => t.state))] as XrayState[];
  // filters + zoom live in the URL (?tlv=&tlp=&tls=&tlz=&tlf=) so links and Back restore them
  const [params, setParams] = useSearchParams();
  const setParam = (key: string, value: string | null) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value === null || value === '') next.delete(key);
        else next.set(key, value);
        return next;
      },
      { replace: true, preventScrollReset: true },
    );
  const variant = params.get('tlv') ?? '';
  const profile = params.get('tlp') ?? '';
  const state = params.get('tls') ?? '';
  const zoom = Math.max(1, Math.min(8, Number(params.get('tlz') ?? 1) || 1));
  const setVariant = (v: string) => setParam('tlv', v);
  const setProfile = (v: string) => setParam('tlp', v);
  const setState = (v: string) => setParam('tls', v);
  const [start, setStart] = useState(() => Number(params.get('tlf') ?? 0) || 0);
  const [showSdk, setShowSdk] = useState(false);
  const [table, setTable] = useState(false);
  const [hover, setHover] = useState<{
    row: string;
    mark: TimelineMark;
    x: number;
    y: number;
  } | null>(null);
  const [cursor, setCursor] = useState<number | null>(null);
  const [expanded, setExpanded] = useState(false);
  const trackRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; start: number } | null>(null);

  const maxMs = Math.max(1000, ...all.map((t) => t.durationMs));
  const windowMs = maxMs / zoom;
  const clampStart = (s: number) => Math.max(0, Math.min(maxMs - windowMs, s));
  const from = clampStart(start);
  const to = from + windowMs;
  const pos = (t: number) => ((t - from) / windowMs) * 100;

  // Width of one track in px (the row minus the 210 px identity column and the 14 px gap), so markers that would sit
  // on top of each other can be spread apart: otherwise only the top one of a cluster can be hovered or clicked.
  const [trackPx, setTrackPx] = useState(800);
  useEffect(() => {
    const el = trackRef.current;
    if (!el) return undefined;
    const measure = () => setTrackPx(Math.max(1, el.clientWidth - 224));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  /**
   * px offset per mark: a left-to-right sweep keeps every pair at least MIN_GAP px apart, then each run of pushed
   * markers is shifted back so it stays centred on its true times (never closer than MIN_GAP to the run before it).
   */
  const dodge = (ts: number[]): number[] => {
    const MIN_GAP = 16;
    const px = ts.map((t) => (pos(t) / 100) * trackPx);
    const order = px.map((x, i) => [x, i] as const).sort((a, b) => a[0] - b[0]);
    const placed = order.map(([x]) => x);
    for (let k = 1; k < placed.length; k += 1)
      placed[k] = Math.max(placed[k]!, placed[k - 1]! + MIN_GAP);
    let k = 0;
    let prevEnd = -Infinity;
    while (k < placed.length) {
      let j = k;
      while (j + 1 < placed.length && placed[j + 1]! - placed[j]! <= MIN_GAP + 0.01) j += 1;
      let shift = 0;
      for (let m = k; m <= j; m += 1) shift += placed[m]! - order[m]![0];
      shift /= j - k + 1;
      shift = Math.min(shift, placed[k]! - (prevEnd + MIN_GAP));
      for (let m = k; m <= j; m += 1) placed[m] = placed[m]! - shift;
      prevEnd = placed[j]!;
      k = j + 1;
    }
    const out = ts.map(() => 0);
    order.forEach(([x, idx], m) => (out[idx] = placed[m]! - x));
    return out;
  };

  const rows = all.filter(
    (t) =>
      (!variant || t.variant === variant) &&
      (!profile || t.profile === profile) &&
      (!state || t.state === state),
  );
  const visibleRows = expanded ? rows : rows.slice(0, 14);

  const ticks = useMemo(() => {
    const step = [100, 250, 500, 1000, 2000, 5000].find((s) => windowMs / s <= 8) ?? 5000;
    const out: number[] = [];
    for (let t = Math.ceil(from / step) * step; t <= to; t += step) out.push(t);
    return out;
  }, [from, to, windowMs]);

  const setZoomAround = (z: number, centerMs = from + windowMs / 2) => {
    const nz = Math.max(1, Math.min(8, z));
    const nw = maxMs / nz;
    const ns = Math.max(0, Math.min(maxMs - nw, centerMs - nw / 2));
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (nz === 1) next.delete('tlz');
        else next.set('tlz', String(nz));
        if (ns === 0) next.delete('tlf');
        else next.set('tlf', String(Math.round(ns)));
        return next;
      },
      { replace: true, preventScrollReset: true },
    );
    setStart(ns);
  };

  const onTrackDown = (e: PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('.tl-mark')) return;
    drag.current = { x: e.clientX, start: from };
    (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
  };
  const onTrackMove = (e: PointerEvent<HTMLDivElement>) => {
    const el = trackRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const tracksLeft = r.left + (window.innerWidth <= 720 ? 104 : 224);
    const width = r.right - tracksLeft;
    const frac = (e.clientX - tracksLeft) / width;
    setCursor(frac >= 0 && frac <= 1 ? from + frac * windowMs : null);
    if (drag.current && zoom > 1) {
      const dx = ((e.clientX - drag.current.x) / width) * windowMs;
      setStart(clampStart(drag.current.start - dx));
    }
  };

  const sel = (
    label: string,
    value: string,
    set: (v: string) => void,
    opts: string[],
    fmt: (s: string) => string = (s) => s,
  ) => (
    <label className="tl-select">
      <span className="sr-only">{label}</span>
      <select
        className="input"
        value={value}
        onChange={(e) => set(e.target.value)}
        aria-label={label}
      >
        <option value="">All {label.toLowerCase()}s</option>
        {opts.map((o) => (
          <option key={o} value={o}>
            {fmt(o)}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <section className="ds-panel ds-timeline" aria-labelledby="tl-title">
      <div className="section-head" style={{ marginBottom: 10 }}>
        <div>
          <span className="label">Per-session record · ms since navigation</span>
          <h2 className="ds-h2" id="tl-title">
            Identity timeline
          </h2>
          <p className="panel-sub">
            {rows.length} of {all.length} sessions · drag to scrub when zoomed · hover or focus a
            mark for details
          </p>
        </div>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <ViewToggle table={table} onChange={setTable} label="identity timeline" />
          <button
            type="button"
            className="icon-btn"
            onClick={() => setZoomAround(zoom / 2)}
            aria-label="Zoom out"
            disabled={zoom <= 1}
          >
            <ZoomOut size={15} />
          </button>
          <span className="mono faint" style={{ fontSize: 12, width: 28, textAlign: 'center' }}>
            {zoom}×
          </span>
          <button
            type="button"
            className="icon-btn"
            onClick={() => setZoomAround(zoom * 2)}
            aria-label="Zoom in"
            disabled={zoom >= 8}
          >
            <ZoomIn size={15} />
          </button>
        </div>
      </div>
      <div className="tl-controls">
        {sel('Variant', variant, setVariant, variants)}
        {sel('Profile', profile, setProfile, profiles)}
        {sel('State', state, setState, states, (s) => XRAY_LABEL[s as XrayState])}
        <label
          className="muted"
          style={{ display: 'inline-flex', gap: 6, alignItems: 'center', fontSize: 13 }}
        >
          <input type="checkbox" checked={showSdk} onChange={(e) => setShowSdk(e.target.checked)} />{' '}
          SDK calls
        </label>
        {zoom > 1 && (
          <label
            className="muted"
            style={{
              display: 'inline-flex',
              gap: 8,
              alignItems: 'center',
              fontSize: 12.5,
              flex: '1 1 200px',
            }}
          >
            Scrub
            <input
              type="range"
              min={0}
              max={Math.max(0, maxMs - windowMs)}
              step={10}
              value={from}
              onChange={(e) => setStart(Number(e.target.value))}
              style={{ flex: 1, accentColor: 'var(--accent)' }}
              aria-label="Scrub timeline window"
            />
          </label>
        )}
      </div>
      <div className="tl-legend" aria-hidden>
        {LEGEND_KINDS.filter((k) => showSdk || k !== 'sdk').map((k) => (
          <span key={k}>
            <i
              className={MARK[k].shape === 'diamond' ? 'd' : MARK[k].shape === 'round' ? 'r' : ''}
              style={{ background: MARK[k].color }}
            />
            {MARK[k].label}
          </span>
        ))}
        <span>
          <i
            style={{
              width: 18,
              height: 6,
              background: 'var(--seen-soft)',
              border: '1px solid rgba(59, 227, 143,0.35)',
            }}
          />
          On screen
        </span>
      </div>

      {table && (
        <div className="table-wrap">
          <table className="table">
            <caption className="sr-only">
              Identity timeline events per session (milliseconds since navigation)
            </caption>
            <thead>
              <tr>
                <th scope="col">Session</th>
                <th scope="col">Variant · profile</th>
                <th scope="col">X-ray</th>
                <th scope="col" className="n">
                  Flags fetch
                </th>
                <th scope="col" className="n">
                  First paint
                </th>
                <th scope="col" className="n">
                  Visible
                </th>
                <th scope="col" className="n">
                  $flag_exposure
                </th>
                <th scope="col" className="n">
                  Conversion
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((t) => {
                const at = (k: MarkKind | MarkKind[]) => {
                  const kinds = Array.isArray(k) ? k : [k];
                  const m = t.marks.find((x) => kinds.includes(x.kind));
                  return m ? ms(m.t) : '—';
                };
                return (
                  <tr key={t.sessionId}>
                    <th scope="row" className="mono" style={{ fontWeight: 500, fontSize: 12.5 }}>
                      {t.identity}
                    </th>
                    <td>
                      {t.variant} · {t.profile}
                    </td>
                    <td>{XRAY_LABEL[t.state]}</td>
                    <td className="n">{at('fetch')}</td>
                    <td className="n">{at('paint')}</td>
                    <td className="n">{at('visible')}</td>
                    <td className="n">{at(['exposure-natural', 'exposure-flush'])}</td>
                    <td className="n">{at('conversion')}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <div
        hidden={table}
        ref={trackRef}
        className="tl"
        onPointerDown={onTrackDown}
        onPointerMove={onTrackMove}
        onPointerUp={() => (drag.current = null)}
        onPointerLeave={() => {
          setCursor(null);
          drag.current = null;
        }}
        style={{ cursor: zoom > 1 ? 'grab' : 'default', touchAction: 'pan-y' }}
      >
        <motion.div
          variants={listParent}
          initial="hidden"
          animate="show"
          key={`${variant}-${profile}-${state}`}
        >
          {visibleRows.map((t) => (
            <motion.div key={t.sessionId} className="tl-row" variants={listItem}>
              <div className="tl-who">
                <div className="id" title={t.identity}>
                  {t.identity.replace(/^xs-/, '')}
                </div>
                <div className="sub">
                  {t.variant} · {t.profile}
                </div>
              </div>
              <div className="tl-track" style={{ display: 'flex', alignItems: 'center' }}>
                <div className="base" />
                <div style={{ position: 'absolute', inset: 0, overflow: 'hidden' }}>
                  {t.visibleSpan && (
                    <div
                      className="span"
                      style={{
                        left: `${pos(t.visibleSpan.from)}%`,
                        width: `${((t.visibleSpan.to - t.visibleSpan.from) / windowMs) * 100}%`,
                      }}
                    />
                  )}
                </div>
                {(() => {
                  const shown = t.marks.filter(
                    (m) => (showSdk || m.kind !== 'sdk') && m.t >= from - 1 && m.t <= to + 1,
                  );
                  const offsets = dodge(shown.map((m) => m.t));
                  return shown.map((m, i) => {
                    const spec = MARK[m.kind];
                    return (
                      <button
                        key={`${m.kind}-${m.t}-${i}`}
                        type="button"
                        className="tl-mark"
                        style={{
                          left: `calc(${pos(m.t)}% + ${offsets[i]!.toFixed(1)}px)`,
                          zIndex: Z[m.kind],
                        }}
                        aria-label={`${t.identity} ${spec.label} at ${ms(m.t)}${m.detail ? `, ${m.detail}` : ''}`}
                        onPointerEnter={(e) =>
                          setHover({
                            row: t.sessionId,
                            mark: m,
                            x: e.currentTarget.offsetLeft,
                            y: (e.currentTarget.closest('.tl-row') as HTMLElement).offsetTop,
                          })
                        }
                        onPointerLeave={() => setHover(null)}
                        onFocus={(e) =>
                          setHover({
                            row: t.sessionId,
                            mark: m,
                            x: e.currentTarget.offsetLeft,
                            y: (e.currentTarget.closest('.tl-row') as HTMLElement).offsetTop,
                          })
                        }
                        onBlur={() => setHover(null)}
                      >
                        <i
                          style={{
                            background: spec.color,
                            borderRadius: spec.shape === 'round' ? '50%' : 3,
                            transform: spec.shape === 'diamond' ? 'rotate(45deg)' : undefined,
                            width: spec.shape === 'round' ? 8 : 10,
                            height: spec.shape === 'round' ? 8 : 10,
                          }}
                        />
                      </button>
                    );
                  });
                })()}
              </div>
            </motion.div>
          ))}
        </motion.div>
        {cursor !== null && (
          <div
            className="tl-cursor"
            style={{
              left: `calc(var(--who) + (100% - var(--who)) * ${(cursor - from) / windowMs})`,
            }}
            aria-hidden
          >
            <span className="mono">{ms(cursor)}</span>
          </div>
        )}
        <AnimatePresence>
          {hover && (
            <motion.div
              className="tooltip"
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.12 }}
              style={{ left: `calc(var(--who) + ${hover.x}px - 60px)`, top: hover.y - 58 }}
            >
              <strong>{hover.mark.label}</strong>
              <span className="num" style={{ marginLeft: 8 }}>
                {ms(hover.mark.t)}
              </span>
              {hover.mark.detail && <div style={{ marginTop: 2 }}>{hover.mark.detail}</div>}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      <div className="tl-axis" hidden={table}>
        <div />
        <div className="ticks">
          {ticks.map((t) => (
            <span key={t} style={{ left: `${pos(t)}%` }}>
              {ms(t)}
            </span>
          ))}
        </div>
      </div>
      {rows.length > 14 && (
        <button
          type="button"
          className="btn btn-sm btn-ghost"
          style={{ marginTop: 10 }}
          onClick={() => setExpanded((x) => !x)}
        >
          {expanded ? 'Show fewer' : `Show all ${rows.length} sessions`}
        </button>
      )}
      <div className="tl-states">
        {states.map((s) => (
          <span key={s} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <XrayChip state={s} />
            <span className="num faint" style={{ fontSize: 12 }}>
              {all.filter((t) => t.state === s).length}
            </span>
          </span>
        ))}
      </div>
      <style>{`
        .tl { --who: 224px; position: relative; user-select: none; }
        .tl-legend { display: flex; gap: 14px; flex-wrap: wrap; font-size: 12px; color: var(--text-2); margin-bottom: 10px; }
        .tl-legend span { display: inline-flex; align-items: center; gap: 6px; }
        .tl-legend i { display: inline-block; width: 9px; height: 9px; border-radius: 3px; }
        .tl-legend i.d { transform: rotate(45deg); border-radius: 2px; }
        .tl-legend i.r { border-radius: 50%; width: 8px; height: 8px; }
        .tl-select select { height: 32px; font-size: 13px; padding: 0 8px; }
        .tl-cursor { position: absolute; top: 0; bottom: 0; width: 1px; background: rgba(255,255,255,0.22); pointer-events: none; }
        .tl-cursor span { position: absolute; top: -18px; left: 4px; font-size: 12px; color: var(--text-2); background: var(--panel); padding: 0 4px; border-radius: 4px; }
        .tl-states { display: flex; gap: 12px; flex-wrap: wrap; margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--line); }
        @media (max-width: 720px) { .tl { --who: 104px; } }
      `}</style>
    </section>
  );
}
