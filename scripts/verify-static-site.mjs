#!/usr/bin/env node
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'apps', 'console', 'dist');

execFileSync(process.execPath, [path.join(root, 'scripts', 'build-static-site.mjs')], {
  cwd: root,
  stdio: 'inherit',
});

const indexHtml = path.join(dist, 'index.html');
assert.ok(fs.existsSync(indexHtml), `missing ${indexHtml}`);
assert.ok(fs.statSync(indexHtml).size > 0, `empty ${indexHtml}`);

function readJson(relPath) {
  const full = path.join(dist, 'data', relPath);
  assert.ok(fs.existsSync(full), `missing ${full}`);
  return JSON.parse(fs.readFileSync(full, 'utf8'));
}

const health = readJson('health.json');
assert.equal(health.ok, true, 'health.json ok should be true');
assert.equal(health.static, true, 'health.json static should be true');

const liveStatus = readJson('live-status.json');
assert.equal(liveStatus.static, true, 'live-status.json static should be true');
assert.equal(liveStatus.active, false, 'live-status.json active should be false');

readJson('lab.json');

const runsPayload = readJson('runs.json');
assert.ok(Array.isArray(runsPayload.runs), 'runs.json runs should be an array');
assert.ok(runsPayload.runs.length > 0, 'runs.json should contain at least one run');

const firstRunId = runsPayload.runs[0].runId ?? runsPayload.runs[0].id;
assert.ok(
  typeof firstRunId === 'string' && firstRunId.length > 0,
  'first run id must be non-empty',
);

const audit = readJson(path.join('runs', firstRunId, 'audit.json'));
assert.ok(audit && typeof audit === 'object', `audit.json for ${firstRunId} must be an object`);

const sessions = readJson(path.join('runs', firstRunId, 'sessions.json'));
assert.ok(
  sessions && typeof sessions === 'object',
  `sessions.json for ${firstRunId} must be an object`,
);

const runsArtifactsDir = path.join(dist, 'runs');
assert.ok(fs.existsSync(runsArtifactsDir), `missing artifacts dir ${runsArtifactsDir}`);

console.log(
  `verify-static-site: OK (${runsPayload.runs.length} runs, verified ${firstRunId}, health/live-status/lab/audit/sessions JSON valid)`,
);
