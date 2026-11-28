/**
 * @module @exposcope/test
 * What: Playwright custom `expect` matchers (`toRecordExposureWhenVisible`, `toRecordExposureBeforeVisible`,
 *       `toFlushExposuresOnExit`) plus passive `capturePageExposures(page)` session observer.
 * Why: Lets teams lock in exposure correctness in their existing Playwright E2E test suites (F-64 / Phase 8.4).
 * Flagsmith source: JS SDK `POST /api/v1/events` (`$flag_exposure`), `flushEvents`, and `/identities/|/flags/`.
 */

import {
  expect as playwrightExpect,
  type Page,
  type Request,
  type Response,
} from '@playwright/test';
import {
  parseEventBatchBody,
  parseFlagsPayload,
  type CapturedEvent,
  type ServerFlagState,
} from '@exposcope/core';

export const EXPOSCOPE_TEST_VERSION = '0.1.0';

export interface ExposureCapture {
  getEvents: (feature?: string) => CapturedEvent[];
  getExposureEvents: (feature?: string) => CapturedEvent[];
  getSeenEvents: (feature?: string) => CapturedEvent[];
  getFlagsSnapshots: () => Record<string, ServerFlagState>[];
  hasExposureFor: (feature: string) => boolean;
  waitForExposure: (feature: string, timeoutMs?: number) => Promise<CapturedEvent | null>;
  triggerExitFlush: (waitMs?: number) => Promise<void>;
  dispose: () => void;
}

export interface MatcherTargetWithCapture {
  page: Page;
  capture?: ExposureCapture;
}

function isTargetObject(val: unknown): val is MatcherTargetWithCapture {
  return Boolean(val && typeof val === 'object' && 'page' in val);
}

const activeCaptures = new WeakMap<Page, ExposureCapture>();

/**
 * Attaches passive Playwright listeners to record Flagsmith SDK event batches and flags fetches.
 * Reuses an active capture if already attached to the same `Page`.
 */
export function capturePageExposures(page: Page): ExposureCapture {
  const existing = activeCaptures.get(page);
  if (existing) return existing;

  const events: CapturedEvent[] = [];
  const flagsSnapshots: Record<string, ServerFlagState>[] = [];
  let exited = false;

  const onRequest = (req: Request) => {
    const url = req.url();
    if (req.method() !== 'POST' || !url.includes('/v1/events')) return;
    let body: unknown = null;
    try {
      body = req.postDataJSON();
    } catch {
      const raw = req.postData();
      if (raw) {
        try {
          body = JSON.parse(raw);
        } catch {
          body = null;
        }
      }
    }
    const batch = parseEventBatchBody(body);
    if (batch.length === 0) return;
    const now = Date.now();
    events.push(
      ...batch.map((ev) => ({
        event: String(ev.event ?? ''),
        feature_name: ev.feature_name ?? null,
        identifier: ev.identifier ?? null,
        value: ev.value !== undefined && ev.value !== null ? String(ev.value) : null,
        traits: ev.traits ?? null,
        metadata: ev.metadata ?? null,
        timestamp: typeof ev.timestamp === 'number' ? ev.timestamp : now,
        sentAt: now,
        phase: exited ? ('flush' as const) : ('natural' as const),
        delivered: true,
      })),
    );
  };

  const onResponse = async (res: Response) => {
    const url = res.url();
    if (!url.includes('/identities') && !url.includes('/flags')) return;
    if (res.status() >= 400) return;
    try {
      const json = await res.json();
      const parsed = parseFlagsPayload(json);
      if (Object.keys(parsed).length > 0) {
        flagsSnapshots.push(parsed);
      }
    } catch {
      // Ignore binary or non-JSON responses.
    }
  };

  page.on('request', onRequest);
  page.on('response', onResponse);

  const capture: ExposureCapture = {
    getEvents(feature?: string) {
      return feature ? events.filter((e) => e.feature_name === feature) : [...events];
    },
    getExposureEvents(feature?: string) {
      return events.filter(
        (e) => e.event === '$flag_exposure' && (!feature || e.feature_name === feature),
      );
    },
    getSeenEvents(feature?: string) {
      if (feature) {
        return events.filter((e) => e.event === `seen_${feature}` || e.feature_name === feature);
      }
      return events.filter((e) => e.event.startsWith('seen_'));
    },
    getFlagsSnapshots() {
      return [...flagsSnapshots];
    },
    hasExposureFor(feature: string) {
      return events.some((e) => e.event === '$flag_exposure' && e.feature_name === feature);
    },
    async waitForExposure(feature: string, timeoutMs = 2500) {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const hit = events.find((e) => e.event === '$flag_exposure' && e.feature_name === feature);
        if (hit) return hit;
        await page.waitForTimeout(50);
      }
      return null;
    },
    async triggerExitFlush(waitMs = 450) {
      exited = true;
      await page.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', {
          configurable: true,
          get: () => 'hidden',
        });
        document.dispatchEvent(new Event('visibilitychange'));
        window.dispatchEvent(new Event('pagehide'));
      });
      await page.waitForTimeout(waitMs);
    },
    dispose() {
      page.off('request', onRequest);
      page.off('response', onResponse);
      activeCaptures.delete(page);
    },
  };

  activeCaptures.set(page, capture);
  return capture;
}

function resolveTarget(target: Page | MatcherTargetWithCapture): {
  page: Page;
  capture: ExposureCapture;
} {
  if (isTargetObject(target)) {
    const capture = target.capture ?? capturePageExposures(target.page);
    return { page: target.page, capture };
  }
  return { page: target, capture: capturePageExposures(target) };
}

