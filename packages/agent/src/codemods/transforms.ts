/**
 * @module @exposcope/agent/codemods/transforms
 * What: Pure deterministic `ts-morph` AST codemods (CM-1..CM-8) fixing exposure, cache, flicker,
 *       identity, exit-flush, event-casing, and Seen tracking issues (F-33).
 * Why: Deterministic AST rewrites guarantee explainability (Rule R8) and zero LLM hallucinations.
 * Flagsmith source: Targets `@flagsmith/flagsmith` SDK APIs verified in `03-flagsmith-integration-reference.md`.
 */

import { Node, Project, SyntaxKind, type SourceFile } from 'ts-morph';

export interface CodemodInput {
  code: string;
  filePath?: string;
  feature?: string;
  metricNames?: string[];
  flushIntervalMs?: number;
}

export interface CodemodOutput {
  changed: boolean;
  code: string;
  description: string;
  generatedFiles?: Record<string, string>;
}

function createMemoryFile(code: string, filePath = 'Component.tsx'): SourceFile {
  const project = new Project({
    useInMemoryFileSystem: true,
    compilerOptions: { allowJs: true, jsx: 4 },
  });
  return project.createSourceFile(filePath, code);
}

/**
 * CM-1 (`exposure-on-view`): Replaces eager `getExperimentFlag(feature)` / `useExperiment(feature)`
 * with `useExposureOnView(flagsmith, feature, exposureRef)` + `getAllFlags()[feature]`.
 * No-op if already using `useExposureOnView`.
 */
export function applyCm1ExposureOnView(input: CodemodInput): CodemodOutput {
  if (input.code.includes('useExposureOnView(')) {
    return { changed: false, code: input.code, description: 'Already uses useExposureOnView (no-op)' };
  }
  const sf = createMemoryFile(input.code, input.filePath);
  let changed = false;

  for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const exprText = call.getExpression().getText();
    const isTarget = exprText === 'flagsmith.getExperimentFlag' || exprText === 'getExperimentFlag' || exprText === 'useExperiment';
    if (!isTarget) continue;

    const arg0 = call.getArguments()[0];
    const featName = arg0 ? arg0.getText() : JSON.stringify(input.feature ?? 'feature');
    if (input.feature && arg0 && Node.isStringLiteral(arg0) && arg0.getLiteralValue() !== input.feature) {
      continue;
    }

    // Replace eager evaluation with read-only getAllFlags lookup and attach useExposureOnView hook
    const varDecl = call.getFirstAncestorByKind(SyntaxKind.VariableDeclaration);
    if (varDecl) {
      call.replaceWithText(`flagsmith.getAllFlags()?.[${featName}]`);
    } else {
      call.replaceWithText(`useExposureOnView(flagsmith, ${featName}, exposureRef)`);
    }
    changed = true;
  }

  if (!changed) {
    return { changed: false, code: input.code, description: 'No eager getExperimentFlag/useExperiment found (no-op)' };
  }

  const hasImport = sf.getImportDeclarations().some((d) => d.getModuleSpecifierValue().includes('useExposureOnView'));
  if (!hasImport) {
    sf.insertImportDeclaration(0, {
      namedImports: ['useExposureOnView'],
      moduleSpecifier: '../exposcope/useExposureOnView',
    });
  }

  let out = sf.getFullText();
  if (!out.includes('useExposureOnView(')) {
    // Variable declaration replaced; also insert hook call right after the replaced line if ref exists or add hook note
    const featLit = JSON.stringify(input.feature ?? 'feature');
    out = out.replace(
      /const\s+([a-zA-Z0-9_]+)\s*=\s*flagsmith\.getAllFlags\(\)\?\.\[([^\]]+)\];/,
      `const $1 = flagsmith.getAllFlags()?.[$2];\n  useExposureOnView(flagsmith, $2 ?? ${featLit}, exposureRef);`,
    );
  }

  return {
    changed: true,
    code: out,
    description: 'Replaced eager getExperimentFlag/useExperiment with visibility-gated useExposureOnView',
  };
}

