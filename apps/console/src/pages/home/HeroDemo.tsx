/**
 * @module console/pages/home/HeroDemo
 * What: The self-playing hero "video": a dark browser window around a mini Brewbox store that plays one
 *       deterministic ~14 s timeline (lib/heroTimeline.ts) on load: skeleton -> content, the exposure
 *       fires at load ("$flag_exposure sent · t=0.1s" toast, exposed counter), the store auto-scrolls,
 *       the banner's X-ray chip goes "Exposed · not seen yet" -> "Seen · Exposed" after >= 50% for 500 ms,
 *       "Actually saw it" counts to 42%, and the lift line morphs to the among-seen estimate. It loops.
 *       Video-like controls: progress bar, play/pause, replay, clickable chapter ticks. It pauses when
 *       off-screen, when the tab is hidden, or when focus moves into the store; any wheel/drag/key in the
 *       store switches to manual mode (scroll it yourself) with "Resume demo" to go back.
 *       prefers-reduced-motion: no autoplay, the settled final frame with a Play button.
 * Why: The product's core insight in one self-explaining loop, before any table.
 * Data source: SCRIPTED DEMO DATA, labelled "demo data" in the UI at all times. Real runs live on /audits.
 */
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Eye, EyeOff, Lock, MousePointer2, Pause, Play, RotateCcw, Send, ShoppingBag, Truck } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { VIEW } from '../../lib/motion';
import {
  CHAPTERS,
  HERO_DEMO,
  HERO_DURATION,
  HERO_FINAL_T,
  HERO_SEEN,
  HERO_SEEN_LIFT,
  heroFrame,
  type ChipState,
  type HeroFrame,
} from '../../lib/heroTimeline';

const VISIBLE_RATIO = 0.5;
const VISIBLE_MS = 500;
const NAV_H = 44; // sticky store nav covers the top of the store viewport

const PRODUCTS = [
  { meta: 'Gedeb, Ethiopia · Light', name: 'Ethiopia Yirgacheffe', price: '$18', art: 'var(--store-art-1)' },
  { meta: 'Huila, Colombia · Medium', name: 'Colombia Pink Bourbon', price: '$20', art: 'var(--store-art-2)' },
  { meta: 'Aceh, Indonesia · Dark', name: 'Sumatra Mandheling', price: '$17', art: 'var(--store-art-3)' },
  { meta: 'Rotating origins', name: 'Discovery Box (3×250g)', price: '$42', art: 'var(--store-art-4)' },
];

const fmtInt = (n: number) => n.toLocaleString('en-US');
const fmtTime = (s: number) => `${String(Math.floor(s / 60)).padStart(1, '0')}:${(s % 60).toFixed(1).padStart(4, '0')}`;

type Mode = 'auto' | 'manual';

