#!/usr/bin/env node
/**
 * @module scripts/build-static-site
 * What: Turns the built console (apps/console/dist) into a fully static site that needs no `exposcope ui` server:
 *       every JSON endpoint the console calls is written as a file under dist/data/, and the run artifacts
 *       (screenshots, frames, static reports) are copied to dist/runs/. vercel.json maps the /api/* URLs onto those
 *       files, so the console code is unchanged.
 * Why: Hosting a public demo (Vercel, or any static host with rewrites) from the committed example runs.
 *      Live has nothing to stream on a static host, so /api/live/status always reports `active: false` and the page
 *      stays on its idle screen (it only opens the event stream when a crawl is active).
 * Data source: examples/runs (override with STATIC_RUNS_DIR) and bug-lab/ground-truth.json, read through the same
 *              functions the server uses (packages/cli/dist/console-api.js), so the JSON is byte-for-byte what
 *              `exposcope ui` would return. Run after `pnpm build`.
 * Usage: node scripts/build-static-site.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const runsDir = path.resolve(root, process.env.STATIC_RUNS_DIR ?? 'examples/runs');
const dist = path.join(root, 'apps', 'console', 'dist');
const groundTruth = path.join(root, 'bug-lab', 'ground-truth.json');

const fail = (msg) => {
  console.error(`build-static-site: ${msg}`);
  process.exit(1);
};
if (!fs.existsSync(path.join(dist, 'index.html')))
  fail(`no console build at ${dist}; run \`pnpm build\` first`);
if (!fs.existsSync(runsDir)) fail(`runs directory not found: ${runsDir}`);
const apiModule = path.join(root, 'packages', 'cli', 'dist', 'console-api.js');
if (!fs.existsSync(apiModule)) fail('packages/cli is not built; run `pnpm build` first');

const { listRuns, readAudit, readSessions, loadLab, isValidRunId, DEFAULT_SESSION_LIMIT } =
  await import(pathToFileURL(apiModule).href);

const dataDir = path.join(dist, 'data');
fs.rmSync(dataDir, { recursive: true, force: true });
fs.rmSync(path.join(dist, 'runs'), { recursive: true, force: true });

let files = 0;
const writeJson = (rel, value) => {
  const file = path.join(dataDir, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value));
  files += 1;
};

/**
 * The committed example runs keep only the images that findings point at, so some sessions reference screenshots or
 * frames that were never packed. Drop those references (the console already treats every image as optional), so the
 * static site never requests a file that is not there.
 */
let dropped = 0;
const pruneMissing = (runId, value) => {
  const has = (rel) => typeof rel === 'string' && fs.existsSync(path.join(runsDir, runId, rel));
  const walk = (node) => {
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (!node || typeof node !== 'object') return;
    for (const [key, v] of Object.entries(node)) {
      if ((key === 'screenshots' || key === 'frames') && Array.isArray(v)) {
        const kept = v.filter((x) =>
          typeof x === 'string'
            ? has(x)
            : x && typeof x === 'object' && 'path' in x
              ? has(x.path)
              : true,
        );
        dropped += v.length - kept.length;
        node[key] = kept;
        kept.forEach(walk);
      } else if (key === 'screenshots' && v && typeof v === 'object') {
        for (const [k, rel] of Object.entries(v)) {
          if (typeof rel === 'string' && !has(rel)) {
            delete v[k];
            dropped += 1;
          }
        }
      } else walk(v);
    }
  };
  walk(value);
  return value;
};

// /api/runs
const runs = listRuns(runsDir);
writeJson('runs.json', runs);

// /api/runs/:id and /api/runs/:id/sessions, plus the run's artifacts under /runs/:id/
let artifactBytes = 0;
for (const { runId } of runs.runs) {
  if (!isValidRunId(runId)) continue;
  const audit = readAudit(runsDir, runId);
  if (audit) writeJson(`runs/${runId}/audit.json`, pruneMissing(runId, audit));
  // bug-lab cases ship as audit.json only: answer with an empty list (the page's "no sessions" state), not a 404
  const sessions = readSessions(runsDir, runId, { limit: DEFAULT_SESSION_LIMIT }) ?? {
    runId,
    total: 0,
    returned: 0,
    truncated: false,
    sessions: [],
  };
  writeJson(`runs/${runId}/sessions.json`, pruneMissing(runId, sessions));
  const from = path.join(runsDir, runId);
  const to = path.join(dist, 'runs', runId);
  fs.cpSync(from, to, {
    recursive: true,
    // raw data is already served as JSON above; only images, frames and reports are needed as files
    filter: (src) => !/(^|[\\/])(audit\.json|sessions\.ndjson)$/.test(src),
  });
  for (const f of fs.readdirSync(to, { recursive: true, withFileTypes: true })) {
    if (f.isFile()) artifactBytes += fs.statSync(path.join(f.parentPath ?? f.path, f.name)).size;
  }
}

// /api/lab (the hero card and /lab read it)
const lab = loadLab(runsDir, fs.existsSync(groundTruth) ? groundTruth : undefined);
if (lab) writeJson('lab.json', lab);
else
  console.warn('build-static-site: no bug-lab ground truth found; /lab will show its empty state');

// /api/live/status: nothing streams on a static host
writeJson('live-status.json', {
  active: false,
  watchUrl: null,
  command: 'exposcope run --all --watch --xray',
  static: true,
});
writeJson('health.json', { ok: true, static: true });

console.log(
  `build-static-site: ${runs.runs.length} runs, ${files} JSON files, ${dropped} unpacked image refs dropped, ${(artifactBytes / 1e6).toFixed(1)} MB of artifacts -> ${path.relative(root, dist)}`,
);
