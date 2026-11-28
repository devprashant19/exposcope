/**
 * @module console/components/fx/Scope
 * What: The oscilloscope screen (Scope theme) and its clock.
 *       - `ScopeScreen`: a canvas with a graticule (major/minor divisions, centre ticks), any number of phosphor
 *         channels (each a function x -> y), a beam head at the current progress, optional afterglow, and an
 *         optional measurement bracket between two levels. Fully deterministic: it draws a given `progress`,
 *         so it can be scrubbed, replayed or shown as its final frame for reduced motion.
 *       - `useClock`: a requestAnimationFrame clock in seconds with play / pause / seek / replay, which pauses
 *         while the element is off-screen or the tab is hidden, and starts at the end for reduced motion.
 * Why: The console is a measuring instrument: exposures (amber, the claim) and real sightings (green) are two
 *      channels, and the gap between them is the product. Motion follows the data's own time axis.
 * Data source: props (callers pass functions built from real runs or from labelled demo numbers).
 */
import { useReducedMotion } from 'motion/react';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { clamp01, easeOutExpo } from '../../lib/motion';

export const SCOPE = {
  screen: '#040706',
  grid: 'rgba(150,210,185,0.09)',
  grid2: 'rgba(150,210,185,0.18)',
  claim: '#ffb020',
  seen: '#3be38f',
  gap: '#ff5b4f',
  info: '#6ec6ff',
  dim: 'rgba(150,210,185,0.35)',
} as const;

export interface ScopeChannel {
  id: string;
  color: string;
  /** y value for x in [0, xMax] */
  y: (x: number) => number;
  /** line width of the core stroke, default 1.8 */
  width?: number;
  /** dashed channel (e.g. an expected level) */
  dashed?: boolean;
}

export interface ScopeBracket {
  x: number;
  from: number;
  to: number;
  /** 0..1 reveal */
  reveal: number;
  color?: string;
}

export interface ScopeScreenProps {
  channels: ScopeChannel[];
  xMax: number;
  yMax: number;
  /** 0..1 how much of the x axis the beam has drawn */
  progress: number;
  bracket?: ScopeBracket | null;
  /** vertical marker lines (e.g. "fold reached"), each with a 0..1 reveal */
  markers?: { x: number; color?: string; reveal: number }[];
  divisions?: [number, number];
  /** false = a quiet plot for the app pages: transparent background, no graticule (the story-theme look) */
  graticule?: boolean;
  /** plot padding as fractions of width/height: [left, right, top, bottom] */
  pad?: [number, number, number, number];
  className?: string;
  ariaLabel: string;
  /** called after each draw with a projector, so DOM overlays (labels) can be positioned on the plot */
  onProject?: (p: {
    x: (v: number) => number;
    y: (v: number) => number;
    width: number;
    height: number;
  }) => void;
}

