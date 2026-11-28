/**
 * @module console/pages/home/HeroDemo
 * What: The hero instrument. A mock Brewbox store window and a large oscilloscope (ScopeScreen) run on ONE
 *       deterministic ~14 s clock (lib/heroTimeline.ts):
 *       - the URL is typed, navigationStart triggers the scope; `$flag_exposure` fires 0.1 s later and CH1 (amber,
 *         the claim) steps to 12,480 at t = 0.1 s on the scope while the banner is still 1,400 px below the fold;
 *       - the visitor scrolls; CH2 (green, seen) only rises as the banner is scrolled into view, and the banner's
 *         overlay chip flips "Exposed · not seen" → "Seen · exposed" after ≥50% in view for 500 ms;
 *       - a measurement cursor travels to the gap, a red bracket opens between the traces and labels it
 *         "Δ 7,251 counted, never saw it", and the poster odometer rolls 12,480 → 5,229 (42%).
 *       Readouts (CH1 / CH2 / seen rate / banner in view) are mono. A transport row has play/pause, replay and a
 *       chapter scrubber drawn as the two traces, so scrubbing it scrubs the scope and the store together.
 *       It pauses off-screen, in a hidden tab, or when focus is in the store; any wheel/drag/key in the store
 *       switches to manual mode (scroll it yourself) with "Resume demo" to go back.
 *       prefers-reduced-motion: no autoplay, the settled final frame with a Play button.
 * Why: The product's core insight as a working instrument, before any table.
 * Data source: SCRIPTED DEMO DATA, labelled "demo data" in the UI at all times. Real runs live on /audits.
 */
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Lock, MousePointer2, Pause, Play, RotateCcw, ShoppingBag, Truck } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import { ScopeScreen, SCOPE, type ScopeChannel } from '../../components/fx/Scope';
import { VIEW } from '../../lib/motion';
import {
  CHAPTERS,
  HERO_DEMO,
  HERO_DURATION,
  HERO_FINAL_T,
  HERO_GAP,
  HERO_SEEN,
  HERO_SEEN_LIFT,
  SCOPE_X,
  T,
  heroCh1,
  heroCh2,
  heroFrame,
  type ChipState,
  type HeroFrame,
} from '../../lib/heroTimeline';
import { RollNumber } from './RollNumber';
import '../../styles/pages/home.css';

const VISIBLE_RATIO = 0.5;
const VISIBLE_MS = 500;
const NAV_H = 44; // sticky store nav covers the top of the store viewport
const URL = 'app.brewbox/';

/** scope geometry: plot padding [left, right, top, bottom] as fractions, and the y range */
const PAD: [number, number, number, number] = [0.06, 0.035, 0.2, 0.15];
const Y_MAX = 14000;
const pctX = (x: number) => `${(PAD[0] + (x / SCOPE_X) * (1 - PAD[0] - PAD[1])) * 100}%`;
const pctY = (v: number) => `${(PAD[2] + (1 - v / Y_MAX) * (1 - PAD[2] - PAD[3])) * 100}%`;
const EXPOSE_X = T.exposure - T.nav;
const SEEN_X = T.seen - T.nav;

const PRODUCTS = [
  {
    meta: 'Gedeb, Ethiopia · Light',
    name: 'Ethiopia Yirgacheffe',
    price: '$18',
    art: 'var(--store-art-1)',
  },
  {
    meta: 'Huila, Colombia · Medium',
    name: 'Colombia Pink Bourbon',
    price: '$20',
    art: 'var(--store-art-2)',
  },
  {
    meta: 'Aceh, Indonesia · Dark',
    name: 'Sumatra Mandheling',
    price: '$17',
    art: 'var(--store-art-3)',
  },
  {
    meta: 'Rotating origins',
    name: 'Discovery Box (3×250g)',
    price: '$42',
    art: 'var(--store-art-4)',
  },
];

const fmtInt = (n: number) => Math.round(n).toLocaleString('en-US');
const pct = (n: number) => `${Math.round(n * 100)}%`;
const reveal = (v: number, at: number, len = 0.35) => Math.max(0, Math.min(1, (v - at) / len));

