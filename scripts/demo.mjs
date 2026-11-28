#!/usr/bin/env node
/**
 * @module scripts/demo
 * What: One-command demos.
 *   - `pnpm demo:replay`: serves the Exposcope Console over the bundled runs in `examples/runs/`. Needs nothing
 *     but Node and pnpm. /live can replay any bundled run.
 *   - `pnpm demo`: the live demo. Needs the self-hosted Flagsmith from `infra/` on :8000. Starts Brewbox,
 *     starts the console, then runs a real audit of bug B1 with `--watch` so /live streams it.
 * Why: Judges and new users get to the interesting part in one command, with honest preconditions.
 * Env: BREWBOX_PORT (default 5173), EXPOSCOPE_UI_PORT (default 4791).
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

const root = path.resolve(
  path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')),
  '..',
);
const mode = process.argv[2] === 'replay' ? 'replay' : 'live';
const uiPort = Number(process.env.EXPOSCOPE_UI_PORT || 4791);
const brewboxPort = Number(process.env.BREWBOX_PORT || 5173);
const cli = path.join(root, 'packages', 'cli', 'dist', 'index.js');
const consoleDist = path.join(root, 'apps', 'console', 'dist', 'index.html');
const children = [];

const log = (msg) => console.log(`\x1b[36m[demo]\x1b[0m ${msg}`);
const fail = (msg) => {
  console.error(`\x1b[31m[demo]\x1b[0m ${msg}`);
  for (const c of children) c.kill();
  process.exit(1);
};
const portOpen = (port) =>
  new Promise((resolve) => {
    const s = net.connect({ port, host: '127.0.0.1' }, () => {
      s.end();
      resolve(true);
    });
    s.on('error', () => {
      const s6 = net.connect({ port, host: '::1' }, () => {
        s6.end();
        resolve(true);
      });
      s6.on('error', () => resolve(false));
    });
  });
const run = (cmd, args, opts = {}) => {
  const child = spawn(cmd, args, {
    cwd: root,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    ...opts,
  });
  children.push(child);
  return child;
};
process.on('SIGINT', () => {
  for (const c of children) c.kill();
  process.exit(0);
});

// 1. Build once if needed
if (!fs.existsSync(cli) || !fs.existsSync(consoleDist)) {
  log('First run: building packages and the console (pnpm build)...');
  const b = spawnSync('pnpm', ['build'], {
    cwd: root,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (b.status !== 0) fail('pnpm build failed.');
}
if (await portOpen(uiPort)) fail(`Port ${uiPort} is busy. Set EXPOSCOPE_UI_PORT to another port.`);

if (mode === 'replay') {
  const runsDir = path.join(root, 'examples', 'runs');
  if (!fs.existsSync(runsDir))
    fail('examples/runs is missing. Run `node scripts/pack-demo-runs.mjs` after an audit.');
  run('node', [cli, 'ui', '--port', String(uiPort), '--runs-dir', runsDir]);
  log(`Console: http://127.0.0.1:${uiPort}  (bundled runs from examples/runs; Ctrl+C to stop)`);
  log(`Try /audits/buglab-b1, /lab, and /live → "Replay last run".`);
} else {
  if (!(await portOpen(8000))) {
    fail(
      'Flagsmith is not reachable on :8000. Start it with `docker compose -f infra/docker-compose.yml up -d`, then run `bash infra/bootstrap.sh` once (Windows: `infra/bootstrap.ps1`). Or try `pnpm demo:replay`, which needs no Flagsmith.',
    );
  }
  if (!(await portOpen(brewboxPort))) {
    log(`Starting Brewbox on :${brewboxPort}...`);
    run('pnpm', [
      '--filter',
      'brewbox',
      'exec',
      'vite',
      '--port',
      String(brewboxPort),
      '--strictPort',
    ]);
    for (let i = 0; i < 60 && !(await portOpen(brewboxPort)); i++)
      await new Promise((r) => setTimeout(r, 500));
    if (!(await portOpen(brewboxPort)))
      fail(`Brewbox did not start on :${brewboxPort}. Is the port taken? Set BREWBOX_PORT.`);
  } else {
    log(
      `Using the app already listening on :${brewboxPort} (set BREWBOX_PORT if that is not Brewbox).`,
    );
  }
  run('node', [cli, 'ui', '--port', String(uiPort)]);
  log(`Console: http://127.0.0.1:${uiPort}/live  (open it now: the audit below streams there)`);
  await new Promise((r) => setTimeout(r, 2500));
  const audit = run(
    'node',
    [
      cli,
      'run',
      '--feature',
      'free_shipping_banner',
      '--run-id',
      `demo-${Date.now()}`,
      '--query-extra',
      'lab=B1',
      '--xray',
      '--watch',
      '--no-llm',
      '--no-start',
    ],
    { env: { ...process.env, BREWBOX_PORT: String(brewboxPort) } },
  );
  audit.on('exit', (code) => {
    log(
      `Audit finished (exit ${code}). The console keeps running: open /audits for the full report. Ctrl+C to stop.`,
    );
  });
}
