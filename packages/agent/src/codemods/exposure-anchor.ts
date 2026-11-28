/**
 * @module @exposcope/agent/codemods/exposure-anchor
 * What: Shared `ts-morph` helpers for CM-1 / CM-2 / CM-8 that make generated exposure code compile and stay
 *       SRM-safe: find the enclosing React component, declare `exposureRef` (`useRef` + React import), import the
 *       Exposcope hook and `<ExposureSlot>`, and wrap the variant JSX in `<ExposureSlot>` so the exposure anchor
 *       renders in EVERY arm. Where the JSX can't be restructured safely (early returns, JSX built outside the
 *       return, no component), it leaves a precise `// EXPOSCOPE:` marker that the PR body lists as a manual step.
 * Why: A ref attached to treatment-only markup records exposures for treatment only. That is differential exposure
 *      (control users can never be "seen"), which causes SRM and biases the readout. The rule "the anchor renders in
 *      every arm, control included" is enforced here and re-checked by the post-fix parity re-crawl
 *      (`computeExposureParity` in `@exposcope/core`).
 * Flagsmith source: `$flag_exposure` via `trackExposureEvent`; `results_query.py` joins exposures per variation.
 */

import path from 'node:path';
import {
  Node,
  SyntaxKind,
  type ArrowFunction,
  type Block,
  type FunctionDeclaration,
  type FunctionExpression,
  type SourceFile,
} from 'ts-morph';

export type ComponentFn = FunctionDeclaration | ArrowFunction | FunctionExpression;

/** Exact marker left where the codemod could not attach the anchor itself. */
export function anchorMarker(refName = 'exposureRef'): string {
  return `// EXPOSCOPE: attach ${refName} to an element rendered in every arm (control included)`;
}
export const ANCHOR_MARKER = anchorMarker('exposureRef');
export const FLAGSMITH_SCOPE_MARKER =
  '// EXPOSCOPE: make the Flagsmith client available here as `flagsmith` (import it or call useFlagsmith())';
export const NO_COMPONENT_MARKER =
  '// EXPOSCOPE: move this flag read into the React component that renders the variant, then record exposure there with useExposureOnView';
export function domAnchorMarker(feature: string): string {
  return `// EXPOSCOPE: render the exposure anchor [data-flag="${feature}"][data-exposure-anchor] in every arm (control included)`;
}
const MARKER_PREFIX = '// EXPOSCOPE:';

/** Alias used when the file already binds `useExposureOnView` to a different (app-owned) hook. */
export const EXPOSCOPE_HOOK_ALIAS = 'useExposcopeExposureOnView';

export type ExposcopeModule = 'useExposureOnView' | 'ExposureSlot' | 'observeExposureOnView';

// ---------- file / scope helpers ----------

export function isTypeScriptFile(filePath: string): boolean {
  return !/\.(js|jsx|mjs|cjs)$/.test(filePath);
}

/** React file = .tsx/.jsx, imports react, or contains JSX. Anything else gets the plain-DOM helper. */
export function isReactFile(sf: SourceFile, filePath: string): boolean {
  if (/\.(tsx|jsx)$/.test(filePath)) return true;
  if (sf.getImportDeclarations().some((d) => d.getModuleSpecifierValue() === 'react')) return true;
  return (
    sf.getDescendantsOfKind(SyntaxKind.JsxElement).length > 0 ||
    sf.getDescendantsOfKind(SyntaxKind.JsxSelfClosingElement).length > 0
  );
}

/** Module specifier of the import that binds `localName`, if any. */
export function importSourceOf(sf: SourceFile, localName: string): string | undefined {
  for (const d of sf.getImportDeclarations()) {
    if (d.getDefaultImport()?.getText() === localName) return d.getModuleSpecifierValue();
    if (d.getNamespaceImport()?.getText() === localName) return d.getModuleSpecifierValue();
    for (const n of d.getNamedImports()) {
      if ((n.getAliasNode()?.getText() ?? n.getName()) === localName)
        return d.getModuleSpecifierValue();
    }
  }
  return undefined;
}

