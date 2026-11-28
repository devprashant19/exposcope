/**
 * @module console/components/Tabs
 * What: Accessible segmented tabs (role=tablist, roving arrow-key focus) with a shared-layout
 *       indicator that glides between tabs.
 * Why: Per-experiment tabs on the audit detail page and toggles elsewhere; keyboard operable with a
 *      visible focus ring. The indicator uses a 200 ms ease-out-expo tween (springs are reserved for direct manipulation).
 * Data source: none.
 */
import { motion } from 'motion/react';
import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { TWEEN } from '../lib/motion';

export interface TabItem {
  id: string;
  label: ReactNode;
}

export function Tabs({
  items,
  value,
  onChange,
  ariaLabel,
  role = 'tablist',
}: {
  items: TabItem[];
  value: string;
  onChange: (id: string) => void;
  ariaLabel: string;
  /** use "group" for toggle buttons that do not control a tabpanel */
  role?: 'tablist' | 'group';
}) {
  const layout = useId();
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const idx = items.findIndex((i) => i.id === value);
    let next = idx;
    if (e.key === 'ArrowRight') next = (idx + 1) % items.length;
    else if (e.key === 'ArrowLeft') next = (idx - 1 + items.length) % items.length;
    else return;
    e.preventDefault();
    onChange(items[next]!.id);
    refs.current[next]?.focus();
  };
  const isTabs = role === 'tablist';
  return (
    <div className="segmented" role={role} aria-label={ariaLabel} onKeyDown={onKey}>
      {items.map((it, i) => {
        const selected = it.id === value;
        return (
          <button
            key={it.id}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role={isTabs ? 'tab' : undefined}
            aria-selected={isTabs ? selected : undefined}
            aria-pressed={isTabs ? undefined : selected}
            tabIndex={isTabs && !selected ? -1 : 0}
            onClick={() => onChange(it.id)}
          >
            {selected && (
              <motion.span className="seg-bg" layoutId={`seg-${layout}`} transition={TWEEN} />
            )}
            <span className="seg-label">{it.label}</span>
          </button>
        );
      })}
    </div>
  );
}
