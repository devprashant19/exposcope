/**
 * @module @exposcope/core/estimate/score
 * What: Computes the Exposure Integrity Score (0..100) per experiment and renders an SVG badge (F-25).
 * Why: Translates weighted detector rates into an explainable score with transparent penalty breakdown.
 * Flagsmith source: Weighting reflects Flagsmith's `results_query.py` severity (e.g. XS-06/XS-12 break attribution).
 */

import type { Finding, FindingCode } from '../model.js';

export const DEFAULT_SCORE_WEIGHTS: Record<FindingCode, number> = {
  'XS-01': 0.6,
  'XS-02': 0.6,
  'XS-05': 0.6,
  'XS-03': 0.4,
  'XS-07': 0.4,
  'XS-11': 0.4,
  'XS-13': 0.5,
  'XS-04': 0.3,
  'XS-08': 0.3,
  'XS-09': 0.3,
  'XS-10': 0.4,
  'XS-06': 0.0, // hard-caps score at 20
  'XS-12': 0.0, // critical case mismatch hard-caps score at 20
  'XS-14': 0.0, // informational only
};

export interface ScoreResult {
  score: number;
  breakdown: {
    code: FindingCode;
    weight: number;
    rate: number;
    penalty: number;
    cappedAt?: number;
  }[];
}

/**
 * Formula from `02-architecture-and-tech-stack.md` §7:
 * `score = clamp(100 - sum(weight_code * rate_code * 100), 0, 100)`
 * and hard-capped at 20 whenever critical attribution bugs (`XS-06` or critical `XS-12`) exist.
 */
export function computeExposureScore(
  findings: Finding[],
  weights: Record<FindingCode, number> = DEFAULT_SCORE_WEIGHTS,
): ScoreResult {
  let score = 100;
  let cap: number | undefined;
  const breakdown: ScoreResult['breakdown'] = [];

  for (const f of findings) {
    if (f.severity === 'info') {
      breakdown.push({ code: f.code, weight: 0, rate: f.rate, penalty: 0 });
      continue;
    }
    const weight = weights[f.code] ?? 0.3;
    const penalty = Math.round(weight * f.rate * 100 * 10) / 10;
    score -= penalty;
    let cappedAt: number | undefined;
    if ((f.code === 'XS-06' || (f.code === 'XS-12' && f.severity === 'critical')) && f.rate > 0) {
      cap = cap === undefined ? 20 : Math.min(cap, 20);
      cappedAt = 20;
    }
    breakdown.push({
      code: f.code,
      weight,
      rate: f.rate,
      penalty,
      ...(cappedAt !== undefined ? { cappedAt } : {}),
    });
  }

  if (cap !== undefined) {
    score = Math.min(score, cap);
  }
  const finalScore = Math.max(0, Math.min(100, Math.round(score)));
  return { score: finalScore, breakdown };
}

/**
 * Generates a compact shields-style SVG badge for the Exposure Integrity Score.
 */
export function renderScoreBadgeSvg(score: number, label = 'exposure integrity'): string {
  const color = score >= 80 ? '#16a34a' : score >= 50 ? '#d97706' : '#dc2626';
  const valueText = `${score}/100`;
  const leftWidth = Math.max(115, label.length * 6.5 + 16);
  const rightWidth = 58;
  const totalWidth = Math.round(leftWidth + rightWidth);
  const leftCenter = Math.round(leftWidth / 2);
  const rightCenter = Math.round(leftWidth + rightWidth / 2);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${totalWidth}" height="20" role="img" aria-label="${label}: ${valueText}">
  <linearGradient id="s" x2="0" y2="100%">
    <stop offset="0" stop-color="#bbb" stop-opacity=".1"/>
    <stop offset="1" stop-opacity=".1"/>
  </linearGradient>
  <clipPath id="r"><rect width="${totalWidth}" height="20" rx="3" fill="#fff"/></clipPath>
  <g clip-path="url(#r)">
    <rect width="${Math.round(leftWidth)}" height="20" fill="#334155"/>
    <rect x="${Math.round(leftWidth)}" width="${rightWidth}" height="20" fill="${color}"/>
    <rect width="${totalWidth}" height="20" fill="url(#s)"/>
  </g>
  <g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="11">
    <text x="${leftCenter}" y="14">${escapeXml(label)}</text>
    <text x="${rightCenter}" y="14" font-weight="bold">${valueText}</text>
  </g>
</svg>`;
}

function escapeXml(text: string): string {
  return text.replace(/[<>&'"]/g, (ch) => {
    switch (ch) {
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '&':
        return '&amp;';
      case "'":
        return '&apos;';
      default:
        return '&quot;';
    }
  });
}
