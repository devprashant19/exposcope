/**
 * @module @exposcope/core/crawl/crawler
 * What: Playwright session runner driving identities across profiles, capturing events, flags fetches,
 *       visibility timelines, CDP screencast frames, X-ray screenshots, and console logs.
 * Why: Produces ordered `Session` timelines (`sessions.ndjson`) without manual test authoring.
 * Flagsmith source: Intercepts `POST .../v1/events` (`{ events: [...] }`), `.../identities/`, `.../flags/`,
 *                   and tests two-phase natural vs `flushEvents()` termination.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  chromium,
  firefox,
  webkit,
  type Browser,
  type BrowserContext,
  type Page,
} from 'playwright';
import { parseEventBatchBody, parseFlagsPayload, toCapturedEvents } from '../capture/events.js';
import type { ExposcopeConfig, JourneyStep } from '../config.js';
import type {
  CapturedEvent,
  ConsoleRecord,
  ExperimentContext,
  FlagsFetchRecord,
  FlagsSource,
  Frame,
  PlannedIdentity,
  ProfileName,
  SdkTrace,
  Session,
  VisibilitySample,
} from '../model.js';
import { redactKnownSecrets } from '../redact.js';
import { buildVisibilityInitScript } from './inject/visibilityScript.js';
import { applyNetworkProfile, executeProfileBehavior, getProfileSpec } from './profiles.js';

/** flagsmith-js-client `DEFAULT_FLUSH_INTERVAL` (10 s) plus margin: the longest a buffered event waits for the SDK timer. */
export const SDK_TIMER_FLUSH_WAIT_MS = 10_500;

export type BrowserName = 'chromium' | 'firefox' | 'webkit';

export interface CrawlOptions {
  runId: string;
  cfg: ExposcopeConfig;
  experiments: ExperimentContext[];
  planned: PlannedIdentity[];
  profiles: ProfileName[];
  browser?: BrowserName;
  outputDir?: string;
  xray?: boolean;
  queryExtra?: string;
  markerlessSelectors?: Record<string, string>;
  onProgress?: (session: Session, completed: number, total: number) => void;
}

export function buildIdentityUrl(
  baseUrl: string,
  route: string,
  param: string,
  identity: string,
  queryExtra?: string,
): string {
  const url = new URL(baseUrl);
  const cleanRoute = route.startsWith('/') ? route : `/${route}`;
  url.pathname = `${url.pathname.replace(/\/+$/, '')}${cleanRoute}`;
  url.searchParams.set(param, identity);
  if (queryExtra) {
    const extra = new URLSearchParams(queryExtra.replace(/^\?/, ''));
    for (const [k, v] of extra.entries()) {
      url.searchParams.set(k, v);
    }
  }
  return url.toString();
}

export async function applyIdentityAdapter(
  context: BrowserContext,
  page: Page,
  cfg: ExposcopeConfig,
  route: string,
  identity: string,
  queryExtra?: string,
): Promise<string> {
  const adapter = cfg.app.identity;
  const targetUrl = new URL(cfg.app.baseUrl);
  const cleanRoute = route.startsWith('/') ? route : `/${route}`;
  targetUrl.pathname = `${targetUrl.pathname.replace(/\/+$/, '')}${cleanRoute}`;
  if (queryExtra) {
    const extra = new URLSearchParams(queryExtra.replace(/^\?/, ''));
    for (const [k, v] of extra.entries()) {
      targetUrl.searchParams.set(k, v);
    }
  }

  switch (adapter.adapter) {
    case 'query':
      targetUrl.searchParams.set(adapter.param ?? 'fs_identity', identity);
      break;
    case 'localStorage':
      await context.addInitScript(
        ([k, v]) => {
          localStorage.setItem(k, v);
        },
        [adapter.key ?? 'bb_uid', identity] as const,
      );
      break;
    case 'cookie':
      await context.addCookies([
        {
          name: adapter.cookieName ?? 'fs_id',
          value: identity,
          url: targetUrl.origin,
        },
      ]);
      break;
    case 'sdk':
    case 'custom':
      // Applied after page load via page.evaluate
      void page;
      break;
  }

  return targetUrl.toString();
}

async function runPostLoadIdentityHook(
  page: Page,
  cfg: ExposcopeConfig,
  identity: string,
): Promise<void> {
  if (cfg.app.identity.adapter === 'sdk') {
    await page.evaluate(async (id) => {
      const fs = (window as unknown as { flagsmith?: { identify: (id: string) => Promise<void> } })
        .flagsmith;
      if (fs?.identify) await fs.identify(id);
    }, identity);
  } else if (cfg.app.identity.adapter === 'custom' && cfg.app.identity.customSnippet) {
    const snippet = cfg.app.identity.customSnippet.replace(/\{\{identity\}\}/g, identity);
    await page.evaluate((code) => {
      new Function(code)();
    }, snippet);
  }
}

