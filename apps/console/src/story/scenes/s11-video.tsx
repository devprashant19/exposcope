/**
 * @module console/story/scenes/s11-video
 * What: S11 "Watch it work". A large framed player that scales up 0.86 → 1 and holds while you read it.
 *       If the recorded demo `/demo/exposcope-demo.mp4` exists (HEAD request that must answer with a video content
 *       type), it plays muted with controls and captions (`/demo/exposcope-demo.vtt` when present) while the chapter is
 *       on screen, and pauses off screen. Until then the frame runs the live product demo instead: the self-playing
 *       HeroDemo (the Brewbox store window and the scope on one clock), labelled "Live demo · scripted demo data".
 *       Also exports small helpers the later chapters reuse: `emitProgress` (build side) and `useChapterProgress`
 *       (layer side), so a chapter's real-time parts (video, physics) follow the scrubbed playhead, plus `useInView`.
 * Why: Judges should see the product work, not only read about it; the label never pretends the demo is a recording.
 * Data source: /demo/exposcope-demo.mp4 when present; otherwise HeroDemo's scripted demo data (labelled in the UI).
 */
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { HeroDemo } from '../../pages/home/HeroDemo';
import { fadeOut, glTo, revealIn } from '../engine/helpers';
import type { StoryScene } from '../engine/types';
import './s11-video.css';

const VIDEO = '/demo/exposcope-demo.mp4';
const CAPTIONS = '/demo/exposcope-demo.vtt';

/* ---- shared: chapter progress from the scrubbed timeline to real-time parts inside a layer ---- */

/** Build side: report this chapter's playhead (0..1) to its layer as a `story:progress` event. */
export function emitProgress(tl: gsap.core.Timeline, el: HTMLElement, at: number, len: number) {
  const proxy = { p: 0 };
  tl.to(
    proxy,
    {
      p: 1,
      duration: len,
      ease: 'none',
      onUpdate: () => {
        el.dispatchEvent(new CustomEvent<number>('story:progress', { detail: proxy.p }));
      },
    },
    at,
  );
}

/**
 * Layer side: the chapter's progress mapped through `select` (re-renders only when the selected value changes).
 * In the scroll story it follows `emitProgress` (null until the playhead first reaches the chapter); on the
 * reduced-motion stacked page (no timeline) the mode is `static`.
 */
export function useChapterProgress<T extends string>(
  ref: RefObject<HTMLElement>,
  select: (p: number) => T,
): { mode: 'story' | 'static'; phase: T | null } {
  const [mode, setMode] = useState<'story' | 'static'>('story');
  const [phase, setPhase] = useState<T | null>(null);
  const sel = useRef(select);
  sel.current = select;
  useLayoutEffect(() => {
    const layer = ref.current?.closest<HTMLElement>('.story-layer');
    if (!layer) {
      setMode('static');
      return;
    }
    const on = (e: Event) => setPhase(sel.current((e as CustomEvent<number>).detail));
    layer.addEventListener('story:progress', on);
    return () => layer.removeEventListener('story:progress', on);
  }, [ref]);
  return { mode, phase };
}

/** Is the element at least `ratio` in the viewport (used on the stacked page). */
export function useInView(ref: RefObject<HTMLElement>, enabled: boolean, ratio = 0.35) {
  const [inView, setInView] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!enabled || !el) return;
    const io = new IntersectionObserver(([e]) => setInView(Boolean(e?.isIntersecting)), {
      threshold: ratio,
    });
    io.observe(el);
    return () => io.disconnect();
  }, [ref, enabled, ratio]);
  return inView;
}

/* ---- the player ---- */

/** HEAD the recorded demo; SPA fallbacks answer 200 with HTML, so the content type must say video. */
function useDemoVideo() {
  const [state, setState] = useState({ video: false, captions: false });
  useEffect(() => {
    let alive = true;
    const head = (url: string, ok: (ct: string) => boolean) =>
      fetch(url, { method: 'HEAD' })
        .then((r) => r.ok && ok(r.headers.get('content-type') ?? ''))
        .catch(() => false);
    void head(VIDEO, (ct) => ct.startsWith('video/')).then(async (video) => {
      if (!video || !alive) return;
      const captions = await head(CAPTIONS, (ct) => !ct.includes('html'));
      if (alive) setState({ video, captions });
    });
    return () => {
      alive = false;
    };
  }, []);
  return state;
}

