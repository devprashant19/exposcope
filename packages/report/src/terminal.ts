/**
 * @module @exposcope/report/terminal
 * What: Renders the colorized, aligned terminal summary for `exposcope run` and `exposcope diagnose` (F-29).
 * Why: Gives operators an instant 5-second readout of score, top findings, and bias impact (Phase 4 §4.2).
 * Flagsmith source: Formats Flagsmith lift/CI alongside Exposcope's dilution correction `Δ/(1-d)`.
 */

import type { AuditRunOutput, ExperimentAudit, Finding } from '@exposcope/core';

const useColor = () => !process.env.NO_COLOR && process.stdout.isTTY !== false;

function c(code: string, text: string): string {
  return useColor() ? `\x1b[${code}m${text}\x1b[0m` : text;
}

function sevBadge(sev: Finding['severity']): string {
  switch (sev) {
    case 'critical':
      return c('31;1', 'critical');
    case 'high':
      return c('31', 'high    ');
    case 'medium':
      return c('33', 'medium  ');
    case 'low':
      return c('36', 'low     ');
    case 'info':
      return c('90', 'info    ');
  }
}

export function formatPct(v: number): string {
  return `${Math.round(v * 100)}%`;
}

export function formatSignedPct(v: number): string {
  const pct = (v * 100).toFixed(1);
  return v >= 0 ? `+${pct}%` : `${pct}%`;
}

export function formatExperimentTerminal(
  audit: ExperimentAudit,
  identityCount: number,
  profileCount: number,
  reportPath?: string,
): string {
  const lines: string[] = [];
  const header = `Exposcope · ${c('1', audit.feature)} (experiment ${audit.experimentId}) · ${identityCount} identities × ${profileCount} profiles`;
  lines.push(header);

  const scoreIcon =
    audit.score >= 80 ? c('32', '✔') : audit.score >= 50 ? c('33', '▲') : c('31', '✖');
  const scoreColor = audit.score >= 80 ? '32;1' : audit.score >= 50 ? '33;1' : '31;1';
  lines.push(`Exposure Integrity Score: ${c(scoreColor, `${audit.score}/100`)}  ${scoreIcon}`);
  lines.push('');

  if (audit.findings.length === 0) {
    lines.push(`  ${c('32', 'No exposure integrity defects found.')}`);
  } else {
    for (const f of audit.findings) {
      const codeCol = c('1', f.code.padEnd(6));
      const titleCol = f.title.slice(0, 26).padEnd(27);
      const sevCol = sevBadge(f.severity);
      const rateCol = `${formatPct(f.rate)} of sessions`.padEnd(18);
      lines.push(
        `  ${codeCol} ${titleCol} ${sevCol}  ${rateCol}  ${f.explanation.replace(/`/g, '')}`,
      );
    }
  }

  lines.push('');
  if (audit.exposureQuality && audit.exposureQuality.totalExposures > 0) {
    const eq = audit.exposureQuality;
    const armDetails = Object.entries(eq.byArm)
      .map(([arm, data]) => `${arm}=${formatPct(data.neverOnScreenRate)}`)
      .join(', ');
    const armSuffix = armDetails ? ` [${armDetails}]` : '';
    lines.push(
      `Exposure quality: ${formatPct(eq.neverOnScreenRate)} of exposures never on screen (${eq.neverOnScreenCount}/${eq.totalExposures})${armSuffix}`,
    );
  }
  if (audit.correctedEffect) {
    const ce = audit.correctedEffect;
    const ci =
      ce.ciLow !== undefined && ce.ciHigh !== undefined
        ? ` [${formatSignedPct(ce.ciLow)}, ${formatSignedPct(ce.ciHigh)}]`
        : '';
    const ctw =
      ce.chanceToWin !== undefined ? `, ${Math.round(ce.chanceToWin * 100)}% chance to win` : '';
    const correctedCi =
      ce.correctedCiLow !== undefined && ce.correctedCiHigh !== undefined
        ? ` [${formatSignedPct(ce.correctedCiLow)}, ${formatSignedPct(ce.correctedCiHigh)}]${ce.correctedCiCrossesZero ? ', crosses zero' : ''}`
        : ', not tested for significance';
    lines.push(
      `Flagsmith says ${formatSignedPct(ce.measuredLift)}${ci}${ctw}. Among users who saw it: ≈ ${c('1', formatSignedPct(ce.correctedLift))} (d=${formatPct(ce.dilutionRate)}${correctedCi}).`,
    );
  }
  if (audit.seenComparison) {
    const pairs = Object.entries(audit.seenComparison.perVariantSeenRate)
      .map(([k, v]) => `${k}=${formatPct(v)}`)
      .join(', ');
    lines.push(`Flagsmith Seen metric (${audit.seenComparison.eventName}): ${pairs}`);
  }
  if (reportPath) {
    lines.push(`Report: ${c('36', reportPath)}`);
  }
  if (audit.findings.some((f) => f.severity !== 'info')) {
    lines.push(
      `Next:   exposcope fix --run ${audit.runId}     (opens a draft PR after your approval)`,
    );
  }
  return lines.join('\n');
}

export function formatRunTerminal(
  run: AuditRunOutput,
  sessionsPerExp: Record<string, { identities: number; profiles: number }>,
  reportPath?: string,
): string {
  const blocks = run.experiments.map((exp) => {
    const meta = sessionsPerExp[exp.feature] ?? { identities: 0, profiles: 0 };
    return formatExperimentTerminal(exp, meta.identities, meta.profiles, reportPath);
  });
  if (run.coExposureFindings.length > 0) {
    blocks.push(
      [
        c('36;1', 'Cross-Experiment Notes (informational):'),
        ...run.coExposureFindings.map((f) => `  ${f.code}  ${f.explanation}`),
      ].join('\n'),
    );
  }
  return blocks.join('\n\n' + '─'.repeat(72) + '\n\n');
}
