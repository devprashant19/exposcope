import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { chromium } from 'playwright';
import { loadFlagsmithEnv, startHarnessServer, ensureSpikeExperiment } from './shared.mjs';

const execFileAsync = promisify(execFile);

export async function runSpikeS2() {
  const cfg = loadFlagsmithEnv();
  await ensureSpikeExperiment(cfg);

  const cliVariants = {};
  const cliErrors = [];

  // Run flagsmith evaluate for 50 identities
  for (let i = 1; i <= 50; i++) {
    const id = `spike-${i}`;
    try {
      const { stdout } = await execFileAsync(
        'flagsmith',
        ['evaluate', 'spike_flag', '--identity', id, '--environment', cfg.envKey, '--json'],
        {
          env: {
            ...process.env,
            FLAGSMITH_API_URL: cfg.cliApiUrl,
            FLAGSMITH_API_KEY_localhost_8000: cfg.apiKey,
            FLAGSMITH_API_KEY: cfg.apiKey,
          },
        },
      );
      const parsed = JSON.parse(stdout);
      const flagObj = parsed.flags?.spike_flag || parsed;
      cliVariants[id] = flagObj.variant ?? flagObj.value ?? null;
    } catch (err) {
      cliErrors.push({ id, error: err.stderr || err.message });
      break;
    }
  }

  if (cliErrors.length > 0) {
    return {
      spike: 'S2',
      pass: false,
      reason: 'CLI evaluate failed',
      cliErrors,
    };
  }

  const sdkVariants = {};
  const harness = await startHarnessServer(
    () => `<!doctype html>
<html><body>
<script type="module">
  import { createFlagsmithInstance } from '/sdk.mjs';
  window.evalIdentity = async (id) => {
    const fs = createFlagsmithInstance();
    await fs.init({
      environmentID: ${JSON.stringify(cfg.envKey)},
      api: ${JSON.stringify(cfg.apiUrl)},
      identity: id,
      enableEvents: false
    });
    const all = fs.getAllFlags();
    return all.spike_flag ? { variant: all.spike_flag.variant, value: all.spike_flag.value, experiment: all.spike_flag.experiment } : null;
  };
</script>
</body></html>`,
  );

  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.goto(harness.url);
    for (let i = 1; i <= 50; i++) {
      const id = `spike-${i}`;
      const res = await page.evaluate((ident) => window.evalIdentity(ident), id);
      sdkVariants[id] = res?.variant ?? res?.value ?? null;
    }
  } finally {
    await browser.close();
    await harness.close();
  }

  let matches = 0;
  const mismatches = [];
  for (let i = 1; i <= 50; i++) {
    const id = `spike-${i}`;
    if (cliVariants[id] === sdkVariants[id]) {
      matches++;
    } else {
      mismatches.push({ id, cli: cliVariants[id], sdk: sdkVariants[id] });
    }
  }

  return {
    spike: 'S2',
    pass: matches === 50,
    matches,
    total: 50,
    distribution: Object.values(sdkVariants).reduce((acc, v) => {
      acc[String(v)] = (acc[String(v)] || 0) + 1;
      return acc;
    }, {}),
    mismatches: mismatches.slice(0, 5),
  };
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}`) {
  runSpikeS2().then((r) => {
    console.log(JSON.stringify(r, null, 2));
  });
}
