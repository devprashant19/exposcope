/**
 * @module exposcope/ui
 * What: Local HTTP server behind `exposcope ui` (`F-67`). It serves:
 *       - the built Exposcope Console SPA (`apps/console/dist`) at `/` with SPA fallback;
 *       - a read-only JSON API: `GET /api/runs`, `/api/runs/:id`, `/api/runs/:id/sessions`, `/api/lab`,
 *         `/api/live/status`, and `/api/live/events` (a same-origin relay of the `--watch` SSE stream);
 *       - run artifacts under `/runs/...` (screenshots, frames, static HTML reports);
 *       - the legacy table dashboard at `/legacy` (and at `/` when the console has not been built).
 * Why: One zero-config local hub over every audit run, dependency-light (Node `http` only).
 * Data source: `.exposcope/runs/<runId>/` via `console-api.ts`; live events from `exposcope run --watch` (:4790).
 */

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AuditRunOutput } from '@exposcope/core';
import { buildTrendPoints, renderSparklineSvg } from './trend.js';
import {
  DEFAULT_SESSION_LIMIT,
  isValidRunId,
  listRuns,
  loadLab,
  readAudit,
  readSessions,
} from './console-api.js';

export interface UiServerHandle {
  port: number;
  url: string;
  /** absolute path of the console build being served, or null when falling back to the legacy page */
  consoleDir: string | null;
  close: () => Promise<void>;
}

export interface UiServerOptions {
  runsDir?: string;
  port?: number;
  /** Interface to bind. Defaults to 127.0.0.1 (local only); the Docker demo passes 0.0.0.0. */
  host?: string;
  /** Built console directory. `false` disables the console (legacy dashboard at `/`). */
  consoleDir?: string | false;
  groundTruthPath?: string;
  /** URL of the `exposcope run --watch` SSE server that `/api/live/events` relays. */
  watchUrl?: string;
  secrets?: string[];
}

const MIME_BY_EXT: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.webm': 'video/webm',
  '.mp4': 'video/mp4',
  '.sarif': 'application/json; charset=utf-8',
  '.ndjson': 'application/x-ndjson; charset=utf-8',
  '.log': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};

/** Locates `apps/console/dist` relative to this module (packages/cli/dist) and then the cwd. */
export function resolveConsoleDir(explicit?: string | false): string | null {
  if (explicit === false) return null;
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    explicit,
    path.resolve(here, 'console'),
    path.resolve(here, '..', 'console'),
    path.resolve(here, '..', '..', '..', 'apps', 'console', 'dist'),
    path.resolve('apps', 'console', 'dist'),
  ].filter((p): p is string => typeof p === 'string');
  return candidates.find((p) => fs.existsSync(path.join(p, 'index.html'))) ?? null;
}

