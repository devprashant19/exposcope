/**
 * @module @exposcope/report/markdown
 * What: Renders a concise (< 25 lines) Markdown summary for GitHub PR comments and CI logs (F-30).
 * Why: Gives reviewers immediate score, top findings, bias delta, and next command inside PRs.
 * Flagsmith source: Includes Flagsmith results lift vs corrected estimate and restart guidance.
 */

import type { AuditRunOutput } from '@exposcope/core';
import { formatPct, formatSignedPct } from './terminal.js';

export function buildMarkdownSummary(
  run: AuditRunOutput,
  options?: { beforeScore?: number; prMode?: boolean },
): string {
  const lines: string[] = [];
  const badge = run.overallScore >= 80 ? 'PASS' : 'FAIL';
  const scoreLine =
    options?.beforeScore !== undefined
      ? `**${options.beforeScore} -> ${run.overallScore}/100**`
      : `**${run.overallScore}/100**`;

  lines.push(`### Exposcope Exposure Audit (${badge}) · Score ${scoreLine}`);
  lines.push('');

  const topFindings = run.experiments
    .flatMap((e) => e.findings)
    .filter((f) => f.severity !== 'info')
    .slice(0, 5);

  if (topFindings.length === 0) {
    lines.push(
      'All audited Flagsmith experiment exposures matched visible DOM state with 0 errors.',
    );
  } else {
    lines.push('| Code | Feature | Severity | Rate | Summary |');
    lines.push('|---|---|---|---|---|');
    for (const f of topFindings) {
      lines.push(
        `| \`${f.code}\` | \`${f.feature}\` | ${f.severity} | ${formatPct(f.rate)} | ${f.title} |`,
      );
    }
  }

  for (const exp of run.experiments) {
    if (exp.exposureQuality && exp.exposureQuality.totalExposures > 0) {
      const eq = exp.exposureQuality;
      const armDetails = Object.entries(eq.byArm)
        .map(([arm, data]) => `${arm}: ${formatPct(data.neverOnScreenRate)}`)
        .join(', ');
      const armSuffix = armDetails ? ` [${armDetails}]` : '';
      lines.push(
        `- **${exp.feature}** exposure quality: ${formatPct(eq.neverOnScreenRate)} of exposures never on screen (${eq.neverOnScreenCount}/${eq.totalExposures})${armSuffix}.`,
      );
    }
    if (exp.correctedEffect) {
      const ce = exp.correctedEffect;
      const correctedCi =
        ce.correctedCiLow !== undefined && ce.correctedCiHigh !== undefined
          ? ` [${formatSignedPct(ce.correctedCiLow)}, ${formatSignedPct(ce.correctedCiHigh)}]${ce.correctedCiCrossesZero ? ', crosses zero' : ''}`
          : ' (not tested for significance)';
      lines.push(
        `- **${exp.feature}**: Flagsmith reports ${formatSignedPct(ce.measuredLift)}; among users who saw it (d=${formatPct(ce.dilutionRate)}): ~${formatSignedPct(ce.correctedLift)}${correctedCi}.`,
      );
    }
  }

  lines.push('');
  lines.push(
    options?.prMode
      ? '> Run `exposcope restart <feature>` after merge to complete the contaminated experiment as control and launch v2.'
      : '> Run `exposcope fix` locally to generate deterministic patches (human approval required before any push).',
  );
  return lines.slice(0, 25).join('\n');
}
