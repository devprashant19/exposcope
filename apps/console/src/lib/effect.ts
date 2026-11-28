/**
 * @module console/lib/effect
 * What: Turns an experiment audit into (1) a corrected-effect view that is always a range, never one
 *       confident number, and (2) the plain-English "What this means" story with labelled numbers.
 * Why: Screenshot review found the old report mixed a profile-weighted dilution (80%) with a raw
 *      finding rate (71%, 10/14) without saying which was which, and printed "+105%" as if it were a
 *      measured result. Every number here carries its basis (weighted vs raw) and the estimate carries
 *      its spread and assumptions. Mirrors `correctedEffectView` in packages/report/src/html.ts.
 * Data source: `ExperimentAudit` from `GET /api/runs/:id`, plus raw lens rows from sessions.
 */

import type { CorrectedEffect, ExperimentAudit } from './types';
import type { LensRow } from './xray';

export interface EffectView {
  measured: number;
  dilution: number;
  corrected: number | null;
  low: number | null;
  high: number | null;
  ifLessDiluted: number | null;
  ifMoreDiluted: number | null;
}

export function correctedEffectView(ce: CorrectedEffect): EffectView {
  const scale = (d: number): number | null => (1 - d > 0.05 ? 1 / (1 - d) : null);
  const k = scale(ce.dilutionRate);
  const kLess = scale(Math.max(0, ce.dilutionRate - 0.1));
  const kMore = scale(Math.min(0.99, ce.dilutionRate + 0.1));
  return {
    measured: ce.measuredLift,
    dilution: ce.dilutionRate,
    corrected: k === null ? null : ce.measuredLift * k,
    low: k === null || ce.ciLow === undefined ? null : ce.ciLow * k,
    high: k === null || ce.ciHigh === undefined ? null : ce.ciHigh * k,
    ifLessDiluted: kLess === null ? null : ce.measuredLift * kLess,
    ifMoreDiluted: kMore === null ? null : ce.measuredLift * kMore,
  };
}

export function describeProfileMix(weights: Record<string, number> | undefined): string {
  const entries = Object.entries(weights ?? {}).filter(([, w]) => w > 0);
  if (entries.length === 0) return 'the configured scroll mix';
  return entries.map(([p, w]) => `${Math.round(w * 100)}% ${p}`).join(', ');
}

/** A story sentence is text with embedded numbers that the UI counts up. */
export type StoryPart =
  | { kind: 'text'; text: string }
  | { kind: 'num'; value: number; format: 'pct' | 'signed-pct' | 'int' | 'score'; note?: string };

export interface StoryLine {
  tone: 'good' | 'warn' | 'crit' | 'neutral';
  parts: StoryPart[];
}

const t = (text: string): StoryPart => ({ kind: 'text', text });
const n = (
  value: number,
  format: Extract<StoryPart, { kind: 'num' }>['format'],
  note?: string,
): StoryPart => ({
  kind: 'num',
  value,
  format,
  note,
});

/**
 * Builds the "What this means" story. Weighted numbers say "weighted"; raw numbers say "of N sessions".
 * The corrected effect is described as "roughly", with its range, and explicitly "not significance-tested".
 */
export function buildStory(exp: ExperimentAudit, lens: LensRow[]): StoryLine[] {
  const lines: StoryLine[] = [];
  const issues = exp.findings.filter((f) => f.severity !== 'info');
  const top = issues[0];
  if (!top) {
    const exposed = lens.reduce((s, r) => s + r.exposed, 0);
    const seen = lens.reduce((s, r) => s + r.seen, 0);
    lines.push({
      tone: 'good',
      parts: [
        t('Every audited session told the truth: '),
        n(seen, 'int'),
        t(' of '),
        n(exposed, 'int'),
        t(
          ' exposed sessions actually had the variant on screen, and no exposure defects were found.',
        ),
      ],
    });
    lines.push({
      tone: 'good',
      parts: [
        t('Exposure Integrity Score '),
        n(exp.score, 'score'),
        t('. Flagsmith results for this experiment can be read as-is.'),
      ],
    });
    return lines;
  }

  const dil = Object.entries(exp.dilution).sort((a, b) => b[1] - a[1]);
  const [worstVariant, worstD] = dil[0] ?? ['', 0];
  if (top.code === 'XS-01' && worstD > 0) {
    lines.push({
      tone: 'warn',
      parts: [
        t('About '),
        n(worstD, 'pct', 'weighted'),
        t(
          ` of "${worstVariant}" users Flagsmith counted as exposed never saw it on screen, weighted to a typical traffic mix (${describeProfileMix(exp.thresholdsUsed?.profileWeights)}).`,
        ),
      ],
    });
    lines.push({
      tone: 'neutral',
      parts: [
        t('Raw crawl count: '),
        n(top.affectedSessions.length, 'int'),
        t(' of '),
        n(top.applicableSessions, 'int'),
        t(' audited sessions ('),
        n(top.rate, 'pct', 'raw'),
        t(') sent `$flag_exposure` without the element ever being visible.'),
      ],
    });
  } else {
    lines.push({
      tone: top.severity === 'critical' ? 'crit' : 'warn',
      parts: [
        t(`${top.code} · ${top.title}: `),
        n(top.affectedSessions.length, 'int'),
        t(' of '),
        n(top.applicableSessions, 'int'),
        t(' audited sessions ('),
        n(top.rate, 'pct', 'raw'),
        t(') were affected.'),
      ],
    });
  }

  if (exp.correctedEffect) {
    const v = correctedEffectView(exp.correctedEffect);
    if (v.corrected !== null) {
      const parts: StoryPart[] = [
        t('Flagsmith reports '),
        n(v.measured, 'signed-pct'),
        t(
          '. If users who never saw it behave like control, the effect among people who did see it is roughly ',
        ),
        n(v.corrected, 'signed-pct', 'estimate'),
      ];
      if (v.low !== null && v.high !== null) {
        parts.push(
          t(', somewhere between '),
          n(v.low, 'signed-pct'),
          t(' and '),
          n(v.high, 'signed-pct'),
        );
      }
      parts.push(t('. Treat it as a direction, not a result: it is not significance-tested.'));
      lines.push({ tone: 'neutral', parts });
    }
  }

  lines.push({
    tone: exp.score >= 80 ? 'good' : exp.score >= 50 ? 'warn' : 'crit',
    parts: [
      t('Exposure Integrity Score '),
      n(exp.score, 'score'),
      t(
        top.fixHint && top.fixHint.startsWith('CM-')
          ? `. Fix with codemod ${top.fixHint} (\`exposcope fix\`), approve it, and restart the experiment in Flagsmith.`
          : '. Apply the configuration/infra fix below, then restart the experiment in Flagsmith.',
      ),
    ],
  });
  return lines;
}
