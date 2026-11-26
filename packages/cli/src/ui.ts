/**
 * @module exposcope/ui
 * What: Local dashboard HTTP server (`exposcope ui`, `F-67`) browsing audit run history,
 *       Exposure Integrity Score trends, and linking directly into each run's offline HTML report.
 * Why: Provides a zero-config local hub across multiple audit runs cleanly using Node `http`.
 * Flagsmith source: Aggregates Flagsmith experiment audit runs from `.exposcope/runs/`.
 */

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AuditRunOutput } from '@exposcope/core';
import { buildSparklineAscii, buildTrendPoints } from './trend.js';

export interface UiServerHandle {
  port: number;
  url: string;
  close: () => Promise<void>;
}

const MIME_BY_EXT: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.sarif': 'application/json; charset=utf-8',
};

function renderDashboardHtml(runsDir: string): string {
  const points = buildTrendPoints(runsDir, undefined, 30);
  const runs: AuditRunOutput[] = [];
  if (fs.existsSync(runsDir)) {
    for (const entry of fs.readdirSync(runsDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const p = path.join(runsDir, entry.name, 'audit.json');
      if (!fs.existsSync(p)) continue;
      try {
        runs.push(JSON.parse(fs.readFileSync(p, 'utf8')) as AuditRunOutput);
      } catch {
        // skip invalid
      }
    }
  }
  runs.sort((a, b) => b.generatedAt.localeCompare(a.generatedAt));

  const spark = buildSparklineAscii(points.map((p) => p.score));
  const rows = runs
    .map((r) => {
      const reportExists = fs.existsSync(path.join(runsDir, r.runId, 'report', 'index.html'));
      const reportLink = reportExists ? `<a href="/runs/${encodeURIComponent(r.runId)}/report/index.html">Open Report</a>` : '—';
      const expSummary = r.experiments
        .map((e) => `${e.feature}: ${e.score}/100 (${e.findings.map((f) => f.code).join(', ') || 'clean'})`)
        .join('<br/>');
      return `<tr>
        <td><code>${r.runId}</code></td>
        <td>${r.generatedAt}</td>
        <td><strong>${r.overallScore}/100</strong></td>
        <td>${expSummary}</td>
        <td>${reportLink}</td>
      </tr>`;
    })
    .join('\n');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Exposcope · Audit History Dashboard</title>
  <style>
    body { font-family: ui-sans-serif, system-ui, sans-serif; margin: 0; padding: 28px; background: #0b1120; color: #e2e8f0; }
    h1 { margin: 0 0 6px; font-size: 22px; }
    .sub { color: #94a3b8; margin-bottom: 20px; }
    .spark { font-family: monospace; font-size: 18px; background: #1e293b; display: inline-block; padding: 8px 14px; border-radius: 6px; margin-bottom: 20px; }
    table { width: 100%; border-collapse: collapse; background: #111827; border-radius: 8px; overflow: hidden; }
    th, td { text-align: left; padding: 10px 12px; border-bottom: 1px solid #1f2937; vertical-align: top; font-size: 13px; }
    th { color: #93c5fd; background: #1e293b; }
    a { color: #38bdf8; }
  </style>
</head>
<body>
  <h1>Exposcope Dashboard</h1>
  <div class="sub">Runs directory: <code>${runsDir}</code> (${runs.length} recorded audit runs)</div>
  <div class="spark">Score trend: ${spark || 'no history yet'}</div>
  <table>
    <thead><tr><th>Run ID</th><th>Timestamp</th><th>Overall</th><th>Experiments</th><th>Report</th></tr></thead>
    <tbody>${rows || '<tr><td colspan="5">No audit runs found yet. Run <code>exposcope run --all</code> first.</td></tr>'}</tbody>
  </table>
</body>
</html>`;
}

export async function startUiServer(opts: { runsDir?: string; port?: number } = {}): Promise<UiServerHandle> {
  const runsDir = path.resolve(opts.runsDir ?? path.join('.exposcope', 'runs'));
  const preferredPort = opts.port ?? 4791;

  const server = http.createServer((req, res) => {
    const reqUrl = (req.url ?? '/').split('?')[0] ?? '/';
    if (reqUrl === '/' || reqUrl === '/index.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(renderDashboardHtml(runsDir));
      return;
    }

    if (reqUrl.startsWith('/runs/')) {
      const rel = decodeURIComponent(reqUrl.slice('/runs/'.length));
      const candidate = path.resolve(runsDir, rel);
      const runsRootResolved = path.resolve(runsDir);
      if (!candidate.startsWith(runsRootResolved + path.sep)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        const ext = path.extname(candidate).toLowerCase();
        res.writeHead(200, { 'Content-Type': MIME_BY_EXT[ext] ?? 'application/octet-stream' });
        fs.createReadStream(candidate).pipe(res);
        return;
      }
    }

    res.writeHead(404);
    res.end('Not Found');
  });

  const listenOn = (port: number) =>
    new Promise<number>((resolve, reject) => {
      server.once('error', (err) => reject(err));
      server.listen(port, '127.0.0.1', () => {
        const addr = server.address();
        resolve(typeof addr === 'object' && addr ? addr.port : port);
      });
    });

  let actualPort: number;
  try {
    actualPort = await listenOn(preferredPort);
  } catch {
    actualPort = await listenOn(0);
  }

  return {
    port: actualPort,
    url: `http://127.0.0.1:${actualPort}`,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
