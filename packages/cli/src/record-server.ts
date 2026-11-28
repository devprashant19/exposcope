/**
 * @module exposcope/record-server
 * What: Lightweight HTTP intake server (`exposcope record-server`, `F-61`) capturing server-side
 *       Flagsmith SDK `POST /v1/events` batches into `server-events.ndjson` so `XS-13` can verify SSR exposures.
 * Why: Browser Playwright interception alone cannot observe server-to-Flagsmith `$flag_exposure` calls.
 * Flagsmith source: Flagsmith Node/SSR SDK `eventProcessorConfig.eventsApiUrl` (`{ events: [...] }`).
 */

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {
  parseEventBatchBody,
  redactKnownSecrets,
  toCapturedEvents,
  type CapturedEvent,
} from '@exposcope/core';

export interface RecordServerHandle {
  port: number;
  url: string;
  outPath: string;
  getRecordedCount: () => number;
  close: () => Promise<void>;
}

export function loadRecordedServerEvents(ndjsonPath: string): CapturedEvent[] {
  if (!fs.existsSync(ndjsonPath)) return [];
  const raw = fs.readFileSync(ndjsonPath, 'utf8');
  const out: CapturedEvent[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      out.push(JSON.parse(trimmed) as CapturedEvent);
    } catch {
      // skip invalid line
    }
  }
  return out;
}

export async function startRecordServer(
  opts: {
    port?: number;
    outPath?: string;
    secrets?: string[];
    forwardUrl?: string;
  } = {},
): Promise<RecordServerHandle> {
  const preferredPort = opts.port ?? 4792;
  const outPath = path.resolve(opts.outPath ?? path.join('.exposcope', 'server-events.ndjson'));
  const secrets = opts.secrets ?? [];
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  let count = 0;

  const server = http.createServer(async (req, res) => {
    if (req.method === 'GET' && (req.url ?? '/').startsWith('/health')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, recorded: count }));
      return;
    }

    if (req.method !== 'POST' || !(req.url ?? '').includes('events')) {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }

    const chunks: Buffer[] = [];
    for await (const ch of req) {
      chunks.push(Buffer.isBuffer(ch) ? ch : Buffer.from(ch));
    }
    const rawStr = Buffer.concat(chunks).toString('utf8');
    let parsedBody: unknown = null;
    try {
      parsedBody = JSON.parse(rawStr);
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid JSON payload' }));
      return;
    }

    const batch = parseEventBatchBody(parsedBody);
    const captured = toCapturedEvents(batch, {
      sentAt: Date.now(),
      phase: 'server',
      delivered: true,
      status: 202,
    });

    for (const ev of captured) {
      count += 1;
      const sanitized = redactKnownSecrets(JSON.stringify(ev), secrets);
      fs.appendFileSync(outPath, `${sanitized}\n`, 'utf8');
    }

    if (opts.forwardUrl) {
      const target = `${opts.forwardUrl.replace(/\/+$/, '')}/v1/events`;
      await fetch(target, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: rawStr,
      }).catch(() => undefined);
    }

    res.writeHead(202, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'accepted', recorded: captured.length }));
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
    outPath,
    getRecordedCount: () => count,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
