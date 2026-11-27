/**
 * @module console/pages/NotFound
 * What: Fallback route for unknown console URLs, in the story's warm-dark glass: "Nothing was measured here". A glass
 *       card draws two flat lines (amber = claim, green = seen) with faint noise in one pass, then holds (nothing was
 *       ever measured here; that pass is the page's one motion), the path that was not found in mono, and links
 *       back to the pages that do exist, including the story.
 * Why: The SPA fallback in `exposcope ui` serves index.html for any path, so the client must handle 404s; it should
 *      still look like the product, not a generic error page.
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
  { to: '/', label: 'The story', sub: 'What Exposcope checks, in two minutes' },
  { to: '/audits', label: 'Audits', sub: 'Every run on disk' },
  { to: '/live', label: 'Live', sub: 'Watch claims get checked' },
  { to: '/lab', label: 'Bug-lab', sub: 'Ten planted bugs, one clean build' },
  { to: '/how', label: 'How it breaks', sub: 'Four SDK facts that bias results' },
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
        <div className="nf-body">
          <span className="eyebrow">404</span>
          <h1 className="app-title">Nothing was measured here.</h1>
          <p className="app-lede nf-path">
            No page listens on <code className="inline">{pathname}</code>. These do:
          </p>
        </div>
        <div ref={ref} className="glass nf-screen">
          <ScopeScreen
            channels={channels}
            xMax={10}
            yMax={4}
            progress={easeOutExpo(clock.t / 0.72)}
            divisions={[10, 4]}
            graticule={false}
            pad={[0, 0, 0, 0]}
            ariaLabel="Two flat lines: no claim and no view were ever measured on this path"
          />
          <div className="nf-read" aria-hidden>
            <span>
              <span className="ch ch-claim">Claim</span> <b>—</b>
            </span>
            <span>
              <span className="ch ch-seen">Seen</span> <b>—</b>
            </span>
          </div>
          <div className="nf-foot" aria-hidden>
            <span className="mono">HTTP 404</span>
          </div>
        </div>
      </div>
      <ul className="nf-links">
        {LINKS.map((l) => (
          <li key={l.to}>
            <Link to={l.to} className="glass">
              <span className="nf-label">{l.label}</span>
              <span className="nf-sub">{l.sub}</span>
              <span className="nf-arrow" aria-hidden>
                →
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
