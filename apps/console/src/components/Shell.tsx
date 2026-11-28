/**
 * @module console/components/Shell
 * What: App chrome for every page except the story (`/`), in the story's warm-dark material: a sticky glass header
 *       with the Exposcope wordmark on the left, the primary navigation as a pill whose highlight glides between items,
 *       a "Story" link back to the landing page, and an amber Live pill that says idle or streaming; plus a quiet
 *       footer. Sizes match the story header (20px wordmark, 15px labels, 52px controls) so moving between the story
 *       and the console feels like one product.
 * Why: Consistent navigation across Audits, Live, Bug-lab and How it breaks; skip link and visible focus for
 *      keyboard users; the Live pill is the one amber call to action, like the story's "Open the console".
 * Data source: `/api/live/status` (polled) for the Live pill.
 */
import { motion } from 'motion/react';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { TWEEN } from '../lib/motion';

const NAV: { to: string; label: string; short?: string }[] = [
  { to: '/audits', label: 'Audits' },
  { to: '/live', label: 'Live' },
  { to: '/lab', label: 'Bug-lab' },
  { to: '/how', label: 'How it breaks', short: 'How' },
];

/** The Exposcope lens (same mark as the story): an amber ring, a wide amber beam in, a narrow green beam out. */
export function Logo({ size = 26 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden>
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

function useLiveActive(): boolean {
  const [active, setActive] = useState(false);
  useEffect(() => {
    let alive = true;
    const poll = () =>
      fetch('/api/live/status')
        .then((r) => (r.ok ? r.json() : { active: false }))
        .then((d: { active?: boolean }) => alive && setActive(Boolean(d.active)))
        .catch(() => alive && setActive(false));
    void poll();
    const id = window.setInterval(poll, 5000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, []);
  return active;
}

export function Shell({ children }: { children: ReactNode }) {
  const loc = useLocation();
  const live = useLiveActive();
  // Exact match, or a real sub-path ("/audits/b1"), never a prefix of another word ("/audits-old"). Unknown paths
  // (the 404) highlight nothing.
  const activeTo = NAV.find(
    (n) => loc.pathname === n.to || loc.pathname.startsWith(`${n.to}/`),
  )?.to;
  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <header className="ah">
        <div className="ah-inner">
          <Link to="/" className="ah-brand" aria-label="Exposcope: overview">
            <Logo />
            <span className="ah-word">Exposcope</span>
          </Link>
          <nav aria-label="Primary" className="ah-nav">
            {NAV.map((n) => (
              <NavLink
                key={n.to}
                to={n.to}
                aria-current={activeTo === n.to ? 'page' : undefined}
                className="ah-link"
              >
                {activeTo === n.to && (
                  <motion.span className="ah-marker" layoutId="nav-marker" transition={TWEEN} />
                )}
                <span className="ah-label">
                  {n.short ? (
                    <>
                      <span className="full">{n.label}</span>
                      <span className="short">{n.short}</span>
                    </>
                  ) : (
                    n.label
                  )}
                </span>
              </NavLink>
            ))}
          </nav>
          <div className="ah-right">
            <Link to="/" className="ah-story" aria-label="Back to the overview">
              <svg width="14" height="10" viewBox="0 0 14 10" aria-hidden>
                <path d="M14 5H2M6 1L2 5l4 4" stroke="currentColor" strokeWidth="1.6" fill="none" />
              </svg>
              <span>Overview</span>
            </Link>
            <NavLink
              to="/live"
              className={`ah-live ${live ? 'on' : ''}`}
              aria-label={live ? 'Live: a run is streaming' : 'Live: idle'}
            >
              <span className="ah-live-dot" aria-hidden />
              <span>Live</span>
              <span className="ah-live-v">{live ? 'streaming' : 'idle'}</span>
            </NavLink>
          </div>
        </div>
      </header>
      <main id="main" tabIndex={-1}>
        {children}
      </main>
      <footer className="af">
        <div className="container af-inner">
          <span className="af-plate">
            <Logo size={20} />
            <span>
              <strong>Exposure is a claim.</strong> Exposcope checks it.
            </span>
          </span>
          <span className="af-meta">
            Reads <code className="inline">.exposcope/runs</code> through{' '}
            <code className="inline">exposcope ui</code>
          </span>
          <Link to="/" className="af-story">
            Back to the overview
          </Link>
        </div>
      </footer>
      <style>{`
        .skip { position: absolute; left: 12px; top: -64px; z-index: var(--z-skip); padding: 10px 16px; border-radius: 999px; background: var(--accent-grad); color: var(--accent-ink); font-weight: 600; }
        .skip:focus { top: 12px; }
        #main:focus { outline: none; }
        .ah { position: sticky; top: 0; z-index: var(--z-nav); background: rgba(7, 5, 5, 0.74); backdrop-filter: blur(16px) saturate(130%); -webkit-backdrop-filter: blur(16px) saturate(130%); border-bottom: 1px solid var(--line); }
        .ah-inner { display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; gap: 16px; min-height: 80px; padding: 12px clamp(16px, 3.2vw, 56px); }
        .ah-brand { justify-self: start; display: inline-flex; align-items: center; gap: 12px; font: 600 20px/1 var(--font-ui); letter-spacing: 0.01em; color: var(--text); }
        .ah-nav { display: inline-flex; align-items: center; gap: 4px; padding: 5px; border-radius: 999px; background: rgba(20, 12, 8, 0.6); border: 1px solid var(--glass-line); max-width: 100%; overflow-x: auto; scrollbar-width: none; }
        .ah-nav::-webkit-scrollbar { display: none; }
        .ah-link { position: relative; flex: none; display: inline-flex; align-items: center; height: 42px; padding: 0 20px; border-radius: 999px; font: 500 15px/1 var(--font-ui); letter-spacing: 0.01em; color: var(--text-2); white-space: nowrap; }
        .ah-link:hover { color: var(--text); }
        .ah-link[aria-current='page'] { color: var(--text); }
        .ah-label { position: relative; z-index: 1; }
        .ah-marker { position: absolute; inset: 0; border-radius: 999px; background: rgba(255, 236, 214, 0.1); border: 1px solid var(--line-3); }
        .ah-right { justify-self: end; display: inline-flex; align-items: center; gap: 10px; }
        .ah-story { display: inline-flex; align-items: center; justify-content: center; gap: 10px; height: 52px; padding: 0 22px; border-radius: 999px; border: 1px solid var(--glass-line); background: rgba(20, 12, 8, 0.55); font: 500 15px/1 var(--font-ui); color: var(--text); }
        .ah-story:hover { border-color: rgba(255, 176, 32, 0.6); color: var(--accent); }
        .ah-live { display: inline-flex; align-items: center; gap: 10px; height: 52px; padding: 0 24px; border-radius: 999px; font: 600 15px/1 var(--font-ui); color: var(--accent-ink); background: var(--accent-grad); box-shadow: 0 8px 30px rgba(255, 122, 26, 0.32), inset 0 1px 0 rgba(255, 255, 255, 0.35); transition: transform 150ms var(--ease-out-expo), box-shadow 150ms var(--ease-out-expo); white-space: nowrap; }
        .ah-live:hover { transform: translateY(-1px); box-shadow: 0 12px 36px rgba(255, 122, 26, 0.48), inset 0 1px 0 rgba(255, 255, 255, 0.4); }
        .ah-live-v { font-weight: 400; opacity: 0.72; }
        .ah-live-dot { width: 8px; height: 8px; border-radius: 50%; background: rgba(26, 10, 0, 0.45); flex: none; }
        .ah-live.on .ah-live-dot { background: #0d5c34; box-shadow: 0 0 0 3px rgba(13, 92, 52, 0.25); animation: ah-blink 1.6s ease-in-out infinite; }
        @keyframes ah-blink { 50% { opacity: 0.35; } }
        .af { border-top: 1px solid var(--line); }
        .af-inner { display: flex; justify-content: space-between; align-items: center; gap: 16px 32px; flex-wrap: wrap; padding-top: 40px; padding-bottom: 48px; font-size: 15px; color: var(--text-2); }
        .af-plate { display: inline-flex; align-items: center; gap: 12px; }
        .af-plate strong { color: var(--text); font-weight: 600; }
        .af-meta { font-size: 14px; color: var(--text-3); }
        .af-story { color: var(--accent); font-weight: 500; }
        .af-story:hover { text-decoration: underline; text-underline-offset: 4px; }
        @media (max-width: 1160px) {
          .ah-story span { display: none; }
          .ah-story { width: 52px; padding: 0; }
        }
        @media (max-width: 900px) {
          .ah-inner { grid-template-columns: auto 1fr; grid-template-areas: 'brand right' 'nav nav'; row-gap: 12px; min-height: 0; padding: 12px 16px; }
          .ah-brand { grid-area: brand; font-size: 18px; }
          .ah-right { grid-area: right; }
          .ah-nav { grid-area: nav; justify-self: stretch; }
          .ah-link { flex: 1 1 auto; justify-content: center; height: 40px; padding: 0 14px; }
          .ah-story, .ah-live { height: 44px; }
          .ah-story { width: 44px; }
          .ah-live { padding: 0 18px; }
        }
        @media (max-width: 480px) {
          .ah-link { padding: 0 10px; }
          .ah-label .full { display: none; }
          .ah-live-v { display: none; }
        }
        @media (min-width: 481px) {
          .ah-label .short { display: none; }
        }
        @media (prefers-reduced-motion: reduce) {
          .ah-live.on .ah-live-dot { animation: none; }
        }
      `}</style>
    </>
  );
}
