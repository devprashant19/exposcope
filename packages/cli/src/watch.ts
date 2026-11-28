/**
 * @module exposcope/watch
 * What: Live `--watch` SSE HTTP server (`F-66` / v2 `U3`) streaming real-time Playwright crawl sessions,
 *       visibility metrics, `$flag_exposure` delivery badges, and final scores to `http://127.0.0.1:4790`.
 * Why: Gives operators immediate visual feedback during multi-profile Flagsmith audits.
 * Flagsmith source: Streams live `$flag_exposure`, `seen_<feature>`, and `loadingState.source` events.
 */

import http, { type ServerResponse } from 'node:http';
import type { AuditRunOutput, Session } from '@exposcope/core';

export interface WatchEventPayload {
  type: 'start' | 'session' | 'audit' | 'error';
  data: Record<string, unknown>;
}

export interface WatchServerHandle {
  port: number;
  url: string;
  emitSession: (session: Session, completed: number, total: number) => void;
  emitAudit: (audit: AuditRunOutput, reportUrl?: string) => void;
  emitEvent: (payload: WatchEventPayload) => void;
  close: () => Promise<void>;
}

const WATCH_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Exposcope · Live Audit Stream</title>
  <style>
    body { font-family: ui-sans-serif, system-ui, -apple-system, sans-serif; margin: 0; padding: 24px; background: #0f172a; color: #e2e8f0; }
    header { display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid #334155; padding-bottom: 12px; margin-bottom: 18px; }
    .pill { padding: 4px 10px; border-radius: 999px; font-size: 12px; font-weight: 600; background: #1e293b; border: 1px solid #334155; }
    .ok { color: #4ade80; border-color: #16a34a; }
    .warn { color: #fbbf24; border-color: #d97706; }
    .bad { color: #f87171; border-color: #dc2626; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid #1e293b; }
    th { color: #94a3b8; font-weight: 600; }
    code { color: #38bdf8; }
    #summary { margin-bottom: 16px; display: flex; gap: 12px; flex-wrap: wrap; }
    .card { background: #1e293b; border: 1px solid #334155; border-radius: 8px; padding: 12px 16px; min-width: 180px; }
  </style>
</head>
<body>
  <header>
    <div>
      <strong>Exposcope Live Audit</strong>
      <span id="status" class="pill warn">Connecting…</span>
    </div>
    <div id="progress">0 / ? sessions</div>
  </header>
  <div id="summary"></div>
  <table>
    <thead>
      <tr><th>Identity</th><th>Feature</th><th>Expected</th><th>Profile</th><th>Source</th><th>$flag_exposure</th><th>Max Vis</th></tr>
    </thead>
    <tbody id="rows"></tbody>
  </table>
  <script>
    const statusEl = document.getElementById('status');
    const progEl = document.getElementById('progress');
    const rowsEl = document.getElementById('rows');
    const summaryEl = document.getElementById('summary');
    const es = new EventSource('/events');
    es.addEventListener('open', () => { statusEl.textContent = 'Streaming'; statusEl.className = 'pill ok'; });
    es.addEventListener('session', (e) => {
      const d = JSON.parse(e.data);
      progEl.textContent = d.completed + ' / ' + d.total + ' sessions';
      const tr = document.createElement('tr');
      const expBadge = d.exposed ? '<span class="pill ok">sent</span>' : '<span class="pill bad">missing</span>';
      tr.innerHTML = '<td><code>' + d.identity + '</code></td><td>' + d.feature + '</td><td>' + d.expected + '</td><td>' + d.profile + '</td><td>' + d.source + '</td><td>' + expBadge + '</td><td>' + Math.round(d.maxRatio * 100) + '%</td>';
      rowsEl.prepend(tr);
    });
    es.addEventListener('audit', (e) => {
      const d = JSON.parse(e.data);
      statusEl.textContent = 'Complete · Score ' + d.overallScore + '/100';
      statusEl.className = 'pill ' + (d.overallScore >= 80 ? 'ok' : d.overallScore >= 50 ? 'warn' : 'bad');
      summaryEl.innerHTML = d.experiments.map((ex) => '<div class="card"><div><strong>' + ex.feature + '</strong></div><div>Score: <strong>' + ex.score + '/100</strong></div><div>Findings: ' + ex.codes.join(', ') + '</div></div>').join('');
    });
  </script>
</body>
</html>`;

export async function startWatchServer(preferredPort = 4790): Promise<WatchServerHandle> {
  const clients = new Set<ServerResponse>();
  const backlog: WatchEventPayload[] = [];

  const server = http.createServer((req, res) => {
    const reqUrl = req.url ?? '/';
    if (reqUrl.startsWith('/events')) {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        // Lets the Exposcope Console (`exposcope ui`, or `pnpm --filter console dev`) subscribe cross-origin.
        'Access-Control-Allow-Origin': '*',
      });
      res.write(': connected\n\n');
      clients.add(res);
      for (const ev of backlog) {
        res.write(`event: ${ev.type}\ndata: ${JSON.stringify(ev.data)}\n\n`);
      }
      req.on('close', () => {
        clients.delete(res);
      });
      return;
    }

    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, OPTIONS',
        'Access-Control-Allow-Headers': 'Cache-Control, Last-Event-ID',
      });
      res.end();
      return;
    }

    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
    });
    res.end(WATCH_HTML);
  });

  const bindPort = (port: number) =>
    new Promise<number>((resolve, reject) => {
      server.once('error', (err: NodeJS.ErrnoException) => reject(err));
      server.listen(port, '127.0.0.1', () => {
        const addr = server.address();
        const actual = typeof addr === 'object' && addr ? addr.port : port;
        resolve(actual);
      });
    });

  let actualPort: number;
  try {
    actualPort = await bindPort(preferredPort);
  } catch {
    actualPort = await bindPort(0);
  }

  const emitEvent = (payload: WatchEventPayload) => {
    backlog.push(payload);
    if (backlog.length > 500) backlog.shift();
    const frame = `event: ${payload.type}\ndata: ${JSON.stringify(payload.data)}\n\n`;
    for (const c of clients) {
      try {
        c.write(frame);
      } catch {
        clients.delete(c);
      }
    }
  };

  return {
    port: actualPort,
    url: `http://127.0.0.1:${actualPort}`,
    emitEvent,
    emitSession(session: Session, completed: number, total: number) {
      const vis = session.visibility.find((v) => v.feature === session.identity.feature);
      const exposures = session.events.filter(
        (ev) =>
          ev.event === '$flag_exposure' &&
          ev.feature_name === session.identity.feature &&
          ev.delivered,
      );
      const exposed = exposures.length > 0;
      emitEvent({
        type: 'session',
        data: {
          completed,
          total,
          identity: session.identity.id,
          feature: session.identity.feature,
          expected: session.identity.expected,
          profile: session.profile,
          source: session.flagsSource,
          exposed,
          maxRatio: vis?.maxRatio ?? 0,
          // Fields below feed the console's live X-ray tiles (/live); the built-in page ignores them.
          runId: session.runId,
          sessionId: session.sessionId,
          inViewMs: vis?.inViewMs ?? 0,
          seen: vis?.firstQualifyingVisMs !== undefined,
          exposurePhase: exposures[0]?.phase ?? null,
          durationMs: Math.max(0, session.endedAt - session.startedAt),
        },
      });
    },
    emitAudit(audit: AuditRunOutput, reportUrl?: string) {
      emitEvent({
        type: 'audit',
        data: {
          runId: audit.runId,
          overallScore: audit.overallScore,
          reportUrl: reportUrl ?? null,
          experiments: audit.experiments.map((e) => ({
            feature: e.feature,
            score: e.score,
            codes: e.findings.map((f) => f.code),
          })),
        },
      });
    },
    close() {
      for (const c of clients) {
        try {
          c.end();
        } catch {
          // ignore
        }
      }
      clients.clear();
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
}
