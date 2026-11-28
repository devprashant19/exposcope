/**
 * @module console/components/Lightbox
 * What: The frame viewer for evidence screenshots and screencast frames. Opening grows the frame out of the
 *       thumbnail it was opened from (FLIP: the full image starts scaled and clipped to exactly what the thumbnail
 *       showed, then expands, 420 ms ease-out-expo); closing shrinks it back into the thumbnail of the frame now
 *       showing (280 ms ease-travel) and returns focus to that thumbnail. Arrow keys / Home / End step, Esc closes,
 *       Tab stays inside the dialog, and a filmstrip of every frame sits under the image.
 *       Props are unchanged from the earlier lightbox (`items`, `index`, `onClose`, `onIndex`); `origin` (which
 *       element frame i was opened from) is optional and only adds the grow/shrink and focus return.
 * Why: Evidence must be inspectable at full size without losing your place on the case sheet.
 * Data source: screenshot / frame paths from sessions (`/runs/<runId>/...`).
 */
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { EXIT, VIEW } from '../lib/motion';

export interface LightboxItem {
  src: string;
  alt: string;
  caption: ReactNode;
  /** smaller image for the filmstrip; defaults to `src` */
  thumb?: string;
}

const OPEN = { duration: 420, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' };
const CLOSE = { duration: 280, easing: 'cubic-bezier(0.83, 0, 0.17, 1)' };

/** Transform + clip that make the full image cover exactly what the (object-fit: cover, top) thumbnail showed. */
function flipFrom(thumb: DOMRect, img: DOMRect) {
  const s = Math.max(thumb.width / img.width, thumb.height / img.height);
  const insetX = Math.max(0, (img.width - thumb.width / s) / 2);
  const insetB = Math.max(0, img.height - thumb.height / s);
  const tx = thumb.left - img.left - insetX * s;
  const ty = thumb.top - img.top;
  return {
    transform: `translate(${tx}px, ${ty}px) scale(${s})`,
    clipPath: `inset(0px ${insetX}px ${insetB}px ${insetX}px)`,
  };
}

const onScreen = (r: DOMRect) => r.width > 0 && r.bottom > 0 && r.top < window.innerHeight;

/** Size the image to fill the stage at its own aspect ratio (small screencast frames scale up to 2x). */
function fitImage(img: HTMLImageElement | null) {
  const stage = img?.parentElement;
  if (!img || !stage || !img.naturalWidth) return;
  const s = stage.getBoundingClientRect();
  const k = Math.min(s.width / img.naturalWidth, s.height / img.naturalHeight, 2);
  img.style.width = `${Math.floor(img.naturalWidth * k)}px`;
  img.style.height = `${Math.floor(img.naturalHeight * k)}px`;
}

export function Lightbox({
  items,
  index,
  onClose,
  onIndex,
  origin,
  label = 'Frame viewer',
}: {
  items: LightboxItem[];
  index: number | null;
  onClose: () => void;
  onIndex: (i: number) => void;
  /** element frame `i` was opened from (a thumbnail); enables grow/shrink and focus return */
  origin?: (i: number) => HTMLElement | null;
  label?: string;
}) {
  const reduce = useReducedMotion();
  const dialogRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  const opener = useRef<Element | null>(null);
  const closing = useRef(false);
  const grown = useRef(false);
  const open = index !== null && items[index] !== undefined;
  const item = open ? items[index] : undefined;

  // focus + scroll lock while open
  useEffect(() => {
    if (!open) return;
    opener.current = document.activeElement;
    closing.current = false;
    closeRef.current?.focus({ preventScroll: true });
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  // grow out of the thumbnail, once per opening
  useLayoutEffect(() => {
    if (!open || index === null) {
      grown.current = false;
      return;
    }
    if (grown.current) return;
    grown.current = true;
    const img = imgRef.current;
    const from = origin?.(index);
    if (img?.complete) fitImage(img);
    if (reduce || !img || !from || !img.animate) return;
    const run = () => {
      fitImage(img);
      const t = from.getBoundingClientRect();
      const r = img.getBoundingClientRect();
      if (!onScreen(t) || !r.width) return;
      img.animate(
        [
          { transformOrigin: '0 0', ...flipFrom(t, r) },
          { transformOrigin: '0 0', transform: 'none', clipPath: 'inset(0px 0px 0px 0px)' },
        ],
        OPEN,
      );
    };
    if (img.complete && img.naturalWidth) run();
    else img.addEventListener('load', run, { once: true });
  }, [open, index, origin, reduce]);

  useEffect(() => {
    if (!open) return;
    const onResize = () => fitImage(imgRef.current);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [open]);

  const finish = useCallback(
    (cur: number) => {
      onClose();
      const back = origin?.(cur) ?? (opener.current instanceof HTMLElement ? opener.current : null);
      window.requestAnimationFrame(() => back?.focus({ preventScroll: false }));
    },
    [onClose, origin],
  );

  const requestClose = useCallback(() => {
    if (index === null || closing.current) return;
    closing.current = true;
    const cur = index;
    const img = imgRef.current;
    const to = origin?.(cur);
    const t = to?.getBoundingClientRect();
    if (reduce || !img || !to || !t || !onScreen(t) || !img.animate) {
      finish(cur);
      return;
    }
    const r = img.getBoundingClientRect();
    const a = img.animate(
      [
        { transformOrigin: '0 0', transform: 'none', clipPath: 'inset(0px 0px 0px 0px)' },
        { transformOrigin: '0 0', ...flipFrom(t, r) },
      ],
      { ...CLOSE, fill: 'forwards' },
    );
    dialogRef.current?.animate(
      [{ backgroundColor: 'rgba(7, 5, 5, 0.96)' }, { backgroundColor: 'rgba(7, 5, 5, 0)' }],
      { ...CLOSE, fill: 'forwards' },
    );
    dialogRef.current
      ?.querySelectorAll<HTMLElement>('.fv-bar, .fv-strip')
      .forEach((n) =>
        n.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 120, fill: 'forwards' }),
      );
    a.onfinish = () => finish(cur);
  }, [index, origin, reduce, finish]);

  const step = useCallback(
    (d: number) => {
      if (index === null || items.length === 0) return;
      onIndex((index + d + items.length) % items.length);
    },
    [index, items.length, onIndex],
  );

  // keep the current frame visible in the filmstrip (scrolls the strip only)
  useEffect(() => {
    if (!open || index === null) return;
    const strip = stripRef.current;
    const el = strip?.children[index] as HTMLElement | undefined;
    if (strip && el)
      strip.scrollTo({
        left: el.offsetLeft - strip.clientWidth / 2 + el.clientWidth / 2,
        behavior: reduce ? 'auto' : 'smooth',
      });
  }, [open, index, reduce]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      requestClose();
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      step(1);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      step(-1);
    } else if (e.key === 'Home') {
      e.preventDefault();
      onIndex(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      onIndex(items.length - 1);
    } else if (e.key === 'Tab') {
      // keep focus inside the dialog
      const f = [
        ...(dialogRef.current?.querySelectorAll<HTMLElement>('button:not([disabled])') ?? []),
      ];
      if (f.length === 0) return;
      const first = f[0]!;
      const last = f[f.length - 1]!;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  };

  if (typeof document === 'undefined') return null;
  return createPortal(
    <AnimatePresence>
      {open && item && (
        <motion.div
          ref={dialogRef}
          className="fv"
          role="dialog"
          aria-modal="true"
          aria-label={label}
          initial={{ opacity: reduce ? 1 : 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, transition: EXIT }}
          transition={{ duration: 0.18 }}
          onKeyDown={onKeyDown}
          onClick={(e) => {
            if (e.target === e.currentTarget) requestClose();
          }}
        >
          <motion.div
            className="fv-bar"
            initial={reduce ? false : { opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ ...VIEW, delay: 0.18 }}
          >
            <span className="fv-count mono" aria-live="polite">
              {String((index ?? 0) + 1).padStart(2, '0')} / {String(items.length).padStart(2, '0')}
            </span>
            <span className="fv-cap">{item.caption}</span>
            <span className="fv-nav">
              <button
                type="button"
                className="fv-btn"
                aria-label="Previous frame"
                onClick={() => step(-1)}
                disabled={items.length < 2}
              >
                <ChevronLeft size={16} aria-hidden />
              </button>
              <button
                type="button"
                className="fv-btn"
                aria-label="Next frame"
                onClick={() => step(1)}
                disabled={items.length < 2}
              >
                <ChevronRight size={16} aria-hidden />
              </button>
              <button
                ref={closeRef}
                type="button"
                className="fv-btn fv-close"
                aria-label="Close viewer"
                onClick={requestClose}
              >
                <X size={16} aria-hidden /> <span className="mono">Esc</span>
              </button>
            </span>
          </motion.div>
          <div className="fv-stage" onClick={(e) => e.target === e.currentTarget && requestClose()}>
            <img
              ref={imgRef}
              src={item.src}
              alt={item.alt}
              className="fv-img"
              decoding="async"
              onLoad={(e) => fitImage(e.currentTarget)}
            />
          </div>
          {items.length > 1 && (
            <motion.div
              ref={stripRef}
              className="fv-strip"
              role="group"
              aria-label="All frames"
              initial={reduce ? false : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ ...VIEW, delay: 0.2 }}
            >
              {items.map((it, i) => (
                <button
                  key={`${it.src}-${i}`}
                  type="button"
                  className="fv-thumb"
                  aria-label={`Frame ${i + 1}: ${it.alt}`}
                  aria-current={i === index ? 'true' : undefined}
                  onClick={() => onIndex(i)}
                >
                  <img
                    src={it.thumb ?? it.src}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    width={80}
                    height={50}
                  />
                </button>
              ))}
            </motion.div>
          )}
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
