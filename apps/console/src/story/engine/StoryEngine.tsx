/**
 * @module console/story/engine/StoryEngine
 * What: The scroll-story engine. A tall spacer scrolls natively (smoothed by Lenis); a sticky full-screen stage holds
 *       the shared WebGL canvas and every scene's DOM layer. One GSAP timeline, scrubbed by ScrollTrigger across the
 *       spacer, plays all scenes in order (1 time unit = 1 viewport height). Snaps to scene rest points, drives the
 *       header progress pill, and exposes `jumpTo(sceneId)` for the chapter menu.
 * Why: Native scroll keeps keyboard, screen readers, anchors and Back working while the page still behaves like one
 *      continuous film. With reduced motion the scenes render as a calm stacked page instead.
 * Data source: scene modules (props).
 */
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import Lenis from 'lenis';
import { useReducedMotion } from 'motion/react';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { GL_DEFAULTS, type GLState, type StoryScene } from './types';

gsap.registerPlugin(ScrollTrigger);

export interface StoryApi {
  progress: number;
  scenes: StoryScene[];
  active: string;
  jumpTo: (id: string) => void;
}

export function StoryEngine({
  scenes,
  gl,
  renderStage,
  renderChrome,
}: {
  scenes: StoryScene[];
  /** shared GL state object (owned by the page so the GL canvas can read it) */
  gl: GLState;
  /** the WebGL layer (rendered once, behind the scenes) */
  renderStage: () => ReactNode;
  /** header / menu / cursor, given the live api */
  renderChrome: (api: StoryApi) => ReactNode;
}) {
  const reduce = useReducedMotion();
  const spacerRef = useRef<HTMLDivElement>(null);
  const layerRefs = useRef<(HTMLElement | null)[]>([]);
  const jumpingRef = useRef(false);
  const lenisRef = useRef<Lenis | null>(null);
  const [progress, setProgress] = useState(0);
  const [active, setActive] = useState(scenes[0]?.id ?? '');

  const spans = useMemo(() => {
    let at = 0;
    return scenes.map((s) => {
      const span = { id: s.id, at, len: s.length };
      at += s.length;
      return span;
    });
  }, [scenes]);
  const total = spans.reduce((n, s) => n + s.len, 0);

  // Smooth scroll (Lenis) wired into GSAP's ticker so ScrollTrigger reads the smoothed position.
  useEffect(() => {
    if (reduce) return;
    const lenis = new Lenis({
      lerp: 0.07,
      smoothWheel: true,
      wheelMultiplier: 0.8,
      touchMultiplier: 1.4,
    });
    lenisRef.current = lenis;
    lenis.on('scroll', ScrollTrigger.update);
    const raf = (t: number) => lenis.raf(t * 1000);
    gsap.ticker.add(raf);
    gsap.ticker.lagSmoothing(0);
    return () => {
      gsap.ticker.remove(raf);
      lenis.destroy();
      lenisRef.current = null;
    };
  }, [reduce]);

  useLayoutEffect(() => {
    if (reduce || !spacerRef.current) return;
    Object.assign(gl, GL_DEFAULTS);
    const ctx = gsap.context(() => {
      const snapPoints = scenes.flatMap((s, i) =>
        s.rests.map((r) => (spans[i]!.at + r * s.length) / total),
      );
      const dirSnap = ScrollTrigger.snapDirectional(snapPoints);
      const tl = gsap.timeline({
        defaults: { ease: 'none' },
        scrollTrigger: {
          trigger: spacerRef.current,
          start: 'top top',
          end: 'bottom bottom',
          scrub: 0.6,
          snap: {
            // directional snap to scene rests, but never while a nav jump is gliding to its own target
            snapTo: (v: number, self?: ScrollTrigger) =>
              jumpingRef.current ? v : dirSnap(v, self?.direction ?? 0),
            inertia: false,
            duration: { min: 0.45, max: 1.0 },
            delay: 0.25,
            ease: 'power1.inOut',
          },
          onUpdate: (self) => {
            setProgress(self.progress);
            const t = self.progress * total;
            const cur = spans.find((s) => t >= s.at && t < s.at + s.len) ?? spans[spans.length - 1];
            if (cur) setActive((prev) => (prev === cur.id ? prev : cur.id));
          },
        },
      });
      tl.set({}, {}, total); // fix the timeline length to the story length
      scenes.forEach((scene, i) => {
        const el = layerRefs.current[i];
        const span = spans[i]!;
        if (!el) return;
        // layer visibility (scenes fade their own content inside)
        if (i === 0) gsap.set(el, { autoAlpha: 1 });
        else {
          gsap.set(el, { autoAlpha: 0 });
          tl.set(el, { autoAlpha: 1 }, span.at - 0.001);
        }
        if (i < scenes.length - 1) tl.set(el, { autoAlpha: 0 }, span.at + span.len);
        scene.build({
          tl,
          at: span.at,
          len: span.len,
          el,
          q: (sel) => Array.from(el.querySelectorAll<HTMLElement>(sel)),
          gl,
        });
      });
    }, spacerRef);
    ScrollTrigger.refresh();
    return () => ctx.revert();
  }, [reduce, scenes, spans, total, gl]);

  const jumpTo = useCallback(
    (id: string) => {
      const i = spans.findIndex((s) => s.id === id);
      if (i < 0) return;
      const span = spans[i]!;
      const scene = scenes[i]!;
      if (reduce) {
        document
          .getElementById(`story-${id}`)
          ?.scrollIntoView({ behavior: 'auto', block: 'start' });
        return;
      }
      const spacer = spacerRef.current;
      if (!spacer) return;
      const rest = scene.rests[0] ?? 0;
      const scrollable = spacer.offsetHeight - window.innerHeight;
      const y = spacer.offsetTop + ((span.at + rest * span.len) / total) * scrollable;
      jumpingRef.current = true;
      const done = () => {
        window.setTimeout(() => (jumpingRef.current = false), 400);
      };
      if (lenisRef.current) lenisRef.current.scrollTo(y, { duration: 1.2, onComplete: done });
      else {
        window.scrollTo({ top: y });
        done();
      }
    },
    [spans, scenes, total, reduce],
  );

  // scenes can ask for a jump without holding the API: window.dispatchEvent(new CustomEvent('story:jump', { detail: id }))
  useEffect(() => {
    const onJump = (e: Event) => {
      const id = (e as CustomEvent<string>).detail;
      if (typeof id === 'string') jumpTo(id);
    };
    window.addEventListener('story:jump', onJump);
    return () => window.removeEventListener('story:jump', onJump);
  }, [jumpTo]);

  const api: StoryApi = { progress, scenes, active, jumpTo };

  if (reduce) {
    return (
      <div className="story story-static">
        {renderChrome(api)}
        {scenes.map((s) => (
          <section
            key={s.id}
            id={`story-${s.id}`}
            className={`story-static-scene scene-${s.id}`}
            aria-label={s.title}
          >
            <s.Layer />
          </section>
        ))}
      </div>
    );
  }

  return (
    <div className="story">
      {renderChrome(api)}
      <div ref={spacerRef} className="story-spacer" style={{ height: `${total * 100}vh` }}>
        <div className="story-stage">
          <div className="story-gl" aria-hidden>
            {renderStage()}
          </div>
          {scenes.map((s, i) => (
            <section
              key={s.id}
              id={`story-${s.id}`}
              ref={(n) => {
                layerRefs.current[i] = n;
              }}
              className={`story-layer scene-${s.id} ${s.opaque ? 'is-opaque' : ''}`}
              aria-label={s.title}
            >
              <s.Layer />
            </section>
          ))}
          <div className="story-grain" aria-hidden />
        </div>
      </div>
    </div>
  );
}