/** Fits a fixed-width design inside the frame (contain), so the demo reads the same at every viewport. */
function Fit({ width, children }: { width: number; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const [s, setS] = useState(0.5);
  useLayoutEffect(() => {
    const b = box.current;
    const i = inner.current;
    if (!b || !i) return;
    const fit = () => {
      const ih = i.offsetHeight || 1;
      setS(Math.min(b.clientWidth / width, b.clientHeight / ih, 1.2));
    };
    const ro = new ResizeObserver(fit);
    ro.observe(b);
    ro.observe(i);
    fit();
    return () => ro.disconnect();
  }, [width]);
  return (
    <div ref={box} className="vid-fit">
      <div
        ref={inner}
        className="vid-fit-inner"
        style={{ width, transform: `translate(-50%, -50%) scale(${s})` }}
      >
        {children}
      </div>
    </div>
  );
}

function useNarrow() {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 720px)');
    const on = () => setNarrow(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return narrow;
}

type VidPhase = 'off' | 'near' | 'on';
const vidPhase = (p: number): VidPhase =>
  p <= 0 || p >= 1 ? 'off' : p > 0.12 && p < 0.9 ? 'on' : 'near';

function VideoLayer() {
  const root = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const { video, captions } = useDemoVideo();
  const { mode, phase } = useChapterProgress(root, vidPhase);
  const staticInView = useInView(root, mode === 'static');
  const narrow = useNarrow();
  // on screen: inside the chapter's hold (story) or scrolled into view (stacked page)
  const onScreen = mode === 'static' ? staticInView : phase === 'on';
  // mount the live demo only while the chapter is showing, so it starts from the beginning on each visit
  const mountDemo = mode === 'static' || (phase !== null && phase !== 'off');

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    if (onScreen) void v.play().catch(() => undefined);
    else v.pause();
  }, [onScreen, video]);

  return (
    <div ref={root} className="vid">
      <div className="vid-bg" aria-hidden />
      <div className="vid-text">
        <p className="s-label vid-rv">Demo</p>
        <h2 className="s-display s-l vid-rv">
          Watch it <br />
          work
        </h2>
        <p className="s-body vid-rv">
          {video ? (
            <>
              A real crawl against a real Flagsmith: the findings, the fix and the approval gate,
              start to finish.
            </>
          ) : (
            <>
              The exposure fires at page load. The banner is <b className="s-green">seen</b> only
              after a scroll. The scope draws the gap Flagsmith never hears about.
            </>
          )}
        </p>
        <ul className="vid-legend vid-rv" aria-label="Legend">
          <li>
            <i className="is-claim" /> Counted by Flagsmith
          </li>
          <li>
            <i className="is-seen" /> Actually seen
          </li>
        </ul>
      </div>
      <div className="vid-frame s-glass">
        <div className="vid-bar">
          <span className="vid-dots" aria-hidden>
            <i />
            <i />
            <i />
          </span>
          <span className="vid-chip">Demo</span>
          <span className="vid-bar-label">
            {video ? 'Recorded demo · muted · captions' : 'Live product demo · scripted demo data'}
          </span>
          <span className={`vid-live ${onScreen ? 'is-on' : ''}`} aria-hidden>
            <i />
            {onScreen ? (video ? 'Playing' : 'Running') : 'Paused'}
          </span>
        </div>
        <div className="vid-screen">
          {video ? (
            <video
              ref={videoRef}
              className="vid-video"
              src={VIDEO}
              muted
              playsInline
              loop
              controls
              preload="metadata"
              aria-label="Exposcope demo video"
            >
              {captions && (
                <track kind="captions" src={CAPTIONS} srcLang="en" label="English" default />
              )}
            </video>
          ) : (
            <Fit width={narrow ? 680 : 1180}>
              {mountDemo ? <HeroDemo size="large" /> : <div className="vid-wait" />}
            </Fit>
          )}
        </div>
      </div>
    </div>
  );
}

export const videoScene: StoryScene = {
  id: 'video',
  title: 'Watch it work',
  length: 1.6,
  rests: [0.5],
  Layer: VideoLayer,
  build: ({ tl, at, len, q, el, gl }) => {
    emitProgress(tl, el, at, len);
    // the 3D stage is left as it is (the particle galaxy keeps turning behind the player); only the bloom is softened
    glTo(tl, gl, { bloom: 0.62 }, at, 0.4, 'power1.inOut');
    tl.fromTo(
      q('.vid-bg'),
      { autoAlpha: 0 },
      { autoAlpha: 1, duration: 0.5, ease: 'power1.out' },
      at,
    );
    revealIn(tl, q('.vid-rv'), at + 0.04, { dur: 0.45, stagger: 0.06 });
    // the frame scales up 0.86 → 1 with a slight tilt that settles, then holds (pinned) through the rest point
    tl.fromTo(
      q('.vid-frame'),
      { scale: 0.86, autoAlpha: 0, y: 50, rotationY: -8, transformPerspective: 1600 },
      { scale: 1, autoAlpha: 1, y: 0, rotationY: 0, duration: 0.65, ease: 'power3.out' },
      at + 0.05,
    );
    tl.to(
      q('.vid-frame'),
      { scale: 0.94, y: -30, autoAlpha: 0, duration: 0.36, ease: 'power2.in' },
      at + len - 0.36,
    );
    fadeOut(tl, q('.vid-rv, .vid-bg'), at + len - 0.36, { dur: 0.34 });
  },
};
