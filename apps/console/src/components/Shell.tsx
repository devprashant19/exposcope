/**
 * @module console/components/Shell
 * What: App chrome in the Scope material: a sticky instrument header (the scope-screen mark, primary navigation
 *       with an amber marker that travels between items, and a LIVE readout that says idle or streaming), and a
 *       footer that reads like the instrument's label plate.
 * Why: Consistent navigation across Overview, Audits, Live, Bug-lab and How-it-works; skip link and
 *      visible focus for keyboard users.
 * Data source: `/api/live/status` (polled) for the live dot.
 */
import { motion } from 'motion/react';
import { useEffect, useState, type ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { TWEEN } from '../lib/motion';

const NAV: { to: string; label: string; end?: boolean; hideOnMobile?: boolean; short?: string }[] = [
  { to: '/', label: 'Overview', end: true, hideOnMobile: true },
  { to: '/audits', label: 'Audits' },
  { to: '/live', label: 'Live' },
  { to: '/lab', label: 'Bug-lab' },
  { to: '/how', label: 'How it breaks', short: 'How' },
];

export function Logo({ size = 22 }: { size?: number }) {
  // A tiny scope screen: the amber "claim" trace steps up at once, the green "seen" trace arrives late.
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden>
      <rect x="0.5" y="0.5" width="31" height="31" rx="3" fill="#040706" stroke="var(--line-3)" />
      <path d="M4 16 H28 M16 4 V28" stroke="rgba(150,210,185,0.18)" strokeWidth="1" />
      <path d="M4 25 H7 L8 8 H28" fill="none" stroke="var(--trace-claim)" strokeWidth="2" strokeLinejoin="round" />
      <path d="M4 25 H12 C16 25 17 17 22 15.5 C25 14.8 26 15 28 15" fill="none" stroke="var(--trace-seen)" strokeWidth="2" strokeLinecap="round" />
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
  const activeTo = NAV.find((n) =>
    n.end ? loc.pathname === n.to : loc.pathname === n.to || loc.pathname.startsWith(`${n.to}/`),
  )?.to;
  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <header className="topbar">
        <div className="container topbar-inner">
          <NavLink to="/" className="brand" aria-label="Exposcope home">
            <Logo />
            <span className="brand-name">Exposcope</span>
          </NavLink>
          <nav aria-label="Primary" className="nav">
            {NAV.map((n) => (
              <NavLink key={n.to} to={n.to} end={n.end} aria-current={activeTo === n.to ? 'page' : undefined} className={`nav-link ${n.hideOnMobile ? 'hide-m' : ''}`}>
                <span className="nav-label">
                  {n.short ? (
                    <>
                      <span className="full">{n.label}</span>
                      <span className="short">{n.short}</span>
                    </>
                  ) : (
                    n.label
                  )}
                </span>
                {activeTo === n.to && <motion.span className="nav-marker" layoutId="nav-marker" transition={TWEEN} />}
              </NavLink>
            ))}
          </nav>
          <NavLink to="/live" className={`live-readout ${live ? 'on' : ''}`} aria-label={live ? 'Live: a run is streaming' : 'Live: idle'}>
            <span className="live-dot" aria-hidden />
            <span className="live-k">Live</span>
            <span className="live-v">{live ? 'streaming' : 'idle'}</span>
          </NavLink>
        </div>
      </header>
      <main id="main" tabIndex={-1}>{children}</main>
      <footer className="footer">
        <div className="container footer-inner">
          <span className="footer-plate">
            <Logo size={16} />
            <strong>Exposure is a claim.</strong> Exposcope checks it.
          </span>
          <span className="footer-meta">
            data · <code className="inline">.exposcope/runs</code> · served by <code className="inline">exposcope ui</code>
          </span>
        </div>
      </footer>
      <style>{`
        .skip { position: absolute; left: 12px; top: -48px; z-index: var(--z-skip); padding: 8px 12px; border-radius: var(--radius-sm); background: var(--accent); color: var(--accent-ink); font-weight: 600; }
        .skip:focus { top: 10px; }
        #main:focus { outline: none; }
        .topbar { position: sticky; top: 0; z-index: var(--z-nav); background: rgba(9,12,13,0.86); backdrop-filter: blur(10px); border-bottom: 1px solid var(--line-2); }
        .topbar-inner { display: flex; align-items: stretch; gap: 22px; height: 54px; }
        .brand { display: inline-flex; align-items: center; gap: 10px; flex: none; }
        .brand-name { font: 600 17px/1 var(--font-display); letter-spacing: 0.01em; }
        .nav { display: flex; align-items: stretch; gap: 4px; margin-left: auto; overflow-x: auto; scrollbar-width: none; }
        .nav::-webkit-scrollbar { display: none; }
        .nav-link { position: relative; display: inline-flex; align-items: center; padding: 0 12px; font-size: 14px; font-weight: 500; color: var(--text-2); white-space: nowrap; }
        .nav-link:hover .nav-label { color: var(--text); }
        .nav-link[aria-current='page'] .nav-label { color: var(--text); }
        .nav-label { position: relative; z-index: 1; display: inline-flex; align-items: center; gap: 6px; transition: color var(--t-snap) var(--ease-out-expo); }
        .nav-marker { position: absolute; left: 10px; right: 10px; bottom: -1px; height: 2px; background: var(--accent); box-shadow: 0 0 8px rgba(255,176,32,0.55); }
        .live-readout { flex: none; align-self: center; display: inline-flex; align-items: center; gap: 7px; padding: 5px 9px; border: 1px solid var(--line-2); border-radius: var(--radius-sm); font: 500 11.5px/1 var(--font-mono); letter-spacing: 0.08em; text-transform: uppercase; color: var(--text-3); }
        .live-readout:hover { border-color: var(--line-3); color: var(--text-2); }
        .live-k { color: var(--text-2); }
        .live-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--text-3); opacity: 0.7; }
        .live-readout.on { color: var(--seen); border-color: rgba(59,227,143,0.35); }
        .live-readout.on .live-dot { background: var(--seen); opacity: 1; box-shadow: 0 0 8px rgba(59,227,143,0.8); animation: live-blink 1.6s steps(2, jump-none) infinite; }
        @keyframes live-blink { 50% { opacity: 0.35; } }
        .footer { border-top: 1px solid var(--line-2); margin-top: 96px; }
        .footer-inner { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; padding-top: 20px; padding-bottom: 26px; font-size: 13px; color: var(--text-2); }
        .footer-plate { display: inline-flex; align-items: center; gap: 8px; }
        .footer-plate strong { color: var(--text); font-weight: 600; }
        .footer-meta { font-family: var(--font-mono); font-size: 12px; color: var(--text-3); }
        @media (max-width: 720px) {
          .topbar-inner { gap: 8px; height: 50px; }
          .brand-name { display: none; }
          .nav-link { padding: 0 8px; font-size: 13px; }
          .nav-link.hide-m { display: none; }
          .nav-label .full { display: none; }
          .live-v { display: none; }
        }
        @media (min-width: 721px) {
          .nav-label .short { display: none; }
        }
        @media (prefers-reduced-motion: reduce) {
          .live-readout.on .live-dot { animation: none; }
        }
      `}</style>
    </>
  );
}