export function HeroDemo({ size = 'hero' }: { size?: 'hero' | 'large' }) {
  const reduce = useReducedMotion();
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

  // ---- start after fonts + first paint + 300 ms (never before) ------------------------------
  useEffect(() => {
    let cancelled = false;
    const fontsReady = document.fonts?.ready ?? Promise.resolve();
    const firstPaint = new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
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
    const io = new IntersectionObserver(([e]) => setOffscreen(!(e?.isIntersecting ?? true)), { threshold: 0.2 });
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
  const frame: HeroFrame =
    mode === 'auto'
      ? autoFrame
      : {
          ...heroFrame(HERO_FINAL_T),
          toast: false,
          scroll: -1,
          chip: manualChip,
          pulse: manualChip === 'seen' ? 1 : 0,
          seenCount: manualChip === 'seen' ? HERO_SEEN : 0,
          seenShare: manualChip === 'seen' ? HERO_SEEN / HERO_DEMO.exposed : 0,
          seenFinal: manualChip === 'seen',
          lift: manualChip === 'seen' ? 'seen' : 'flagsmith',
          cursor: { opacity: 0, x: 0, y: 0, scrolling: false },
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
    setRatio(Math.max(0, bottom - top) / br.height);
    const total = vp.scrollHeight;
    setMini({ top: vp.scrollTop / total, size: vp.clientHeight / total, banner: (bn.offsetTop + bn.offsetHeight / 2) / total });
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
      setAnnounce('Flagsmith reports plus 3.1 percent, inconclusive. Among people who saw it: approximately plus 7.4 percent, an estimate. Demo data.');
    }
  }, [frame.seenFinal, frame.lift]);

  const seen = frame.chip === 'seen';
  const chipColor = seen ? 'var(--seen)' : 'var(--warn)';
  const sharePct = Math.round(frame.seenShare * 100);
  const progress = (mode === 'auto' ? frame.t : HERO_FINAL_T) / HERO_DURATION;
  const chapter = CHAPTERS.find((c) => c.id === frame.chapter)!;

  const onScrubKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowRight') seek(frame.t + 1);
    else if (e.key === 'ArrowLeft') seek(frame.t - 1);
    else if (e.key === 'Home') seek(0);
    else if (e.key === 'End') seek(HERO_DURATION - 0.5);
    else return;
    e.preventDefault();
  };
  const onScrubPointer = (e: PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('.chapter-tick')) return;
    const r = e.currentTarget.getBoundingClientRect();
    seek(((e.clientX - r.left) / r.width) * HERO_DURATION);
  };

  return (
    <div ref={wrapRef} className={`hero-player size-${size}`} data-mode={mode}>
      <div className="browser hero-window">
        <div className="browser-bar">
          <div className="browser-dots" aria-hidden>
            <i />
            <i />
            <i />
          </div>
          <div className="url-pill">
            <Lock size={11} aria-hidden />
            app.brewbox/
          </div>
          <span className="xray-toggle" title="Exposcope X-ray overlay is on">
            X-RAY
          </span>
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
              if (['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End', ' '].includes(e.key)) toManual();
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
                <div className="store-h1">Small-batch coffee, roasted the morning it ships.</div>
                <p>Single origins from Gedeb, Huila and Aceh. Nitrogen-flushed, stamped with the roast minute.</p>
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
                We partner directly with washing stations and roast every bag to order in Portland. Most visitors never scroll this far, which is
                exactly the point.
              </div>
              <div ref={bannerRef} className="store-banner" data-flag="free_shipping_banner">
                <span className="xray-outline" aria-hidden style={{ borderColor: chipColor }} />
                <Truck size={18} aria-hidden style={{ flex: 'none' }} />
                <div>
                  Free shipping on orders over $40
                  <small>Today only · variant “banner”</small>
                </div>
                <span className="xray-chip" style={{ color: chipColor, borderColor: chipColor }}>
                  {seen && (
                    <span
                      className="chip-pulse"
                      aria-hidden
                      style={{ transform: `scale(${1 + frame.pulse * 0.35}, ${1 + frame.pulse * 0.9})`, opacity: frame.pulse < 1 ? 0.7 * (1 - frame.pulse) : 0 }}
                    />
                  )}
                  {seen ? <Eye size={13} aria-hidden /> : <EyeOff size={13} aria-hidden />}
                  <span>
                    {seen ? 'Seen · Exposed' : frame.chip === 'qualifying' ? `Exposed · in view ≥50%, holding 500 ms` : 'Exposed · not seen yet'}
                  </span>
                </span>
              </div>
              <div className="store-footer">© Brewbox Coffee Co. · Portland, OR · Demo storefront rendered by the console</div>
            </div>
            {frame.skeleton > 0.01 && (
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
                className="exposure-toast"
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, transition: { duration: 0.2 } }}
                transition={VIEW}
                aria-hidden
              >
                <Send size={12} aria-hidden />
                <span>
                  <b>$flag_exposure</b> sent · t=0.1s
                </span>
                <span className="toast-sub">at page load, before any scroll</span>
              </motion.div>
            )}
          </AnimatePresence>

          <div className="minimap" aria-hidden>
            <div className="thumb" style={{ top: `${mini.top * 100}%`, height: `${mini.size * 100}%` }} />
            <div className="mark" style={{ top: `${mini.banner * 100}%`, background: chipColor }} />
          </div>

          <div
            className="ghost-cursor"
            aria-hidden
            style={{
              opacity: frame.cursor.opacity,
              transform: `translate(${frame.cursor.x * 100}cqw, ${frame.cursor.y * 100}cqh)`,
            }}
          >
            <MousePointer2 size={22} fill="var(--text)" color="var(--bg-2)" strokeWidth={1.5} />
            {frame.cursor.scrolling && <span className="cursor-tag">scrolling</span>}
          </div>
        </div>

        <div className="instrument">
          <div className="cell">
            <div className="k">
              <span className="legend-swatch" style={{ background: 'var(--warn)' }} aria-hidden />
              Flagsmith counted as exposed
            </div>
            <div className="v num">{fmtInt(frame.exposedCount)}</div>
            <div className="sub">$flag_exposure fired at page load</div>
          </div>
          <div className="cell">
            <div className="k">
              <span className="legend-swatch" style={{ background: 'var(--seen)' }} aria-hidden />
              Actually saw it
            </div>
            <div className="v">
              <span className="num">{fmtInt(frame.seenCount)}</span>
              <span className="num share" style={{ opacity: frame.seenCount > 0 ? 1 : 0 }}>
                {sharePct}%
              </span>
            </div>
            <div className="share-bar" aria-hidden>
              <span style={{ transform: `scaleX(${frame.seenShare})` }} />
            </div>
            <div className="sub">{seen ? 'banner held ≥50% in view for ≥500 ms' : 'waiting for the banner to be on screen'}</div>
          </div>
          <div className="lift-line">
            <div className="lift-text">
              <AnimatePresence mode="wait" initial={false}>
                {frame.lift === 'seen' ? (
                  <motion.span key="seen" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6, transition: { duration: 0.2 } }} transition={VIEW}>
                    <span className="muted">Among people who saw it:</span>{' '}
                    <span className="num" style={{ color: 'var(--seen)', fontWeight: 600 }}>
                      ≈ +{(HERO_SEEN_LIFT * 100).toFixed(1)}%
                    </span>{' '}
                    <span className="faint lift-formula">estimate · +3.1% ÷ (1 − 0.58)</span>
                  </motion.span>
                ) : (
                  <motion.span key="fs" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6, transition: { duration: 0.2 } }} transition={VIEW}>
                    <span className="muted">Flagsmith:</span> <span className="num" style={{ fontWeight: 600 }}>+3.1%</span>{' '}
                    <span className="faint">(inconclusive)</span>
                  </motion.span>
                )}
              </AnimatePresence>
            </div>
            <span className="chip chip-accent mono" title="Scripted numbers for this demo; real audits are on /audits">
              demo data
            </span>
          </div>
        </div>

        <div className="player" aria-label="Demo playback controls" role="group">
          {mode === 'manual' ? (
            <button type="button" className="player-btn wide" onClick={resumeDemo}>
              <Play size={14} aria-hidden /> Resume demo
            </button>
          ) : (
            <>
              <button
                type="button"
                className="player-btn"
                onClick={() => setPlaying((p) => !p)}
                aria-label={playing ? 'Pause demo' : 'Play demo'}
                aria-pressed={!playing}
              >
                {playing ? <Pause size={14} aria-hidden /> : <Play size={14} aria-hidden />}
              </button>
              <button
                type="button"
                className="player-btn"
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
            className="scrubber"
            role="slider"
            tabIndex={0}
            aria-label="Demo timeline"
            aria-valuemin={0}
            aria-valuemax={Math.round(HERO_DURATION)}
            aria-valuenow={Math.round(frame.t)}
            aria-valuetext={`${chapter.label}, ${frame.t.toFixed(1)} seconds`}
            onKeyDown={onScrubKey}
            onPointerDown={onScrubPointer}
          >
            <div className="scrub-track">
              <span className="scrub-fill" style={{ transform: `scaleX(${progress})` }} />
            </div>
            {CHAPTERS.map((c) => (
              <button
                key={c.id}
                type="button"
                className={`chapter-tick ${frame.chapter === c.id && mode === 'auto' ? 'on' : ''}`}
                style={{ left: `${(c.t / HERO_DURATION) * 100}%` }}
                onClick={() => seek(c.t + 0.01)}
                aria-label={`Seek to: ${c.label}`}
                title={c.label}
              >
                <i aria-hidden />
                <span className="tick-label">{c.label}</span>
              </button>
            ))}
          </div>
          <span className="player-time num" aria-hidden>
            {mode === 'manual' ? 'manual' : `${chapter.label} · ${fmtTime(frame.t)}`}
          </span>
        </div>
      </div>
      <p className="sr-only" aria-live="polite">
        {announce}
      </p>
      {reduce && !playing && mode === 'auto' && (
        <p className="faint" style={{ fontSize: 12.5, marginTop: 8 }}>
          Autoplay is off because your system prefers reduced motion. Press play to run the demo, or scroll the store yourself.
        </p>
      )}
    </div>
  );
}