/**
 * CM-2 (`read-with-exposure`): Replaces exposure-less `flagsmith.getValue(f)` / `hasFeature(f)`
 * driving an experiment feature with `useExposureOnView` + `getAllFlags()?.[f]?.value`.
 */
export function applyCm2ReadWithExposure(input: CodemodInput): CodemodOutput {
  if (!input.feature) {
    return { changed: false, code: input.code, description: 'Missing feature name (no-op)' };
  }
  if (input.code.includes('useExposureOnView(') && !input.code.includes(`getValue('${input.feature}')`) && !input.code.includes(`getValue("${input.feature}")`)) {
    return { changed: false, code: input.code, description: 'Already records exposure on view (no-op)' };
  }
  const sf = createMemoryFile(input.code, input.filePath);
  let changed = false;

  for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const exprText = call.getExpression().getText();
    if (!exprText.endsWith('getValue') && !exprText.endsWith('hasFeature')) continue;
    const arg0 = call.getArguments()[0];
    if (!arg0 || !Node.isStringLiteral(arg0) || arg0.getLiteralValue() !== input.feature) continue;

    if (exprText.endsWith('getValue')) {
      call.replaceWithText(`flagsmith.getAllFlags()?.[${arg0.getText()}]?.value`);
    } else {
      call.replaceWithText(`Boolean(flagsmith.getAllFlags()?.[${arg0.getText()}]?.enabled)`);
    }
    changed = true;
  }

  if (!changed) {
    return { changed: false, code: input.code, description: 'No exposure-less getValue/hasFeature for feature (no-op)' };
  }

  sf.insertImportDeclaration(0, {
    namedImports: ['useExposureOnView'],
    moduleSpecifier: '../exposcope/useExposureOnView',
  });
  let out = sf.getFullText();
  out += `\n// Exposcope CM-2: ensure useExposureOnView(flagsmith, ${JSON.stringify(input.feature)}, ref) is mounted with the target element.\n`;
  return {
    changed: true,
    code: out,
    description: `Replaced exposure-less getValue/hasFeature for ${input.feature} with tracked flag access`,
  };
}

/**
 * CM-3 (`server-source-gate`): Ensures cached/default flags never suppress `$flag_exposure`
 * by gating exposure-sensitive rendering or recording on `flagsmith.loadingState?.source === 'SERVER'`.
 */
export function applyCm3ServerSourceGate(input: CodemodInput): CodemodOutput {
  if (input.code.includes("source === 'SERVER'") || input.code.includes('source === "SERVER"')) {
    return { changed: false, code: input.code, description: 'Already gated on SERVER loadingState (no-op)' };
  }
  const sf = createMemoryFile(input.code, input.filePath);
  let changed = false;

  for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const expr = call.getExpression().getText();
    if (!expr.endsWith('getExperimentFlag') && !expr.endsWith('trackExposureEvent')) continue;
    const stmt = call.getFirstAncestorByKind(SyntaxKind.ExpressionStatement);
    if (!stmt) continue;
    const parentText = stmt.getParent()?.getText() ?? '';
    if (parentText.includes('SERVER')) continue;
    stmt.replaceWithText(`if (flagsmith.loadingState?.source === 'SERVER') { ${stmt.getText()} }`);
    changed = true;
    break;
  }

  if (!changed) {
    return { changed: false, code: input.code, description: 'No unguarded exposure call found (no-op)' };
  }
  return {
    changed: true,
    code: sf.getFullText(),
    description: "Gated exposure evaluation on flagsmith.loadingState?.source === 'SERVER'",
  };
}

/**
 * CM-4 (`flicker-guard`): Inserts neutral loading guard `if (flagsmith.loadingState?.isLoading)` before variant JSX.
 */
