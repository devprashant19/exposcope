/**
 * @module console/App
 * What: Route table for the console (`/`, `/audits`, `/audits/:runId`, `/live`, `/lab`, `/how`, and
 *       `/demo/hero`, a full-size player of the hero demo for recording) wrapped in the app Shell, a
 *       shared LayoutGroup (list -> detail score rings), and MotionConfig that honours reduced motion.
 *       Routes other than `/` are code-split with React.lazy so the landing page loads only hero code.
 * Why: Route changes are a "scene": the outgoing page dims out in 160 ms, an amber scan line crosses the viewport
 *      (SceneSweep, 720 ms) and the incoming page powers up behind it. The audit page (Dossier material) instead
 *      slides up like a sheet put on the desk. On navigation the scroll resets (except Back/Forward, which restore
 *      it) and focus moves to <main> for screen-reader users. Reduced motion: plain cuts.
 * Data source: pages fetch from the `exposcope ui` JSON API.
 */
import { AnimatePresence, LayoutGroup, MotionConfig, motion, type Variants } from 'motion/react';
import { Suspense, lazy, useEffect, useRef, useState, type ReactNode } from 'react';
import { Route, Routes, useLocation, useNavigationType } from 'react-router-dom';
import { Shell } from './components/Shell';
import { LoadingBlock } from './components/States';
import { SceneSweep } from './components/fx/Transitions';
import { EASE_OUT_EXPO } from './lib/motion';
import { loadAuditDetail, loadedAuditDetail } from './lib/routes';

const HomePage = lazy(() => import('./pages/Home').then((m) => ({ default: m.HomePage })));
const AuditsPage = lazy(() => import('./pages/Audits').then((m) => ({ default: m.AuditsPage })));
const AuditDetailLazy = lazy(() => loadAuditDetail().then((m) => ({ default: m.AuditDetailPage })));
/** Renders synchronously when the chunk was preloaded (card hover), so the trace handoff has a target at once. */
function AuditDetailPage() {
  const m = loadedAuditDetail();
  return m ? <m.AuditDetailPage /> : <AuditDetailLazy />;
}
const LivePage = lazy(() => import('./pages/Live').then((m) => ({ default: m.LivePage })));
const LabPage = lazy(() => import('./pages/Lab').then((m) => ({ default: m.LabPage })));
const HowPage = lazy(() => import('./pages/How').then((m) => ({ default: m.HowPage })));
const HeroPlayerPage = lazy(() => import('./pages/HeroPlayer').then((m) => ({ default: m.HeroPlayerPage })));
const NotFoundPage = lazy(() => import('./pages/NotFound').then((m) => ({ default: m.NotFoundPage })));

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

function Page({ children, kind = 'screen' }: { children: ReactNode; kind?: 'screen' | 'paper' | 'story' }) {
  const variants = kind === 'paper' ? paperPage : kind === 'story' ? storyPage : screenPage;
  return (
    <motion.div variants={variants} initial="initial" animate="enter" exit="exit">
      <Suspense
        fallback={
          <div className="container page">
            <LoadingBlock rows={3} />
          </div>
        }
      >
        {children}
      </Suspense>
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
        <Route path="/" element={<Page key="home" kind="story"><HomePage /></Page>} />
        <Route path="/audits" element={<Page key="audits"><AuditsPage /></Page>} />
        <Route path="/audits/:runId" element={<Page key="audit" kind="paper"><AuditDetailPage /></Page>} />
        <Route path="/live" element={<Page key="live"><LivePage /></Page>} />
        <Route path="/lab" element={<Page key="lab"><LabPage /></Page>} />
        <Route path="/how" element={<Page key="how"><HowPage /></Page>} />
        <Route path="/demo/hero" element={<Page key="player"><HeroPlayerPage /></Page>} />
        <Route path="*" element={<Page key="404"><NotFoundPage /></Page>} />
      </Routes>
    </AnimatePresence>
  );
  return (
    <MotionConfig reducedMotion="user">
      <LayoutGroup>
        {bare ? <main id="main" tabIndex={-1}>{routes}</main> : <Shell>{routes}</Shell>}
        {sweeps > 0 && loc.pathname !== '/' && !loc.pathname.startsWith('/demo/') && <SceneSweep key={sweeps} />}
      </LayoutGroup>
    </MotionConfig>
  );
}