async function runJourney(
  page: Page,
  cfg: ExposcopeConfig,
  steps: JourneyStep[] | undefined,
  navStart: number,
  userActions: { t: number; type: string; selector?: string }[],
): Promise<void> {
  if (!steps || steps.length === 0) return;
  for (const step of steps) {
    const t = Date.now() - navStart;
    if ('goto' in step) {
      const base = cfg.app.baseUrl.replace(/\/+$/, '');
      const dest = step.goto.startsWith('http')
        ? step.goto
        : `${base}${step.goto.startsWith('/') ? step.goto : `/${step.goto}`}`;
      userActions.push({ t, type: 'goto', selector: dest });
      await page.goto(dest, { waitUntil: 'domcontentloaded' });
    } else if ('waitFor' in step) {
      await page.waitForSelector(step.waitFor, { timeout: 10000 }).catch(() => {});
    } else if ('waitMs' in step) {
      await page.waitForTimeout(step.waitMs);
    } else if ('click' in step) {
      userActions.push({ t, type: 'click', selector: step.click });
      await page
        .locator(step.click)
        .first()
        .click({ timeout: 5000 })
        .catch(() => {});
    } else if ('fill' in step) {
      userActions.push({ t, type: 'fill', selector: step.fill.selector });
      await page
        .locator(step.fill.selector)
        .first()
        .fill(step.fill.value)
        .catch(() => {});
    } else if ('scroll' in step) {
      userActions.push({ t, type: 'scroll' });
      await page.evaluate((frac) => {
        const max = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
        window.scrollTo({ top: Math.round(max * frac), behavior: 'instant' });
      }, step.scroll);
    }
  }
}

