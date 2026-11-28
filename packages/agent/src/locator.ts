/**
 * @module @exposcope/agent/locator
 * What: Locates Flagsmith SDK call sites (`getExperimentFlag`, `useExperiment`, `trackExposureEvent`,
 *       `getValue`, `hasFeature`, `useFlags`, `trackEvent`, `identify`, `init`), exit flush listeners,
 *       and `[data-flag]` JSX markers using `ripgrep` + `ts-morph` AST symbol resolution (F-32).
 * Why: Feeds exact file:line:col pointers into SARIF, reports, and deterministic codemods.
 * Flagsmith source: `@flagsmith/flagsmith` & `@flagsmith/flagsmith/react` SDK surface.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execa } from 'execa';
import { Project, SyntaxKind, Node, type CallExpression } from 'ts-morph';
import type { CodeLocationHint } from '@exposcope/core';

const CANDIDATE_REGEX =
  '(getExperimentFlag|useExperiment|trackExposureEvent|getValue|hasFeature|useFlags|trackEvent|identify|flagsmith\\.init|flushEvents|data-flag)';

function walkSourceFiles(dir: string, acc: string[] = []): string[] {
  if (!fs.existsSync(dir)) return acc;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (
      entry.name === 'node_modules' ||
      entry.name === 'dist' ||
      entry.name === '.git' ||
      entry.name === '.exposcope'
    ) {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkSourceFiles(full, acc);
    } else if (/\.(ts|tsx|js|jsx)$/.test(entry.name)) {
      acc.push(full);
    }
  }
  return acc;
}

async function findCandidateFiles(rootDir: string): Promise<string[]> {
  try {
    const { stdout } = await execa(
      'rg',
      [
        '--files-with-matches',
        '--glob',
        '!**/node_modules/**',
        '--glob',
        '!**/dist/**',
        '--glob',
        '*.{ts,tsx,js,jsx}',
        CANDIDATE_REGEX,
        rootDir,
      ],
      { timeout: 8000 },
    );
    const files = stdout
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (files.length > 0) return files;
  } catch {
    // Fall back to pure Node walk when rg isn't installed
  }
  return walkSourceFiles(rootDir).filter((f) => {
    const text = fs.readFileSync(f, 'utf8');
    return new RegExp(CANDIDATE_REGEX).test(text);
  });
}

function resolveStringLiteralOrConst(expr: Node | undefined): string | null {
  if (!expr) return null;
  if (Node.isStringLiteral(expr) || Node.isNoSubstitutionTemplateLiteral(expr)) {
    return expr.getLiteralValue();
  }
  if (Node.isPropertyAccessExpression(expr) || Node.isIdentifier(expr)) {
    const sym = expr.getSymbol();
    const decl = sym?.getValueDeclaration() ?? sym?.getDeclarations()[0];
    if (decl && (Node.isVariableDeclaration(decl) || Node.isPropertyAssignment(decl))) {
      const init = decl.getInitializer();
      if (init && (Node.isStringLiteral(init) || Node.isNoSubstitutionTemplateLiteral(init))) {
        return init.getLiteralValue();
      }
    }
  }
  return null;
}

function enclosingComponentName(node: Node): string | undefined {
  let cur: Node | undefined = node.getParent();
  while (cur) {
    if (Node.isFunctionDeclaration(cur) && cur.getName()) return cur.getName();
    if (Node.isVariableDeclaration(cur)) {
      const init = cur.getInitializer();
      if (init && (Node.isArrowFunction(init) || Node.isFunctionExpression(init))) {
        return cur.getName();
      }
    }
    cur = cur.getParent();
  }
  return undefined;
}

function getCallMethodName(call: CallExpression): string {
  const expr = call.getExpression();
  if (Node.isIdentifier(expr)) return expr.getText();
  if (Node.isPropertyAccessExpression(expr)) return expr.getName();
  return expr.getText();
}

export async function locateFlagsmithSites(rootDir: string): Promise<CodeLocationHint[]> {
  const files = await findCandidateFiles(rootDir);
  if (files.length === 0) return [];

  const project = new Project({
    skipAddingFilesFromTsConfig: true,
    compilerOptions: { allowJs: true, jsx: 4 /* ReactJSX */ },
  });
  for (const f of files) {
    project.addSourceFileAtPathIfExists(f);
  }

  const hints: CodeLocationHint[] = [];
  for (const sf of project.getSourceFiles()) {
    const relFile = path.relative(rootDir, sf.getFilePath()).replace(/\\/g, '/');

    // 1. Call expressions
    for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
      const name = getCallMethodName(call);
      const pos = sf.getLineAndColumnAtPos(call.getStart());
      const comp = enclosingComponentName(call);

      if (
        name === 'getExperimentFlag' ||
        name === 'useExperiment' ||
        name === 'trackExposureEvent' ||
        name === 'getValue' ||
        name === 'hasFeature'
      ) {
        const feat = resolveStringLiteralOrConst(call.getArguments()[0]) ?? '<dynamic>';
        hints.push({
          feature: feat,
          kind: name,
          file: relFile,
          line: pos.line,
          column: pos.column,
          enclosingComponent: comp,
        });
      } else if (name === 'useFlags') {
        const arg = call.getArguments()[0];
        if (arg && Node.isArrayLiteralExpression(arg)) {
          for (const el of arg.getElements()) {
            const feat = resolveStringLiteralOrConst(el);
            if (feat) {
              hints.push({
                feature: feat,
                kind: 'useFlags',
                file: relFile,
                line: pos.line,
                column: pos.column,
                enclosingComponent: comp,
              });
            }
          }
        }
      } else if (name === 'trackEvent') {
        const evName = resolveStringLiteralOrConst(call.getArguments()[0]) ?? '<dynamic>';
        const secondArg = call.getArguments()[1];
        const hasId = secondArg ? /identifier\s*:/.test(secondArg.getText()) : false;
        hints.push({
          feature: '*',
          kind: 'trackEvent',
          file: relFile,
          line: pos.line,
          column: pos.column,
          enclosingComponent: comp,
          detail: `${evName}${hasId ? ' (explicit identifier)' : ''}`,
        });
      } else if (name === 'identify') {
        hints.push({
          feature: '*',
          kind: 'identify',
          file: relFile,
          line: pos.line,
          column: pos.column,
          enclosingComponent: comp,
        });
      } else if (name === 'init' && call.getExpression().getText().includes('flagsmith')) {
        hints.push({
          feature: '*',
          kind: 'init',
          file: relFile,
          line: pos.line,
          column: pos.column,
          enclosingComponent: comp,
        });
      } else if (name === 'flushEvents') {
        hints.push({
          feature: '*',
          kind: 'exitFlush',
          file: relFile,
          line: pos.line,
          column: pos.column,
          enclosingComponent: comp,
        });
      }
    }

    // 2. JSX `data-flag="..."` markers
    for (const attr of sf.getDescendantsOfKind(SyntaxKind.JsxAttribute)) {
      if (attr.getNameNode().getText() !== 'data-flag') continue;
      const init = attr.getInitializer();
      let feat: string | null = null;
      if (init && Node.isStringLiteral(init)) {
        feat = init.getLiteralValue();
      } else if (init && Node.isJsxExpression(init)) {
        feat = resolveStringLiteralOrConst(init.getExpression());
      }
      if (feat) {
        const pos = sf.getLineAndColumnAtPos(attr.getStart());
        hints.push({
          feature: feat,
          kind: 'jsxMarker',
          file: relFile,
          line: pos.line,
          column: pos.column,
          enclosingComponent: enclosingComponentName(attr),
        });
      }
    }
  }

  return hints;
}

export function saveLocationsJson(
  hints: CodeLocationHint[],
  outPath = path.resolve('.exposcope', 'locations.json'),
): void {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(hints, null, 2), 'utf8');
}