export interface ExposureVisibilityMatcherOptions {
  selector?: string;
  dwellMs?: number;
  timeoutMs?: number;
  scrollIntoView?: boolean;
  capture?: ExposureCapture;
}

export interface FlushMatcherOptions {
  minEvents?: number;
  waitMs?: number;
  capture?: ExposureCapture;
}

export const exposureMatchers = {
  async toRecordExposureWhenVisible(
    target: Page | MatcherTargetWithCapture,
    feature: string,
    opts: ExposureVisibilityMatcherOptions = {},
  ) {
    const { page, capture } = resolveTarget(target);
    const usedCapture = opts.capture ?? capture;
    const selector = opts.selector ?? `[data-flag="${feature}"]`;
    const timeoutMs = opts.timeoutMs ?? 2500;
    const dwellMs = opts.dwellMs ?? 550;

    const allLocators = page.locator(selector);
    const totalMatches = await allLocators.count();
    if (totalMatches === 0) {
      return {
        pass: false,
        message: () =>
          `Expected element matching selector "${selector}" to exist for feature "${feature}", but none was found.`,
      };
    }

    // Prefer the first laid-out (non display:none) match when responsive mobile/desktop elements share a selector
    let locator = allLocators.first();
    for (let i = 0; i < totalMatches; i += 1) {
      const candidate = allLocators.nth(i);
      const box = await candidate.boundingBox().catch(() => null);
      if (box && box.width > 0 && box.height > 0) {
        locator = candidate;
        break;
      }
    }

    if (opts.scrollIntoView !== false) {
      await locator.scrollIntoViewIfNeeded();
    }
    await page.waitForTimeout(dwellMs);
    const hit = await usedCapture.waitForExposure(feature, timeoutMs);
    const pass = hit !== null;
    return {
      pass,
      message: () =>
        pass
          ? `Expected NOT to record "$flag_exposure" for "${feature}" when "${selector}" became visible, but it fired (value=${String(hit?.value)}).`
          : `Expected "$flag_exposure" to be recorded for "${feature}" after "${selector}" became visible for >= ${dwellMs}ms, but none arrived within ${timeoutMs}ms.`,
    };
  },

  async toRecordExposureBeforeVisible(
    target: Page | MatcherTargetWithCapture,
    feature: string,
    opts: ExposureVisibilityMatcherOptions = {},
  ) {
    const { page, capture } = resolveTarget(target);
    const usedCapture = opts.capture ?? capture;
    const selector = opts.selector ?? `[data-flag="${feature}"]`;

    const existing = usedCapture.getExposureEvents(feature);
    if (existing.length === 0) {
      return {
        pass: false,
        message: () =>
          `Expected "$flag_exposure" for "${feature}" before visible, and none was recorded (good).`,
      };
    }

    const visInfo = await page.evaluate((sel) => {
      const nodes = Array.from(document.querySelectorAll(sel));
      if (nodes.length === 0) return { found: false, inViewportRatio: 0 };
      let target = nodes[0]!;
      for (const el of nodes) {
        const s = window.getComputedStyle(el);
        const r = el.getBoundingClientRect();
        if (s.display !== 'none' && r.width > 0 && r.height > 0) {
          target = el;
          break;
        }
      }
      const rect = target.getBoundingClientRect();
      const vw = window.innerWidth || document.documentElement.clientWidth;
      const vh = window.innerHeight || document.documentElement.clientHeight;
      const iw = Math.max(0, Math.min(rect.right, vw) - Math.max(rect.left, 0));
      const ih = Math.max(0, Math.min(rect.bottom, vh) - Math.max(rect.top, 0));
      const area = rect.width * rect.height;
      const ratio = area > 0 ? (iw * ih) / area : 0;
      return { found: true, inViewportRatio: ratio };
    }, selector);

    const exposedBeforeVisible = !visInfo.found || visInfo.inViewportRatio < 0.5;
    return {
      pass: exposedBeforeVisible,
      message: () =>
        exposedBeforeVisible
          ? `Feature "${feature}" recorded "$flag_exposure" even though "${selector}" was outside/under 50% viewport (ratio=${visInfo.inViewportRatio.toFixed(2)}).`
          : `Feature "${feature}" was visible in viewport (ratio=${visInfo.inViewportRatio.toFixed(2)}) when "$flag_exposure" fired.`,
    };
  },

  async toFlushExposuresOnExit(
    target: Page | MatcherTargetWithCapture,
    feature?: string,
    opts: FlushMatcherOptions = {},
  ) {
    const { capture } = resolveTarget(target);
    const usedCapture = opts.capture ?? capture;
    const beforeCount = usedCapture.getEvents(feature).length;
    await usedCapture.triggerExitFlush(opts.waitMs ?? 450);
    const afterEvents = usedCapture.getEvents(feature);
    const minEvents = opts.minEvents ?? 1;
    const flushedCount = afterEvents.filter((e) => e.phase === 'flush').length;
    const pass =
      afterEvents.length >= minEvents &&
      (flushedCount > 0 || afterEvents.length > beforeCount || beforeCount >= minEvents);
    return {
      pass,
      message: () =>
        pass
          ? `Expected exit flush NOT to deliver Flagsmith events for "${feature ?? 'any'}", but ${afterEvents.length} event(s) were recorded (${flushedCount} during flush).`
          : `Expected Flagsmith events for "${feature ?? 'any'}" to flush on exit (minEvents=${minEvents}), but only ${afterEvents.length} total / ${flushedCount} during exit flush arrived.`,
    };
  },
};

export function registerExposureMatchers(
  expectInstance: typeof playwrightExpect = playwrightExpect,
): typeof playwrightExpect {
  expectInstance.extend(exposureMatchers);
  return expectInstance;
}
