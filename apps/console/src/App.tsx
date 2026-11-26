/**
 * @module console/App
 * What: Route table for the console (`/`, `/audits`, `/audits/:runId`, `/live`, `/lab`, `/how`, and
 *       `/demo/hero`, a full-size player of the hero demo for recording) wrapped in the app Shell, a
 *       shared LayoutGroup (list -> detail score rings), and MotionConfig that honours reduced motion.
 *       Routes other than `/` are code-split with React.lazy so the landing page loads only hero code.
 * Why: Each page enters with a <= 320 ms ease-out-expo fade/translate; on navigation the scroll resets
 *      (except Back/Forward, which restore it) and focus moves to <main> for screen-reader users.
 * Data source: pages fetch from the `exposcope ui` JSON API.
 */
import { LayoutGroup, MotionConfig, motion } from 'motion/react';
import { Suspense, lazy, useEffect, useRef, type ReactNode } from 'react';
import { Route, Routes, useLocation, useNavigationType } from 'react-router-dom';
import { Shell } from './components/Shell';
import { LoadingBlock } from './components/States';
import { pageVariants } from './lib/motion';
import { HomePage } from './pages/Home';

const AuditsPage = lazy(() => import('./pages/Audits').then((m) => ({ default: m.AuditsPage })));
const AuditDetailPage = lazy(() => import('./pages/AuditDetail').then((m) => ({ default: m.AuditDetailPage })));
const LivePage = lazy(() => import('./pages/Live').then((m) => ({ default: m.LivePage })));
const LabPage = lazy(() => import('./pages/Lab').then((m) => ({ default: m.LabPage })));
const HowPage = lazy(() => import('./pages/How').then((m) => ({ default: m.HowPage })));
const HeroPlayerPage = lazy(() => import('./pages/HeroPlayer').then((m) => ({ default: m.HeroPlayerPage })));
const NotFoundPage = lazy(() => import('./pages/NotFound').then((m) => ({ default: m.NotFoundPage })));

function Page({ children }: { children: ReactNode }) {
  return (
    <motion.div variants={pageVariants} initial="initial" animate="enter">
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
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    // Back/Forward (POP) keeps the browser's restored scroll; new navigations start at the top.
    if (navType !== 'POP') window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    const main = document.getElementById('main');
    main?.focus({ preventScroll: true });
  }, [loc.pathname, navType]);

  const bare = loc.pathname.startsWith('/demo/');
  const routes = (
    <Routes location={loc}>
      <Route path="/" element={<Page key="home"><HomePage /></Page>} />
      <Route path="/audits" element={<Page key="audits"><AuditsPage /></Page>} />
      <Route path="/audits/:runId" element={<Page key="audit"><AuditDetailPage /></Page>} />
      <Route path="/live" element={<Page key="live"><LivePage /></Page>} />
      <Route path="/lab" element={<Page key="lab"><LabPage /></Page>} />
      <Route path="/how" element={<Page key="how"><HowPage /></Page>} />
      <Route path="/demo/hero" element={<Page key="player"><HeroPlayerPage /></Page>} />
      <Route path="*" element={<Page key="404"><NotFoundPage /></Page>} />
    </Routes>
  );
  return (
    <MotionConfig reducedMotion="user">
      <LayoutGroup>{bare ? <main id="main" tabIndex={-1}>{routes}</main> : <Shell>{routes}</Shell>}</LayoutGroup>
    </MotionConfig>
  );
}