/** True when `name` is declared anywhere in the file (import, variable, function, class or parameter). */
export function isBound(sf: SourceFile, name: string): boolean {
  if (importSourceOf(sf, name) !== undefined) return true;
  for (const kind of [
    SyntaxKind.VariableDeclaration,
    SyntaxKind.Parameter,
    SyntaxKind.BindingElement,
  ] as const) {
    for (const d of sf.getDescendantsOfKind(kind)) {
      const n = d.getNameNode();
      if (Node.isIdentifier(n) && n.getText() === name) return true;
    }
  }
  return (
    sf.getFunctions().some((f) => f.getName() === name) ||
    sf.getClasses().some((c) => c.getName() === name)
  );
}

/** Directory (posix, relative like the input) where `src/exposcope/` helpers live for this file. */
export function exposcopeDirFor(filePath: string): string | null {
  const p = filePath.replace(/\\/g, '/');
  const m = /(^|\/)src\//.exec(p);
  if (!m) return null;
  return `${p.slice(0, m.index + m[0].length)}exposcope`;
}

/** Relative import specifier from `filePath` to `src/exposcope/<module>`. */
export function exposcopeImportPath(filePath: string, moduleName: ExposcopeModule): string {
  const dir = exposcopeDirFor(filePath);
  if (!dir) return `../exposcope/${moduleName}`;
  const fromDir = path.posix.dirname(filePath.replace(/\\/g, '/'));
  const rel = path.posix.relative(fromDir, `${dir}/${moduleName}`);
  return rel.startsWith('.') ? rel : `./${rel}`;
}

/** Ensures `{ moduleName }` is imported from Exposcope's generated helpers; returns the local name to call. */
export function ensureExposcopeImport(
  sf: SourceFile,
  filePath: string,
  moduleName: ExposcopeModule,
): string {
  for (const d of sf.getImportDeclarations()) {
    if (!d.getModuleSpecifierValue().endsWith(`exposcope/${moduleName}`)) continue;
    const named = d.getNamedImports().find((n) => n.getName() === moduleName);
    if (named) return named.getAliasNode()?.getText() ?? moduleName;
  }
  const spec = exposcopeImportPath(filePath, moduleName);
  const index = sf.getImportDeclarations().length;
  if (isBound(sf, moduleName)) {
    // Name already used by app code (e.g. an app-owned useExposureOnView with a different signature): alias ours.
    const alias =
      moduleName === 'useExposureOnView' ? EXPOSCOPE_HOOK_ALIAS : `Exposcope${moduleName}`;
    sf.insertImportDeclaration(index, {
      namedImports: [{ name: moduleName, alias }],
      moduleSpecifier: spec,
    });
    return alias;
  }
  sf.insertImportDeclaration(index, { namedImports: [moduleName], moduleSpecifier: spec });
  return moduleName;
}

/** Local name of the Exposcope hook if this file already imports it (without adding an import). */
export function existingExposcopeHookName(sf: SourceFile): string | undefined {
  for (const d of sf.getImportDeclarations()) {
    if (!d.getModuleSpecifierValue().endsWith('exposcope/useExposureOnView')) continue;
    const named = d.getNamedImports().find((n) => n.getName() === 'useExposureOnView');
    if (named) return named.getAliasNode()?.getText() ?? 'useExposureOnView';
  }
  return undefined;
}

/** Ensures `useRef` is importable from react; returns the expression to call (`useRef` or `React.useRef`). */
export function ensureUseRef(sf: SourceFile): string {
  const reactImport = sf
    .getImportDeclarations()
    .find((d) => d.getModuleSpecifierValue() === 'react' && !d.isTypeOnly());
  if (reactImport) {
    const ns = reactImport.getNamespaceImport();
    if (ns) return `${ns.getText()}.useRef`;
    const named = reactImport.getNamedImports().find((n) => n.getName() === 'useRef');
    if (named) return named.getAliasNode()?.getText() ?? 'useRef';
    reactImport.addNamedImport('useRef');
    return 'useRef';
  }
  sf.insertImportDeclaration(0, { namedImports: ['useRef'], moduleSpecifier: 'react' });
  return 'useRef';
}

