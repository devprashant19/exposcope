/**
 * @module @exposcope/seen/test
 * What: Unit tests for `trackSeen` and `recordSeenEvent` covering dwell gating, dedupe, and guards.
 * Why: Ensures U1 Exposcope Seen telemetry never fires prematurely, twice, or on cached stale flags.
 * Flagsmith source: `flagsmith-core.ts` (`trackEvent`, `loadingState.source`, `experiment.inExperiment`).
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  recordSeenEvent,
  resetSeenCacheForTests,
  trackSeen,
  type FlagsmithSeenClient,
} from '../src/index.js';

function createMockClient(overrides: Partial<FlagsmithSeenClient> = {}): {
  client: FlagsmithSeenClient;
  tracked: { event: string; opts?: Record<string, unknown> }[];
} {
  const tracked: { event: string; opts?: Record<string, unknown> }[] = [];
  const client: FlagsmithSeenClient = {
    identity: 'xs-run1-001',
    loadingState: { source: 'SERVER' },
    getAllFlags: () => ({
      free_shipping_banner: {
        enabled: true,
        value: 'banner',
        variant: 'banner',
        experiment: { id: 2, inExperiment: true },
      },
    }),
    trackEvent: (event, opts) => {
      tracked.push({ event, opts: opts as Record<string, unknown> });
    },
    ...overrides,
  };
  return { client, tracked };
}

describe('@exposcope/seen', () => {
  afterEach(() => {
    resetSeenCacheForTests();
    vi.restoreAllMocks();
    vi.useRealTimers();
    delete (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver;
  });

  it('rejects reserved $ event prefixes and skips cached flags when requireServerSource=true', () => {
    const { client, tracked } = createMockClient({ loadingState: { source: 'CACHE' } });
    expect(recordSeenEvent(client, 'free_shipping_banner')).toBe(false);
    expect(tracked).toHaveLength(0);

    expect(() =>
      recordSeenEvent(client, 'free_shipping_banner', { eventName: '$bad_event' }),
    ).toThrow(/Invalid eventName/);
  });

  it('emits seen_<feature> once per session/identity/variant when server-sourced', () => {
    const { client, tracked } = createMockClient();
    expect(recordSeenEvent(client, 'free_shipping_banner')).toBe(true);
    expect(recordSeenEvent(client, 'free_shipping_banner')).toBe(false);
    expect(tracked).toHaveLength(1);
    expect(tracked[0]?.event).toBe('seen_free_shipping_banner');
    expect(tracked[0]?.opts).toMatchObject({
      value: 1,
      metadata: { variant: 'banner', experiment_id: 2, exposcope_seen: 1 },
    });
  });

  it('skips non-experiment flags when requireExperiment=true', () => {
    const { client, tracked } = createMockClient({
      getAllFlags: () => ({
        plain_flag: { enabled: true, value: 'on' },
      }),
    });
    expect(recordSeenEvent(client, 'plain_flag')).toBe(false);
    expect(tracked).toHaveLength(0);
    expect(recordSeenEvent(client, 'plain_flag', { requireExperiment: false })).toBe(true);
    expect(tracked).toHaveLength(1);
  });

  it('gates emission on IntersectionObserver dwell >= ms and cancels if scrolled away early', () => {
    vi.useFakeTimers();
    let ioCallback: ((entries: IntersectionObserverEntry[]) => void) | null = null;
    const disconnected = vi.fn();

    class MockIO {
      constructor(cb: (entries: IntersectionObserverEntry[]) => void) {
        ioCallback = cb;
      }
      observe() {}
      disconnect() {
        disconnected();
      }
      unobserve() {}
      takeRecords() {
        return [];
      }
      root = null;
      rootMargin = '';
      thresholds = [0, 0.5, 0.75, 1];
    }
    (globalThis as unknown as { IntersectionObserver: unknown }).IntersectionObserver = MockIO;

    const { client, tracked } = createMockClient();
    const fakeEl = {
      getBoundingClientRect: () => ({ width: 320, height: 80 }),
    } as unknown as Element;

    const cleanup = trackSeen(client, 'free_shipping_banner', fakeEl, { ratio: 0.5, ms: 500 });
    expect(ioCallback).not.toBeNull();

    // Enter viewport then leave at 300ms -> should NOT fire
    ioCallback!([{ isIntersecting: true, intersectionRatio: 0.9 } as IntersectionObserverEntry]);
    vi.advanceTimersByTime(300);
    expect(tracked).toHaveLength(0);

    ioCallback!([{ isIntersecting: false, intersectionRatio: 0.1 } as IntersectionObserverEntry]);
    vi.advanceTimersByTime(400);
    expect(tracked).toHaveLength(0);

    // Stay in viewport for full 500ms -> fires once and disconnects
    ioCallback!([{ isIntersecting: true, intersectionRatio: 0.85 } as IntersectionObserverEntry]);
    vi.advanceTimersByTime(500);
    expect(tracked).toHaveLength(1);
    expect(disconnected).toHaveBeenCalledTimes(1);

    cleanup();
  });
});
