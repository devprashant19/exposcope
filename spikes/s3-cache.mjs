import { chromium } from 'playwright';
import { loadFlagsmithEnv, startHarnessServer, ensureSpikeExperiment } from './shared.mjs';

export async function runSpikeS3() {
  const cfg = loadFlagsmithEnv();
  await ensureSpikeExperiment(cfg);

  const harness = await startHarnessServer(
    () => `<!doctype html>
<html><body>
<div id="render">init</div>
<script type="module">
  import flagsmith from '/sdk.mjs';
  window.__events = [];
  flagsmith.init({
    environmentID: ${JSON.stringify(cfg.envKey)},
    api: ${JSON.stringify(cfg.apiUrl)},
    identity: 'spike-cache-1',
    cacheFlags: true,
    enableEvents: true,
    eventProcessorConfig: { eventsApiUrl: 'http://localhost:8000/api/', flushInterval: 300 },
    onChange: (_oldFlags, _params) => {
      const f = flagsmith.getExperimentFlag('spike_flag');
      window.__events.push({
        t: Math.round(performance.now()),
        source: flagsmith.loadingState?.source,
        loadingState: { ...flagsmith.loadingState },
        variant: f?.variant
      });
      document.getElementById('render').textContent = JSON.stringify(window.__events);
    }
  });
</script>
</body></html>`,
  );

  const browser = await chromium.launch();
  try {
    const context = await browser.newContext();
    const page = await context.newPage();

    // First visit: populates localStorage cache
    await page.goto(harness.url);
    await page.waitForFunction(() =>
      (window.__events || []).some((e) => e.loadingState?.source === 'SERVER'),
    );
    const cacheKeys = await page.evaluate(() =>
      Object.keys(localStorage).filter((k) => k.startsWith('FLAGSMITH_DB_')),
    );

    // Second visit: delay flags/identities fetch by 2500ms, track when exposure POST arrives
    const posts = [];
    const navStart = Date.now();
    await page.route('**/api/v1/identities/**', async (route) => {
      await new Promise((r) => setTimeout(r, 2500));
      await route.continue();
    });
    await page.route('**/api/v1/flags/**', async (route) => {
      await new Promise((r) => setTimeout(r, 2500));
      await route.continue();
    });
    await page.route('**/v1/events', async (route) => {
      posts.push({ elapsedMs: Date.now() - navStart, body: route.request().postDataJSON() });
      await route.continue();
    });

    await page.goto(harness.url);
    // Wait 1200ms (cache should have fired, server still delayed)
    await page.waitForTimeout(1200);
    const beforeServer = {
      renders: await page.evaluate(() => window.__events),
      postsSoFar: posts.length,
    };

    // Wait for server response + flush
    await page.waitForFunction(
      () => (window.__events || []).some((e) => e.loadingState?.source === 'SERVER'),
      {
        timeout: 8000,
      },
    );
    await page.waitForTimeout(600);

    const afterServer = {
      renders: await page.evaluate(() => window.__events),
      postsTotal: posts.length,
      firstPostMs: posts[0]?.elapsedMs ?? null,
    };

    const cacheRenderOccurred = beforeServer.renders.some(
      (r) => r.loadingState?.source === 'CACHE',
    );
    const exposureSkippedOnCache = beforeServer.postsSoFar === 0;
    const exposureSentAfterServer =
      afterServer.postsTotal >= 1 && (afterServer.firstPostMs ?? 0) >= 2400;

    return {
      spike: 'S3',
      pass: cacheRenderOccurred && exposureSkippedOnCache && exposureSentAfterServer,
      cacheKeys,
      beforeServer,
      afterServer,
    };
  } finally {
    await browser.close();
    await harness.close();
  }
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}`) {
  runSpikeS3().then((r) => {
    console.log(JSON.stringify(r, null, 2));
    if (!r.pass) process.exit(1);
  });
}