// ---------- component helpers ----------

function functionName(fn: Node): string | undefined {
  if (Node.isFunctionDeclaration(fn)) return fn.getName();
  let parent = fn.getParent();
  // memo(() => ...) / forwardRef(function () {...})
  if (parent && Node.isCallExpression(parent)) parent = parent.getParent();
  if (parent && Node.isVariableDeclaration(parent)) return parent.getName();
  return undefined;
}

function isFunctionLike(n: Node): boolean {
  return (
    Node.isFunctionDeclaration(n) ||
    Node.isArrowFunction(n) ||
    Node.isFunctionExpression(n) ||
    Node.isMethodDeclaration(n)
  );
}

/** Nearest function-like ancestor (the function whose body `node` executes in). */
export function ownFunction(node: Node): Node | undefined {
  return node.getFirstAncestor((a) => isFunctionLike(a));
}

/** Nearest enclosing PascalCase function (a React component). Hooks can only be placed there. */
export function findEnclosingComponent(node: Node): ComponentFn | undefined {
  for (const a of node.getAncestors()) {
    if (!(Node.isFunctionDeclaration(a) || Node.isArrowFunction(a) || Node.isFunctionExpression(a)))
      continue;
    const name = functionName(a);
    if (name && /^[A-Z]/.test(name)) return a;
  }
  return undefined;
}

function ensureBlockBody(fn: ComponentFn): Block {
  const body = fn.getBody();
  if (body && Node.isBlock(body)) return body;
  if (Node.isArrowFunction(fn) && body) {
    fn.setBodyText(`return ${body.getText()};`);
  }
  return fn.getBody() as Block;
}

function ownReturns(fn: ComponentFn): Node[] {
  return fn.getDescendantsOfKind(SyntaxKind.ReturnStatement).filter((r) => ownFunction(r) === fn);
}

/** Hooks go before the first top-level statement that is (or contains) a return: after locals, before early returns. */
function hookInsertIndex(fn: ComponentFn, block: Block): number {
  const returns = ownReturns(fn);
  // insertStatements() counts comment-only lines, so index into the list that includes them.
  const stmts = block.getStatementsWithComments();
  let idx = stmts.findIndex((s) => returns.some((r) => r === s || r.getAncestors().includes(s)));
  if (idx === -1) return stmts.length;
  // Keep a comment that introduces the return attached to it.
  while (idx > 0 && Node.isCommentStatement(stmts[idx - 1]!)) idx--;
  return idx;
}

/** True when the component can return before its final JSX (e.g. `if (!flag) return null;`). */
function hasEarlyReturn(fn: ComponentFn, block: Block): boolean {
  const returns = ownReturns(fn);
  const stmts = block.getStatements();
  const last = stmts[stmts.length - 1];
  return returns.length > 1 || returns.some((r) => r !== last);
}

/** True when the leading comments of `node`'s statement already carry an EXPOSCOPE marker. */
export function hasMarker(node: Node): boolean {
  return node.getLeadingCommentRanges().some((c) => c.getText().startsWith(MARKER_PREFIX));
}

// ---------- anchor discovery ----------

function jsxFlagValue(el: Node): string | undefined {
  if (!(Node.isJsxOpeningElement(el) || Node.isJsxSelfClosingElement(el))) return undefined;
  for (const attr of el.getAttributes()) {
    if (!Node.isJsxAttribute(attr) || attr.getNameNode().getText() !== 'data-flag') continue;
    const init = attr.getInitializer();
    if (init && Node.isStringLiteral(init)) return init.getLiteralValue();
    if (init && Node.isJsxExpression(init)) {
      const e = init.getExpression();
      if (e && (Node.isStringLiteral(e) || Node.isNoSubstitutionTemplateLiteral(e)))
        return e.getLiteralValue();
    }
  }
  return undefined;
}

