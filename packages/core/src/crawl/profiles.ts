/**
 * @module @exposcope/core/crawl/profiles
 * What: Defines Playwright browser profiles (`no-scroll`, `half`, `full`, `bounce-3s`, `repeat-visit`,
 *       `mobile`, `slow-3g`, `consent-denied`, `blocker`) and their scroll/wait/network behaviors.
 * Why: Reproduces real user conditions (non-scrollers, fast bouncers, mobile layouts, repeat cached loads).
 * Flagsmith source: Targets JS SDK cache (`FLAGSMITH_DB_*`), 10s flush buffer, and mobile components.
 */

import { devices, type BrowserContext, type BrowserContextOptions, type Page } from 'playwright';
import type { ProfileName } from '../model.js';

export interface ProfileBehaviorSpec {
  name: ProfileName;
  contextOptions: BrowserContextOptions;
  isBounce?: boolean;
  isRepeatVisit?: boolean;
  isSlow3G?: boolean;
  isBlocker?: boolean;
  isConsentDenied?: boolean;
}

export function getProfileSpec(profile: ProfileName): ProfileBehaviorSpec {
  switch (profile) {
    case 'no-scroll':
      return {
        name: 'no-scroll',
        contextOptions: { viewport: { width: 1280, height: 800 } },
      };
    case 'half':
      return {
        name: 'half',
        contextOptions: { viewport: { width: 1280, height: 800 } },
      };
    case 'full':
      return {
        name: 'full',
        contextOptions: { viewport: { width: 1280, height: 800 } },
      };
    case 'bounce-3s':
      return {
        name: 'bounce-3s',
        contextOptions: { viewport: { width: 1280, height: 800 } },
        isBounce: true,
      };
    case 'repeat-visit':
      return {
        name: 'repeat-visit',
        contextOptions: { viewport: { width: 1280, height: 800 } },
        isRepeatVisit: true,
      };
    case 'mobile': {
      const iphone = devices['iPhone 14'];
      return {
        name: 'mobile',
        contextOptions: { ...iphone },
      };
    }
    case 'slow-3g':
      return {
        name: 'slow-3g',
        contextOptions: { viewport: { width: 1280, height: 800 } },
        isSlow3G: true,
      };
    case 'consent-denied':
      return {
        name: 'consent-denied',
        contextOptions: { viewport: { width: 1280, height: 800 } },
        isConsentDenied: true,
      };
    case 'blocker':
      return {
        name: 'blocker',
        contextOptions: { viewport: { width: 1280, height: 800 } },
        isBlocker: true,
      };
  }
}

export async function applyNetworkProfile(
  context: BrowserContext,
  page: Page,
  spec: ProfileBehaviorSpec,
): Promise<void> {
  if (spec.isSlow3G) {
    try {
      const cdp = await context.newCDPSession(page);
      await cdp.send('Network.emulateNetworkConditions', {
        offline: false,
        downloadThroughput: (400 * 1024) / 8,
        uploadThroughput: (400 * 1024) / 8,
        latency: 400,
      });
    } catch {
      // CDP network emulation best-effort
    }
  }
}

export async function executeProfileBehavior(
  page: Page,
  profile: ProfileName,
  consentRejectSelector?: string,
): Promise<void> {
  if (profile === 'consent-denied' && consentRejectSelector) {
    try {
      const btn = page.locator(consentRejectSelector).first();
      if (await btn.isVisible({ timeout: 1000 })) {
        await btn.click();
      }
    } catch {
      // optional selector
    }
  }

  switch (profile) {
    case 'no-scroll':
      await page.waitForTimeout(2350);
      break;
    case 'half':
      await page.evaluate(() => {
        const max = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
        window.scrollTo({ top: Math.round(max * 0.45), behavior: 'instant' });
      });
      await page.waitForTimeout(2350);
      break;
    case 'full':
      await page.evaluate(() => {
        const max = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
        window.scrollTo({ top: max, behavior: 'instant' });
      });
      await page.waitForTimeout(2350);
      break;
    case 'bounce-3s':
      await page.waitForTimeout(2600);
      // Simulate user hiding/closing tab so pagehide/visibilitychange exit handlers run
      await page.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
        window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false }));
      });
      await page.waitForTimeout(400);
      break;
    case 'mobile':
      await page.evaluate(() => {
        const max = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
        window.scrollTo({ top: Math.round(max * 0.35), behavior: 'instant' });
      });
      await page.waitForTimeout(2350);
      break;
    case 'repeat-visit':
      await page.waitForTimeout(3000);
      break;
    default:
      await page.evaluate(() => {
        const max = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
        window.scrollTo({ top: Math.round(max * 0.6), behavior: 'instant' });
      });
      await page.waitForTimeout(1800);
      break;
  }
}