export function ScopeScreen({
  channels,
  xMax,
  yMax,
  progress,
  bracket,
  markers,
  divisions = [10, 4],
  graticule = true,
  pad = [0.04, 0.04, 0.18, 0.16],
  className,
  ariaLabel,
  onProject,
}: ScopeScreenProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const size = useRef({ w: 0, h: 0 });
  const [, force] = useState(0);

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const resize = () => {
      const r = cv.getBoundingClientRect();
      if (!r.width) return;
      const d = Math.min(2, window.devicePixelRatio || 1);
      cv.width = Math.round(r.width * d);
      cv.height = Math.round(r.height * d);
      cv.getContext('2d')?.setTransform(d, 0, 0, d, 0, 0);
      size.current = { w: r.width, h: r.height };
      force((n) => n + 1);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(cv);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const cv = canvasRef.current;
    const ctx = cv?.getContext('2d');
    const { w: W, h: H } = size.current;
    if (!ctx || !W) return;
    const [pl, pr, pt, pb] = pad;
    const left = W * pl;
    const right = W * (1 - pr);
    const top = H * pt;
    const bot = H * (1 - pb);
    const pw = right - left;
    const ph = bot - top;
    const xp = (x: number) => left + (x / xMax) * pw;
    const yp = (v: number) => bot - (v / yMax) * ph;

    if (!graticule) ctx.clearRect(0, 0, W, H);
    else {
      ctx.fillStyle = SCOPE.screen;
      ctx.fillRect(0, 0, W, H);
      // graticule
      ctx.lineWidth = 1;
      ctx.strokeStyle = SCOPE.grid;
      ctx.beginPath();
      for (let i = 0; i <= divisions[0]; i++) {
        const gx = Math.round(left + (i * pw) / divisions[0]) + 0.5;
        ctx.moveTo(gx, top);
        ctx.lineTo(gx, bot);
      }
      for (let j = 0; j <= divisions[1]; j++) {
        const gy = Math.round(top + (j * ph) / divisions[1]) + 0.5;
        ctx.moveTo(left, gy);
        ctx.lineTo(right, gy);
      }
      ctx.stroke();
      ctx.strokeStyle = SCOPE.grid2;
      ctx.beginPath();
      const cy = Math.round(top + ph / 2) + 0.5;
      const ticks = divisions[0] * 5;
      for (let m = 0; m <= ticks; m++) {
        const mx = Math.round(left + (m * pw) / ticks) + 0.5;
        ctx.moveTo(mx, cy - 3);
        ctx.lineTo(mx, cy + 3);
      }
      ctx.stroke();
    }

    for (const mk of markers ?? []) {
      if (mk.reveal <= 0) continue;
      ctx.save();
      ctx.globalAlpha = easeOutExpo(mk.reveal) * 0.8;
      ctx.strokeStyle = mk.color ?? SCOPE.dim;
      ctx.setLineDash([3, 5]);
      const mx = Math.round(xp(mk.x)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(mx, bot);
      ctx.lineTo(mx, bot - ph * easeOutExpo(mk.reveal));
      ctx.stroke();
      ctx.restore();
    }

    const p = clamp01(progress);
    const xm = xMax * p;
    const step = xMax / 400;
    for (const ch of channels) {
      if (xm <= 0) continue;
      ctx.beginPath();
      ctx.moveTo(xp(0), yp(ch.y(0)));
      for (let x = step; x < xm; x += step) ctx.lineTo(xp(x), yp(ch.y(x)));
      ctx.lineTo(xp(xm), yp(ch.y(xm)));
      if (ch.dashed) ctx.setLineDash([4, 4]);
      // afterglow
      ctx.save();
      ctx.strokeStyle = ch.color;
      ctx.globalAlpha = 0.3;
      ctx.lineWidth = 6;
      ctx.shadowColor = ch.color;
      ctx.shadowBlur = 18;
      ctx.stroke();
      ctx.restore();
      // core
      ctx.save();
      ctx.strokeStyle = ch.color;
      ctx.lineWidth = ch.width ?? 1.8;
      ctx.shadowColor = ch.color;
      ctx.shadowBlur = 6;
      ctx.stroke();
      ctx.restore();
      ctx.setLineDash([]);
      if (p < 1) {
        const hx = xp(xm);
        const hy = yp(ch.y(xm));
        const g = ctx.createRadialGradient(hx, hy, 0, hx, hy, 14);
        g.addColorStop(0, 'rgba(255,255,255,0.95)');
        g.addColorStop(0.25, ch.color);
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(hx, hy, 14, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    if (p > 0 && p < 1) {
      ctx.strokeStyle = 'rgba(200,255,230,0.14)';
      ctx.beginPath();
      ctx.moveTo(Math.round(xp(xm)) + 0.5, top);
      ctx.lineTo(Math.round(xp(xm)) + 0.5, bot);
      ctx.stroke();
    }
    if (bracket && bracket.reveal > 0) {
      const e = easeOutExpo(bracket.reveal);
      const bx = xp(bracket.x);
      const y1 = yp(bracket.from);
      const y2 = yp(bracket.to);
      ctx.save();
      ctx.globalAlpha = e;
      ctx.strokeStyle = bracket.color ?? SCOPE.gap;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(bx, y1);
      ctx.lineTo(bx, y1 + (y2 - y1) * e);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(bx - 6, y1);
      ctx.lineTo(bx + 6, y1);
      if (e > 0.6) {
        ctx.moveTo(bx - 6, y2);
        ctx.lineTo(bx + 6, y2);
      }
      ctx.stroke();
      ctx.restore();
    }
    onProject?.({ x: xp, y: yp, width: W, height: H });
  });

  return (
    <canvas
      ref={canvasRef}
      className={`scope-canvas ${className ?? ''}`}
      role="img"
      aria-label={ariaLabel}
    />
  );
}

export interface Clock {
  t: number;
  playing: boolean;
  play: () => void;
  pause: () => void;
  toggle: () => void;
  replay: () => void;
  seek: (t: number) => void;
}

/**
 * Seconds-based rAF clock. `duration` is the loop length; with `loop` it wraps, otherwise it stops at the end.
 * Pauses while `ref` is off-screen or the tab is hidden. Reduced motion starts paused on the final frame.
 */
export function useClock(
  duration: number,
  opts: {
    loop?: boolean;
    autoplay?: boolean;
    startAt?: number;
    ref?: RefObject<Element | null>;
  } = {},
): Clock {
  const reduce = useReducedMotion();
  const { loop = true, autoplay = true, startAt = 0, ref } = opts;
  const [t, setT] = useState(reduce ? duration : startAt);
  const [playing, setPlaying] = useState(!reduce && autoplay);
  const visible = useRef(true);
  const tRef = useRef(t);
  tRef.current = t;

  useEffect(() => {
    const el = ref?.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([e]) => {
        visible.current = e?.isIntersecting ?? true;
      },
      { threshold: 0.1 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [ref]);

  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let prev = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - prev) / 1000);
      prev = now;
      if (visible.current && !document.hidden) {
        let next = tRef.current + dt;
        if (next >= duration) {
          if (loop) next = 0;
          else {
            next = duration;
            setPlaying(false);
          }
        }
        tRef.current = next;
        setT(next);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, duration, loop]);

  const play = useCallback(() => {
    if (tRef.current >= duration) {
      tRef.current = 0;
      setT(0);
    }
    setPlaying(true);
  }, [duration]);
  const pause = useCallback(() => setPlaying(false), []);
  const toggle = useCallback(() => (playing ? pause() : play()), [playing, pause, play]);
  const replay = useCallback(() => {
    tRef.current = 0;
    setT(0);
    setPlaying(true);
  }, []);
  const seek = useCallback(
    (v: number) => {
      const c = Math.min(duration, Math.max(0, v));
      tRef.current = c;
      setT(c);
    },
    [duration],
  );
  return { t, playing, play, pause, toggle, replay, seek };
}