function isVariantBranching(n: Node): boolean {
  if (Node.isConditionalExpression(n)) return true;
  if (Node.isBinaryExpression(n)) {
    const op = n.getOperatorToken().getKind();
    return (
      op === SyntaxKind.AmpersandAmpersandToken ||
      op === SyntaxKind.BarBarToken ||
      op === SyntaxKind.QuestionQuestionToken
    );
  }
  return false;
}

function isEmptyBranch(n: Node | undefined): boolean {
  if (!n) return true;
  const t = n.getText().trim();
  return t === 'null' || t === 'undefined' || t === 'false' || t === "''" || t === '""';
}

/** Does this conditional render nothing in one arm (e.g. `cond && <Banner/>`, `cond ? <Banner/> : null`)? */
function rendersNothingInOneArm(target: Node): boolean {
  let e: Node | undefined = Node.isJsxExpression(target) ? target.getExpression() : target;
  while (e && Node.isParenthesizedExpression(e)) e = e.getExpression();
  if (!e) return false;
  if (Node.isBinaryExpression(e)) return true;
  if (Node.isConditionalExpression(e))
    return isEmptyBranch(e.getWhenTrue()) || isEmptyBranch(e.getWhenFalse());
  return false;
}

function isJsxChildExpression(n: Node): boolean {
  const p = n.getParent();
  return Node.isJsxExpression(n) && !!p && (Node.isJsxElement(p) || Node.isJsxFragment(p));
}

function referencesAny(n: Node, names: Set<string>): boolean {
  if (names.size === 0) return false;
  return n.getDescendantsOfKind(SyntaxKind.Identifier).some((id) => names.has(id.getText()));
}

/**
 * Finds the outermost JSX that carries the variant inside the component's return, so wrapping it in
 * `<ExposureSlot>` yields one anchor rendered in every arm. Returns [] if nothing can be wrapped safely.
 */
function findAnchorTargets(
  fn: ComponentFn,
  feature: string | undefined,
  flagVars: Set<string>,
): Node[] {
  const candidates: Node[] = [];

  // 1. Elements marked data-flag="<feature>": climb to the outermost variant branch inside the return.
  const flagged = [
    ...fn.getDescendantsOfKind(SyntaxKind.JsxOpeningElement),
    ...fn.getDescendantsOfKind(SyntaxKind.JsxSelfClosingElement),
  ].filter((el) => feature !== undefined && jsxFlagValue(el) === feature && ownFunction(el) === fn);
  for (const opening of flagged) {
    const element: Node = Node.isJsxOpeningElement(opening) ? opening.getParentOrThrow() : opening;
    let candidate: Node = element;
    let pendingBranch = false;
    let reachedReturn = false;
    let cur: Node = element;
    for (let p = cur.getParent(); p; cur = p, p = p.getParent()) {
      if (isVariantBranching(p)) {
        pendingBranch = true;
      } else if (isJsxChildExpression(p) && pendingBranch) {
        candidate = p;
        pendingBranch = false;
      } else if (Node.isReturnStatement(p)) {
        if (pendingBranch) candidate = cur;
        reachedReturn = true;
        break;
      } else if (isFunctionLike(p) || Node.isVariableDeclaration(p) || Node.isJsxAttribute(p)) {
        break; // JSX built outside the return (or inside a callback): not safe to restructure
      }
    }
    if (reachedReturn) candidates.push(candidate);
  }

  // 2. No markers: branches on the flag variable itself (`{flag?.enabled && <Banner/>}` / `return flag ? ... : null`).
  if (candidates.length === 0 && flagVars.size > 0) {
    for (const jx of fn.getDescendantsOfKind(SyntaxKind.JsxExpression)) {
      const e = jx.getExpression();
      if (
        isJsxChildExpression(jx) &&
        ownFunction(jx) === fn &&
        e &&
        isVariantBranching(e) &&
        referencesAny(e, flagVars)
      ) {
        candidates.push(jx);
      }
    }
    for (const r of ownReturns(fn)) {
      let e = Node.isReturnStatement(r) ? r.getExpression() : undefined;
      while (e && Node.isParenthesizedExpression(e)) e = e.getExpression();
      if (e && isVariantBranching(e) && referencesAny(e, flagVars)) candidates.push(e);
    }
  }

  // Keep outermost, unique targets in source order.
  const unique = [...new Set(candidates)];
  return unique
    .filter((c) => !unique.some((o) => o !== c && c.getAncestors().includes(o)))
    .sort((a, b) => a.getStart() - b.getStart());
}

