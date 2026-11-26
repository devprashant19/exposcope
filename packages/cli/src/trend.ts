/**
 * @module exposcope/trend
 * What: Cross-run history trend analyzer (`exposcope trend`, `F-62`) producing ASCII sparklines,
 *       regression alerts, and standalone SVG charts from `.exposcope/runs/<runId>/audit.json`.
 * Why: Surfaces score drops and dilution drift across commits and PRs over time.
 * Flagsmith source: Tracks per-feature Exposure Integrity Score across historical audit runs.
 */

import fs from 'node:fs';
import path from 'node:path';
import type { AuditRunOutput } from '@exposcope/core';

export interface TrendPoint {
  runId: string;
  generatedAt: string;
  score: number;
  dilutionMax: number;
  findingsCount: number;
}

const SPARK_BARS = ['▁', '▂', '▃', '▄', '▅', '▆', '▇', '█'];

export function buildSparklineAscii(values: number[]): string {
  if (values.length === 0) return '';
  return values
    .map((v) => {
      const norm = Math.max(0, Math.min(100, v)) / 100;
      const idx = Math.min(SPARK_BARS.length - 1, Math.floor(norm * (SPARK_BARS.length - 1)));
      return SPARK_BARS[idx] ?? '▁';
    })
    .join('');
}

export function buildTrendPoints(
  runsDir = path.join('.exposcope', 'runs'),
  feature?: string,
  limit = 20,
): TrendPoint[] {
  const absRunsDir = path.resolve(runsDir);
  if (!fs.existsSync(absRunsDir)) return [];

  const points: TrendPoint[] = [];
  for (const entry of fs.readdirSync(absRunsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const auditFile = path.join(absRunsDir, entry.name, 'audit.json');
    if (!fs.existsSync(auditFile)) continue;
    try {
      const run = JSON.parse(fs.readFileSync(auditFile, 'utf8')) as AuditRunOutput;
      const matchingExps = feature
        ? run.experiments.filter((e) => e.feature === feature)
        : run.experiments;
      if (matchingExps.length === 0) continue;

      const avgScore = Math.round(
        matchingExps.reduce((s, e) => s + e.score, 0) / matchingExps.length,
      );
      const dilutionMax = matchingExps.reduce(
        (m, e) => Math.max(m, ...Object.values(e.dilution), 0),
        0,
      );
      const findingsCount = matchingExps.reduce(
        (c, e) => c + e.findings.filter((f) => f.severity !== 'info').length,
        0,
      );
      points.push({
        runId: run.runId,
        generatedAt: run.generatedAt,
        score: avgScore,
        dilutionMax,
        findingsCount,
      });
    } catch {
      // skip malformed file
    }
  }

  return points.sort((a, b) => a.generatedAt.localeCompare(b.generatedAt)).slice(-limit);
}

export function renderTrendSvg(points: TrendPoint[], title = 'Exposcope Score Trend'): string {
  const width = 560;
  const height = 140;
  const padX = 28;
  const padY = 24;
  const innerW = width - padX * 2;
  const innerH = height - padY * 2;

  const coords = points.map((p, i) => {
    const x = points.length === 1 ? padX + innerW / 2 : padX + (i / (points.length - 1)) * innerW;
    const y = padY + (1 - Math.max(0, Math.min(100, p.score)) / 100) * innerH;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });

  const polyline =
    coords.length > 0
      ? `<polyline fill="none" stroke="#38bdf8" stroke-width="2.5" points="${coords.join(' ')}" />`
      : '';

  const dots = points
    .map((p, i) => {
      const x = points.length === 1 ? padX + innerW / 2 : padX + (i / (points.length - 1)) * innerW;
      const y = padY + (1 - Math.max(0, Math.min(100, p.score)) / 100) * innerH;
      const fill = p.score >= 80 ? '#22c55e' : p.score >= 50 ? '#eab308' : '#ef4444';
      return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4" fill="${fill}"><title>${p.runId}: ${p.score}/100</title></circle>`;
    })
    .join('\n  ');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <rect width="${width}" height="${height}" rx="8" fill="#0f172a"/>
  <text x="16" y="18" fill="#e2e8f0" font-family="sans-serif" font-size="12" font-weight="600">${title}</text>
  <line x1="${padX}" y1="${padY + innerH * 0.2}" x2="${width - padX}" y2="${padY + innerH * 0.2}" stroke="#334155" stroke-dasharray="4 4"/>
  ${polyline}
  ${dots}
</svg>`;
}

export function formatTrendTerminal(points: TrendPoint[], feature?: string): string {
  if (points.length === 0) {
    return `No historical runs found${feature ? ` for "${feature}"` : ''}. Run \`exposcope run --all\` first.`;
  }
  const spark = buildSparklineAscii(points.map((p) => p.score));
  const latest = points[points.length - 1]!;
  const prev = points.length >= 2 ? points[points.length - 2]! : null;
  const deltaStr =
    prev !== null
      ? ` (${latest.score - prev.score >= 0 ? '+' : ''}${latest.score - prev.score} vs previous)`
      : '';

  const lines = [
    `Exposcope Score Trend${feature ? ` · ${feature}` : ''}: ${spark}  latest ${latest.score}/100${deltaStr}`,
    '',
    'Run ID'.padEnd(22) + 'Score'.padEnd(10) + 'Max Dilution'.padEnd(15) + 'Findings',
    '-'.repeat(58),
  ];
  for (const p of points) {
    lines.push(
      p.runId.slice(0, 20).padEnd(22) +
        `${p.score}/100`.padEnd(10) +
        `${Math.round(p.dilutionMax * 100)}%`.padEnd(15) +
        String(p.findingsCount),
    );
  }
  return lines.join('\n');
}
