/**
 * @module console/story/StoryPage
 * What: The landing page: loader → hero intro (real time) → the scroll story (scrubbed). Owns the shared GL state the
 *       timeline tweens and the WebGL stage reads.
 * Why: One continuous film about why Flagsmith exposures need checking, ending in "try it in 60 seconds".
 * Data source: scene modules; /api/lab via the hero.
 */
import gsap from 'gsap';
import { useReducedMotion } from 'motion/react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { GLHost, Loader, StoryChrome } from './chrome';
import { StoryEngine } from './engine/StoryEngine';
import { GL_DEFAULTS, type GLState } from './engine/types';
import { IntroContext, type IntroState } from './intro';
import { SCENES } from './scenes';
import './story.css';
import './scenes/scenes.css';

export function StoryPage() {
  const reduce = useReducedMotion();
  const gl = useMemo<GLState>(() => ({ ...GL_DEFAULTS }), []);
  const [glReady, setGlReady] = useState(false);
  const [intro, setIntro] = useState<IntroState>(reduce ? 'static' : 'pending');
  const onReady = useCallback(() => setGlReady(true), []);

  useEffect(() => {
    if (reduce) return;
    document.documentElement.classList.toggle('story-loading', intro === 'pending');
    return () => document.documentElement.classList.remove('story-loading');
  }, [intro, reduce]);

  const onLoaded = useCallback(() => {
    // the particle sphere becomes the lens, then the solid ring dissolves in with an ember edge
    gsap
      .timeline()
      .to(gl, { assemble: 1, duration: 1.4, ease: 'power2.inOut' })
      .to(gl, { solidify: 1, duration: 1.9, ease: 'power1.inOut' }, 0.9);
    setIntro('play');
  }, [gl]);

  return (
    <IntroContext.Provider value={intro}>
      <div className="story-page">
        <StoryEngine
          scenes={SCENES}
          gl={gl}
          renderStage={() => <GLHost gl={gl} onReady={onReady} />}
          renderChrome={(api) => <StoryChrome api={api} />}
        />
        {!reduce && <Loader ready={glReady} onDone={onLoaded} />}
      </div>
    </IntroContext.Provider>
  );
}
