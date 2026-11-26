/**
 * @module console/components/Lightbox
 * What: Modal image viewer for evidence screenshots: Esc closes, arrow keys page, focus moves into the
 *       dialog and back to the opener; an X-ray caption states what the crawler saw for that session.
 * Why: Evidence must be inspectable at full size during the demo without leaving the audit page.
 * Data source: screenshot paths from sessions (`/runs/<runId>/screenshots/...`).
 */
import { AnimatePresence, motion } from 'motion/react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import { EXIT, VIEW } from '../lib/motion';

export interface LightboxItem {
  src: string;
  alt: string;
  caption: ReactNode;
}

export function Lightbox({
  items,
  index,
  onClose,
  onIndex,
}: {
  items: LightboxItem[];
  index: number | null;
  onClose: () => void;
  onIndex: (i: number) => void;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const opener = useRef<Element | null>(null);
  const open = index !== null && items[index] !== undefined;

  // focus management + scroll lock: only when the dialog opens/closes
  useEffect(() => {
    if (!open) return;
    opener.current = document.activeElement;
    closeRef.current?.focus();
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = '';
      if (opener.current instanceof HTMLElement) opener.current.focus();
    };
  }, [open]);

  // keyboard paging: re-bound whenever the index changes so handlers see the current one
  useEffect(() => {
    if (!open || index === null) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowRight') onIndex((index + 1) % items.length);
      if (e.key === 'ArrowLeft') onIndex((index - 1 + items.length) % items.length);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, index, items.length, onClose, onIndex]);

  const item = index !== null ? items[index] : undefined;
  return (
    <AnimatePresence>
      {open && item && (
        <motion.div
          className="lb-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Evidence screenshot"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, transition: EXIT }}
          transition={VIEW}
          onClick={onClose}
        >
          <motion.figure
            className="lb-figure"
            initial={{ opacity: 0, scale: 0.97 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.98, transition: EXIT }}
            transition={VIEW}
            onClick={(e) => e.stopPropagation()}
          >
            <img key={item.src} src={item.src} alt={item.alt} />
            <figcaption>
              <div style={{ minWidth: 0 }}>{item.caption}</div>
              <div style={{ display: 'flex', gap: 6, alignItems: 'center', flex: 'none' }}>
                <span className="mono faint" style={{ fontSize: 12 }}>
                  {(index ?? 0) + 1}/{items.length}
                </span>
                <button type="button" className="icon-btn" aria-label="Previous" onClick={() => onIndex(((index ?? 0) - 1 + items.length) % items.length)}>
                  <ChevronLeft size={16} />
                </button>
                <button type="button" className="icon-btn" aria-label="Next" onClick={() => onIndex(((index ?? 0) + 1) % items.length)}>
                  <ChevronRight size={16} />
                </button>
                <button ref={closeRef} type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
                  <X size={16} />
                </button>
              </div>
            </figcaption>
          </motion.figure>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