async function crawlSingleSession(params: {
  browser: Browser;
  runId: string;
  sessionIndex: number;
  cfg: ExposcopeConfig;
  exp: ExperimentContext;
  identity: PlannedIdentity;
  profile: ProfileName;
  runDir: string;
  xray: boolean;
  saveScreenshots: boolean;
  queryExtra?: string;
  markerlessSelectors?: Record<string, string>;
}): Promise<Session> {
  const {
    browser,
    runId,
    sessionIndex,
    cfg,
    exp,
    identity,
    profile,
    runDir,
    xray,
    saveScreenshots,
    queryExtra,
    markerlessSelectors,
  } = params;
  const spec = getProfileSpec(profile);
  const sessionId = `${identity.id}-${exp.feature}-${profile}-${sessionIndex}`;
  const secrets = [cfg.flagsmith.environment, cfg.flagsmith.apiKey ?? ''].filter(Boolean);

  const contextOptions =
    browser.browserType().name() === 'firefox' && 'isMobile' in spec.contextOptions
      ? (({ isMobile: _drop, ...rest }) => rest)(spec.contextOptions)
      : spec.contextOptions;
  const context = await browser.newContext(contextOptions);
  const events: CapturedEvent[] = [];
  const flagsFetches: FlagsFetchRecord[] = [];
  const consoleLogs: ConsoleRecord[] = [];
  const frames: Frame[] = [];
  const userActions: { t: number; type: string; selector?: string }[] = [];

  let currentPhase: 'natural' | 'flush' = 'natural';
  let navStart = Date.now();
  let hadCachedFlagsAtLoad = false;
  let cacheStorageKeys: string[] = [];
  let screenshots: Session['screenshots'] | undefined;
  let capturedExposureScreenshot = false;

  const initScript = buildVisibilityInitScript({
    visibleRatio: cfg.thresholds.visibleRatio,
    visibleMs: cfg.thresholds.visibleMs,
    xray,
    markerlessSelectors,
  });
  await context.addInitScript(initScript);

  const attachListeners = async (page: Page, delayFlagsMs = 0) => {
    await applyNetworkProfile(context, page, spec);

    page.on('console', (msg) => {
      const text = msg.text();
      if (/flagsmith|events:|refused to connect|content security policy/i.test(text)) {
        consoleLogs.push({
          t: Math.max(0, Date.now() - navStart),
          level: msg.type(),
          text: redactKnownSecrets(text, secrets),
        });
      }
    });

    page.on('requestfailed', (req) => {
      if (req.url().includes('/v1/events')) {
        const body = req.postDataJSON();
        const raw = parseEventBatchBody(body);
        events.push(
          ...toCapturedEvents(raw, {
            sentAt: Date.now(),
            phase: currentPhase,
            delivered: false,
            error: req.failure()?.errorText || 'request_failed',
          }),
        );
      }
    });

    await page.route('**/v1/events', async (route) => {
      const req = route.request();
      const raw = parseEventBatchBody(req.postDataJSON());
      const sentAt = Date.now();

      if (spec.isBlocker) {
        events.push(
          ...toCapturedEvents(raw, {
            sentAt,
            phase: currentPhase,
            delivered: false,
            error: 'net::ERR_BLOCKED_BY_CLIENT',
          }),
        );
        await route.abort('blockedbyclient');
        return;
      }

      const responsePromise = page
        .waitForResponse((res) => res.url().includes('/v1/events') && res.request() === req, {
          timeout: 3000,
        })
        .catch(() => null);
      await route.continue();
      const res = await responsePromise;
      const status = res?.status();
      const delivered = status !== undefined ? status >= 200 && status < 300 : true;
      const captured = toCapturedEvents(raw, {
        sentAt,
        phase: currentPhase,
        delivered,
        status,
        ...(status !== undefined && status >= 400 ? { error: `HTTP ${status}` } : {}),
      });
      events.push(...captured);

      for (const ev of captured) {
        if (ev.event === '$flag_exposure' && ev.feature_name) {
          await page
            .evaluate(
              ({ feat, val, ts }) => {
                (
                  window as unknown as {
                    __exposcope?: {
                      setExposureState: (
                        f: string,
                        e: boolean,
                        v?: string | null,
                        t?: number,
                      ) => void;
                    };
                  }
                ).__exposcope?.setExposureState(feat, true, val, ts);
              },
              { feat: ev.feature_name, val: ev.value, ts: ev.sentAt },
            )
            .catch(() => {});

          if (saveScreenshots && xray && !capturedExposureScreenshot) {
            capturedExposureScreenshot = true;
            const shotDir = path.join(runDir, 'screenshots');
            fs.mkdirSync(shotDir, { recursive: true });
            const atExpPath = path.join(shotDir, `${sessionId}-at-exposure.png`);
            await page.screenshot({ path: atExpPath }).catch(() => {});
            screenshots = {
              ...(screenshots ?? {}),
              atExposure: path.relative(runDir, atExpPath).replace(/\\/g, '/'),
            };
          }
        }
      }
    });

    const handleFlagsRoute = async (route: Parameters<Parameters<Page['route']>[1]>[0]) => {
      if (delayFlagsMs > 0) {
        await new Promise((r) => setTimeout(r, delayFlagsMs));
      }
      const req = route.request();
      const responsePromise = page
        .waitForResponse((res) => res.request() === req, { timeout: 6000 })
        .catch(() => null);
      await route.continue();
      const res = await responsePromise;
      if (res) {
        try {
          const payload = await res.json();
          flagsFetches.push({
            t: Math.max(0, Date.now() - navStart),
            url: req.url(),
            status: res.status(),
            source: 'server',
            flags: parseFlagsPayload(payload),
          });
        } catch {
          // ignore non-json
        }
      }
    };

    await page.route('**/api/v1/identities/**', handleFlagsRoute);
    await page.route('**/api/v1/flags/**', handleFlagsRoute);
  };

  try {
    let page = await context.newPage();
    if (spec.isRepeatVisit) {
      // Visit 1: warm cache in localStorage (`FLAGSMITH_DB_*`)
      await attachListeners(page, 0);
      const url1 = await applyIdentityAdapter(
        context,
        page,
        cfg,
        exp.route,
        identity.id,
        queryExtra,
      );
      // Warm-up only needs flags cached; don't let a never-idle page (polling, retries, HMR socket) fail the run
      try {
        await page.goto(url1, { waitUntil: 'networkidle', timeout: 15000 });
      } catch (err) {
        if ((err as Error)?.name !== 'TimeoutError') throw err;
        await page.waitForLoadState('load').catch(() => {});
      }
      await runPostLoadIdentityHook(page, cfg, identity.id);
      await page.waitForTimeout(700);
      await page.close();

      // Clear visit 1 recordings before measuring visit 2 (repeat-visit with delayed server response)
      events.length = 0;
      flagsFetches.length = 0;
      consoleLogs.length = 0;
      page = await context.newPage();
      navStart = Date.now();
      await attachListeners(page, 2500);
    } else {
      await attachListeners(page, 0);
    }

    // Optional CDP screencast for flicker/frame capture when saveScreenshots is enabled
    let cdpSession: Awaited<ReturnType<BrowserContext['newCDPSession']>> | null = null;
    let lastHash = '';
    if (saveScreenshots) {
      try {
        cdpSession = await context.newCDPSession(page);
        const framesDir = path.join(runDir, 'frames', sessionId);
        fs.mkdirSync(framesDir, { recursive: true });
        await cdpSession.send('Page.startScreencast', {
          format: 'png',
          everyNthFrame: 2,
          maxWidth: 640,
        });
        cdpSession.on('Page.screencastFrame', (ev) => {
          const buf = Buffer.from(ev.data, 'base64');
          const hash = crypto.createHash('sha1').update(buf).digest('hex').slice(0, 12);
          if (hash !== lastHash && frames.length < 15) {
            lastHash = hash;
            const relT = Math.max(0, Date.now() - navStart);
            const fPath = path.join(framesDir, `${relT}.png`);
            fs.writeFileSync(fPath, buf);
            frames.push({
              t: relT,
              path: path.relative(runDir, fPath).replace(/\\/g, '/'),
              regionHash: hash,
            });
          }
          void cdpSession
            ?.send('Page.screencastFrameAck', { sessionId: ev.sessionId })
            .catch(() => {});
        });
      } catch {
        // Screencast best effort
      }
    }

    const contractItem = cfg.experiments.find((e) => e.feature === exp.feature);
    const targetUrl = await applyIdentityAdapter(
      context,
      page,
      cfg,
      exp.route,
      identity.id,
      queryExtra,
    );
    navStart = Date.now();
    await page.goto(targetUrl, { waitUntil: 'domcontentloaded' });
    await runPostLoadIdentityHook(page, cfg, identity.id);

    // Inspect cached Flagsmith DB keys right after initial navigation
    const cacheInfo = await page
      .evaluate(() => {
        const keys = Object.keys(localStorage).filter((k) => k.startsWith('FLAGSMITH_DB_'));
        return { keys };
      })
      .catch(() => ({ keys: [] }));
    cacheStorageKeys = cacheInfo.keys;
    hadCachedFlagsAtLoad = cacheStorageKeys.length > 0;

    // Wait briefly for initial render/network settle unless repeat-visit intentionally tests delayed server
    if (!spec.isRepeatVisit) {
      await page.waitForLoadState('networkidle', { timeout: 4000 }).catch(() => {});
    } else {
      await page.waitForTimeout(800);
    }

    await runJourney(page, cfg, contractItem?.journey, navStart, userActions);
    await executeProfileBehavior(page, profile, cfg.app.consentRejectSelector);

    if (spec.isRepeatVisit) {
      await page.waitForTimeout(800);
    }

    // Two-phase termination: snapshot natural events, then force flush unless bounce-3s
    if (!spec.isBounce) {
      currentPhase = 'flush';
      const flushedViaSdk = await page
        .evaluate(async () => {
          const fs = (window as unknown as { flagsmith?: { flushEvents?: () => Promise<void> } })
            .flagsmith;
          if (fs?.flushEvents) {
            await fs.flushEvents();
            return true;
          }
          return false;
        })
        .catch(() => false);
      if (!flushedViaSdk) {
        // The default `@flagsmith/flagsmith` browser singleton assigns `window.flagsmith`, but an app that builds
        // its own instance (`createFlagsmithInstance()`) has no global, so flushEvents() is unreachable. Wait for
        // the SDK's own flush timer instead (a setInterval, so the next tick is at most one interval away);
        // otherwise exposures still buffered at session end would be misread as missing (XS-02).
        await page
          .waitForRequest((r) => r.method() === 'POST' && r.url().includes('/v1/events'), {
            timeout: SDK_TIMER_FLUSH_WAIT_MS,
          })
          .catch(() => {});
      }
      await page.waitForTimeout(350);
    }

    if (saveScreenshots) {
      const shotDir = path.join(runDir, 'screenshots');
      fs.mkdirSync(shotDir, { recursive: true });
      const fullPath = path.join(shotDir, `${sessionId}-full.png`);
      await page.screenshot({ path: fullPath, fullPage: true }).catch(() => {});
      screenshots = {
        ...(screenshots ?? {}),
        fullPage: path.relative(runDir, fullPath).replace(/\\/g, '/'),
        ...(xray ? { xrayOverlay: path.relative(runDir, fullPath).replace(/\\/g, '/') } : {}),
      };
    }

    if (cdpSession) {
      await cdpSession.send('Page.stopScreencast').catch(() => {});
    }

    const visibility = (await page
      .evaluate(() => {
        return (
          (
            window as unknown as { __exposcope?: { samples: () => VisibilitySample[] } }
          ).__exposcope?.samples() ?? []
        );
      })
      .catch(() => [])) as VisibilitySample[];

    // SDK call tracer (installed by the init script when the app assigns window.flagsmith)
    const sdkTrace = (await page
      .evaluate(() => {
        return (
          (
            window as unknown as { __exposcope?: { sdkTrace?: () => SdkTrace } }
          ).__exposcope?.sdkTrace?.() ?? null
        );
      })
      .catch(() => null)) as SdkTrace | null;

    const endedAt = Date.now();
    const flagsSource: FlagsSource =
      flagsFetches.some((f) => f.source === 'server' && f.status < 400) && !hadCachedFlagsAtLoad
        ? 'server'
        : hadCachedFlagsAtLoad &&
            (visibility[0]?.firstPaint ?? Infinity) < (flagsFetches[0]?.t ?? Infinity)
          ? 'cache'
          : flagsFetches.some((f) => f.source === 'server' && f.status < 400)
            ? 'server'
            : hadCachedFlagsAtLoad
              ? 'cache'
              : 'unknown';

    return {
      sessionId,
      runId,
      identity,
      profile,
      route: exp.route,
      flagsSource,
      hadCachedFlagsAtLoad,
      cacheStorageKeys,
      flagsFetches,
      events,
      visibility,
      frames,
      console: consoleLogs,
      screenshots,
      startedAt: navStart,
      endedAt,
      navigationStartMs: navStart,
      userActions,
      ...(sdkTrace ? { sdkTrace } : {}),
    };
  } finally {
    await context.close();
  }
}

