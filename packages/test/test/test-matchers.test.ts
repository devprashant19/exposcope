/**
 * @module @exposcope/test/test
 * What: Unit tests verifying `capturePageExposures` and Playwright custom matchers with a minimal mock Page.
 * Why: Validates matcher pass/fail semantics without requiring a live Flagsmith server during unit CI.
 * Flagsmith source: Matches `{ events: [...] }` Flagsmith POST `/v1/events` batch format.
 */

import { describe, expect, it, vi } from 'vitest';
import { capturePageExposures, exposureMatchers } from '../src/index.js';
import type { Page } from '@playwright/test';

function createMockPage(elementRatio = 0.9) {
  const listeners = new Map<string, ((...args: unknown[]) => void)[]>();
  const page = {
    on: (ev: string, fn: (...args: unknown[]) => void) => {
      const list = listeners.get(ev) ?? [];
      list.push(fn);
      listeners.set(ev, list);
    },
    off: (ev: string, fn: (...args: unknown[]) => void) => {
      const list = listeners.get(ev) ?? [];
      listeners.set(
        ev,
        list.filter((x) => x !== fn),
      );
    },
    locator: () => {
      const item = {
        count: async () => 1,
        boundingBox: async () => ({ x: 0, y: 0, width: 200, height: 60 }),
        scrollIntoViewIfNeeded: async () => undefined,
      };
      return {
        ...item,
        first: () => item,
        nth: () => item,
      };
    },
    waitForTimeout: async () => undefined,
    evaluate: async (fn: (arg?: unknown) => unknown) => {
      // Handle triggerExitFlush vs visibility query cleanly
      if (fn.length === 0) return undefined;
      return { found: elementRatio >= 0, inViewportRatio: elementRatio };
    },
    emitRequest: (body: unknown) => {
      const req = {
        method: () => 'POST',
        url: () => 'http://localhost:8000/api/v1/events/',
        postDataJSON: () => body,
        postData: () => JSON.stringify(body),
      };
      for (const fn of listeners.get('request') ?? []) {
        fn(req);
      }
    },
  };
  return page as unknown as Page & { emitRequest: (body: unknown) => void };
}

describe('@exposcope/test matchers', () => {
  it('captures $flag_exposure and seen_<feature> batches and satisfies toRecordExposureWhenVisible', async () => {
    const page = createMockPage(0.95);
    const capture = capturePageExposures(page);

    page.emitRequest({
      events: [
        {
          event: '$flag_exposure',
          feature_name: 'free_shipping_banner',
          identifier: 'xs-1',
          value: 'banner',
        },
        { event: 'seen_free_shipping_banner', feature_name: null, identifier: 'xs-1', value: 1 },
      ],
    });

    expect(capture.hasExposureFor('free_shipping_banner')).toBe(true);
    expect(capture.getSeenEvents()).toHaveLength(1);

    const visRes = await exposureMatchers.toRecordExposureWhenVisible(
      { page, capture },
      'free_shipping_banner',
      { dwellMs: 1, timeoutMs: 20 },
    );
    expect(visRes.pass).toBe(true);
    capture.dispose();
  });

  it('detects premature exposure when element is below fold in toRecordExposureBeforeVisible', async () => {
    const page = createMockPage(0.0);
    const capture = capturePageExposures(page);
    page.emitRequest({
      events: [
        {
          event: '$flag_exposure',
          feature_name: 'checkout_cta_copy',
          identifier: 'xs-2',
          value: 'urgent',
        },
      ],
    });

    const beforeRes = await exposureMatchers.toRecordExposureBeforeVisible(
      { page, capture },
      'checkout_cta_copy',
    );
    expect(beforeRes.pass).toBe(true);
    capture.dispose();
  });

  it('validates exit flush delivery in toFlushExposuresOnExit', async () => {
    const page = createMockPage(1.0);
    const capture = capturePageExposures(page);
    const origTrigger = capture.triggerExitFlush;
    capture.triggerExitFlush = vi.fn(async () => {
      await origTrigger(1).catch(() => undefined);
      page.emitRequest({
        events: [
          {
            event: '$flag_exposure',
            feature_name: 'free_shipping_banner',
            identifier: 'xs-3',
            value: 'control',
          },
        ],
      });
    });

    const flushRes = await exposureMatchers.toFlushExposuresOnExit(
      { page, capture },
      'free_shipping_banner',
      { waitMs: 1 },
    );
    expect(flushRes.pass).toBe(true);
    capture.dispose();
  });
});