type Mode = 'auto' | 'manual';

/** the scrubber's own picture of the loop: both channels in loop time, so the chapter ticks sit on the trace */
function scrubPath(fn: (x: number) => number): string {
  const pts: string[] = [];
  for (let i = 0; i <= 240; i++) {
    const t = (i / 240) * HERO_DURATION;
    const y = 34 - (fn(t - T.nav) / Y_MAX) * 30;
    pts.push(`${i === 0 ? 'M' : 'L'}${((t / HERO_DURATION) * 1000).toFixed(1)} ${y.toFixed(2)}`);
  }
  return pts.join(' ');
}

export function HeroDemo({ size = 'hero' }: { size?: 'hero' | 'large' }) {
  const reduce = useReducedMotion();
  const clipId = useId().replace(/:/g, '');
  const wrapRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const bannerRef = useRef<HTMLDivElement>(null);

  const [mode, setMode] = useState<Mode>('auto');
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [started, setStarted] = useState(false);
  const [offscreen, setOffscreen] = useState(false);
  const [tabHidden, setTabHidden] = useState(false);
  const [focusInside, setFocusInside] = useState(false);
  const [announce, setAnnounce] = useState('');
  const announced = useRef<{ seen: boolean; lift: boolean }>({ seen: false, lift: false });

  // manual-mode state (visitor scrolls the store themselves)
  const [ratio, setRatio] = useState(0);
  const [manualChip, setManualChip] = useState<ChipState>('not-seen');
  const qualifyTimer = useRef<number | null>(null);
  const [mini, setMini] = useState({ top: 0, size: 0.3, banner: 0.75 });

  const paths = useMemo(() => ({ ch1: scrubPath(heroCh1), ch2: scrubPath(heroCh2) }), []);

  // ---- start after fonts + first paint + 300 ms (never before) ------------------------------
  useEffect(() => {
    let cancelled = false;
    const fontsReady = document.fonts?.ready ?? Promise.resolve();
    const firstPaint = new Promise<void>((r) =>
      requestAnimationFrame(() => requestAnimationFrame(() => r())),
    );
    void Promise.all([fontsReady, firstPaint]).then(() => {
      window.setTimeout(() => {
        if (cancelled) return;
        setStarted(true);
        if (reduce) {
          setT(HERO_FINAL_T);
          setPlaying(false);
        } else {
          setPlaying(true);
        }
        wrapRef.current?.setAttribute('data-hero-started', String(Date.now()));
      }, 300);
    });
    return () => {
      cancelled = true;
    };
  }, [reduce]);

  // ---- pause when off-screen or the tab is hidden -------------------------------------------
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setOffscreen(!(e?.isIntersecting ?? true)), {
      threshold: 0.2,
    });
    io.observe(el);
    const onVis = () => setTabHidden(document.visibilityState === 'hidden');
    document.addEventListener('visibilitychange', onVis);
    return () => {
      io.disconnect();
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);

  const running = mode === 'auto' && playing && started && !offscreen && !tabHidden && !focusInside;

  // ---- the clock: one rAF loop advancing the shared timeline --------------------------------
  useEffect(() => {
    if (!running) return;
    let raf = 0;
    let last = performance.now();
    const step = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      setT((prev) => {
        const next = prev + dt;
        return next >= HERO_DURATION ? next - HERO_DURATION : next;
      });
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [running]);

  const autoFrame = heroFrame(started ? t : 0);
  const manualSeen = manualChip === 'seen';
  const frame: HeroFrame =
    mode === 'auto'
      ? autoFrame
      : {
          ...heroFrame(HERO_FINAL_T),
          toast: false,
          scroll: -1,
          chip: manualChip,
          pulse: manualSeen ? 1 : 0,
          seenCount: manualSeen ? HERO_SEEN : 0,
          seenShare: manualSeen ? HERO_SEEN / HERO_DEMO.exposed : 0,
          seenFinal: manualSeen,
          lift: manualSeen ? 'seen' : 'flagsmith',
          cursor: { x: 8.2, opacity: manualSeen ? 1 : 0 },
          bracket: manualSeen ? 1 : 0,
          deltaLabel: manualSeen ? 1 : 0,
          odo: manualSeen ? 1 : 0,
          never: manualSeen ? 1 : 0,
          pointer: { opacity: 0, x: 0, y: 0, scrolling: false },
        };

  // ---- auto mode drives the store's scroll position from the timeline -----------------------
  const measure = useCallback(() => {
    const vp = viewportRef.current;
    const bn = bannerRef.current;
    if (!vp || !bn) return;
    const vr = vp.getBoundingClientRect();
    const br = bn.getBoundingClientRect();
    const top = Math.max(br.top, vr.top + NAV_H);
    const bottom = Math.min(br.bottom, vr.bottom);
    setRatio(br.height ? Math.max(0, bottom - top) / br.height : 0);
    const total = vp.scrollHeight;
    setMini({
      top: vp.scrollTop / total,
      size: vp.clientHeight / total,
      banner: (bn.offsetTop + bn.offsetHeight / 2) / total,
    });
  }, []);

  useLayoutEffect(() => {
    if (mode !== 'auto') return;
    const vp = viewportRef.current;
    const bn = bannerRef.current;
    if (!vp || !bn) return;
    const target = Math.max(0, bn.offsetTop - vp.clientHeight * 0.42);
    vp.scrollTop = frame.scroll * target;
    measure();
  }, [mode, frame.scroll, measure]);

  // rAF-throttled scroll/resize measuring (manual mode + minimap)
  const pending = useRef(false);
  const scheduleMeasure = useCallback(() => {
    if (pending.current) return;
    pending.current = true;
    requestAnimationFrame(() => {
      pending.current = false;
      measure();
    });
  }, [measure]);
  useEffect(() => {
    window.addEventListener('resize', scheduleMeasure);
    return () => window.removeEventListener('resize', scheduleMeasure);
  }, [scheduleMeasure]);

  // manual mode: >= 50% visible for >= 500 ms latches "seen" (the crawler's rule)
  useEffect(() => {
    if (mode !== 'manual' || manualChip === 'seen') return;
    if (ratio >= VISIBLE_RATIO) {
      if (qualifyTimer.current === null) {
        setManualChip('qualifying');
        qualifyTimer.current = window.setTimeout(() => {
          setManualChip('seen');
          qualifyTimer.current = null;
        }, VISIBLE_MS);
      }
    } else if (qualifyTimer.current !== null) {
      window.clearTimeout(qualifyTimer.current);
      qualifyTimer.current = null;
      setManualChip('not-seen');
    }
  }, [ratio, mode, manualChip]);

  const toManual = () => {
    if (mode === 'manual') return;
    setManualChip(frame.chip === 'seen' ? 'seen' : 'not-seen');
    setMode('manual');
  };

  const resumeDemo = () => {
    if (qualifyTimer.current !== null) window.clearTimeout(qualifyTimer.current);
    qualifyTimer.current = null;
    setMode('auto');
    setT(0);
    setPlaying(true);
  };

  const seek = (to: number) => {
    setMode('auto');
    setT(Math.max(0, Math.min(HERO_DURATION - 0.01, to)));
  };

  // one polite announcement per milestone (not on every count-up frame)
  useEffect(() => {
    if (frame.seenFinal && !announced.current.seen) {
      announced.current.seen = true;
      setAnnounce(
        `Banner seen. Flagsmith counted ${fmtInt(HERO_DEMO.exposed)} as exposed; actually saw it: ${fmtInt(HERO_SEEN)} of ${fmtInt(HERO_DEMO.exposed)}, ${Math.round((HERO_SEEN / HERO_DEMO.exposed) * 100)}%.`,
      );
    } else if (frame.lift === 'seen' && announced.current.seen && !announced.current.lift) {
      announced.current.lift = true;
      setAnnounce(
        `Gap: ${fmtInt(HERO_GAP)} counted, never saw it. Flagsmith reports plus 3.1 percent, inconclusive. Among people who saw it: approximately plus 7.4 percent, an estimate. Demo data.`,
      );
    }
  }, [frame.seenFinal, frame.lift]);

  // ---- scope channels (session time on x, counts on y) ---------------------------------------
  const channels: ScopeChannel[] = useMemo(
    () => [
      { id: 'ch1', color: SCOPE.claim, y: heroCh1, width: 2 },
      {
        id: 'ch2',
        color: SCOPE.seen,
        y: mode === 'manual' && !manualSeen ? () => 0 : heroCh2,
        width: 2,
      },
    ],
    [mode, manualSeen],
  );
  const beamX = frame.beam * SCOPE_X;
  const ch1Now = mode === 'auto' ? heroCh1(beamX) : HERO_DEMO.exposed;
  const ch2Now = mode === 'auto' ? heroCh2(beamX) : frame.seenCount;
  const markers = [
    { x: EXPOSE_X, color: SCOPE.claim, reveal: reveal(beamX, EXPOSE_X, 0.5) },
    {
      x: SEEN_X,
      color: SCOPE.seen,
      reveal: mode === 'manual' ? (manualSeen ? 1 : 0) : reveal(beamX, SEEN_X, 0.5),
    },
  ];
  const bracket =
    frame.bracket > 0
      ? { x: frame.cursor.x, from: HERO_DEMO.exposed, to: HERO_SEEN, reveal: frame.bracket }
      : null;

  const seen = frame.chip === 'seen';
  const sharePct = Math.round(frame.seenShare * 100);
  const progress = (mode === 'auto' ? frame.t : HERO_FINAL_T) / HERO_DURATION;
  const chapter = CHAPTERS.find((c) => c.id === frame.chapter)!;
  const armed = mode === 'auto' && !frame.navigated;
  const typedUrl =
    frame.navigated || mode === 'manual' ? URL : URL.slice(0, Math.round(frame.typed * URL.length));
  const loadBar = mode === 'auto' ? reveal(frame.t, T.nav, T.revealEnd - T.nav) : 1;

  // ---- scrubber: click, drag, keys ------------------------------------------------------------
  const dragging = useRef(false);
  const seekFromPointer = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    seek(((e.clientX - r.left) / r.width) * HERO_DURATION);
  };
  const onScrubKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const big = e.shiftKey ? 2 : 0.5;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') seek(frame.t + big);
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') seek(frame.t - big);
    else if (e.key === 'PageUp') seek(frame.t + 2);
    else if (e.key === 'PageDown') seek(frame.t - 2);
    else if (e.key === 'Home') seek(0);
    else if (e.key === 'End') seek(HERO_FINAL_T);
    else if (e.key === ' ' || e.key === 'k') setPlaying((p) => !p);
    else return;
    e.preventDefault();
  };

  const chipText = seen
    ? 'Seen · exposed'
    : frame.chip === 'qualifying'
      ? 'In view ≥50% · holding 500 ms'
      : 'Exposed · not seen';
  const chipTone = seen ? 'seen' : 'claim';
  const inViewPct = Math.round(Math.min(1, ratio) * 100);

  return (
    <div
      ref={wrapRef}
      className={`xs-hero size-${size}`}
      data-mode={mode}
      style={{ ['--fade' as string]: mode === 'auto' ? frame.fade : 1 }}
    >
      <div className="xs-rack">
        <div className="xs-rack-head readout">
          <span className="xs-brand">Exposcope</span>
          <span className="xs-sep" aria-hidden />
          <span>
            flag <b>free_shipping_banner</b>
          </span>
          <span className="xs-hide-sm">
            variant <b>banner</b>
          </span>
          <span className="xs-hide-sm">
            rule <b>≥50% · ≥500 ms</b>
          </span>
          <span className={`xs-trig ${armed ? 'is-armed' : 'is-trig'}`}>
            {armed
              ? 'Armed · waits for navigationStart'
              : mode === 'manual'
                ? 'Manual · you scroll'
                : "Trig'd · navigationStart"}
          </span>
          <span
            className="xs-demo"
            title="Scripted numbers for this demo; real audits are on /audits"
          >
            demo data
          </span>
        </div>

        <div className="xs-bench">
          {/* ---------------- the store window ---------------- */}
          <div className="browser xs-window">
            <div className="browser-bar">
              <div className="browser-dots" aria-hidden>
                <i />
                <i />
                <i />
              </div>
              <div className="url-pill xs-url">
                <Lock size={11} aria-hidden />
                <span>
                  {typedUrl}
                  {!frame.navigated && mode === 'auto' && <span className="xs-caret" aria-hidden />}
                </span>
              </div>
              <span
                className="xs-overlay-tag"
                title="The Exposcope overlay marks the flagged element and its exposure state"
              >
                overlay
              </span>
              <span
                className="xs-loadbar"
                aria-hidden
                style={{
                  transform: `scaleX(${loadBar})`,
                  opacity: loadBar > 0 && loadBar < 1 ? 1 : 0,
                }}
              />
            </div>

            <div className="store-stage">
              <div
                ref={viewportRef}
                className="store-viewport"
                onScroll={scheduleMeasure}
                onWheel={toManual}
                onPointerDown={toManual}
                onTouchStart={toManual}
                onKeyDown={(e) => {
                  if (
                    ['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End', ' '].includes(
                      e.key,
                    )
                  )
                    toManual();
                }}
                onFocus={() => setFocusInside(true)}
                onBlur={() => setFocusInside(false)}
                tabIndex={0}
                role="region"
                aria-label="Demo store page. Scroll it to take over from the autoplay."
              >
                <div className="store" style={{ opacity: frame.content }}>
                  <div className="store-nav">
                    <b>Brewbox</b>
                    <div>
                      <span>Shop</span>
                      <span>Subscriptions</span>
                      <span>
                        <ShoppingBag size={13} style={{ verticalAlign: -2 }} aria-hidden /> 0
                      </span>
                    </div>
                  </div>
                  <div className="store-hero">
                    <div className="store-h1">
                      Small-batch coffee, roasted the morning it ships.
                    </div>
                    <p>
                      Single origins from Gedeb, Huila and Aceh. Nitrogen-flushed, stamped with the
                      roast minute.
                    </p>
                    <span className="store-btn">Shop roasts</span>
                  </div>
                  <div className="store-h2">Featured roasts</div>
                  <div className="store-cards">
                    {PRODUCTS.map((p) => (
                      <div key={p.name} className="store-card">
                        <div className="art" style={{ background: p.art }} />
                        <div className="meta">{p.meta}</div>
                        <div className="name">{p.name}</div>
                        <div className="row">
                          <b>{p.price}</b>
                          <span className="add">Add</span>
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="store-story">
                    <div className="store-h3">From farm to cup in 48 hours</div>
                    We partner directly with washing stations and roast every bag to order in
                    Portland. Most visitors never scroll this far, which is exactly the point.
                  </div>
                  <div ref={bannerRef} className="store-banner" data-flag="free_shipping_banner">
                    <span className={`xs-outline tone-${chipTone}`} aria-hidden />
                    <Truck size={18} aria-hidden style={{ flex: 'none' }} />
                    <div>
                      Free shipping on orders over $40
                      <small>Today only · variant “banner”</small>
                    </div>
                    <span className={`xs-chip tone-${chipTone}`}>
                      {seen && (
                        <span
                          className="xs-chip-pulse"
                          aria-hidden
                          style={{
                            transform: `scale(${1 + frame.pulse * 0.3}, ${1 + frame.pulse * 0.8})`,
                            opacity: frame.pulse < 1 ? 0.8 * (1 - frame.pulse) : 0,
                          }}
                        />
                      )}
                      <span className="xs-chip-ch">{seen ? 'CH2' : 'CH1'}</span>
                      <span>{chipText}</span>
                    </span>
                  </div>
                  <div className="store-footer">
                    © Brewbox Coffee Co. · Portland, OR · Demo storefront rendered by the console
                  </div>
                </div>
                {frame.navigated && frame.skeleton > 0.01 && (
                  <div className="store-skeleton" aria-hidden style={{ opacity: frame.skeleton }}>
                    <div className="sk-nav" />
                    <div className="sk sk-h" />
                    <div className="sk sk-p" />
                    <div className="sk sk-btn" />
                    <div className="sk-cards">
                      <div className="sk sk-card" />
                      <div className="sk sk-card" />
                      <div className="sk sk-card" />
                      <div className="sk sk-card" />
                    </div>
                  </div>
                )}
              </div>

              <AnimatePresence>
                {frame.toast && (
                  <motion.div
                    className="xs-toast"
                    initial={{ opacity: 0, y: -6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, transition: { duration: 0.16 } }}
                    transition={VIEW}
                    aria-hidden
                  >
                    <span className="xs-toast-ch">CH1</span>
                    <span>
                      <b>$flag_exposure</b> sent · t = 0.1 s
                    </span>
                    <span className="xs-toast-sub">
                      getExperimentFlag at page load, banner below the fold
                    </span>
                  </motion.div>
                )}
              </AnimatePresence>

              <div className="minimap" aria-hidden>
                <div
                  className="thumb"
                  style={{ top: `${mini.top * 100}%`, height: `${mini.size * 100}%` }}
                />
                <div
                  className="mark"
                  style={{
                    top: `${mini.banner * 100}%`,
                    background: seen ? 'var(--trace-seen)' : 'var(--trace-claim)',
                  }}
                />
              </div>

              <div
                className="ghost-cursor"
                aria-hidden
                style={{
                  opacity: frame.pointer.opacity,
                  transform: `translate(${frame.pointer.x * 100}cqw, ${frame.pointer.y * 100}cqh)`,
                }}
              >
                <MousePointer2 size={22} fill="var(--text)" color="var(--bg-2)" strokeWidth={1.5} />
                {frame.pointer.scrolling && <span className="cursor-tag">scrolling</span>}
              </div>
            </div>
          </div>

          {/* ---------------- the scope ---------------- */}
          <div className="screen xs-scope">
            <ScopeScreen
              channels={channels}
              xMax={SCOPE_X}
              yMax={Y_MAX}
              progress={mode === 'auto' ? frame.beam : 1}
              bracket={bracket}
              markers={markers}
              divisions={[10, 4]}
              pad={PAD}
              ariaLabel={`Oscilloscope, demo data. CH1 amber, exposed: steps to ${fmtInt(HERO_DEMO.exposed)} at t = 0.1 s when $flag_exposure fires at page load. CH2 green, seen: rises only as visitors scroll the banner into view, to ${fmtInt(HERO_SEEN)}. A red bracket marks the gap: ${fmtInt(HERO_GAP)} counted, never saw it.`}
            />
            <div className="xs-readouts readout" aria-hidden>
              <span>
                <i className="ch ch-claim">CH1</i> exposed <b>{fmtInt(ch1Now)}</b>
              </span>
              <span>
                <i className="ch ch-seen">CH2</i> seen <b>{fmtInt(ch2Now)}</b>
              </span>
              <span>
                seen rate <b>{ch1Now > 0 ? pct(ch2Now / HERO_DEMO.exposed) : '—'}</b>
              </span>
              <span className="xs-hide-xs">
                banner in view <b>{frame.navigated || mode === 'manual' ? `${inViewPct}%` : '—'}</b>
              </span>
            </div>

            {/* labels that ride on the plot (positioned in the plot's own coordinates) */}
            <div className="xs-plot" aria-hidden>
              <span
                className="xs-mk xs-mk-claim"
                style={{ left: pctX(EXPOSE_X), opacity: markers[0]!.reveal }}
              >
                TRIG · $flag_exposure · 0.1 s
              </span>
              <span
                className="xs-mk xs-mk-seen"
                style={{ left: pctX(SEEN_X), opacity: markers[1]!.reveal }}
              >
                this visitor seen · {SEEN_X.toFixed(1)} s
              </span>
              {(mode === 'manual' || frame.beam > 0) && (
                <>
                  <span
                    className="xs-tag ch-claim"
                    style={{ left: pctX(beamX), top: pctY(ch1Now) }}
                  >
                    CH1
                  </span>
                  <span
                    className="xs-tag xs-tag-low ch-seen"
                    style={{ left: pctX(beamX), top: pctY(ch2Now) }}
                  >
                    CH2
                  </span>
                </>
              )}
              <span
                className="xs-cursor"
                style={{ left: pctX(frame.cursor.x), opacity: frame.cursor.opacity }}
              >
                <span className="xs-cursor-tag">cursor · Δy</span>
              </span>
              <span
                className="xs-delta"
                style={{
                  left: pctX(frame.cursor.x),
                  top: pctY((HERO_DEMO.exposed + HERO_SEEN) / 2),
                  opacity: frame.deltaLabel,
                  transform: `translate(calc(-100% - 12px), -50%) translateX(${(1 - frame.deltaLabel) * 10}px)`,
                }}
              >
                Δ {fmtInt(HERO_GAP)} counted, never saw it
              </span>
              {armed && <span className="xs-armed">ARMED · trigger on navigationStart</span>}
            </div>

            <div className="xs-scope-foot readout" aria-hidden>
              <span>1 s/div · 3,500/div</span>
              <span>
                t = <b>{(mode === 'auto' ? Math.max(0, beamX) : SCOPE_X).toFixed(1)} s</b>
              </span>
            </div>
          </div>
        </div>

        {/* ---------------- the verdict (Kinetic accent) ---------------- */}
        <div className="xs-verdict">
          <div className="xs-big">
            <div className="xs-big-label readout">
              <span style={{ opacity: 1 - reveal(frame.odo, 0.35, 0.3) }}>
                <i className="ch ch-claim">CH1</i> counted as exposed
              </span>
              <span style={{ opacity: reveal(frame.odo, 0.35, 0.3) }}>
                <i className="ch ch-seen">CH2</i> actually saw it
              </span>
            </div>
            <div className="xs-odo-box poster-num">
              {frame.odo > 0 ? (
                <RollNumber from={HERO_DEMO.exposed} to={HERO_SEEN} p={frame.odo} />
              ) : (
                <RollNumber from={frame.exposedCount} to={frame.exposedCount} p={1} />
              )}
            </div>
            <p className="sr-only">
              Demo data: Flagsmith counted {fmtInt(HERO_DEMO.exposed)} as exposed;{' '}
              {fmtInt(HERO_SEEN)} ({pct(HERO_SEEN / HERO_DEMO.exposed)}) actually saw it.
            </p>
          </div>

          <div className="xs-share">
            <div className="xs-share-row readout">
              <span>
                of <b>{fmtInt(HERO_DEMO.exposed)}</b> counted
              </span>
              <span>
                <b>{frame.seenCount > 0 ? `${sharePct}%` : '—'}</b> seen
              </span>
            </div>
            <div className="xs-bar" aria-hidden>
              <span
                className="xs-bar-claim"
                style={{ transform: `scaleX(${frame.exposedCount / HERO_DEMO.exposed})` }}
              />
              <span className="xs-bar-seen" style={{ transform: `scaleX(${frame.seenShare})` }} />
            </div>
            <div
              className="xs-never"
              aria-hidden
              style={{
                opacity: frame.never,
                transform: `translateX(${(1 - frame.never) * 36}px) skewX(${(1 - frame.never) * -12}deg)`,
              }}
            >
              <strong className="poster-num">58%</strong>
              <em>never saw it</em>
            </div>
          </div>

          <div className="xs-lift">
            <AnimatePresence mode="wait" initial={false}>
              {frame.lift === 'seen' ? (
                <motion.p
                  key="seen"
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6, transition: { duration: 0.16 } }}
                  transition={VIEW}
                >
                  <span className="xs-lift-k">Among people who saw it</span>
                  <span className="xs-lift-v ch-seen">≈ +{(HERO_SEEN_LIFT * 100).toFixed(1)}%</span>
                  <span className="xs-lift-n">estimate · +3.1% ÷ (1 − 0.58)</span>
                </motion.p>
              ) : (
                <motion.p
                  key="fs"
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6, transition: { duration: 0.16 } }}
                  transition={VIEW}
                >
                  <span className="xs-lift-k">Flagsmith reports</span>
                  <span className="xs-lift-v">+3.1%</span>
                  <span className="xs-lift-n">inconclusive · counted on all 12,480</span>
                </motion.p>
              )}
            </AnimatePresence>
          </div>
        </div>

        {/* ---------------- transport ---------------- */}
        <div className="xs-transport" aria-label="Demo playback controls" role="group">
          {mode === 'manual' ? (
            <button type="button" className="xs-btn wide" onClick={resumeDemo}>
              <Play size={14} aria-hidden /> Resume demo
            </button>
          ) : (
            <>
              <button
                type="button"
                className="xs-btn"
                onClick={() => setPlaying((p) => !p)}
                aria-label={playing ? 'Pause demo' : 'Play demo'}
                aria-pressed={!playing}
              >
                {playing ? <Pause size={14} aria-hidden /> : <Play size={14} aria-hidden />}
              </button>
              <button
                type="button"
                className="xs-btn"
                onClick={() => {
                  setT(0);
                  setPlaying(true);
                }}
                aria-label="Replay demo from the start"
              >
                <RotateCcw size={14} aria-hidden />
              </button>
            </>
          )}
          <div
            className="xs-scrub"
            role="slider"
            tabIndex={0}
            aria-label="Demo timeline (scrubs the store and the scope together)"
            aria-valuemin={0}
            aria-valuemax={Math.round(HERO_DURATION)}
            aria-valuenow={Math.round(frame.t)}
            aria-valuetext={`${chapter.label}, ${frame.t.toFixed(1)} seconds`}
            onKeyDown={onScrubKey}
            onPointerDown={(e) => {
              if ((e.target as HTMLElement).closest('.xs-tick')) return;
              dragging.current = true;
              e.currentTarget.setPointerCapture(e.pointerId);
              seekFromPointer(e);
            }}
            onPointerMove={(e) => dragging.current && seekFromPointer(e)}
            onPointerUp={() => (dragging.current = false)}
            onPointerCancel={() => (dragging.current = false)}
          >
            <svg
              className="xs-scrub-trace"
              viewBox="0 0 1000 38"
              preserveAspectRatio="none"
              aria-hidden
            >
              <defs>
                <clipPath id={`played-${clipId}`}>
                  <rect x="0" y="0" height="38" width={progress * 1000} />
                </clipPath>
              </defs>
              <path d={paths.ch1} className="dim" />
              <path d={paths.ch2} className="dim" />
              <g clipPath={`url(#played-${clipId})`}>
                <path d={paths.ch1} className="lit claim" />
                <path d={paths.ch2} className="lit seen" />
              </g>
              <line x1={progress * 1000} x2={progress * 1000} y1="0" y2="38" className="head" />
            </svg>
            {CHAPTERS.map((c) => (
              <button
                key={c.id}
                type="button"
                className={`xs-tick ${frame.chapter === c.id && mode === 'auto' ? 'on' : ''}`}
                style={{ left: `${(c.t / HERO_DURATION) * 100}%` }}
                onClick={() => seek(c.t + 0.01)}
                aria-label={`Seek to: ${c.label}`}
                title={c.label}
              >
                <i aria-hidden />
                <span className="xs-tick-label">{c.label}</span>
              </button>
            ))}
          </div>
          <span className="xs-time readout" aria-hidden>
            {mode === 'manual' ? 'manual' : `${chapter.label} · ${frame.t.toFixed(1)} s`}
          </span>
        </div>
      </div>
      <p className="sr-only" aria-live="polite">
        {announce}
      </p>
      {reduce && !playing && mode === 'auto' && (
        <p className="xs-reduced">
          Autoplay is off because your system prefers reduced motion. This is the final frame: press
          Play to run the demo, or scroll the store yourself.
        </p>
      )}
    </div>
  );
}
