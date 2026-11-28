/**
 * @module console/story/chrome
 * What: The story's always-on layer: header (wordmark, section links that scroll to each embedded page, progress,
 *       Menu + console buttons, a thin progress bar), the menu overlay (pages + section jumps), the lagging cursor dot, the loader overlay and the WebGL host.
 * Why: The progress pill tells the reader where they are in the film; the menu lets judges skip straight to a chapter.
 * Data source: StoryApi (engine), GLState.
 */
import gsap from 'gsap';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { StoryApi } from './engine/StoryEngine';
import type { GLState } from './engine/types';
import { StageGL } from './gl/StageGL';
import { HOME_NAV } from './scenes/nav';

export function Mark({ size = 22, spin = 0 }: { size?: number; spin?: number }) {
  // The Exposcope lens: an amber ring; a wide amber beam in, a narrow green beam out.
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      aria-hidden
      style={{ transform: `rotate(${spin}deg)` }}
    >
      <path
        d="M2 11 L12 15"
        stroke="#ffb020"
        strokeWidth="3"
        strokeLinecap="round"
        opacity="0.85"
      />
      <path d="M20 17 L30 21" stroke="#3be38f" strokeWidth="1.6" strokeLinecap="round" />
      <circle cx="16" cy="16" r="8.2" fill="none" stroke="#ffb020" strokeWidth="3" />
      <circle cx="16" cy="16" r="4" fill="rgba(255,176,32,0.18)" />
    </svg>
  );
}

const PAGES = [
  { to: '/', label: 'Overview', desc: 'Why exposures need checking' },
  { to: '/audits', label: 'Audits', desc: 'Every crawl, every finding' },
  { to: '/live', label: 'Live', desc: 'Watch a crawl stream in' },
  { to: '/lab', label: 'Bug-lab', desc: '10 planted bugs, all caught' },
  { to: '/how', label: 'How it breaks', desc: 'Four SDK facts, buggy vs fixed' },
];

export function StoryChrome({ api }: { api: StoryApi }) {
  const [open, setOpen] = useState(false);
  const pct = Math.round(api.progress * 100);
  // the nav item whose section we are in (the last one at or before the active scene)
  const activeIdx = api.scenes.findIndex((sc) => sc.id === api.active);
  let navActive = HOME_NAV[0]!.id;
  for (const n of HOME_NAV) {
    const i = api.scenes.findIndex((sc) => sc.id === n.id);
    if (i >= 0 && i <= activeIdx) navActive = n.id;
  }
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  return (
    <>
      <header className="s-header">
        <Link to="/" className="s-brand" aria-label="Exposcope home">
          <Mark size={30} spin={api.progress * 180} />
          <span>Exposcope</span>
        </Link>
        <nav className="s-nav" aria-label="Sections">
          {HOME_NAV.map((n) => (
            <button
              key={n.id}
              type="button"
              aria-current={navActive === n.id ? 'true' : undefined}
              onClick={() => api.jumpTo(n.id)}
            >
              {n.label}
            </button>
          ))}
          <span className="s-nav-pct" aria-label={`Story progress ${pct} percent`}>
            {String(pct).padStart(2, '0')}%
          </span>
        </nav>
        <div className="s-right">
          <button
            type="button"
            className="s-menu-btn"
            onClick={() => setOpen((o) => !o)}
            aria-haspopup="dialog"
            aria-expanded={open}
          >
            {open ? (
              <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden>
                <path d="M1 1l12 12M13 1L1 13" stroke="currentColor" strokeWidth="1.5" />
              </svg>
            ) : (
              <svg width="14" height="10" viewBox="0 0 14 10" aria-hidden>
                <path d="M0 1h14M0 5h14M0 9h9" stroke="currentColor" strokeWidth="1.4" />
              </svg>
            )}
            {open ? 'Close' : 'Menu'}
          </button>
          <Link to="/audits" className="s-btn">
            Open the console
            <svg width="14" height="10" viewBox="0 0 14 10" aria-hidden>
              <path d="M0 5h12M8 1l4 4-4 4" stroke="currentColor" strokeWidth="1.6" fill="none" />
            </svg>
          </Link>
        </div>
        <span
          className="s-header-bar"
          aria-hidden
          style={{ transform: `scaleX(${api.progress})` }}
        />
      </header>
      <AnimatePresence>
        {open && (
          <motion.div
            className="s-menu"
            role="dialog"
            aria-modal="true"
            aria-label="Menu"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, transition: { duration: 0.18 } }}
            transition={{ duration: 0.3 }}
            onClick={(e) => e.target === e.currentTarget && setOpen(false)}
          >
            <div className="s-menu-grid">
              <nav className="s-menu-pages" aria-label="Pages">
                <p className="s-label">Pages</p>
                <ul>
                  {PAGES.map((p, i) => (
                    <motion.li
                      key={p.to}
                      initial={{ opacity: 0, y: 24 }}
                      animate={{
                        opacity: 1,
                        y: 0,
                        transition: {
                          delay: 0.05 + i * 0.05,
                          duration: 0.5,
                          ease: [0.16, 1, 0.3, 1],
                        },
                      }}
                    >
                      <Link to={p.to} onClick={() => setOpen(false)} autoFocus={i === 0}>
                        <span className="n">{String(i + 1).padStart(2, '0')}</span>
                        <span className="t">{p.label}</span>
                        <span className="d">{p.desc}</span>
                      </Link>
                    </motion.li>
                  ))}
                </ul>
              </nav>
              <motion.aside
                className="s-menu-side"
                initial={{ opacity: 0, x: 24 }}
                animate={{ opacity: 1, x: 0, transition: { delay: 0.2, duration: 0.5 } }}
              >
                <p className="s-label">Jump to a section</p>
                <ol className="s-menu-chapters">
                  {api.scenes.map((s, i) => (
                    <li key={s.id}>
                      <button
                        type="button"
                        aria-current={api.active === s.id}
                        onClick={() => {
                          setOpen(false);
                          api.jumpTo(s.id);
                        }}
                      >
                        <span>{String(i + 1).padStart(2, '0')}</span>
                        {s.title}
                      </button>
                    </li>
                  ))}
                </ol>
                <div className="s-menu-foot">
                  <a
                    href="https://github.com/devprashant19/exposcope"
                    target="_blank"
                    rel="noreferrer"
                  >
                    GitHub ↗
                  </a>
                  <span>Story {pct}%</span>
                </div>
              </motion.aside>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      <Cursor />
    </>
  );
}

