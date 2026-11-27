/**
 * @module console/story/scenes/pages
 * What: Story sections that embed the REAL console pages (Audits, an audit's case file, Live, Bug-lab, How it breaks)
 *       in scroll order. Each section: text on the left (what the page is for, one line of proof, "Open …" button), and a
 *       glass browser frame on the right that renders the actual page component at desktop width, scaled to fit. As you
 *       scroll, the frame rises and settles from a 3D tilt, the page inside glides through its content, then the frame
 *       tilts away. Pages mount only once the intro has played, and the embedded copy is view-only (the button opens
 *       the real page).
 * Why: The user asked for the home page to walk through the actual pages, line by line, instead of abstract chapters.
 * Data source: the pages' own API calls (/api/runs, /api/runs/:id, /api/lab, /api/live/status).
 */
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { lazy, Suspense, useEffect, useRef, useState, type ComponentType } from 'react';
import {
  Link,
  MemoryRouter,
  Route,
  Routes,
  UNSAFE_LocationContext,
  UNSAFE_RouteContext,
} from 'react-router-dom';

const ROOT_ROUTE = { outlet: null, matches: [], isDataRoute: false };
import { fadeOut, glTo, revealIn } from '../engine/helpers';
import type { StoryScene } from '../engine/types';
import { useIntro } from '../intro';
import './pages.css';

const AuditsPage = lazy(() =>
  import('../../pages/Audits').then((m) => ({ default: m.AuditsPage })),
);
const AuditDetailPage = lazy(() =>
  import('../../pages/AuditDetail').then((m) => ({ default: m.AuditDetailPage })),
);
const LivePage = lazy(() => import('../../pages/Live').then((m) => ({ default: m.LivePage })));
const LabPage = lazy(() => import('../../pages/Lab').then((m) => ({ default: m.LabPage })));
const HowPage = lazy(() => import('../../pages/How').then((m) => ({ default: m.HowPage })));

/** Desktop width the embedded page is laid out at, before scaling into the frame. */
const PAGE_W = 1440;

