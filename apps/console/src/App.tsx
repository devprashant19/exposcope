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
import { HomePage } from './pages/Home';
import { loadAuditDetail, loadedAuditDetail } from './lib/routes';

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
  initial: { opacity: 0, filter: 'brightness(1.7)' },
  enter: { opacity: 1, filter: 'brightness(1)', transition: { opacity: { duration: 0.3, delay: 0.14 }, filter: { duration: 0.6, delay: 0.2 } } },
  exit: { opacity: 0, transition: { duration: 0.16, ease: EASE_OUT_EXPO } },
};
const paperPage: Variants = {
  initial: { opacity: 0, y: 34 },
  enter: { opacity: 1, y: 0, transition: { duration: 0.62, ease: EASE_OUT_EXPO, delay: 0.1 } },
  exit: { opacity: 0, y: -6, transition: { duration: 0.16, ease: EASE_OUT_EXPO } },
};

function Page({ children, kind = 'screen' }: { children: ReactNode; kind?: 'screen' | 'paper' }) {
  return (
    <motion.div variants={kind === 'paper' ? paperPage : screenPage} initial="initial" animate="enter" exit="exit">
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

  const bare = loc.pathname.startsWith('/demo/');
  const routes = (
    <AnimatePresence mode="wait" initial={false}>
      <Routes location={loc} key={loc.pathname}>
        <Route path="/" element={<Page key="home"><HomePage /></Page>} />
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
        {!bare && sweeps > 0 && <SceneSweep key={sweeps} />}
      </LayoutGroup>
    </MotionConfig>
  );
}