function Cursor() {
  const ref = useRef<HTMLDivElement>(null);
  const reduce = useReducedMotion();
  useEffect(() => {
    if (reduce || !ref.current || window.matchMedia('(pointer: coarse)').matches) return;
    const el = ref.current;
    const xTo = gsap.quickTo(el, 'x', { duration: 0.35, ease: 'power3.out' });
    const yTo = gsap.quickTo(el, 'y', { duration: 0.35, ease: 'power3.out' });
    const move = (e: PointerEvent) => {
      xTo(e.clientX);
      yTo(e.clientY);
      const hot = (e.target as HTMLElement | null)?.closest?.('a, button, input, [role="button"]');
      el.classList.toggle('is-hot', Boolean(hot));
    };
    window.addEventListener('pointermove', move);
    return () => window.removeEventListener('pointermove', move);
  }, [reduce]);
  if (reduce) return null;
  return <div ref={ref} className="s-cursor" aria-hidden />;
}

/** Hosts the WebGL stage; calls onReady after the first frames are on screen. */
export function GLHost({ gl, onReady }: { gl: GLState; onReady: () => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!ref.current) return;
    let stage: StageGL | null = null;
    try {
      stage = new StageGL(ref.current, gl);
    } catch {
      stage = null; // no WebGL: the DOM story still works over the dark background
    }
    const id = requestAnimationFrame(() => requestAnimationFrame(onReady));
    return () => {
      cancelAnimationFrame(id);
      stage?.dispose();
    };
  }, [gl, onReady]);
  return (
    <>
      <canvas ref={ref} />
      <div className="story-vignette" />
    </>
  );
}

/** Loader: the counter follows real readiness (fonts + first GL frames); then the particle sphere becomes the lens. */
export function Loader({ ready, onDone }: { ready: boolean; onDone: () => void }) {
  const [n, setN] = useState(0);
  const [fonts, setFonts] = useState(false);
  const [gone, setGone] = useState(false);
  useEffect(() => {
    void document.fonts?.ready.then(() => setFonts(true));
  }, []);
  const target = (fonts ? 50 : 15) + (ready ? 50 : 0);
  useEffect(() => {
    const o = { v: n };
    const tw = gsap.to(o, {
      v: target,
      duration: 0.9,
      ease: 'power2.out',
      onUpdate: () => setN(Math.round(o.v)),
    });
    return () => {
      tw.kill();
    };
  }, [target]);
  useEffect(() => {
    if (n >= 100 && !gone) {
      const t = window.setTimeout(() => {
        setGone(true);
        onDone();
      }, 250);
      return () => window.clearTimeout(t);
    }
    return undefined;
  }, [n, gone, onDone]);
  return (
    <AnimatePresence>
      {!gone && (
        <motion.div
          className="s-loader"
          exit={{ opacity: 0, transition: { duration: 0.5 } }}
          role="status"
          aria-live="polite"
        >
          <div className="s-loader-label">
            <strong>Calibrating the scope</strong>
            <span className="s-loader-count">{String(n).padStart(2, '0')}/100</span>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
