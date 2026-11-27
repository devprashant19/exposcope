/**
 * @module console/pages/NotFound
 * What: Fallback route for unknown console URLs, drawn in the Scope material: "No signal". A small scope screen
 *       draws two flat traces with faint noise in one beam pass, then holds (nothing was ever measured here), the path that was not found in mono,
 *       and links back to the pages that do have a signal.
 * Why: The SPA fallback in `exposcope ui` serves index.html for any path, so the client must handle 404s; it should
 *      still look like the instrument, not a generic error page.
 * Data source: the current location only.
 */
import { useMemo, useRef } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { SCOPE, ScopeScreen, useClock } from '../components/fx/Scope';
import { easeOutExpo } from '../lib/motion';
import '../styles/pages/notfound.css';

/** Deterministic hash noise in [-1, 1] for sample `i` of frame `f`. */
function noise(i: number, f: number): number {
  let h = (i * 374761393 + f * 668265263) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) / 4294967295) * 2 - 1;
}

const LINKS = [
  { to: '/', label: 'Overview', ch: 'CH0' },
  { to: '/audits', label: 'Audits', ch: 'CH1' },
  { to: '/live', label: 'Live', ch: 'CH2' },
  { to: '/lab', label: 'Bug-lab', ch: 'CH3' },
  { to: '/how', label: 'How it breaks', ch: 'CH4' },
];

export function NotFoundPage() {
  const { pathname } = useLocation();
  const ref = useRef<HTMLDivElement>(null);
  // one beam pass draws the flat traces (scene length), then the screen holds still: no flicker loop
  const clock = useClock(0.72, { loop: false, ref });
  const channels = useMemo(
    () => [
      {
        id: 'ch1',
        color: SCOPE.claim,
        width: 1.4,
        y: (x: number) => 2.9 + noise(Math.round(x * 40), 1) * 0.018,
      },
      {
        id: 'ch2',
        color: SCOPE.seen,
        width: 1.4,
        y: (x: number) => 1.1 + noise(Math.round(x * 40) + 999, 1) * 0.018,
      },
    ],
    [],
  );

  return (
    <div className="container page nf">
      <div className="nf-grid">
        <div ref={ref} className="screen nf-screen">
          <ScopeScreen
            channels={channels}
            xMax={10}
            yMax={4}
            progress={easeOutExpo(clock.t / 0.72)}
            divisions={[10, 4]}
            pad={[0, 0, 0, 0]}
            ariaLabel="Scope with two flat traces: no signal"
          />
          <div className="nf-read readout" aria-hidden>
            <span>
              <span className="ch ch-claim">CH1</span> claim <b>—</b>
            </span>
            <span>
              <span className="ch ch-seen">CH2</span> seen <b>—</b>
            </span>
            <span>
              trig <b>none</b>
            </span>
          </div>
          <div className="nf-center" aria-hidden>
            <span className="nf-nosig">No signal</span>
          </div>
          <div className="nf-foot readout" aria-hidden>
            <span>1 s/div</span>
            <span>HTTP 404</span>
          </div>
        </div>
        <div className="nf-body">
          <span className="eyebrow">404 · no signal</span>
          <h1>Nothing was ever measured here.</h1>
          <p className="nf-path">
            <span className="nf-path-k">path</span>
            <code>{pathname}</code>
          </p>
          <p className="nf-copy">No page of the console listens on this path. These channels do:</p>
          <ul className="nf-links">
            {LINKS.map((l) => (
              <li key={l.to}>
                <Link to={l.to}>
                  <span className="nf-ch">{l.ch}</span>
                  {l.label}
                  <span className="nf-arrow" aria-hidden>
                    →
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
