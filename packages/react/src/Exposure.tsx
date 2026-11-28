/**
 * @module @exposcope/react/Exposure
 * What: React `<Exposure>` component and `useExposureOnView` hook combining visibility-gated
 *       `$flag_exposure` firing with `@exposcope/seen` telemetry.
 * Why: Prevents XS-01 diluted exposures, XS-02 dropped exposures, and XS-04 stale-cache fires.
 * Flagsmith source: `@flagsmith/flagsmith` (`getAllFlags`, `trackExposureEvent`, `loadingState.source`).
 */

import React, { useEffect, useRef } from 'react';
import { recordSeenEvent, type FlagsmithSeenClient, type FlagsmithSeenFlag } from '@exposcope/seen';

export interface FlagsmithReactClient extends FlagsmithSeenClient {
  trackExposureEvent: (
    featureName: string,
    opts?: {
      identifier?: string | null;
      value?: string | number | boolean | null;
      metadata?: Record<string, unknown>;
    },
  ) => void;
}

export interface UseExposureOnViewOptions {
  enabled?: boolean;
  ratio?: number;
  ms?: number;
  requireServerSource?: boolean;
  alsoTrackSeen?: boolean;
  onExposed?: (info: { feature: string; variant: string | null }) => void;
}

export function resolveFeatureContext(
  flagsmith: FlagsmithReactClient,
  feature: string,
): {
  flag: FlagsmithSeenFlag | undefined;
  variant: string | null;
  enabled: boolean;
  inExperiment: boolean;
} {
  const flag = flagsmith.getAllFlags()?.[feature];
  const variant =
    flag?.variant ??
    (flag?.value !== undefined && flag?.value !== null ? String(flag.value) : null);
  return {
    flag,
    variant,
    enabled: Boolean(flag?.enabled),
    inExperiment: Boolean(flag?.experiment?.inExperiment),
  };
}

/**
 * React hook firing `$flag_exposure` (and optional `seen_<feature>`) only when the target element
 * stays visible in the viewport (`>= ratio` for `>= ms`) after server flags arrive.
 */
export function useExposureOnView(
  flagsmith: FlagsmithReactClient,
  feature: string,
  ref: React.RefObject<HTMLElement | null>,
  options: UseExposureOnViewOptions = {},
): void {
  const {
    enabled = true,
    ratio = 0.5,
    ms = 500,
    requireServerSource = true,
    alsoTrackSeen = true,
    onExposed,
  } = options;

  const firedRef = useRef<string | null>(null);
  const currentSource = flagsmith.loadingState?.source;

  useEffect(() => {
    if (!enabled) return;
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;

    const { flag, variant, inExperiment } = resolveFeatureContext(flagsmith, feature);
    const identity = flagsmith.identity ?? flagsmith.getContext?.()?.identity?.identifier ?? null;

    if (!identity || !flag?.enabled || !inExperiment) return;
    if (requireServerSource && currentSource !== 'SERVER') return;

    const sig = `${identity}:${feature}:${variant ?? ''}`;
    if (firedRef.current === sig) return;

    let timer: ReturnType<typeof setTimeout> | null = null;
    const thresholds = Array.from(new Set([0, Math.min(Math.max(ratio, 0), 1), 0.75, 1])).sort(
      (a, b) => a - b,
    );

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        const rect =
          typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : null;
        const nonEmpty = rect ? rect.width > 0 && rect.height > 0 : true;
        const docVisible = typeof document === 'undefined' || document.visibilityState !== 'hidden';

        if (entry.isIntersecting && entry.intersectionRatio >= ratio && nonEmpty && docVisible) {
          if (timer === null) {
            timer = setTimeout(() => {
              timer = null;
              firedRef.current = sig;
              flagsmith.trackExposureEvent(feature, {
                value: variant,
                metadata:
                  flag.experiment?.id !== undefined
                    ? { experiment_id: flag.experiment.id }
                    : undefined,
              });
              if (alsoTrackSeen) {
                recordSeenEvent(flagsmith, feature, {
                  requireServerSource,
                  requireExperiment: true,
                });
              }
              onExposed?.({ feature, variant });
              observer.disconnect();
            }, ms);
          }
        } else if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
      },
      { threshold: thresholds },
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
    alsoTrackSeen,
    currentSource,
    flagsmith,
    onExposed,
  ]);
}

export interface ExposureProps {
  feature: string;
  flagsmith: FlagsmithReactClient;
  children: React.ReactNode | ((ctx: ReturnType<typeof resolveFeatureContext>) => React.ReactNode);
  ratio?: number;
  ms?: number;
  requireServerSource?: boolean;
  trackSeen?: boolean;
  className?: string;
  style?: React.CSSProperties;
  testId?: string;
  onExposed?: (info: { feature: string; variant: string | null }) => void;
}

/**
 * Wrapper component rendering `[data-flag="<feature>"]` and automatically gating
 * Flagsmith `$flag_exposure` + optional `seen_<feature>` on real viewport display.
 */
export function Exposure({
  feature,
  flagsmith,
  children,
  ratio = 0.5,
  ms = 500,
  requireServerSource = true,
  trackSeen: alsoTrackSeen = true,
  className,
  style,
  testId,
  onExposed,
}: ExposureProps): React.ReactElement {
  const ref = useRef<HTMLDivElement | null>(null);
  const ctx = resolveFeatureContext(flagsmith, feature);

  useExposureOnView(flagsmith, feature, ref, {
    ratio,
    ms,
    requireServerSource,
    alsoTrackSeen,
    onExposed,
  });

  const content = typeof children === 'function' ? children(ctx) : children;

  return (
    <div
      ref={ref}
      data-flag={feature}
      data-variant={ctx.variant ?? 'control'}
      data-testid={testId}
      className={className}
      style={style}
    >
      {content}
    </div>
  );
}
