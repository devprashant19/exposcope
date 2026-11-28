#!/usr/bin/env node
/**
 * @module scripts/pack-demo-runs
 * What: Copies a small, self-contained subset of local audit runs from `.exposcope/runs/` into `examples/runs/`,
 *       so `pnpm demo:replay` works from a fresh clone.
 * Why: `.exposcope/` is gitignored (runs hold hundreds of screenshots and screencast frames). The console only
 *      needs `audit.json`, `sessions.ndjson`, the static report and the images that findings point at.
 * Usage: node scripts/pack-demo-runs.mjs   (re-run after re-auditing; it replaces examples/runs/)
 */
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(
  path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')),
  '..',
);
const src = path.join(root, '.exposcope', 'runs');
const dest = path.join(root, 'examples', 'runs');

/** Runs shipped with sessions, report and evidence images (shown on /audits and in Live replay). */
const FULL = ['buglab-b1', 'buglab-b7-v2', 'paypal-tutorial-2', 'cloud-b1', 'cloud-clean-v2'];
/** Bug-lab cases shipped as audit.json only (enough for the /lab scorecard). */
const LAB = ['none', 'b1', 'b2', 'b3', 'b4', 'b5', 'b6', 'b7', 'b8', 'b9', 'b10'].map(
  (l) => `buglab-${l}`,
);
/** Evidence sessions copied per finding, and sessions kept per clean run for the gallery. */
const PER_FINDING = 6;
const CLEAN_SAMPLE = 2;

const copy = (from, to) => {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
};
const copyDir = (from, to) => fs.cpSync(from, to, { recursive: true });

fs.rmSync(dest, { recursive: true, force: true });
let bytes = 0;
const sizeOf = (p) => {
  const st = fs.statSync(p);
  if (!st.isDirectory()) return st.size;
  return fs.readdirSync(p).reduce((n, f) => n + sizeOf(path.join(p, f)), 0);
};

for (const run of new Set([...LAB, ...FULL])) {
  const from = path.join(src, run);
  if (!fs.existsSync(path.join(from, 'audit.json'))) {
    console.warn(`skip ${run}: no audit.json`);
    continue;
  }
  const to = path.join(dest, run);
  copy(path.join(from, 'audit.json'), path.join(to, 'audit.json'));
  if (FULL.includes(run)) {
    for (const f of fs.readdirSync(from)) {
      if (/^plan.*\.json$/.test(f) || f === 'sessions.ndjson')
        copy(path.join(from, f), path.join(to, f));
    }
    if (fs.existsSync(path.join(from, 'report')))
      copyDir(path.join(from, 'report'), path.join(to, 'report'));

    const audit = JSON.parse(fs.readFileSync(path.join(from, 'audit.json'), 'utf8'));
    const sessions = fs
      .readFileSync(path.join(from, 'sessions.ndjson'), 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l));
    const wanted = new Set(
      audit.experiments.flatMap((e) =>
        e.findings.flatMap((f) =>
          (f.evidence?.sessions ?? f.affectedSessions ?? []).slice(0, PER_FINDING),
        ),
      ),
    );
    if (wanted.size === 0) {
      for (const s of sessions.filter((x) => x.profile === 'no-scroll').slice(0, CLEAN_SAMPLE))
        wanted.add(s.sessionId);
    }
    for (const s of sessions) {
      if (!wanted.has(s.sessionId)) continue;
      const files = [
        ...Object.values(s.screenshots ?? {}),
        ...(s.frames ?? []).map((fr) => fr.path),
      ];
      for (const rel of new Set(files.filter(Boolean))) {
        const abs = path.join(from, rel);
        if (fs.existsSync(abs)) copy(abs, path.join(to, rel));
      }
    }
  }
  const n = sizeOf(to);
  bytes += n;
  console.log(`${run.padEnd(20)} ${(n / 1024).toFixed(0).padStart(6)} KB`);
}
console.log(`examples/runs total: ${(bytes / 1024 / 1024).toFixed(1)} MB`);
