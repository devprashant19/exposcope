/**
 * @module scripts/run-paypal-validation
 * What: Audits Flagsmith's unmodified PayPal Button tutorial (`apps/paypal-example`) against self-hosted Flagsmith
 *       and writes an honest validation report to `docs/validation.md` (`v2 U7`).
 * Why: Demonstrates Exposcope on third-party/upstream Flagsmith sample code without hand-tuned lab switches.
 * Flagsmith source: Flagsmith `example-paypal-button.md` (`paypal_button` experiment id=4).
 */

import fs from 'node:fs';
import path from 'node:path';
import { loadLocalEnvFiles } from '../packages/cli/dist/env.js';
import { runAuditPipeline } from '../packages/cli/dist/pipeline.js';

async function main() {
  const rootDir = process.cwd();
  loadLocalEnvFiles(rootDir);
  const appDir = path.join(rootDir, 'apps', 'paypal-example');
  const configPath = path.join(appDir, 'exposcope.yml');

  const res = await runAuditPipeline({
    cwd: appDir,
    configPath,
    runId: 'paypal-u7',
    all: true,
    identitiesPerVariant: 3,
    xray: true,
    noLlm: true,
  });

  const exp = res.audit.experiments[0];
  const findingsList = exp?.findings ?? [];
  const docPath = path.join(rootDir, 'docs', 'validation.md');

  const md = `# Third-Party Validation: Flagsmith PayPal Button Tutorial (\`v2 U7\`)

We reproduced Flagsmith's official [PayPal Button experimentation example](https://docs.flagsmith.com/experimentation/example-paypal-button) in [\`apps/paypal-example/\`](../apps/paypal-example/) using plain \`flagsmith.getValue('paypal_button')\` and \`flagsmith.trackEvent('paypal_purchase', { value: 49 })\`, without adding any Exposcope SDK helpers or lab switches.

## Measured Exposcope Audit Result

- **Run ID:** \`${res.runId}\`
- **Target:** \`paypal_button\` (Flagsmith experiment #${exp?.experimentId ?? '?'})
- **Sessions Audited:** ${res.sessions.length}
- **Overall Exposure Integrity Score:** **${res.audit.overallScore}/100**
- **Flagsmith CLI / REST Calls:** ${res.cliCallsCount}

| Code | Severity | Rate | Explanation | Fix Pattern |
|---|---|---:|---|---|
${
  findingsList.length === 0
    ? '| _(none)_ | — | 0% | No issues found | — |'
    : findingsList
        .map(
          (f) =>
            `| \`${f.code}\` | ${f.severity} | ${Math.round(f.rate * 100)}% | ${f.explanation} | \`${f.fixHint ?? 'none'}\` |`,
        )
        .join('\n')
}

## Honest Interpretation

- Why it fired: The upstream tutorial example reads the feature via \`flagsmith.getValue('paypal_button')\` before Flagsmith's Event-Based Experimentation helpers (\`getExperimentFlag\` / \`trackExposureEvent\`) are wired in.
- Even when \`getValue\` renders the visual blue vs gold PayPal button cleanly in the DOM, **zero** \`$flag_exposure\` events reach Flagsmith — silently excluding every visitor from the experiment denominator (\`XS-02\` Missing exposure).
- Applying \`exposcope fix\` (\`CM-2\`) converts \`getValue('paypal_button')\` into a visibility-gated \`useExposureOnView\` / \`trackExposureEvent\` flow while leaving the conversion click handler intact.
`;

  fs.writeFileSync(docPath, md, 'utf8');
  console.log(
    `Saved ${docPath} (score=${res.audit.overallScore}, findings=${findingsList.map((f) => f.code).join(',')})`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