function escapeHtml(text: string): string {
  return text.replace(/[<>&"']/g, (ch) =>
    ch === '<'
      ? '&lt;'
      : ch === '>'
        ? '&gt;'
        : ch === '&'
          ? '&amp;'
          : ch === '"'
            ? '&quot;'
            : '&#39;',
  );
}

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

  const spark = renderSparklineSvg(
    points.map((p) => p.score),
    { width: 240, height: 40, label: 'Average score per run, oldest to newest' },
  );
  const rows = runs
    .map((r) => {
      const reportExists = fs.existsSync(path.join(runsDir, r.runId, 'report', 'index.html'));
      const reportLink = reportExists
        ? `<a href="/runs/${encodeURIComponent(r.runId)}/report/index.html">Open Report</a>`
        : '—';
      const expSummary = r.experiments
        .map(
          (e) =>
            `${escapeHtml(e.feature)}: ${e.score}/100 (${e.findings.map((f) => f.code).join(', ') || 'clean'})`,
        )
        .join('<br/>');
      return `<tr>
        <td><code>${escapeHtml(r.runId)}</code></td>
        <td>${escapeHtml(r.generatedAt)}</td>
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
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Exposcope · Audit History Dashboard</title>
  <style>
    body { font-family: ui-sans-serif, system-ui, sans-serif; margin: 0; padding: 28px; background: #0b0f17; color: #e6e8ee; }
    h1 { margin: 0 0 6px; font-size: 22px; }
    .sub { color: #9aa3b2; margin-bottom: 20px; }
    .spark { display: inline-flex; align-items: center; gap: 12px; background: #111622; border: 1px solid rgba(255,255,255,0.08); padding: 8px 14px; border-radius: 8px; margin-bottom: 20px; font-size: 13px; color: #9aa3b2; }
    table { width: 100%; border-collapse: collapse; background: #0e131d; border-radius: 8px; overflow: hidden; }
    th, td { text-align: left; padding: 10px 12px; border-bottom: 1px solid rgba(255,255,255,0.06); vertical-align: top; font-size: 13px; }
    th { color: #aab4ff; background: #111622; }
    a { color: #8fa0ff; }
  </style>
</head>
<body>
  <h1>Exposcope Dashboard</h1>
  <div class="sub">Runs directory: <code>${escapeHtml(runsDir)}</code> (${runs.length} recorded audit runs) · Build the console with <code>pnpm build</code> for the full UI.</div>
  <div class="spark">Score trend ${spark || 'no history yet'}</div>
  <table>
    <thead><tr><th>Run ID</th><th>Timestamp</th><th>Overall</th><th>Experiments</th><th>Report</th></tr></thead>
    <tbody>${rows || '<tr><td colspan="5">No audit runs found yet. Run <code>exposcope run --all</code> first.</td></tr>'}</tbody>
  </table>
</body>
</html>`;
}

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(body));
}

function isInside(root: string, candidate: string): boolean {
  return candidate === root || candidate.startsWith(root + path.sep);
}

/** Serves a file under `root` only (path traversal → false). */
function serveFileUnder(
  root: string,
  rel: string,
  res: http.ServerResponse,
  cache = 'no-cache',
): boolean {
  const rootResolved = path.resolve(root);
  const candidate = path.resolve(rootResolved, rel);
  if (!isInside(rootResolved, candidate)) return false;
  if (!fs.existsSync(candidate) || !fs.statSync(candidate).isFile()) return false;
  const ext = path.extname(candidate).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME_BY_EXT[ext] ?? 'application/octet-stream',
    'Cache-Control': cache,
  });
  fs.createReadStream(candidate).pipe(res);
  return true;
}

/** Probes the watch server; resolves true when it answers within ~600 ms. */
function probeWatch(watchUrl: string): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.get(watchUrl, { timeout: 600 }, (r) => {
      r.resume();
      resolve((r.statusCode ?? 500) < 500);
    });
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
    req.on('error', () => resolve(false));
  });
}

/** Relays `GET <watchUrl>/events` (SSE) to the browser so the console stays same-origin. */
function relayLiveEvents(
  watchUrl: string,
  req: http.IncomingMessage,
  res: http.ServerResponse,
): void {
  const upstream = http.get(`${watchUrl.replace(/\/$/, '')}/events`, (up) => {
    res.writeHead(up.statusCode ?? 200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    });
    up.pipe(res);
  });
  upstream.on('error', () => {
    if (!res.headersSent) sendJson(res, 503, { error: 'watch server not running', watchUrl });
    else res.end();
  });
  req.on('close', () => upstream.destroy());
}