export function applyCm4FlickerGuard(input: CodemodInput): CodemodOutput {
  if (input.code.includes('loadingState?.isLoading') || input.code.includes('cta-skeleton')) {
    return { changed: false, code: input.code, description: 'Loading skeleton guard already present (no-op)' };
  }
  const sf = createMemoryFile(input.code, input.filePath);
  let changed = false;

  for (const ret of sf.getDescendantsOfKind(SyntaxKind.ReturnStatement)) {
    const text = ret.getText();
    if (!text.includes('data-flag')) continue;
    const block = ret.getParentIfKind(SyntaxKind.Block);
    if (!block) continue;
    ret.replaceWithText(
      `if (flagsmith.loadingState?.isLoading) {\n    return <div className="cta-skeleton" aria-busy="true">Loading...</div>;\n  }\n  ${text}`,
    );
    changed = true;
    break;
  }

  if (!changed) {
    return { changed: false, code: input.code, description: 'No unguarded data-flag JSX return found (no-op)' };
  }
  return {
    changed: true,
    code: sf.getFullText(),
    description: 'Added neutral loading placeholder while flagsmith.loadingState?.isLoading is true',
  };
}

/**
 * CM-5 (`identity-unify`): Removes explicit `{ identifier: ... }` overrides from `trackEvent`
 * calls so the SDK's context identity matches `$flag_exposure`, and annotates mid-session `identify()`.
 */
export function applyCm5IdentityUnify(input: CodemodInput): CodemodOutput {
  const sf = createMemoryFile(input.code, input.filePath);
  let changed = false;

  for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const expr = call.getExpression().getText();
    if (!expr.endsWith('trackEvent')) continue;
    const args = call.getArguments();
    if (args.length < 2) continue;
    const second = args[1]!;
    if (!Node.isObjectLiteralExpression(second)) continue;
    const idProp = second.getProperty('identifier');
    if (!idProp) continue;

    idProp.remove();
    if (second.getProperties().length === 0) {
      call.removeArgument(1);
    }
    changed = true;
  }

  if (!changed) {
    return { changed: false, code: input.code, description: 'No explicit trackEvent identifier override found (no-op)' };
  }
  return {
    changed: true,
    code: sf.getFullText(),
    description: 'Removed explicit identifier override from trackEvent() so Flagsmith joins on context identity',
  };
}

/**
 * CM-6 (`flush-on-exit`): Wires `pagehide` + `visibilitychange` (`hidden`) to `flagsmith.flushEvents()`,
 * wraps `fetch` with `keepalive: true` (Spike S4), and lowers `flushInterval` below 10s.
 */
export function applyCm6FlushOnExit(input: CodemodInput): CodemodOutput {
  const hasPagehide = input.code.includes("'pagehide'") || input.code.includes('"pagehide"');
  const hasVis = input.code.includes("'visibilitychange'") || input.code.includes('"visibilitychange"');
  const hasFlush = input.code.includes('flushEvents()');
  if (hasPagehide && hasVis && hasFlush) {
    return { changed: false, code: input.code, description: 'Exit flush handlers already attached (no-op)' };
  }

  const sf = createMemoryFile(input.code, input.filePath);
  let changed = false;

  for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const expr = call.getExpression().getText();
    if (!expr.endsWith('init')) continue;
    const arg0 = call.getArguments()[0];
    if (!arg0 || !Node.isObjectLiteralExpression(arg0)) continue;

    // Lower flushInterval if still >= 10000 or absent inside eventProcessorConfig
    const epProp = arg0.getProperty('eventProcessorConfig');
    if (epProp && Node.isPropertyAssignment(epProp)) {
      const init = epProp.getInitializer();
      if (init && Node.isObjectLiteralExpression(init)) {
        const fi = init.getProperty('flushInterval');
        if (fi && Node.isPropertyAssignment(fi)) {
          fi.setInitializer(String(input.flushIntervalMs ?? 2000));
          changed = true;
        } else {
          init.addPropertyAssignment({ name: 'flushInterval', initializer: String(input.flushIntervalMs ?? 2000) });
          changed = true;
        }
      }
    }

    if (!arg0.getProperty('fetch')) {
      arg0.addPropertyAssignment({
        name: 'fetch',
        initializer: '(url, opts) => window.fetch(url, { ...(opts || {}), keepalive: true })',
      });
      changed = true;
    }

    const stmt = call.getFirstAncestorByKind(SyntaxKind.ExpressionStatement);
    if (stmt && (!hasPagehide || !hasVis || !hasFlush)) {
      stmt.replaceWithText(
        `${stmt.getText()}\nif (typeof window !== 'undefined') {\n  const __xsFlush = () => { void flagsmith.flushEvents(); };\n  window.addEventListener('pagehide', __xsFlush);\n  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') __xsFlush(); });\n}`,
      );
      changed = true;
    }
    break;
  }

  if (!changed) {
    return { changed: false, code: input.code, description: 'No flagsmith.init call found (no-op)' };
  }
  return {
    changed: true,
    code: sf.getFullText(),
    description: 'Added pagehide + visibilitychange flushEvents() with keepalive fetch and lowered flushInterval',
  };
}

