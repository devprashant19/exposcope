/**
 * @module @exposcope/seen
 * What: Zero-dependency (~2 KB) browser helper `trackSeen` that emits `seen_<feature>` once per session
 *       when an enrolled experiment variant actually enters the viewport for the configured duration.
 * Why: Allows Flagsmith's own results page to compute real-traffic "actually seen" rates per variant (U1 / F-70).
 * Flagsmith source: `flagsmith-core.ts` (`trackEvent` rules: no `$` prefix, uses context identity)
 *                   and `results_query.py` (conversions counted after first `$flag_exposure`).
 */

export const EXPOSCOPE_SEEN_VERSION = '0.1.0';

export interface FlagsmithSeenFlag {
  enabled?: boolean;
  value?: unknown;
  variant?: string | null;
  experiment?: {
    id?: number;
    name?: string;
    inExperiment?: boolean;
  };
}

export interface FlagsmithSeenClient {
  identity?: string | null;
  loadingState?: {
    source?: string;
    [key: string]: unknown;
  };
  getContext?: () => {
    identity?: {
      identifier?: string | null;
    };
  };
  getAllFlags: () => Record<string, FlagsmithSeenFlag | undefined> | undefined;
  trackEvent: (
    event: string,
    opts?: {
      identifier?: string | null;
      value?: string | number | boolean | null;
      metadata?: Record<string, unknown>;
    },
  ) => void;
}

export interface TrackSeenOptions {
  /** Minimum fraction of target element inside viewport [0..1]. Default 0.5. */
  ratio?: number;
  /** Minimum continuous dwell time (ms) above `ratio` before firing. Default 500. */
  ms?: number;
  /** Require Flagsmith server flags (`loadingState.source === 'SERVER'`). Default true. */
  requireServerSource?: boolean;
  /** Require `flag.experiment?.inExperiment === true` before emitting. Default true. */
  requireExperiment?: boolean;
  /** Custom metric event name. Default `seen_${feature}` (must not start with `$`). */
  eventName?: string;
  /** Optional callback invoked immediately after `trackEvent` fires. */
  onSeen?: (info: {
    feature: string;
    eventName: string;
    variant: string | null;
    identity: string;
  }) => void;
  /** Optional custom dedupe set (primarily for tests or isolated sessions). */
  dedupeStore?: Set<string>;
}

const defaultSeenStore = new Set<string>();
const STORAGE_PREFIX = 'exposcope:seen:';

export function resetSeenCacheForTests(): void {
  defaultSeenStore.clear();
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      const keysToRemove: string[] = [];
      for (let i = 0; i < window.sessionStorage.length; i += 1) {
        const k = window.sessionStorage.key(i);
        if (k?.startsWith(STORAGE_PREFIX)) keysToRemove.push(k);
      }
      for (const k of keysToRemove) window.sessionStorage.removeItem(k);
    }
  } catch {
    // Ignore storage quota or sandbox restrictions.
  }
}

function resolveIdentity(flagsmith: FlagsmithSeenClient): string | null {
  return flagsmith.identity ?? flagsmith.getContext?.()?.identity?.identifier ?? null;
}

function hasDedupeKey(store: Set<string>, key: string): boolean {
  if (store.has(key)) return true;
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      return window.sessionStorage.getItem(`${STORAGE_PREFIX}${key}`) === '1';
    }
  } catch {
    // Ignore private mode / sandbox restrictions.
  }
  return false;
}

function saveDedupeKey(store: Set<string>, key: string): void {
  store.add(key);
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.setItem(`${STORAGE_PREFIX}${key}`, '1');
    }
  } catch {
    // Ignore storage restrictions.
  }
}

/**
 * Directly records a deduplicated `seen_<feature>` event when experiment and source guards pass.
 * Shared with `@exposcope/react` so exposure and seen tracking never drift in dedupe rules.
 */
