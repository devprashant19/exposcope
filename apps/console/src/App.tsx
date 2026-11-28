/**
 * @module console/App
 * What: Route table for the console (`/`, `/audits`, `/audits/:runId`, `/live`, `/lab`, `/how`, and
 *       `/demo/hero`, a full-size player of the hero demo for recording) wrapped in the app Shell, a
 *       shared LayoutGroup (list -> detail score rings), and MotionConfig that honours reduced motion.
 *       Every route, `/` included, is code-split with React.lazy (lazyPage reloads once if a chunk fails to load),
 *       so the app pages never download the WebGL story and the story only loads on `/`.
 * Why: Route changes are a "scene": the outgoing page fades out in 160 ms, a thin amber progress line crosses the
 *      top (SceneSweep) and the incoming page fades in. The audit page (Dossier material) instead
 *      slides up like a sheet put on the desk. On navigation the scroll resets (except Back/Forward, which restore
 *      it) and focus moves to <main> for screen-reader users. Reduced motion: plain cuts.
 * Data source: pages fetch from the `exposcope ui` JSON API.
 */
import { AnimatePresence, LayoutGroup, MotionConfig, motion, type Variants } from 'motion/react';
import {
  Component,
  Suspense,
  lazy,
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from 'react';
import { Route, Routes, useLocation, useNavigationType } from 'react-router-dom';
import { Shell } from './components/Shell';
import { LoadingBlock } from './components/States';
import { SceneSweep } from './components/fx/Transitions';
import { EASE_OUT_EXPO } from './lib/motion';
import { loadAuditDetail, loadedAuditDetail } from './lib/routes';

/**
 * A lazy route whose chunk failed to load (a new deploy, or the dev server re-bundling) would leave the page blank.
 * Reload once to pick up the fresh chunk; if it fails again, the PageBoundary below shows a message instead.
 */
function lazyPage(load: () => Promise<ComponentType>) {
  return lazy(() =>
    load()
      .then((C) => {
        sessionStorage.removeItem('xs-chunk-reload');
        return { default: C };
      })
      .catch((err: unknown) => {
        if (!sessionStorage.getItem('xs-chunk-reload')) {
          sessionStorage.setItem('xs-chunk-reload', '1');
          window.location.reload();
          return new Promise<never>(() => {});
        }
        throw err;
      }),
  );
}

class PageBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="container page" role="alert">
        <h1 className="app-title">This page did not load</h1>
        <p className="app-lede">
          Something went wrong while loading it. Reloading usually fixes it.
        </p>
        <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>
          Reload
        </button>
      </div>
    );
  }
}

const HomePage = lazyPage(() => import('./pages/Home').then((m) => m.HomePage));
const AuditsPage = lazyPage(() => import('./pages/Audits').then((m) => m.AuditsPage));
const AuditDetailLazy = lazyPage(() => loadAuditDetail().then((m) => m.AuditDetailPage));
/** Renders synchronously when the chunk was preloaded (card hover), so the trace handoff has a target at once. */
function AuditDetailPage() {
  const m = loadedAuditDetail();
  return m ? <m.AuditDetailPage /> : <AuditDetailLazy />;
}
const LivePage = lazyPage(() => import('./pages/Live').then((m) => m.LivePage));
const LabPage = lazyPage(() => import('./pages/Lab').then((m) => m.LabPage));
const HowPage = lazyPage(() => import('./pages/How').then((m) => m.HowPage));
const HeroPlayerPage = lazyPage(() => import('./pages/HeroPlayer').then((m) => m.HeroPlayerPage));
const NotFoundPage = lazyPage(() => import('./pages/NotFound').then((m) => m.NotFoundPage));

const screenPage: Variants = {
  initial: { opacity: 0 },
  enter: { opacity: 1, transition: { duration: 0.35, delay: 0.12, ease: EASE_OUT_EXPO } },
  exit: { opacity: 0, transition: { duration: 0.16, ease: EASE_OUT_EXPO } },
};
const paperPage: Variants = {
  initial: { opacity: 0, y: 34 },
  enter: { opacity: 1, y: 0, transition: { duration: 0.62, ease: EASE_OUT_EXPO, delay: 0.1 } },
  exit: { opacity: 0, y: -6, transition: { duration: 0.16, ease: EASE_OUT_EXPO } },
};

// The story page must not inherit a filter/transform: either would break its fixed header and sticky stage.
const storyPage: Variants = {
  initial: { opacity: 0 },
  enter: { opacity: 1, transition: { duration: 0.4 } },
  exit: { opacity: 0, transition: { duration: 0.16 } },
};

function Page({
  children,
  kind = 'screen',
}: {
  children: ReactNode;
  kind?: 'screen' | 'paper' | 'story';
}) {
  const variants = kind === 'paper' ? paperPage : kind === 'story' ? storyPage : screenPage;
  return (
    <motion.div variants={variants} initial="initial" animate="enter" exit="exit">
      <PageBoundary>
        <Suspense
          fallback={
            <div className="container page">
              <LoadingBlock rows={3} />
            </div>
          }
        >
          {children}
        </Suspense>
      </PageBoundary>
    </motion.div>
  );
}

export function App() {
  const loc = useLocation();
  const navType = useNavigationType();
  const first = useRef(true);
  const [sweeps, setSweeps] = useState(0);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    setSweeps((n) => n + 1);
    // Back/Forward (POP) keeps the browser's restored scroll; new navigations start at the top.
    if (navType !== 'POP') window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    const main = document.getElementById('main');
    main?.focus({ preventScroll: true });
  }, [loc.pathname, navType]);

  // the story brings its own header and footer; the demo player is chrome-free
  const bare = loc.pathname.startsWith('/demo/') || loc.pathname === '/';
  const routes = (
    <AnimatePresence mode="wait" initial={false}>
      <Routes location={loc} key={loc.pathname}>
        <Route
          path="/"
          element={
            <Page key="home" kind="story">
              <HomePage />
            </Page>
          }
        />
        <Route
          path="/audits"
          element={
            <Page key="audits">
              <AuditsPage />
            </Page>
          }
        />
        <Route
          path="/audits/:runId"
          element={
            <Page key="audit" kind="paper">
              <AuditDetailPage />
            </Page>
          }
        />
        <Route
          path="/live"
          element={
            <Page key="live">
              <LivePage />
            </Page>
          }
        />
        <Route
          path="/lab"
          element={
            <Page key="lab">
              <LabPage />
            </Page>
          }
        />
        <Route
          path="/how"
          element={
            <Page key="how">
              <HowPage />
            </Page>
          }
        />
        <Route
          path="/demo/hero"
          element={
            <Page key="player">
              <HeroPlayerPage />
            </Page>
          }
        />
        <Route
          path="*"
          element={
            <Page key="404">
              <NotFoundPage />
            </Page>
          }
        />
      </Routes>
    </AnimatePresence>
  );
  return (
    <MotionConfig reducedMotion="user">
      <LayoutGroup>
        {bare ? (
          <main id="main" tabIndex={-1}>
            {routes}
          </main>
        ) : (
          <Shell>{routes}</Shell>
        )}
        {sweeps > 0 && loc.pathname !== '/' && !loc.pathname.startsWith('/demo/') && (
          <SceneSweep key={sweeps} />
        )}
      </LayoutGroup>
    </MotionConfig>
  );
}