function Embed({ route, pattern, Comp }: { route: string; pattern: string; Comp: ComponentType }) {
  const intro = useIntro();
  const frame = useRef<HTMLDivElement>(null);
  const scaler = useRef<HTMLDivElement>(null);
  const [mounted, setMounted] = useState(intro === 'static');
  // Mount the page the first time its section is shown (the engine toggles the layer's visibility), then keep it
  // mounted so its height stays stable for the scroll maths. While the section is hidden, slide the page out of the
  // frame's clip box so the pages' own IntersectionObservers pause their animation clocks.
  useEffect(() => {
    if (intro === 'static') return undefined;
    const layer = frame.current?.closest<HTMLElement>('.story-layer');
    const s = scaler.current;
    if (!layer || !s) return undefined;
    const sync = () => {
      const shown = getComputedStyle(layer).visibility !== 'hidden';
      if (shown && intro === 'play') setMounted(true);
      s.style.translate = shown ? '' : '-400vw 0';
    };
    sync();
    const mo = new MutationObserver(sync);
    mo.observe(layer, { attributes: true, attributeFilter: ['style', 'class'] });
    return () => mo.disconnect();
  }, [intro]);
  useEffect(() => {
    // view-only copy: no focus, no clicks (React 18 has no `inert` prop, so set the attribute directly)
    frame.current?.setAttribute('inert', '');
  }, []);
  useEffect(() => {
    const f = frame.current;
    const s = scaler.current;
    if (!f || !s) return;
    let raf = 0;
    const fit = () => {
      // phones lay the page out at tablet width (its own responsive layout), desktops at full width
      const pw = f.clientWidth < 640 ? 760 : PAGE_W;
      s.style.width = `${pw}px`;
      s.style.setProperty('--k', String(f.clientWidth / pw));
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => ScrollTrigger.refresh());
    };
    const ro = new ResizeObserver(fit);
    ro.observe(f);
    ro.observe(s);
    fit();
    return () => {
      ro.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [mounted]);
  return (
    <div className="pg-window">
      <div className="pg-bar" aria-hidden>
        <i />
        <i />
        <i />
        <span>exposcope.local{route}</span>
      </div>
      <div ref={frame} className="pg-frame">
        <div className="pg-move">
          <div ref={scaler} className="pg-scale">
            {mounted ? (
              // its own memory router, so the embedded page can never change the real URL
              <UNSAFE_LocationContext.Provider value={null as never}>
                <MemoryRouter initialEntries={[route]}>
                  <UNSAFE_RouteContext.Provider value={ROOT_ROUTE}>
                    <Suspense fallback={<div className="pg-loading">Loading {route}…</div>}>
                      <Routes>
                        <Route path={pattern} element={<Comp />} />
                      </Routes>
                    </Suspense>
                  </UNSAFE_RouteContext.Provider>
                </MemoryRouter>
              </UNSAFE_LocationContext.Provider>
            ) : (
              <div className="pg-loading">Loading {route}…</div>
            )}
          </div>
        </div>
        <div className="pg-shade" />
      </div>
    </div>
  );
}

function pageScene(opts: {
  id: string;
  title: string;
  n: string;
  kicker: string;
  heading: string;
  body: string;
  points: string[];
  cta: string;
  route: string;
  pattern: string;
  Comp: ComponentType;
  length?: number;
}): StoryScene {
  function Layer() {
    return (
      <div className="pg">
        <div className="pg-copy">
          <p className="s-label pg-rv">
            <span className="pg-n">{opts.n}</span>
            {opts.kicker}
          </p>
          <h2 className="s-display s-m pg-rv">{opts.heading}</h2>
          <p className="s-body pg-rv">{opts.body}</p>
          <ul className="pg-points">
            {opts.points.map((p) => (
              <li key={p} className="pg-rv">
                {p}
              </li>
            ))}
          </ul>
          <Link to={opts.route} className="s-btn pg-rv">
            {opts.cta}
            <svg width="14" height="10" viewBox="0 0 14 10" aria-hidden>
              <path d="M0 5h12M8 1l4 4-4 4" stroke="currentColor" strokeWidth="1.6" fill="none" />
            </svg>
          </Link>
        </div>
        <Embed route={opts.route} pattern={opts.pattern} Comp={opts.Comp} />
      </div>
    );
  }
  return {
    id: opts.id,
    title: opts.title,
    length: opts.length ?? 2.2,
    rests: [0.3, 0.75],
    Layer,
    build: ({ tl, at, len, q, gl }) => {
      // the galaxy stays, quieter, behind the page frames
      glTo(tl, gl, { particles: 0.38 }, at, 0.4, 'power1.inOut');
      const win = q('.pg-window')[0]!;
      const move = q('.pg-move')[0]!;
      const frame = q('.pg-frame')[0]!;
      const scaler = q('.pg-scale')[0]!;
      revealIn(tl, q('.pg-rv'), at + 0.05, { stagger: 0.05, dur: 0.3 });
      tl.fromTo(
        win,
        {
          autoAlpha: 0,
          yPercent: 18,
          rotationX: 14,
          rotationY: -10,
          scale: 0.9,
          transformPerspective: 1400,
        },
        {
          autoAlpha: 1,
          yPercent: 0,
          rotationX: 0,
          rotationY: 0,
          scale: 1,
          duration: 0.45,
          ease: 'expo.out',
        },
        at + 0.08,
      );
      // the page glides through its own content while the section is on screen; its height is only known once the
      // page has loaded, so re-measure this one tween whenever ScrollTrigger refreshes
      const glide = gsap.fromTo(
        move,
        { y: 0 },
        {
          y: () => {
            const k =
              Number(getComputedStyle(scaler).getPropertyValue('--k')) ||
              frame.clientWidth / PAGE_W;
            return -Math.max(0, scaler.offsetHeight * k - frame.clientHeight);
          },
          duration: len - 0.85,
          ease: 'none',
          immediateRender: false,
        },
      );
      tl.add(glide, at + 0.4);
      const remeasure = () => {
        if (!glide.parent) {
          ScrollTrigger.removeEventListener('refresh', remeasure);
          return;
        }
        glide.invalidate();
      };
      ScrollTrigger.addEventListener('refresh', remeasure);
      fadeOut(tl, q('.pg-rv'), at + len - 0.32, { dur: 0.26 });
      tl.to(
        win,
        {
          autoAlpha: 0,
          yPercent: -10,
          rotationX: -10,
          scale: 0.94,
          duration: 0.3,
          ease: 'power2.in',
        },
        at + len - 0.32,
      );
    },
  };
}

export const auditsPageScene = pageScene({
  id: 'p-audits',
  title: 'Audits',
  n: '01',
  kicker: 'Audits',
  heading: 'Every crawl, every claim checked',
  body: 'Each audit is one crawl of your app as real Flagsmith identities, scored 0–100 for exposure integrity.',
  points: [
    'Score history per experiment',
    'Findings that cost points, by code',
    'Filter by kind and pass/fail',
  ],
  cta: 'Open Audits',
  route: '/audits',
  pattern: '/audits',
  Comp: AuditsPage,
});

export const auditPageScene = pageScene({
  id: 'p-audit',
  title: 'An audit, up close',
  n: '02',
  kicker: 'Case file',
  heading: 'One audit, every piece of evidence',
  body: 'The verdict, the sessions, the screenshots and the fix, for the planted bug B1: a banner exposed at page load, 1,400 px below the fold.',
  points: [
    'Verdict against the 80-point line',
    'Screenshot evidence, frame by frame',
    'What Flagsmith counted vs what was seen',
  ],
  cta: 'Open the B1 audit',
  route: '/audits/buglab-b1',
  pattern: '/audits/:runId',
  Comp: AuditDetailPage,
  length: 2.6,
});

export const livePageScene = pageScene({
  id: 'p-live',
  title: 'Live',
  n: '03',
  kicker: 'Live',
  heading: 'Watch a crawl stream in',
  body: 'Run an audit with --watch and every browser session lands here as it finishes: exposed, seen, or the gap between them.',
  points: ['One channel per session', 'Claim vs screen, counted live', 'Replay any past run'],
  cta: 'Open Live',
  route: '/live',
  pattern: '/live',
  Comp: LivePage,
});

export const labPageScene = pageScene({
  id: 'p-lab',
  title: 'Bug-lab',
  n: '04',
  kicker: 'Bug-lab',
  heading: 'Ten planted bugs, all caught',
  body: 'A demo store with ten deliberate exposure bugs, crawled against a real self-hosted Flagsmith. Every bug produced exactly its own finding.',
  points: [
    '10 of 10 recall, 100% precision',
    'Zero findings on the clean build',
    'Re-run it yourself: pnpm bug-lab',
  ],
  cta: 'Open Bug-lab',
  route: '/lab',
  pattern: '/lab',
  Comp: LabPage,
});

export const howPageScene = pageScene({
  id: 'p-how',
  title: 'How it breaks',
  n: '05',
  kicker: 'How it breaks',
  heading: 'Four SDK facts that bias results',
  body: 'None of them throws an error. Each one changes who Flagsmith counts as exposed: see the buggy and fixed timelines side by side.',
  points: [
    'Exposure at load vs on view',
    'getValue() records nothing',
    'Cached flags and lost exits',
  ],
  cta: 'Open How it breaks',
  route: '/how',
  pattern: '/how',
  Comp: HowPage,
});