export function recordSeenEvent(
  flagsmith: FlagsmithSeenClient,
  feature: string,
  opts: Pick<
    TrackSeenOptions,
    'requireServerSource' | 'requireExperiment' | 'eventName' | 'onSeen' | 'dedupeStore'
  > = {},
): boolean {
  const {
    requireServerSource = true,
    requireExperiment = true,
    eventName = `seen_${feature}`,
    onSeen,
    dedupeStore = defaultSeenStore,
  } = opts;

  if (eventName.startsWith('$')) {
    throw new Error(
      `Invalid eventName "${eventName}": Flagsmith reserves "$" prefixes for SDK events.`,
    );
  }

  const identity = resolveIdentity(flagsmith);
  if (!identity) return false;

  const flag = flagsmith.getAllFlags()?.[feature];
  if (!flag || !flag.enabled) return false;
  if (requireExperiment && !flag.experiment?.inExperiment) return false;

  const source = flagsmith.loadingState?.source;
  if (requireServerSource && source !== 'SERVER') return false;

  const variant =
    flag.variant ?? (flag.value !== undefined && flag.value !== null ? String(flag.value) : null);
  const key = `${identity}:${eventName}:${variant ?? ''}`;
  if (hasDedupeKey(dedupeStore, key)) return false;

  saveDedupeKey(dedupeStore, key);
  flagsmith.trackEvent(eventName, {
    value: 1,
    metadata: {
      variant,
      ...(flag.experiment?.id !== undefined ? { experiment_id: flag.experiment.id } : {}),
      exposcope_seen: 1,
    },
  });
  onSeen?.({ feature, eventName, variant, identity });
  return true;
}

function isElementRenderable(element: Element): boolean {
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
    return false;
  }
  if (typeof element.getBoundingClientRect === 'function') {
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
  }
  return true;
}

/**
 * Attaches an IntersectionObserver to `element` and emits `seen_<feature>` once per session
 * after the element stays >= `ratio` visible for >= `ms` milliseconds.
 * Returns a cleanup callback suitable for React `useEffect` return values.
 */
export function trackSeen(
  flagsmith: FlagsmithSeenClient,
  feature: string,
  element: Element | null | undefined,
  opts: TrackSeenOptions = {},
): () => void {
  if (!element || typeof IntersectionObserver === 'undefined') {
    return () => undefined;
  }

  const {
    ratio = 0.5,
    ms = 500,
    requireServerSource = true,
    requireExperiment = true,
    eventName = `seen_${feature}`,
    onSeen,
    dedupeStore = defaultSeenStore,
  } = opts;

  const identity = resolveIdentity(flagsmith);
  const flag = flagsmith.getAllFlags()?.[feature];
  if (!identity || !flag?.enabled) return () => undefined;
  if (requireExperiment && !flag.experiment?.inExperiment) return () => undefined;
  if (requireServerSource && flagsmith.loadingState?.source !== 'SERVER') return () => undefined;

  const variant =
    flag.variant ?? (flag.value !== undefined && flag.value !== null ? String(flag.value) : null);
  const key = `${identity}:${eventName}:${variant ?? ''}`;
  if (hasDedupeKey(dedupeStore, key)) return () => undefined;

  let timer: ReturnType<typeof setTimeout> | null = null;
  let disconnected = false;

  const clearPendingTimer = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const thresholds = Array.from(new Set([0, Math.min(Math.max(ratio, 0), 1), 0.75, 1])).sort(
    (a, b) => a - b,
  );

  const observer = new IntersectionObserver(
    (entries) => {
      if (disconnected) return;
      const entry = entries[0];
      if (!entry) return;
      if (
        entry.isIntersecting &&
        entry.intersectionRatio >= ratio &&
        isElementRenderable(element)
      ) {
        if (timer === null) {
          timer = setTimeout(() => {
            timer = null;
            if (disconnected || !isElementRenderable(element)) return;
            const sent = recordSeenEvent(flagsmith, feature, {
              requireServerSource,
              requireExperiment,
              eventName,
              onSeen,
              dedupeStore,
            });
            if (sent) {
              disconnected = true;
              observer.disconnect();
            }
          }, ms);
        }
      } else {
        clearPendingTimer();
      }
    },
    { threshold: thresholds },
  );

  observer.observe(element);

  return () => {
    disconnected = true;
    clearPendingTimer();
    observer.disconnect();
  };
}

export const createSeenObserver = trackSeen;
