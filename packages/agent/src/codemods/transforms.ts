/**
 * @module @exposcope/agent/codemods/transforms
 * What: Pure deterministic `ts-morph` AST codemods (CM-1..CM-8) fixing exposure, cache, flicker,
 *       identity, exit-flush, event-casing, and Seen tracking issues (F-33). CM-1/CM-2/CM-8 emit compilable code
 *       (declared `useRef` ref + imports) and variant-independent `<ExposureSlot>` anchors (see exposure-anchor.ts).
 * Why: Deterministic AST rewrites guarantee explainability (Rule R8) and zero LLM hallucinations.
 * Flagsmith source: Targets `@flagsmith/flagsmith` SDK APIs verified in `03-flagsmith-integration-reference.md`.
 */

import {
  IndentationText,
  Node,
  Project,
  QuoteKind,
  SyntaxKind,
  type CallExpression,
  type SourceFile,
  type Statement,
} from 'ts-morph';
import {
  anchorMarker,
  EXPOSCOPE_HOOK_ALIAS,
  collectManualSteps,
  domAnchorMarker,
  ensureExposcopeImport,
  ensureUseRef,
  findEnclosingComponent,
  FLAGSMITH_SCOPE_MARKER,
  hasMarker,
  importSourceOf,
  installReactExposure,
  isBound,
  isReactFile,
  isTypeScriptFile,
  NO_COMPONENT_MARKER,
  type ComponentFn,
} from './exposure-anchor.js';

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
  /** `file:line: what to do` for every place the codemod could not finish safely (listed in the PR body). */
  manualSteps?: string[];
}