/**
 * CM-7 (`event-name-constants`): Rewrites case-mismatched `trackEvent(...)` string literals
 * to canonical metric constants from `EXPOSCOPE_EVENTS` (fetched from `experiment-metrics/`).
 */
export function applyCm7EventNameConstants(input: CodemodInput): CodemodOutput {
  const metricNames = input.metricNames ?? [];
  if (metricNames.length === 0) {
    return { changed: false, code: input.code, description: 'No metric names provided (no-op)' };
  }
  const lowerMap = new Map(metricNames.map((m) => [m.toLowerCase(), m]));
  const sf = createMemoryFile(input.code, input.filePath);
  let changed = false;

  for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const expr = call.getExpression().getText();
    if (!expr.endsWith('trackEvent')) continue;
    const arg0 = call.getArguments()[0];
    if (!arg0 || !Node.isStringLiteral(arg0)) continue;
    const val = arg0.getLiteralValue();
    const canonical = lowerMap.get(val.toLowerCase());
    if (canonical && canonical !== val) {
      const constKey = canonical.toUpperCase().replace(/[^A-Z0-9]+/g, '_');
      arg0.replaceWithText(`EXPOSCOPE_EVENTS.${constKey}`);
      changed = true;
    }
  }

  if (!changed) {
    return { changed: false, code: input.code, description: 'All trackEvent names already match Flagsmith metrics (no-op)' };
  }
  sf.insertImportDeclaration(0, {
    namedImports: ['EXPOSCOPE_EVENTS'],
    moduleSpecifier: '../exposcope/events',
  });
  return {
    changed: true,
    code: sf.getFullText(),
    description: 'Replaced mismatched trackEvent literals with canonical EXPOSCOPE_EVENTS constants',
  };
}

/**
 * CM-8 (`add-seen-tracking`, v2 U1): Enables `withSeen: true` on `useExposureOnView` or inserts `trackSeen()`.
 */
export function applyCm8AddSeenTracking(input: CodemodInput): CodemodOutput {
  if (input.code.includes('withSeen: true') || input.code.includes('trackSeen(')) {
    return { changed: false, code: input.code, description: 'Seen tracking already enabled (no-op)' };
  }
  const sf = createMemoryFile(input.code, input.filePath);
  let changed = false;

  for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    if (call.getExpression().getText() !== 'useExposureOnView') continue;
    const args = call.getArguments();
    if (args.length >= 4 && Node.isObjectLiteralExpression(args[3]!)) {
      args[3]!.addPropertyAssignment({ name: 'withSeen', initializer: 'true' });
      changed = true;
    } else if (args.length === 3) {
      call.addArgument('{ withSeen: true }');
      changed = true;
    }
  }

  if (!changed) {
    return { changed: false, code: input.code, description: 'No useExposureOnView call found to augment (no-op)' };
  }
  return {
    changed: true,
    code: sf.getFullText(),
    description: 'Enabled Exposcope Seen (`seen_<feature>`) tracking in useExposureOnView',
  };
}
