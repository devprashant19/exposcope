/**
 * @module brewbox/useExposureOnView
 * What: IntersectionObserver-gated Flagsmith exposure hook (`>= 50%` visible for `>= 500ms`)
 *       that also respects `loadingState.source === 'SERVER'` and avoids duplicate fires per session.
 * Why: Reference "fixed" exposure instrumentation matching Flagsmith docs ("exposure at point of display").
 * Flagsmith source: `flagsmith-core.ts` (`getExperimentFlag` conditions) & `trackExposureEvent`.
 */

import { useEffect, useRef } from 'react';
import type { IFlagsmith } from '@flagsmith/flagsmith/types';

export interface ExposureOnViewOptions {
  enabled?: boolean;
  ratio?: number;
  ms?: number;
  requireServerSource?: boolean;
  source?: string;
  variantKey?: string | null;
  experimentId?: number;
  identity?: string | null;
  onExposed?: () => void;
}

export function useExposureOnView(
  flagsmith: IFlagsmith,
  feature: string,
  ref: React.RefObject<HTMLElement | null>,
  options: ExposureOnViewOptions = {},
): void {
  const {
    enabled = true,
    ratio = 0.5,
    ms = 500,
    requireServerSource = true,
    source,
    variantKey,
    experimentId,
    identity,
    onExposed,
  } = options;
  const firedRef = useRef<string | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const el = ref.current;
    if (!el) return;

    const allFlags = flagsmith.getAllFlags();
    const flag = allFlags?.[feature];
    const currentSource = source ?? flagsmith.loadingState?.source;
    const currentIdentity =
      identity ?? flagsmith.identity ?? flagsmith.getContext()?.identity?.identifier ?? null;

    if (!currentIdentity || !flag?.enabled || !flag.experiment?.inExperiment) return;
    if (requireServerSource && currentSource !== 'SERVER') return;

    const resolvedVariant =
      variantKey ??
      flag.variant ??
      (flag.value !== undefined && flag.value !== null ? String(flag.value) : null);
    const resolvedExpId = experimentId ?? flag.experiment.id;
    const sessionSignature = `${currentIdentity}:${feature}:${resolvedVariant}`;
    if (firedRef.current === sessionSignature) return;

    let timer: ReturnType<typeof setTimeout> | null = null;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        if (entry.isIntersecting && entry.intersectionRatio >= ratio) {
          if (timer === null) {
            timer = setTimeout(() => {
              firedRef.current = sessionSignature;
              flagsmith.trackExposureEvent(feature, {
                value: resolvedVariant,
                metadata: { experiment_id: resolvedExpId },
              });
              onExposed?.();
              observer.disconnect();
            }, ms);
          }
        } else if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
      },
      { threshold: [0, ratio, 0.75, 1] },
    );

    observer.observe(el);
    return () => {
      if (timer !== null) clearTimeout(timer);
      observer.disconnect();
    };
  }, [
    enabled,
    feature,
    ref,
    ratio,
    ms,
    requireServerSource,
    source,
    variantKey,
    experimentId,
    identity,
    flagsmith,
    onExposed,
  ]);
}
