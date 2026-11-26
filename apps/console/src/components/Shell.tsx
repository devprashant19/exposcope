/**
 * @module console/components/Shell
 * What: App chrome: sticky translucent top bar with the Exposcope mark, primary navigation (with a
 *       shared-layout active indicator), a live-status dot, and the footer.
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
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden>
      <rect width="32" height="32" rx="8" fill="var(--panel-2)" stroke="var(--line-2)" />
      <circle cx="16" cy="16" r="8.5" fill="none" stroke="var(--accent)" strokeWidth="2.4" />
      <path d="M16 7.5 v3 M16 21.5 v3 M7.5 16 h3 M21.5 16 h3" stroke="var(--accent)" strokeWidth="1.6" strokeLinecap="round" opacity="0.7" />
      <circle cx="16" cy="16" r="3.2" fill="var(--seen)" />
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
  const activeTo =
    NAV.slice()
      .reverse()
      .find((n) => (n.end ? loc.pathname === n.to : loc.pathname.startsWith(n.to)))?.to ?? '/';
  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <header className="topbar">
        <div className="container topbar-inner">
          <NavLink to="/" className="brand" aria-label="Exposcope home">
            <Logo />
            <span>Exposcope</span>
            <span className="brand-sub">Console</span>
          </NavLink>
          <nav aria-label="Primary" className="nav">
            {NAV.map((n) => (
              <NavLink key={n.to} to={n.to} end={n.end} aria-current={activeTo === n.to ? 'page' : undefined} className={`nav-link ${n.hideOnMobile ? 'hide-m' : ''}`}>
                {activeTo === n.to && <motion.span className="nav-pill" layoutId="nav-pill" transition={TWEEN} />}
                <span className="nav-label">
                  {n.short ? (
                    <>
                      <span className="full">{n.label}</span>
                      <span className="short">{n.short}</span>
                    </>
                  ) : (
                    n.label
                  )}
                  {n.to === '/live' && (
                    <span className={`live-dot ${live ? 'on' : ''}`} aria-label={live ? 'a run is streaming' : 'no run streaming'} />
                  )}
                </span>
              </NavLink>
            ))}
          </nav>
        </div>
      </header>
      <main id="main" tabIndex={-1}>{children}</main>
      <footer className="footer">
        <div className="container footer-inner">
          <span>
            <strong>Exposure is a claim.</strong> Exposcope checks it.
          </span>
          <span className="faint">
            Real data from <code className="inline">.exposcope/runs</code> · served by <code className="inline">exposcope ui</code>
          </span>
        </div>
      </footer>
      <style>{`
        .skip { position: absolute; left: 12px; top: -48px; z-index: var(--z-skip); padding: 8px 12px; border-radius: 8px; background: var(--accent); color: var(--accent-ink); font-weight: 600; }
        .skip:focus { top: 10px; }
        #main:focus { outline: none; }
        .topbar { position: sticky; top: 0; z-index: var(--z-nav); backdrop-filter: saturate(140%) blur(14px); background: rgba(7,8,10,0.72); border-bottom: 1px solid var(--line); }
        .topbar-inner { display: flex; align-items: center; gap: 20px; height: 56px; }
        .brand { display: inline-flex; align-items: center; gap: 9px; font-weight: 650; font-size: 15px; letter-spacing: -0.01em; flex: none; }
        .brand-sub { font-family: var(--font-mono); font-size: 12px; font-weight: 500; color: var(--text-3); padding: 2px 6px; border: 1px solid var(--line-2); border-radius: 6px; }
        .nav { display: flex; gap: 2px; margin-left: auto; overflow-x: auto; scrollbar-width: none; }
        .nav::-webkit-scrollbar { display: none; }
        .nav-link { position: relative; padding: 7px 12px; border-radius: 8px; font-size: 13.5px; font-weight: 500; color: var(--text-2); white-space: nowrap; }
        .nav-link:hover .nav-label { color: var(--text); }
        .nav-link.active .nav-label { color: var(--text); }
        .nav-label { position: relative; z-index: 1; display: inline-flex; align-items: center; gap: 6px; transition: color var(--t-hover) var(--ease-out-expo); }
        .nav-pill { position: absolute; inset: 0; border-radius: 8px; background: var(--panel-3); border: 1px solid var(--line-2); }
        .live-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--text-3); opacity: 0.6; }
        .live-dot.on { background: var(--seen); opacity: 1; box-shadow: 0 0 0 3px rgba(61,220,151,0.18); }
        .footer { border-top: 1px solid var(--line); margin-top: 96px; }
        .footer-inner { display: flex; justify-content: space-between; gap: 12px; flex-wrap: wrap; padding-top: 22px; padding-bottom: 28px; font-size: 13px; color: var(--text-2); }
        @media (max-width: 720px) {
          .topbar-inner { gap: 10px; height: 52px; }
          .brand-sub { display: none; }
          .brand span:not(.brand-sub) { display: none; }
          .nav-link { padding: 6px 9px; font-size: 13px; }
          .nav-link.hide-m { display: none; }
          .nav-label .full { display: none; }
        }
        @media (min-width: 721px) {
          .nav-label .short { display: none; }
        }
      `}</style>
    </>
  );
}
