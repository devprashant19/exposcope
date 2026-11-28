/**
 * @module console/pages/audit/ContactSheet
 * What: A contact sheet of evidence prints (screenshots or CDP screencast frames) on the case paper: a frame ruler
 *       across the top labelled with each print's real sampled time, numbered frames with a label strip, a mono
 *       id line (run / session @ t) and an optional instrument label (the session's seen/exposed state).
 *       Clicking a print opens the frame viewer on every frame of this sheet, growing out of that print; the
 *       sheet hands the viewer an `origin(i)` so it can shrink back into, and refocus, whichever print is showing.
 * Why: Frames are read as a sequence (before / at / after the exposure), so they are laid out like a contact sheet,
 *      not a carousel. Images are lazy with intrinsic width/height so the sheet never shifts while loading.
 * Data source: frame / screenshot paths from sessions.
 */
import { useCallback, useRef, type ReactNode } from 'react';
import type { LightboxItem } from '../../components/Lightbox';

export interface SheetFrame {
  src: string;
  alt: string;
  caption: string;
  /** short label printed on the frame edge, e.g. "1.6 s" */
  edge: ReactNode;
  /** instrument label over the print (state chip), optional */
  tag?: ReactNode;
  /** marks this frame (e.g. the one nearest the exposure) */
  marked?: boolean;
  /** frame-ruler label above the print: the real sampled time, e.g. "t=1.66 s" */
  ruler?: string;
  /** mono id line under the print: run / session @ t (never a made-up hash) */
  id?: string;
  width?: number;
  height?: number;
}

export type OpenFrames = (
  items: LightboxItem[],
  index: number,
  origin: (i: number) => HTMLElement | null,
) => void;

export function ContactSheet({
  frames,
  onOpen,
  ariaLabel,
  className,
  min = 150,
}: {
  frames: SheetFrame[];
  onOpen: OpenFrames;
  ariaLabel: string;
  className?: string;
  /** minimum print width in px */
  min?: number;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const origin = useCallback((i: number) => refs.current[i] ?? null, []);
  const items: LightboxItem[] = frames.map((f) => ({ src: f.src, alt: f.alt, caption: f.caption }));
  return (
    <ol
      className={`cs ${className ?? ''}`}
      aria-label={ariaLabel}
      style={{ gridTemplateColumns: `repeat(auto-fill, minmax(min(${min}px, 100%), 1fr))` }}
    >
      {frames.map((f, i) => (
        <li key={`${f.src}-${i}`} className={`cs-cell${f.marked ? ' marked' : ''}`}>
          {f.ruler && (
            <span className="cs-ruler mono" aria-hidden>
              {f.ruler}
            </span>
          )}
          <button
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            className="cs-print"
            onClick={() => onOpen(items, i, origin)}
            aria-label={`Open ${f.alt} in the frame viewer`}
          >
            <img
              src={f.src}
              alt=""
              loading="lazy"
              decoding="async"
              width={f.width ?? 320}
              height={f.height ?? 200}
            />
            {f.tag && <span className="cs-tag">{f.tag}</span>}
          </button>
          <span className="cs-edge mono">
            <span className="cs-no">{String(i + 1).padStart(2, '0')}</span>
            <span>{f.edge}</span>
          </span>
          {f.id && (
            <span className="cs-id mono" title={f.id}>
              {/* truncated from the left (rtl box, ltr marks) so the distinguishing tail stays visible */}
              {`‎${f.id}‎`}
            </span>
          )}
        </li>
      ))}
    </ol>
  );
}
