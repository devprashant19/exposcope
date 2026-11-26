/**
 * @module console/pages/HeroPlayer
 * What: `/demo/hero` — the hero demo window alone, larger, centred on the dot-grid canvas, with no app
 *       chrome. Used to record docs/evidence/ui/hero-demo.{mp4,webm,gif} and as a clean full-screen
 *       clip for the demo video.
 * Why: Recording the landing page would capture the window at ~640 px; this renders the same timeline
 *      (lib/heroTimeline.ts) at ~1080 px so the exported video is crisp at 1280×800.
 * Data source: scripted demo data, labelled "demo data" inside the window.
 */
import { HeroDemo } from './home/HeroDemo';

export function HeroPlayerPage() {
  return (
    <div className="dot-grid hero-player-page">
      <h1 className="sr-only">Exposcope hero demo</h1>
      <div className="hero-player-frame">
        <HeroDemo size="large" />
      </div>
      <style>{`
        .hero-player-page { min-height: 100dvh; display: grid; place-items: center; padding: 32px 16px; }
        .hero-player-frame { width: min(1080px, 100%); }
      `}</style>
    </div>
  );
}
