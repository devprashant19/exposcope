/**
 * @module brewbox/flagsmithClient
 * What: Initializes `@flagsmith/flagsmith` for Brewbox with persistent anonymous identity (`bb_uid`),
 *       `?fs_identity=` adapter override, `cacheFlags: true`, `enableEvents: true`, and exit flush handling.
 * Why: Real Flagsmith SDK integration supporting both clean production instrumentation and B1..B10 lab modes.
 * Flagsmith source: `flagsmith-core.ts` (`init`, `identify`, `flushEvents`), `event-processor.ts`.
 */

import flagsmith from '@flagsmith/flagsmith';
import { readLabState } from './lab';

const ANON_KEY = 'bb_uid';

export function resolveInitialIdentity(): string {
  const params = new URLSearchParams(window.location.search);
  const override = params.get('fs_identity');
  if (override && override.trim()) {
    try {
      localStorage.setItem(ANON_KEY, override.trim());
    } catch {
      // ignore
    }
    return override.trim();
  }
  try {
    const existing = localStorage.getItem(ANON_KEY);
    if (existing) return existing;
    const created = `bb-${crypto.randomUUID ? crypto.randomUUID().slice(0, 8) : Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(ANON_KEY, created);
    return created;
  } catch {
    return `bb-${Math.random().toString(36).slice(2, 10)}`;
  }
}

export function getEnvironmentKey(): string {
  const params = new URLSearchParams(window.location.search);
  return (
    params.get('env_key') ||
    (import.meta.env.VITE_FLAGSMITH_ENVIRONMENT_KEY as string | undefined) ||
    ''
  );
}

export function getApiUrl(): string {
  return (
    (import.meta.env.VITE_FLAGSMITH_API_URL as string | undefined) ||
    'http://localhost:8000/api/v1/'
  );
}

export function getEventsApiUrl(): string {
  return (
    (import.meta.env.VITE_FLAGSMITH_EVENTS_URL as string | undefined) ||
    'http://localhost:8000/api/'
  );
}

let initPromise: Promise<void> | null = null;
let exitHandlersAttached = false;

export function ensureFlagsmithInit(onUpdate: () => void): Promise<void> {
  if (typeof window !== 'undefined') {
    (window as unknown as Record<string, unknown>).flagsmith = flagsmith;
  }
  if (initPromise) return initPromise;

  const lab = readLabState();
  const environmentID = getEnvironmentKey();
  const identity = resolveInitialIdentity();

  // Keepalive fetch ensures browser delivers exit flushes on tab close (verified in Phase 0 Spike S4)
  const keepaliveFetch = (url: RequestInfo | URL, opts?: RequestInit) =>
    window.fetch(url, { ...(opts || {}), keepalive: true });

  const loseOnExit = lab.isActive('B7');
  const flushInterval = loseOnExit ? 10000 : 1500;

  if (!loseOnExit && !exitHandlersAttached && typeof window !== 'undefined') {
    exitHandlersAttached = true;
    const handleFlush = () => {
      void flagsmith.flushEvents();
    };
    window.addEventListener('pagehide', handleFlush);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') handleFlush();
    });
  }

  initPromise = flagsmith
    .init({
      environmentID: environmentID || 'missing-env-key',
      api: getApiUrl(),
      identity,
      cacheFlags: true,
      enableEvents: true,
      ...(loseOnExit ? {} : { fetch: keepaliveFetch }),
      eventProcessorConfig: {
        eventsApiUrl: getEventsApiUrl(),
        flushInterval,
      },
      onChange: () => {
        onUpdate();
      },
    })
    .catch((err) => {
      console.error('Brewbox Flagsmith init error:', err);
      onUpdate();
    });

  return initPromise;
}

export { flagsmith };