/** Uses the file's dominant quote style for generated imports. */
function detectQuoteKind(code: string): QuoteKind {
  const single = (code.match(/from '/g) ?? []).length;
  const double = (code.match(/from "/g) ?? []).length;
  return double > single ? QuoteKind.Double : QuoteKind.Single;
}

/** Matches the file's own indentation so inserted statements line up with existing code. */
function detectIndentation(code: string): IndentationText {
  const m = /^([ \t]+)[^\s*]/m.exec(code); // skip JSDoc ' * ' continuation lines
  if (m?.[1]?.startsWith('\t')) return IndentationText.Tab;
  return m?.[1]?.length === 4 ? IndentationText.FourSpaces : IndentationText.TwoSpaces;
}

function createMemoryFile(code: string, filePath = 'Component.tsx'): SourceFile {
  const project = new Project({
    useInMemoryFileSystem: true,
    compilerOptions: { allowJs: true, jsx: 4 },
    manipulationSettings: {
      indentationText: detectIndentation(code),
      quoteKind: detectQuoteKind(code),
    },
  });
  return project.createSourceFile(filePath, code);
}

/** Client expression the SDK call was made on (`flagsmith` for bare `useExperiment` / `getExperimentFlag`). */
function clientOf(call: CallExpression): string {
  const callee = call.getExpression();
  return Node.isPropertyAccessExpression(callee) ? callee.getExpression().getText() : 'flagsmith';
}

function calleeName(call: CallExpression): string {
  const callee = call.getExpression();
  return Node.isPropertyAccessExpression(callee) ? callee.getName() : callee.getText();
}

/** The statement that directly contains `node` inside a statement list (Block / SourceFile / case clause). */
function containingListStatement(node: Node): Statement | undefined {
  const stmt = node.getFirstAncestor(
    (a) => Node.isStatement(a) && !!a.getParent() && Node.isStatemented(a.getParent()!),
  );
  return stmt as Statement | undefined;
}

/** Inserts `lines` before (offset 0) or after (offset 1) `stmt` in its statement list. */
function insertBesideStatement(stmt: Statement, lines: string[], offset: 0 | 1): void {
  const parent = stmt.getParent();
  if (!parent || !Node.isStatemented(parent)) return;
  parent.insertStatements(parent.getStatementsWithComments().indexOf(stmt) + offset, lines);
}

interface ExposureTarget {
  call: CallExpression;
  /** `'free_shipping_banner'` (source text of the feature argument) */
  featureArgText: string;
  feature: string | undefined;
  clientExpr: string;
}

function findReadCalls(
  sf: SourceFile,
  names: string[],
  feature: string | undefined,
  requireLiteral: boolean,
): ExposureTarget[] {
  const out: ExposureTarget[] = [];
  for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    if (!names.includes(calleeName(call))) continue;
    const arg0 = call.getArguments()[0];
    const literal = arg0 && Node.isStringLiteral(arg0) ? arg0.getLiteralValue() : undefined;
    if (requireLiteral && literal === undefined) continue;
    if (feature && literal !== undefined && literal !== feature) continue;
    out.push({
      call,
      featureArgText: arg0 ? arg0.getText() : JSON.stringify(feature ?? 'feature'),
      feature: literal ?? feature,
      clientExpr: clientOf(call),
    });
  }
  return out;
}

/**
 * Moves exposure recording for `targets` to visibility-gated, variant-independent anchors. `rewriteRead` turns a
 * read-position call into a read-only lookup; eager statement calls (`flagsmith.getExperimentFlag(f);`) are removed.
 *  - React files: `useRef` ref + Exposcope `useExposureOnView` at the top of the component, `<ExposureSlot>` around
 *    the variant JSX (renders in every arm), or the exact `// EXPOSCOPE:` marker when JSX can't be restructured.
 *  - Plain DOM files: `observeExposureOnView(flagsmith, f)` (element lookup on `[data-flag][data-exposure-anchor]`)
 *    with a marker asking for that anchor to be rendered in every arm.
 */
function moveExposureToView(
  sf: SourceFile,
  filePath: string,
  targets: ExposureTarget[],
  rewriteRead: (t: ExposureTarget) => string,
  removeEagerStatements: boolean,
): { emptyArmRefs: string[] } {
  const react = isReactFile(sf, filePath);
  const components = new Map<ComponentFn, { t: ExposureTarget; flagVars: Set<string> }>();
  const domDone = new Set<string>();
  let usesDomHelper = false;

  for (const t of targets) {
    if (t.call.wasForgotten()) continue;
    const parent = t.call.getParent();
    const isEagerStatement =
      removeEagerStatements && !!parent && Node.isExpressionStatement(parent);
    const varDecl = parent && Node.isVariableDeclaration(parent) ? parent : undefined;

    if (react) {
      const comp = findEnclosingComponent(t.call);
      if (!comp) {
        const stmt = containingListStatement(t.call);
        if (stmt && !hasMarker(stmt)) insertBesideStatement(stmt, [NO_COMPONENT_MARKER], 0);
        // Reads (CM-2) are still made side-effect free; an eager exposure call (CM-1) stays until it is moved.
        if (!removeEagerStatements) t.call.replaceWithText(rewriteRead(t));
        continue;
      }
      const entry = components.get(comp) ?? { t, flagVars: new Set<string>() };
      if (varDecl && Node.isIdentifier(varDecl.getNameNode()))
        entry.flagVars.add(varDecl.getName());
      components.set(comp, entry);
      if (isEagerStatement) {
        const stmt = parent!;
        if (Node.isStatemented(stmt.getParentOrThrow())) (stmt as Statement).remove();
        else stmt.replaceWithText('{}');
      } else {
        t.call.replaceWithText(rewriteRead(t));
      }
      continue;
    }

    // Plain DOM (no React): element lookup instead of a hook.
    usesDomHelper = true;
    const observe = `observeExposureOnView(${t.clientExpr}, ${t.featureArgText});`;
    const marker = domAnchorMarker(t.feature ?? 'feature');
    if (isEagerStatement) {
      const stmt = parent as Statement;
      if (Node.isStatemented(stmt.getParentOrThrow())) {
        insertBesideStatement(stmt, domDone.has(t.featureArgText) ? [] : [marker, observe], 0);
        stmt.remove();
      } else {
        stmt.replaceWithText(observe);
      }
    } else {
      const stmt = containingListStatement(t.call);
      t.call.replaceWithText(rewriteRead(t));
      if (stmt && !domDone.has(t.featureArgText)) insertBesideStatement(stmt, [marker, observe], 1);
    }
    domDone.add(t.featureArgText);
  }

  const emptyArmRefs: string[] = [];
  for (const [fn, { t, flagVars }] of components) {
    const res = installReactExposure({
      sf,
      fn,
      filePath,
      feature: t.feature,
      featureArgText: t.featureArgText,
      clientExpr: t.clientExpr,
      flagVars,
    });
    emptyArmRefs.push(...res.emptyArmRefs);
  }

  if (usesDomHelper) {
    const name = ensureExposcopeImport(sf, filePath, 'observeExposureOnView');
    if (name !== 'observeExposureOnView') {
      // Aliased import: point the generated calls at the alias.
      for (const c of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
        if (c.getExpression().getText() === 'observeExposureOnView')
          c.getExpression().replaceWithText(name);
      }
    }
    const root = targets[0]?.clientExpr.split(/[.?([]/)[0] ?? 'flagsmith';
    if (!isBound(sf, root))
      sf.insertStatements(sf.getImportDeclarations().length, [FLAGSMITH_SCOPE_MARKER]);
  }
  return { emptyArmRefs };
}

/**
 * CM-1 (`exposure-on-view`): Replaces eager `getExperimentFlag(feature)` / `useExperiment(feature)` with a read-only
 * `getAllFlags()?.[feature]` lookup plus visibility-gated exposure that is variant-independent:
 *   const exposureRef = useRef<HTMLElement | null>(null);
 *   useExposureOnView(flagsmith, feature, exposureRef);
 *   ...<ExposureSlot feature="f" anchorRef={exposureRef}>{variant ? <Banner/> : <Control/>}</ExposureSlot>
 * `ExposureSlot` renders the same wrapper in every arm, so control users can be "seen" too (no differential exposure).
 * When the JSX can't be restructured safely it leaves `// EXPOSCOPE: attach exposureRef to an element rendered in
 * every arm (control included)` and returns it as a manual step. Idempotent: no eager call left means no-op.
 */
export function applyCm1ExposureOnView(input: CodemodInput): CodemodOutput {
  const filePath = input.filePath ?? 'Component.tsx';
  const sf = createMemoryFile(input.code, filePath);
  const targets = findReadCalls(sf, ['getExperimentFlag', 'useExperiment'], input.feature, false);
  if (targets.length === 0) {
    return {
      changed: false,
      code: input.code,
      description: 'No eager getExperimentFlag/useExperiment found (no-op)',
    };
  }

  const { emptyArmRefs } = moveExposureToView(
    sf,
    filePath,
    targets,
    (t) => `${t.clientExpr}.getAllFlags()?.[${t.featureArgText}]`,
    true,
  );
  const code = sf.getFullText();
  if (code === input.code) {
    return {
      changed: false,
      code: input.code,
      description: 'Already marked for a manual exposure fix (no-op)',
      manualSteps: collectManualSteps(code, filePath),
    };
  }
  const manualSteps = collectManualSteps(code, filePath, emptyArmRefs);
  return {
    changed: true,
    code,
    description:
      'Replaced eager getExperimentFlag/useExperiment with visibility-gated useExposureOnView on a variant-independent anchor',
    manualSteps,
  };
}

/**
 * CM-2 (`read-with-exposure`): Replaces exposure-less `flagsmith.getValue(f)` / `hasFeature(f)` driving an experiment
 * feature with a read-only `getAllFlags()?.[f]` lookup, and installs the same ref + `useExposureOnView` +
 * `<ExposureSlot>` anchor as CM-1 (or `observeExposureOnView` in plain DOM files) so exposure is actually recorded.
 */
export function applyCm2ReadWithExposure(input: CodemodInput): CodemodOutput {
  if (!input.feature) {
    return { changed: false, code: input.code, description: 'Missing feature name (no-op)' };
  }
  const filePath = input.filePath ?? 'Component.tsx';
  const sf = createMemoryFile(input.code, filePath);
  const targets = findReadCalls(sf, ['getValue', 'hasFeature'], input.feature, true);
  if (targets.length === 0) {
    return {
      changed: false,
      code: input.code,
      description: 'No exposure-less getValue/hasFeature for feature (no-op)',
    };
  }

  const { emptyArmRefs } = moveExposureToView(
    sf,
    filePath,
    targets,
    (t) =>
      calleeName(t.call) === 'getValue'
        ? `${t.clientExpr}.getAllFlags()?.[${t.featureArgText}]?.value`
        : `Boolean(${t.clientExpr}.getAllFlags()?.[${t.featureArgText}]?.enabled)`,
    false,
  );
  const code = sf.getFullText();
  if (code === input.code) {
    return {
      changed: false,
      code: input.code,
      description: 'Already marked for a manual exposure fix (no-op)',
      manualSteps: collectManualSteps(code, filePath),
    };
  }
  return {
    changed: true,
    code,
    description: `Replaced exposure-less getValue/hasFeature for ${input.feature} with tracked flag access`,
    manualSteps: collectManualSteps(code, filePath, emptyArmRefs),
  };
}

/**
 * CM-3 (`server-source-gate`): Ensures cached/default flags never suppress `$flag_exposure`
 * by gating exposure-sensitive rendering or recording on `flagsmith.loadingState?.source === 'SERVER'`.
 */
export function applyCm3ServerSourceGate(input: CodemodInput): CodemodOutput {
  if (input.code.includes("source === 'SERVER'") || input.code.includes('source === "SERVER"')) {
    return {
      changed: false,
      code: input.code,
      description: 'Already gated on SERVER loadingState (no-op)',
    };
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
    return {
      changed: false,
      code: input.code,
      description: 'No unguarded exposure call found (no-op)',
    };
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
    return {
      changed: false,
      code: input.code,
      description: 'Loading skeleton guard already present (no-op)',
    };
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
    return {
      changed: false,
      code: input.code,
      description: 'No unguarded data-flag JSX return found (no-op)',
    };
  }
  return {
    changed: true,
    code: sf.getFullText(),
    description:
      'Added neutral loading placeholder while flagsmith.loadingState?.isLoading is true',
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
    return {
      changed: false,
      code: input.code,
      description: 'No explicit trackEvent identifier override found (no-op)',
    };
  }
  return {
    changed: true,
    code: sf.getFullText(),
    description:
      'Removed explicit identifier override from trackEvent() so Flagsmith joins on context identity',
  };
}

/**
 * CM-6 (`flush-on-exit`): Wires `pagehide` + `visibilitychange` (`hidden`) to `flagsmith.flushEvents()`,
 * wraps `fetch` with `keepalive: true` (Spike S4), and lowers `flushInterval` below 10s.
 */
export function applyCm6FlushOnExit(input: CodemodInput): CodemodOutput {
  const hasPagehide = input.code.includes("'pagehide'") || input.code.includes('"pagehide"');
  const hasVis =
    input.code.includes("'visibilitychange'") || input.code.includes('"visibilitychange"');
  const hasFlush = input.code.includes('flushEvents()');
  if (hasPagehide && hasVis && hasFlush) {
    return {
      changed: false,
      code: input.code,
      description: 'Exit flush handlers already attached (no-op)',
    };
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
          init.addPropertyAssignment({
            name: 'flushInterval',
            initializer: String(input.flushIntervalMs ?? 2000),
          });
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
    return {
      changed: false,
      code: input.code,
      description: 'No flagsmith.init call found (no-op)',
    };
  }
  return {
    changed: true,
    code: sf.getFullText(),
    description:
      'Added pagehide + visibilitychange flushEvents() with keepalive fetch and lowered flushInterval',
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
    return {
      changed: false,
      code: input.code,
      description: 'All trackEvent names already match Flagsmith metrics (no-op)',
    };
  }
  sf.insertImportDeclaration(0, {
    namedImports: ['EXPOSCOPE_EVENTS'],
    moduleSpecifier: '../exposcope/events',
  });
  return {
    changed: true,
    code: sf.getFullText(),
    description:
      'Replaced mismatched trackEvent literals with canonical EXPOSCOPE_EVENTS constants',
  };
}

/**
 * CM-8 (`add-seen-tracking`, v2 U1): Enables `withSeen: true` on Exposcope's `useExposureOnView`. Also keeps the
 * file compilable: imports the hook when it is unbound, and declares an undeclared ref argument with `useRef`
 * (marking it with the anchor rule). App-owned hooks that merely share the name are left alone, because their
 * options type may not accept `withSeen`.
 */
export function applyCm8AddSeenTracking(input: CodemodInput): CodemodOutput {
  if (input.code.includes('withSeen: true') || input.code.includes('trackSeen(')) {
    return {
      changed: false,
      code: input.code,
      description: 'Seen tracking already enabled (no-op)',
    };
  }
  const filePath = input.filePath ?? 'Component.tsx';
  const sf = createMemoryFile(input.code, filePath);
  let changed = false;
  let needsImport = false;

  for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const name = call.getExpression().getText();
    if (name !== 'useExposureOnView' && name !== EXPOSCOPE_HOOK_ALIAS) continue;
    const source = importSourceOf(sf, name);
    if (source ? !source.endsWith('exposcope/useExposureOnView') : isBound(sf, name)) continue; // app-owned hook

    const args = call.getArguments();
    if (args.length >= 4 && Node.isObjectLiteralExpression(args[3]!)) {
      args[3]!.addPropertyAssignment({ name: 'withSeen', initializer: 'true' });
    } else if (args.length === 3) {
      call.addArgument('{ withSeen: true }');
    } else {
      continue;
    }
    changed = true;
    if (!source) needsImport = true;

    // An undeclared ref would not compile: declare it next to the hook (inside a component) or mark it.
    const refArg = call.getArguments()[2];
    if (refArg && Node.isIdentifier(refArg) && !isBound(sf, refArg.getText())) {
      const ref = refArg.getText();
      const stmt = containingListStatement(call);
      if (!stmt || hasMarker(stmt)) continue;
      if (findEnclosingComponent(call)) {
        const useRefExpr = ensureUseRef(sf);
        const init = isTypeScriptFile(filePath)
          ? `${useRefExpr}<HTMLElement | null>(null)`
          : `${useRefExpr}(null)`;
        insertBesideStatement(stmt, [anchorMarker(ref), `const ${ref} = ${init};`], 0);
      } else {
        insertBesideStatement(stmt, [NO_COMPONENT_MARKER], 0);
      }
    }
  }

  if (!changed) {
    return {
      changed: false,
      code: input.code,
      description: 'No Exposcope useExposureOnView call found to augment (no-op)',
    };
  }
  if (needsImport) ensureExposcopeImport(sf, filePath, 'useExposureOnView');
  const code = sf.getFullText();
  if (code === input.code) {
    return {
      changed: false,
      code: input.code,
      description: 'Already marked for a manual exposure fix (no-op)',
      manualSteps: collectManualSteps(code, filePath),
    };
  }
  return {
    changed: true,
    code,
    description: 'Enabled Exposcope Seen (`seen_<feature>`) tracking in useExposureOnView',
    manualSteps: collectManualSteps(code, filePath),
  };
}