/**
 * Local variables that carry the flag: initialised from a read of `feature` (`getAllFlags()?.['f']`, `flags?.f`,
 * the rewritten target) or derived from such a variable (`const show = flag?.enabled`). Used to recognise
 * `{show && <Banner/>}` as the variant branch when there is no `data-flag` marker.
 */
function flagVariables(
  fn: ComponentFn,
  feature: string | undefined,
  seed: Set<string>,
): Set<string> {
  const vars = new Set(seed);
  if (!feature) return vars;
  const esc = feature.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const readsFeature = new RegExp(`['"\`]${esc}['"\`]|\\.${esc}\\b`);
  const decls = fn
    .getDescendantsOfKind(SyntaxKind.VariableDeclaration)
    .filter((d) => ownFunction(d) === fn && Node.isIdentifier(d.getNameNode()));
  for (let grew = true; grew;) {
    grew = false;
    for (const d of decls) {
      const init = d.getInitializer();
      if (vars.has(d.getName()) || !init) continue;
      if (readsFeature.test(init.getText()) || referencesAny(init, vars)) {
        vars.add(d.getName());
        grew = true;
      }
    }
  }
  return vars;
}

function alreadyAnchored(
  fn: ComponentFn,
  feature: string | undefined,
  hookName: string | undefined,
): boolean {
  const usesHook = hookName
    ? fn.getDescendantsOfKind(SyntaxKind.CallExpression).some((c) => {
        if (c.getExpression().getText() !== hookName) return false;
        const a1 = c.getArguments()[1];
        return !feature || !a1 || !Node.isStringLiteral(a1) || a1.getLiteralValue() === feature;
      })
    : false;
  return usesHook;
}

/**
 * ts-morph re-indents every continuation line of replacement text by the node's indentation; strip that base
 * indentation first so the wrapped JSX keeps its original layout.
 */
function dedentContinuationLines(sf: SourceFile, node: Node): string {
  const lineStart = sf.getFullText().lastIndexOf('\n', node.getStart() - 1) + 1;
  const base = /^[ \t]*/.exec(sf.getFullText().slice(lineStart, node.getStart()))?.[0] ?? '';
  if (!base) return node.getText();
  return node
    .getText()
    .split('\n')
    .map((l, i) => (i > 0 && l.startsWith(base) ? l.slice(base.length) : l))
    .join('\n');
}

function freshName(sf: SourceFile, base: string, taken: Set<string>): string {
  for (let i = 1; ; i++) {
    const name = i === 1 ? base : `${base}${i}`;
    if (!taken.has(name) && !isBound(sf, name)) {
      taken.add(name);
      return name;
    }
  }
}

export interface InstallExposureResult {
  installed: boolean;
  anchors: number;
  /** ref names whose ExposureSlot wraps a branch that renders nothing for one arm (needs minHeight) */
  emptyArmRefs: string[];
}

/**
 * Installs `const exposureRef = useRef<HTMLElement | null>(null); useExposureOnView(client, feature, exposureRef);`
 * at the top of the component (before any early return) and wraps the variant JSX in
 * `<ExposureSlot feature=... anchorRef={exposureRef}>` so the anchor renders in every arm. Falls back to the
 * precise ANCHOR_MARKER when the JSX can't be restructured safely.
 */