export async function startUiServer(opts: UiServerOptions = {}): Promise<UiServerHandle> {
  const runsDir = path.resolve(opts.runsDir ?? path.join('.exposcope', 'runs'));
  const preferredPort = opts.port ?? 4791;
  const consoleDir = resolveConsoleDir(opts.consoleDir);
  const watchUrl = opts.watchUrl ?? 'http://127.0.0.1:4790';
  const host = opts.host ?? '127.0.0.1';
  const secrets = opts.secrets ?? [];

  const server = http.createServer((req, res) => {
    const fullUrl = new URL(req.url ?? '/', 'http://localhost');
    let reqUrl: string;
    try {
      reqUrl = decodeURIComponent(fullUrl.pathname);
    } catch {
      res.writeHead(400);
      res.end('Bad Request');
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' });
      res.end('Method Not Allowed');
      return;
    }

    // ---- JSON API -------------------------------------------------------------------------
    if (reqUrl.startsWith('/api/')) {
      try {
        if (reqUrl === '/api/health') {
          sendJson(res, 200, { ok: true, runsDir, console: Boolean(consoleDir) });
          return;
        }
        if (reqUrl === '/api/runs') {
          sendJson(res, 200, listRuns(runsDir, secrets));
          return;
        }
        if (reqUrl === '/api/lab') {
          const lab = loadLab(runsDir, opts.groundTruthPath, secrets);
          if (!lab) sendJson(res, 404, { error: 'bug-lab/ground-truth.json not found' });
          else sendJson(res, 200, lab);
          return;
        }
        if (reqUrl === '/api/live/status') {
          void probeWatch(watchUrl).then((active) =>
            sendJson(res, 200, { active, watchUrl, command: 'exposcope run --all --watch --xray' }),
          );
          return;
        }
        if (reqUrl === '/api/live/events') {
          relayLiveEvents(watchUrl, req, res);
          return;
        }
        const m = /^\/api\/runs\/([^/]+)(\/sessions)?$/.exec(reqUrl);
        if (m) {
          const runId = m[1] ?? '';
          if (!isValidRunId(runId)) {
            sendJson(res, 400, { error: 'invalid run id' });
            return;
          }
          if (m[2]) {
            const limitParam = Number.parseInt(fullUrl.searchParams.get('limit') ?? '', 10);
            const out = readSessions(runsDir, runId, {
              limit: Number.isFinite(limitParam) ? limitParam : DEFAULT_SESSION_LIMIT,
              secrets,
            });
            if (!out) sendJson(res, 404, { error: `no sessions for run ${runId}` });
            else sendJson(res, 200, out);
            return;
          }
          const audit = readAudit(runsDir, runId, secrets);
          if (!audit) sendJson(res, 404, { error: `run ${runId} not found` });
          else sendJson(res, 200, audit);
          return;
        }
        sendJson(res, 404, { error: 'unknown endpoint' });
      } catch (err) {
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
      }
      return;
    }

    // ---- run artifacts (screenshots, frames, static reports) ------------------------------
    if (reqUrl.startsWith('/runs/')) {
      const rel = reqUrl.slice('/runs/'.length);
      if (serveFileUnder(runsDir, rel, res)) return;
      const inside = isInside(runsDir, path.resolve(runsDir, rel));
      res.writeHead(inside ? 404 : 403);
      res.end(inside ? 'Not Found' : 'Forbidden');
      return;
    }

    if (reqUrl === '/legacy' || (!consoleDir && (reqUrl === '/' || reqUrl === '/index.html'))) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(renderDashboardHtml(runsDir));
      return;
    }

    // ---- console SPA ----------------------------------------------------------------------
    if (consoleDir) {
      const rel = reqUrl.replace(/^\/+/, '');
      const cache = rel.startsWith('assets/') ? 'public, max-age=31536000, immutable' : 'no-cache';
      if (rel && serveFileUnder(consoleDir, rel, res, cache)) return;
      // SPA fallback: any extension-less route renders the app shell (client router takes over).
      if (!path.extname(reqUrl) && serveFileUnder(consoleDir, 'index.html', res)) return;
    }

    res.writeHead(404);
    res.end('Not Found');
  });

  const listenOn = (port: number) =>
    new Promise<number>((resolve, reject) => {
      server.once('error', (err) => reject(err));
      server.listen(port, host, () => {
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
    url: `http://${host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host}:${actualPort}`,
    consoleDir,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