export async function crawlSessions(opts: CrawlOptions): Promise<Session[]> {
  const runDir = opts.outputDir ?? path.resolve('.exposcope', 'runs', opts.runId);
  fs.mkdirSync(runDir, { recursive: true });

  const tasks: {
    exp: ExperimentContext;
    identity: PlannedIdentity;
    profile: ProfileName;
    saveScreenshots: boolean;
  }[] = [];
  const screenshotSeen = new Set<string>();

  for (const exp of opts.experiments) {
    const expIdentities = opts.planned.filter((p) => p.feature === exp.feature);
    for (const identity of expIdentities) {
      for (const profile of opts.profiles) {
        // Save screenshots for the first identity per (feature, variant, profile) to keep reports < 15 MB
        const key = `${exp.feature}:${identity.expected}:${profile}`;
        const saveScreenshots = !screenshotSeen.has(key);
        screenshotSeen.add(key);
        tasks.push({ exp, identity, profile, saveScreenshots });
      }
    }
  }

  const concurrency = Math.max(1, opts.cfg.plan.concurrency ?? 8);
  const engine =
    opts.browser === 'firefox' ? firefox : opts.browser === 'webkit' ? webkit : chromium;
  let browser: Browser;
  try {
    browser = await engine.launch();
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    if (
      msg.includes("Executable doesn't exist") ||
      msg.includes('playwright install') ||
      msg.includes('browserType.launch')
    ) {
      const browserName = opts.browser ?? 'chromium';
      const friendlyErr = new Error(
        `Playwright ${browserName} is missing.\nRun: npx playwright install ${browserName}`,
      );
      (friendlyErr as unknown as { cause: unknown }).cause = err;
      throw friendlyErr;
    }
    throw err;
  }
  const sessions: Session[] = new Array(tasks.length);
  let cursor = 0;
  let completed = 0;

  try {
    const workers = Array.from({ length: Math.min(concurrency, tasks.length) }, async () => {
      while (cursor < tasks.length) {
        const idx = cursor++;
        const task = tasks[idx]!;
        const s = await crawlSingleSession({
          browser,
          runId: opts.runId,
          sessionIndex: idx + 1,
          cfg: opts.cfg,
          exp: task.exp,
          identity: task.identity,
          profile: task.profile,
          runDir,
          xray: opts.xray ?? true,
          saveScreenshots: task.saveScreenshots,
          queryExtra: opts.queryExtra,
          markerlessSelectors: opts.markerlessSelectors,
        });
        sessions[idx] = s;
        completed++;
        opts.onProgress?.(s, completed, tasks.length);
      }
    });
    await Promise.all(workers);
  } finally {
    await browser.close();
  }

  const ndjsonPath = path.join(runDir, 'sessions.ndjson');
  fs.writeFileSync(ndjsonPath, sessions.map((s) => JSON.stringify(s)).join('\n') + '\n', 'utf8');
  return sessions;
}
