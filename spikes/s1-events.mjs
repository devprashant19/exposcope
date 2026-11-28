import { chromium } from 'playwright';
import { loadFlagsmithEnv, startHarnessServer, ensureSpikeExperiment } from './shared.mjs';

export async function runSpikeS1() {
  const cfg = loadFlagsmithEnv();
  const setup = await ensureSpikeExperiment(cfg);
  const intercepted = [];

  const harness = await startHarnessServer(
    () => `<!doctype html>
<html><body>
<div id="status">loading</div>
<script type="module">
  import flagsmith from '/sdk.mjs';
  (async () => {
    await flagsmith.init({
      environmentID: ${JSON.stringify(cfg.envKey)},
      api: ${JSON.stringify(cfg.apiUrl)},
      enableEvents: true,
      eventProcessorConfig: {
        eventsApiUrl: 'http://localhost:8000/api/',
        flushInterval: 1000
      }
    });
    await flagsmith.identify('spike-1');
    const flag = flagsmith.getExperimentFlag('spike_flag');
    document.getElementById('status').textContent = JSON.stringify(flag);
  })();
</script>
</body></html>`,
  );

  const browser = await chromium.launch();
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.route('**/v1/events', async (route) => {
      const req = route.request();
      const body = req.postDataJSON();
      intercepted.push({
        url: req.url(),
        headers: {
          hasEnvKey: Boolean(req.headers()['x-environment-key']),
          sdkUa: req.headers()['flagsmith-sdk-user-agent'] || null,
        },
        body,
      });
      await route.continue();
    });

    await page.goto(harness.url);
    await page.waitForFunction(() => document.getElementById('status')?.textContent !== 'loading');
    const flagJson = await page.textContent('#status');
    await page.waitForTimeout(1600);

    const exposureEvents = intercepted
      .flatMap((i) =>
        Array.isArray(i.body) ? i.body : Array.isArray(i.body?.events) ? i.body.events : [],
      )
      .filter((e) => e.event === '$flag_exposure');
    const first = exposureEvents[0];
    const pass =
      Boolean(first) &&
      first.feature_name === 'spike_flag' &&
      first.identifier === 'spike-1' &&
      Boolean(first.metadata?.experiment_id) &&
      Boolean(first.metadata?.sdk_version);

    return {
      spike: 'S1',
      pass,
      experimentId: setup.experiment.id,
      flagReturned: JSON.parse(flagJson || '{}'),
      interceptedCount: intercepted.length,
      rawBodyShape: intercepted[0]?.body ? Object.keys(intercepted[0].body) : null,
      exposureEvent: first || null,
    };
  } finally {
    await browser.close();
    await harness.close();
  }
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}`) {
  runSpikeS1().then((r) => {
    console.log(JSON.stringify(r, null, 2));
    if (!r.pass) process.exit(1);
  });
}
