/**
 * @module console/components/Spotlight
 * What: A panel wrapper whose soft radial highlight follows the pointer (CSS vars --mx/--my).
 * Why: "Cursor spotlight on hero panels" from the design direction; only opacity is transitioned and
 *      the effect is skipped for touch input.
 * Data source: none.
 */
import { useRef, type HTMLAttributes, type PointerEvent } from 'react';

export function Spotlight({ className, children, ...rest }: HTMLAttributes<HTMLDivElement>) {
  const ref = useRef<HTMLDivElement>(null);
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch' || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    ref.current.style.setProperty('--mx', `${e.clientX - r.left}px`);
    ref.current.style.setProperty('--my', `${e.clientY - r.top}px`);
    ref.current.style.setProperty('--spot', '1');
  };
  const onLeave = () => ref.current?.style.setProperty('--spot', '0');
  return (
    <div
      ref={ref}
      className={`spotlight ${className ?? ''}`}
      onPointerMove={onMove}
      onPointerLeave={onLeave}
      {...rest}
    >
      {children}
    </div>
  );
}
