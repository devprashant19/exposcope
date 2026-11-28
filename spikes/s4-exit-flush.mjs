import { chromium } from 'playwright';
import { loadFlagsmithEnv, startHarnessServer, ensureSpikeExperiment } from './shared.mjs';

async function runBounceScenario(cfg, mode) {
  // mode: 'none' | 'nav-xhr' | 'nav-keepalive' | 'close-keepalive' | 'vischange-event'
  const routed = [];
  const rawRequests = [];
  const identity = `spike-exit-${mode}-${Date.now()}`;

  const harness = await startHarnessServer((u) => {
    if (u.pathname === '/next') return '<!doctype html><html><body>next</body></html>';
    return `<!doctype html>
<html><body>
<div id="done">pending</div>
<script type="module">
  import { createFlagsmithInstance } from '/sdk.mjs';
  (async () => {
    const mode = ${JSON.stringify(mode)};
    const customFetch = (url, opts) => {
      if (mode.includes('keepalive')) {
        return window.fetch(url, { ...(opts || {}), keepalive: true });
      }
      return window.fetch(url, opts);
    };

    const fs = createFlagsmithInstance();
    await fs.init({
      environmentID: ${JSON.stringify(cfg.envKey)},
      api: ${JSON.stringify(cfg.apiUrl)},
      identity: ${JSON.stringify(identity)},
      enableEvents: true,
      ...(mode.includes('keepalive') ? { fetch: customFetch } : {}),
      eventProcessorConfig: { eventsApiUrl: 'http://localhost:8000/api/', flushInterval: 10000 }
    });
    fs.getExperimentFlag('spike_flag');
    window.__fs = fs;
    if (mode !== 'none') {
      const flush = () => { void fs.flushEvents(); };
      window.addEventListener('pagehide', flush);
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') flush();
      });
    }
    document.getElementById('done').textContent = 'ready';
  })();
</script>
</body></html>`;
  });

  const browser = await chromium.launch();
  try {
    const context = await browser.newContext();
    await context.route('**/v1/events', async (route) => {
      routed.push(route.request().postDataJSON());
      await route.continue();
    });
    const page = await context.newPage();
    page.on('request', (req) => {
      if (req.url().includes('/v1/events')) rawRequests.push(req.method());
    });
    await page.goto(harness.url);
    await page.waitForFunction(() => document.getElementById('done')?.textContent === 'ready');
    await page.waitForTimeout(1000);

    if (mode === 'close-keepalive') {
      await page.close({ runBeforeUnload: true });
    } else if (mode === 'vischange-event') {
      await page.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await page.waitForTimeout(400);
    } else {
      await page.goto(`${harness.url}/next`);
    }
    await new Promise((r) => setTimeout(r, 800));
    await context.close();

    const events = routed
      .flatMap((p) => (Array.isArray(p) ? p : Array.isArray(p?.events) ? p.events : []))
      .filter((e) => e.event === '$flag_exposure');
    return { mode, identity, routedCount: events.length, rawReqCount: rawRequests.length };
  } finally {
    await browser.close();
    await harness.close();
  }
}

export async function runSpikeS4() {
  const cfg = loadFlagsmithEnv();
  await ensureSpikeExperiment(cfg);

  const none = await runBounceScenario(cfg, 'none');
  const navXhr = await runBounceScenario(cfg, 'nav-xhr');
  const navKeepalive = await runBounceScenario(cfg, 'nav-keepalive');
  const closeKeepalive = await runBounceScenario(cfg, 'close-keepalive');
  const vischangeEvent = await runBounceScenario(cfg, 'vischange-event');

  return {
    spike: 'S4',
    pass:
      none.routedCount === 0 &&
      (navXhr.routedCount >= 1 || navKeepalive.routedCount >= 1 || vischangeEvent.routedCount >= 1),
    none,
    navXhr,
    navKeepalive,
    closeKeepalive,
    vischangeEvent,
  };
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}`) {
  runSpikeS4().then((r) => {
    console.log(JSON.stringify(r, null, 2));
    if (!r.pass) process.exit(1);
  });
}
