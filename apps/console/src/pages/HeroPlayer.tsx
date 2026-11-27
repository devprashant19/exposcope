/**
 * @module console/pages/HeroPlayer
 * What: `/demo/hero` — the hero instrument alone (store window + scope on one clock, the odometer verdict and the
 *       transport), larger, centred on the bench with no app chrome. Used to record
 *       docs/evidence/ui/hero-demo.{mp4,webm,gif} and as a clean full-screen clip for the demo video.
 * Why: Recording the landing page would capture the instrument at ~1150 px with page chrome around it; this renders
 *      the same timeline (lib/heroTimeline.ts) sized to fill a 1280×800 frame.
 * Data source: scripted demo data, labelled "demo data" inside the instrument.
 */
import { HeroDemo } from './home/HeroDemo';

export function HeroPlayerPage() {
  return (
    <div className="hero-player-page">
      <h1 className="sr-only">Exposcope hero demo</h1>
      <div className="hero-player-frame">
        <HeroDemo size="large" />
      </div>
      <style>{`
        .hero-player-page { min-height: 100dvh; display: grid; place-items: center; padding: 24px 16px; background: var(--bg); }
        .hero-player-frame { width: min(1232px, 100%); }
      `}</style>
    </div>
  );
}