export function installReactExposure(params: {
  sf: SourceFile;
  fn: ComponentFn;
  filePath: string;
  feature: string | undefined;
  featureArgText: string;
  clientExpr: string;
  flagVars: Set<string>;
}): InstallExposureResult {
  const { sf, fn, filePath, feature, featureArgText, clientExpr, flagVars } = params;
  if (alreadyAnchored(fn, feature, existingExposcopeHookName(sf))) {
    return { installed: false, anchors: 0, emptyArmRefs: [] };
  }

  const block = ensureBlockBody(fn);
  const targets = hasEarlyReturn(fn, block)
    ? []
    : findAnchorTargets(fn, feature, flagVariables(fn, feature, flagVars));
  const useRefExpr = ensureUseRef(sf);
  const hookName = ensureExposcopeImport(sf, filePath, 'useExposureOnView');
  const slotName =
    targets.length > 0 ? ensureExposcopeImport(sf, filePath, 'ExposureSlot') : undefined;

  const taken = new Set<string>();
  const refNames = targets.length > 0 ? targets.map(() => freshName(sf, 'exposureRef', taken)) : [];
  const emptyArmRefs: string[] = [];

  // Wrap from the last target to the first so earlier node positions stay valid.
  const featureAttr =
    feature !== undefined && /^[\w.-]+$/.test(feature)
      ? `feature="${feature}"`
      : `feature={${featureArgText}}`;
  for (let i = targets.length - 1; i >= 0; i--) {
    const t = targets[i]!;
    const ref = refNames[i]!;
    if (rendersNothingInOneArm(t)) emptyArmRefs.push(ref);
    const open = `<${slotName} ${featureAttr} anchorRef={${ref}}>`;
    const close = `</${slotName}>`;
    const isJsx =
      Node.isJsxExpression(t) ||
      Node.isJsxElement(t) ||
      Node.isJsxSelfClosingElement(t) ||
      Node.isJsxFragment(t);
    const inner = dedentContinuationLines(sf, t);
    t.replaceWithText(isJsx ? `${open}${inner}${close}` : `${open}{${inner}}${close}`);
  }

  // Hook statements (ref declarations first, then the visibility-gated hooks).
  const ts = isTypeScriptFile(filePath);
  const refInit = ts ? `${useRefExpr}<HTMLElement | null>(null)` : `${useRefExpr}(null)`;
  const lines: string[] = [];
  const rootIdent = clientExpr.split(/[.?([]/)[0] ?? clientExpr;
  if (!isBound(sf, rootIdent)) lines.push(FLAGSMITH_SCOPE_MARKER);
  if (refNames.length === 0) {
    // Could not restructure the JSX safely: declare the ref so the file compiles, and mark the manual step.
    const reuse = fn
      .getDescendantsOfKind(SyntaxKind.VariableDeclaration)
      .some((d) => d.getName() === 'exposureRef');
    lines.push(ANCHOR_MARKER);
    if (!reuse) lines.push(`const exposureRef = ${refInit};`);
    lines.push(`${hookName}(${clientExpr}, ${featureArgText}, exposureRef);`);
  } else {
    for (const ref of refNames) lines.push(`const ${ref} = ${refInit};`);
    for (const ref of refNames)
      lines.push(`${hookName}(${clientExpr}, ${featureArgText}, ${ref});`);
  }
  block.insertStatements(hookInsertIndex(fn, block), lines);

  return { installed: true, anchors: refNames.length, emptyArmRefs };
}

// ---------- manual steps ----------

/** Turns every `// EXPOSCOPE:` marker (and every ExposureSlot whose control arm is empty) into a PR manual step. */
export function collectManualSteps(
  code: string,
  filePath: string,
  emptyArmRefs: string[] = [],
): string[] {
  const steps: string[] = [];
  const lines = code.split(/\r?\n/);
  lines.forEach((line, i) => {
    const at = line.indexOf(MARKER_PREFIX);
    if (at !== -1)
      steps.push(`${filePath}:${i + 1}: ${line.slice(at + MARKER_PREFIX.length).trim()}`);
  });
  for (const ref of emptyArmRefs) {
    const i = lines.findIndex((l) => l.includes(`anchorRef={${ref}}`));
    if (i !== -1) {
      steps.push(
        `${filePath}:${i + 1}: one arm renders nothing inside <ExposureSlot anchorRef={${ref}}>; pass minHeight={...} matching the treatment so both arms are observed with the same geometry`,
      );
    }
  }
  return steps;
}
