import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import console from 'node:console';

const cliRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = path.resolve(cliRoot, '..', '..');

function copyRecursiveSync(src, dest) {
  if (!fs.existsSync(src)) return;
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const child of fs.readdirSync(src)) {
      copyRecursiveSync(path.join(src, child), path.join(dest, child));
    }
  } else {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
}

// 1. Report fonts
const fontsSrc = path.join(repoRoot, 'packages', 'report', 'src', 'assets', 'fonts');
if (fs.existsSync(fontsSrc)) {
  copyRecursiveSync(fontsSrc, path.join(cliRoot, 'dist', 'assets', 'fonts'));
  console.log('✓ Copied report fonts to dist/assets/fonts');
}

// 2. Console static files (if built)
const consoleSrc = path.join(repoRoot, 'apps', 'console', 'dist');
if (fs.existsSync(consoleSrc)) {
  copyRecursiveSync(consoleSrc, path.join(cliRoot, 'dist', 'console'));
  console.log('✓ Copied console build to dist/console');
}

// 3. Bug-lab ground truth
const gtSrc = path.join(repoRoot, 'bug-lab', 'ground-truth.json');
if (fs.existsSync(gtSrc)) {
  copyRecursiveSync(gtSrc, path.join(cliRoot, 'dist', 'bug-lab', 'ground-truth.json'));
  console.log('✓ Copied ground-truth.json to dist/bug-lab');
}

// 4. Skills
const skillsSrc = path.join(repoRoot, 'skills');
if (fs.existsSync(skillsSrc)) {
  copyRecursiveSync(skillsSrc, path.join(cliRoot, 'dist', 'skills'));
  console.log('✓ Copied skills to dist/skills');
}

// 5. Package README & LICENSE
const readmeSrc = path.join(repoRoot, 'README.md');
if (fs.existsSync(readmeSrc)) {
  fs.copyFileSync(readmeSrc, path.join(cliRoot, 'README.md'));
}
const licenseSrc = path.join(repoRoot, 'LICENSE');
if (fs.existsSync(licenseSrc)) {
  fs.copyFileSync(licenseSrc, path.join(cliRoot, 'LICENSE'));
}
console.log('✓ Asset copying complete.');
