/**
 * @module @exposcope/report/html
 * What: Generates a self-contained offline HTML report (`index.html` + copied relative `assets/`) in the console's
 *       Dossier material: light ruled evidence paper on a desk (dark or light desk, toggleable), a case header per
 *       experiment, Newsreader figures, pen-red for failures and evidence-blue for links, a static verdict stamp and
 *       a highlighter on the key measured number. Keeps severity marks, X-ray screenshot pairs, frame strips,
 *       interactive per-identity timelines, Flagsmith cross-check, and bias arithmetic (F-28).
 *       Fonts (IBM Plex Sans / Condensed / Mono, Newsreader; latin subset, SIL OFL) are copied from
 *       `src/assets/fonts` into `report/assets/fonts`; without them the report falls back to system fonts.
 *       Motion is deliberately absent: the report must read the same printed or as a PDF (print CSS opens every
 *       evidence `<details>` and drops the desk).
 * Why: Meets Track 02 T2-4 ("clear output") so PMs grasp impact in 30s and engineers debug in 5m.
 * Flagsmith source: Visualizes `$flag_exposure` timelines alongside Flagsmith `/exposures/` and `/results/`.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Eta } from 'eta';
import {
  redactKnownSecrets,
  renderScoreBadgeSvg,
  type AuditRunOutput,
  type ExperimentAudit,
  type Finding,
  type Session,
} from '@exposcope/core';
import { formatPct, formatSignedPct } from './terminal.js';
import {
  WHY_FLAGSMITH_MISCOUNTS,
  checkStatus,
  exposureFunnel,
  filmstripFor,
  measuredVsThreshold,
  seenRateGap,
  srmContrast,
} from './checks.js';

export interface HtmlReportOptions {
  run: AuditRunOutput;
  sessions: Session[];
  runDir: string;
  outDir?: string;
  secrets?: string[];
  cliCallsLogPath?: string;
  customSummaryByFeature?: Record<string, string>;
  fixDetails?: {
    branch?: string;
    prUrl?: string;
    beforeScore?: number;
    afterScore?: number;
    diff?: string;
  };
}

function escapeHtml(text: string): string {
  return text.replace(/[<>&"']/g, (ch) => {
    switch (ch) {
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '&':
        return '&amp;';
      case '"':
        return '&quot;';
      default:
        return '&#39;';
    }
  });
}

/**
 * Splits a check line ("Measured 75% (12/16) of exposed sessions never visible … · fails above 0%") into the
 * Blacklight-style statement next to the big numeral and the baseline it is compared with.
 */
export function splitMeasured(
  measured: string,
  fallback: string,
): { statement: string; baseline: string | null } {
  const m = /^Measured\s+\S+(?:\s+\([^)]*\))?\s+(.*?)(?:\s+·\s+(fails (?:above|below) .*))?$/.exec(
    measured,
  );
  if (!m || !m[1]) return { statement: fallback, baseline: null };
  // lower-case on purpose: it reads on from the big numeral ("75%  of exposed sessions never visible …")
  return { statement: `${m[1]}.`, baseline: m[2] ?? null };
}

/** A typographic severity mark (filled bars), paired with the severity word in the table. */
function severityIcon(sev: Finding['severity']): string {
  switch (sev) {
    case 'critical':
      return '▮▮▮';
    case 'high':
      return '▮▮▯';
    case 'medium':
      return '▮▯▯';
    case 'low':
      return '▯▯▯';
    case 'info':
      return '·';
  }
}

const REPORT_FONTS = [
  { file: 'ibm-plex-sans-latin-400-normal.woff2', family: 'IBM Plex Sans', weight: 400 },
  { file: 'ibm-plex-sans-latin-600-normal.woff2', family: 'IBM Plex Sans', weight: 600 },
  {
    file: 'ibm-plex-sans-condensed-latin-700-normal.woff2',
    family: 'IBM Plex Sans Condensed',
    weight: 700,
  },
  { file: 'ibm-plex-mono-latin-400-normal.woff2', family: 'IBM Plex Mono', weight: 400 },
  { file: 'ibm-plex-mono-latin-600-normal.woff2', family: 'IBM Plex Mono', weight: 600 },
  { file: 'newsreader-latin-400-normal.woff2', family: 'Newsreader', weight: 400 },
  { file: 'newsreader-latin-600-normal.woff2', family: 'Newsreader', weight: 600 },
];

/** `src/assets/fonts` next to this module (vitest / tsx) or reached from `dist/` (built package). */
function fontSourceDir(): string | null {
  for (const rel of [
    './assets/fonts/',
    '../assets/fonts/',
    '../src/assets/fonts/',
    '../../assets/fonts/',
  ]) {
    try {
      const dir = fileURLToPath(new URL(rel, import.meta.url));
      if (fs.existsSync(path.join(dir, REPORT_FONTS[0]!.file))) return dir;
    } catch {
      // not a file: URL (bundled); fall through to system fonts
    }
  }
  return null;
}

/** Copies the report fonts (+ their OFL licences) into `<reportDir>/assets/fonts` and returns the @font-face CSS. */
function copyReportFonts(reportDir: string): string {
  const src = fontSourceDir();
  if (!src) return '';
  const dest = path.join(reportDir, 'assets', 'fonts');
  fs.mkdirSync(dest, { recursive: true });
  const faces: string[] = [];
  for (const f of REPORT_FONTS) {
    const from = path.join(src, f.file);
    if (!fs.existsSync(from)) continue;
    fs.copyFileSync(from, path.join(dest, f.file));
    faces.push(
      `@font-face { font-family: '${f.family}'; font-style: normal; font-weight: ${f.weight}; font-display: swap; src: url('assets/fonts/${f.file}') format('woff2'); }`,
    );
  }
  for (const lic of fs.readdirSync(src).filter((n) => n.endsWith('.txt')))
    fs.copyFileSync(path.join(src, lic), path.join(dest, lic));
  return faces.join('\n');
}

/**
 * Renders prose that may contain Markdown-style inline code (`like this`): HTML-escapes everything,
 * then turns each backtick pair into `<code>`. Used for every free-text field so literal backticks
 * never reach the page.
 */
export function renderInlineCode(text: string): string {
  return escapeHtml(text).replace(/`([^`]+)`/g, '<code>$1</code>');
}

/** Describes the configured profile mix, e.g. "40% no-scroll, 40% half, 20% full". */
export function describeProfileMix(weights: Record<string, number> | undefined): string {
  const entries = Object.entries(weights ?? {}).filter(([, w]) => w > 0);
  if (entries.length === 0) return 'the configured scroll mix';
  return entries.map(([p, w]) => `${Math.round(w * 100)}% ${p}`).join(', ');
}

export interface CorrectedEffectView {
  measured: number;
  dilution: number;
  /** point estimate Δ / (1 - d), or null when 1 - d is too small to divide by meaningfully */
  corrected: number | null;
  /** Flagsmith's interval scaled by the same factor (only when Flagsmith returned one) */
  low: number | null;
  high: number | null;
  /** point estimate if d were 10 percentage points lower / higher (sensitivity to the dilution estimate) */
  ifLessDiluted: number | null;
  ifMoreDiluted: number | null;
}

/**
 * Presents `Δ_corrected = Δ_measured / (1 - d)` as an approximation with its spread, never as one
 * confident number: it scales Flagsmith's own interval by the same factor and shows how sensitive the
 * point estimate is to a ±10 pp error in the estimated dilution.
 */
export function correctedEffectView(
  ce: NonNullable<ExperimentAudit['correctedEffect']>,
): CorrectedEffectView {
  const scale = (d: number): number | null => (1 - d > 0.05 ? 1 / (1 - d) : null);
  const k = scale(ce.dilutionRate);
  const kLess = scale(Math.max(0, ce.dilutionRate - 0.1));
  const kMore = scale(Math.min(0.99, ce.dilutionRate + 0.1));
  return {
    measured: ce.measuredLift,
    dilution: ce.dilutionRate,
    corrected: k === null ? null : ce.measuredLift * k,
    low: k === null || ce.ciLow === undefined ? null : ce.ciLow * k,
    high: k === null || ce.ciHigh === undefined ? null : ce.ciHigh * k,
    ifLessDiluted: kLess === null ? null : ce.measuredLift * kLess,
    ifMoreDiluted: kMore === null ? null : ce.measuredLift * kMore,
  };
}

/** The Δ ÷ (1 − d) worked example, one string per line (rendered inside <pre>). */
export function effectFormulaLines(ce: NonNullable<ExperimentAudit['correctedEffect']>): string[] {
  const v = correctedEffectView(ce);
  const p1 = (x: number) => `${(x * 100).toFixed(1)}%`;
  const p0 = (x: number) => `${(x * 100).toFixed(0)}%`;
  const lines = [
    `Δ_measured = ${p1(v.measured)}   (Flagsmith${ce.ciLow !== undefined && ce.ciHigh !== undefined ? `, interval ${p1(ce.ciLow)} to ${p1(ce.ciHigh)}` : ''})`,
    `d          = ${p0(v.dilution)}   (weighted dilution)`,
    `Δ_seen     ≈ Δ_measured / (1 - d) ${v.corrected === null ? '= not estimable (d too close to 100%)' : `≈ ${p0(v.corrected)}`}`,
  ];
  if (v.low !== null && v.high !== null)
    lines.push(`Same scaling of Flagsmith's interval: ${p0(v.low)} to ${p0(v.high)}`);
  if (v.ifLessDiluted !== null && v.ifMoreDiluted !== null)
    lines.push(`If d were ±10 pp off: ${p0(v.ifLessDiluted)} … ${p0(v.ifMoreDiluted)}`);
  return lines;
}

function signedPct0(v: number): string {
  const r = Math.round(v * 100);
  return `${r >= 0 ? '+' : '−'}${Math.abs(r)}%`;
}

export function deterministicWhatThisMeans(exp: ExperimentAudit): string {
  const top = exp.findings.find((f) => f.severity !== 'info');
  if (!top) {
    return `All audited sessions for \`${exp.feature}\` recorded clean Flagsmith exposures matching visible DOM state (Score ${exp.score}/100). No code changes are required before reading results.`;
  }
  const dilEntries = Object.entries(exp.dilution).sort((a, b) => b[1] - a[1]);
  const [worstVariant, dilPct] = dilEntries[0] ?? ['', 0];
  const raw = `${top.affectedSessions.length} of ${top.applicableSessions} audited sessions (${formatPct(top.rate)}, raw crawl count)`;
  const line1 =
    top.code === 'XS-01' && dilPct > 0
      ? `About ${formatPct(dilPct)} of \`${worstVariant}\` users Flagsmith counted as exposed to \`${exp.feature}\` never saw it on screen (weighted to a typical traffic mix of ${describeProfileMix(exp.thresholdsUsed?.profileWeights)}). In this crawl, ${raw} were exposed without seeing it.`
      : `${top.code} (${top.title}) affected ${raw} for \`${exp.feature}\`.`;
  let line2 = `Exposure Integrity Score is ${exp.score}/100, indicating experiment results are distorted until fixed.`;
  if (exp.correctedEffect) {
    const v = correctedEffectView(exp.correctedEffect);
    const interval =
      exp.correctedEffect.ciLow !== undefined && exp.correctedEffect.ciHigh !== undefined
        ? ` (interval ${signedPct0(exp.correctedEffect.ciLow)} to ${signedPct0(exp.correctedEffect.ciHigh)})`
        : '';
    line2 =
      v.corrected === null
        ? `Flagsmith reports ${formatSignedPct(v.measured)}${interval}; dilution is too high to estimate the effect among users who saw it.`
        : `Flagsmith reports ${formatSignedPct(v.measured)}${interval}. If users who never saw it behave like control, the effect among users who did see it is roughly ${signedPct0(v.corrected)}${v.low !== null && v.high !== null ? `, anywhere from ${signedPct0(v.low)} to ${signedPct0(v.high)} on the same scaling` : ''}: a rough estimate, not tested for significance.`;
  }
  const line3 =
    top.fixHint && top.fixHint.startsWith('CM-')
      ? `Fix: apply codemod ${top.fixHint} (\`exposcope fix\`) to repair exposure tracking with your approval.`
      : `Fix: review ${top.code} evidence below and apply the configuration/infra remediation before restarting.`;
  return `${line1} ${line2} ${line3}`;
}

function copyAssetIfExists(runDir: string, reportDir: string, relAsset?: string): string | null {
  if (!relAsset) return null;
  const src = path.resolve(runDir, relAsset);
  if (!fs.existsSync(src)) return null;
  const cleanRel = relAsset.replace(/^(\.\.[/\\])+/, '').replace(/\\/g, '/');
  const dest = path.join(reportDir, 'assets', cleanRel);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
  return `assets/${cleanRel}`;
}

const REPORT_TEMPLATE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Exposcope Audit Report · <%= it.run.runId %></title>
<style>
<%~ it.fontFaces %>
  /* Dossier: evidence paper on a desk. The paper is always light; only the desk changes with the theme. */
  :root {
    --desk: #2a2e33; --desk-ink: #c9cfd6; --desk-ink-2: #8f98a3; --desk-line: rgba(255,255,255,0.1);
    --paper: #f4f5f2; --paper-2: #eceee9; --ink: #18191c; --ink-2: #464b54; --muted: #6a707a;
    --rule: rgba(35, 70, 184, 0.075); --line: rgba(24, 25, 28, 0.14); --margin: rgba(210, 49, 31, 0.22);
    --pen: #d2311f; --evidence: #2346b8; --ok: #1d7a4c; --claim: #a65f00; --hl: rgba(255, 214, 10, 0.85);
    --crit: #c0261a; --high: #b4481b; --med: #a65f00; --info: #2346b8;
    --code-bg: rgba(24, 25, 28, 0.06);
    --f-ui: 'IBM Plex Sans', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
    --f-display: 'IBM Plex Sans Condensed', 'Arial Narrow', 'IBM Plex Sans', system-ui, sans-serif;
    --f-mono: 'IBM Plex Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    --f-serif: 'Newsreader', 'Iowan Old Style', 'Palatino Linotype', Georgia, serif;
    color-scheme: light dark;
  }
  html[data-theme="light"] { --desk: #d6d8d3; --desk-ink: #2b2f35; --desk-ink-2: #5c636c; --desk-line: rgba(0,0,0,0.12); color-scheme: light; }
  html[data-theme="dark"] { --desk: #2a2e33; color-scheme: dark; }
  @media (prefers-color-scheme: light) {
    html:not([data-theme="dark"]) { --desk: #d6d8d3; --desk-ink: #2b2f35; --desk-ink-2: #5c636c; --desk-line: rgba(0,0,0,0.12); }
  }
  * { box-sizing: border-box; }
  html { -webkit-text-size-adjust: 100%; }
  body { margin: 0; font-family: var(--f-ui); background: var(--desk); color: var(--ink); line-height: 1.55; font-size: 15.5px; -webkit-font-smoothing: antialiased; }
  .wrap { max-width: 1080px; margin: 0 auto; padding: 22px 20px 64px; }
  a { color: var(--evidence); text-underline-offset: 3px; }
  :focus-visible { outline: 2px solid var(--evidence); outline-offset: 2px; }
  ::selection { background: var(--hl); }

  /* desk bar */
  .deskbar { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-bottom: 16px; color: var(--desk-ink-2); font: 500 11.5px/1.3 var(--f-mono); letter-spacing: 0.1em; text-transform: uppercase; }
  .deskbar b { color: var(--desk-ink); font-weight: 600; }
  .deskbar .tools { display: flex; gap: 8px; }
  .deskbar button { font: 500 11.5px var(--f-mono); letter-spacing: 0.06em; text-transform: uppercase; color: var(--desk-ink); background: transparent; border: 1px solid var(--desk-line); border-radius: 3px; padding: 6px 10px; cursor: pointer; }
  .deskbar button:hover { border-color: var(--desk-ink-2); }

  /* the sheet */
  .card {
    position: relative; background-color: var(--paper); color: var(--ink); margin-bottom: 26px;
    background-image: linear-gradient(90deg, transparent calc(var(--pad) - 14px), var(--margin) calc(var(--pad) - 14px), var(--margin) calc(var(--pad) - 13px), transparent calc(var(--pad) - 13px)), linear-gradient(var(--rule) 1px, transparent 1px);
    background-size: 100% 100%, 100% 28px;
    box-shadow: 0 1px 0 rgba(255,255,255,0.5) inset, 0 18px 44px rgba(0,0,0,0.38), 0 2px 6px rgba(0,0,0,0.22);
    --pad: clamp(30px, 5vw, 56px); padding: 26px clamp(18px, 4vw, 44px) 30px var(--pad);
  }
  .card:nth-of-type(odd) { transform: rotate(-0.25deg); }
  .card:nth-of-type(even) { transform: rotate(0.18deg); }
  .paper-head { display: flex; justify-content: space-between; gap: 6px 16px; flex-wrap: wrap; font: 500 11px/1.3 var(--f-mono); letter-spacing: 0.12em; text-transform: uppercase; color: var(--ink-2); border-bottom: 1.5px solid var(--ink); padding-bottom: 9px; margin-bottom: 18px; }
  h1, h2, h3 { font-family: var(--f-display); font-weight: 700; letter-spacing: -0.005em; color: var(--ink); line-height: 1.12; }
  h1 { font-size: clamp(1.8rem, 4.2vw, 2.6rem); margin: 6px 0 12px; }
  h2 { font-size: clamp(1.3rem, 2.6vw, 1.7rem); margin: 0; }
  h3 { font-size: 1.12rem; margin: 30px 0 10px; display: flex; align-items: baseline; gap: 10px; }
  h3::before { content: attr(data-n); font: 500 11px var(--f-mono); color: var(--muted); letter-spacing: 0.08em; min-width: 18px; }
  .label, .k { font: 500 11px/1.35 var(--f-mono); letter-spacing: 0.1em; text-transform: uppercase; color: var(--muted); }
  .figure { font-family: var(--f-serif); font-weight: 600; letter-spacing: -0.01em; font-variant-numeric: lining-nums tabular-nums; }
  .hl { background: linear-gradient(transparent 56%, var(--hl) 56%); padding: 0 0.08em; -webkit-box-decoration-break: clone; box-decoration-break: clone; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .score-ok { color: var(--ok); } .score-warn { color: var(--med); } .score-bad { color: var(--pen); }

  /* cover */
  .cover-grid { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 18px 32px; align-items: start; }
  .provenance { margin: 0 0 10px; font-family: var(--f-serif); font-style: normal; font-size: 1.05rem; color: var(--ink-2); }
  .meta-grid { display: flex; flex-wrap: wrap; gap: 6px 18px; font: 12.5px/1.5 var(--f-mono); color: var(--ink-2); margin-top: 8px; }
  .meta-grid .pill b { color: var(--ink); font-weight: 600; }
  .pill { overflow-wrap: anywhere; }
  .overall { text-align: right; }
  .overall .figure { font-size: clamp(3rem, 8vw, 4.6rem); line-height: 0.95; display: block; }
  .overall .figure small { font-size: 0.36em; color: var(--muted); font-weight: 400; }
  .contents { margin: 22px 0 0; padding: 0; list-style: none; border-top: 1px solid var(--line); }
  .contents li { border-bottom: 1px solid var(--line); }
  .contents a { display: grid; grid-template-columns: 54px minmax(0, 1fr) auto; gap: 12px; align-items: baseline; padding: 9px 2px; text-decoration: none; color: var(--ink); }
  .contents a:hover .c-name { text-decoration: underline; }
  .contents .c-no { font: 500 11px var(--f-mono); color: var(--muted); letter-spacing: 0.08em; }
  .contents .c-codes { font: 500 12px var(--f-mono); color: var(--ink-2); }
  .contents .figure { font-size: 1.25rem; }

  /* stamp: static, a couple of degrees off, like a real one */
  .stamp { display: inline-block; margin-top: 12px; padding: 7px 12px; border: 4px double currentColor; border-radius: 2px; font: 700 clamp(14px, 1.8vw, 19px)/1 var(--f-display); letter-spacing: 0.07em; text-transform: uppercase; text-align: center; transform: rotate(-6deg); mix-blend-mode: multiply; white-space: nowrap; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .stamp small { display: block; margin-top: 5px; font: 500 10px/1.3 var(--f-mono); letter-spacing: 0.1em; }
  .stamp-crit { color: var(--pen); } .stamp-ok { color: var(--ok); }

  /* experiment header */
  .header-row { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px 28px; flex-wrap: wrap; }
  .exp-title { min-width: 0; flex: 1 1 420px; }
  .exp-title h2 code { font-size: 0.72em; }
  .exp-score { display: flex; align-items: center; gap: 10px 26px; flex-wrap: wrap-reverse; justify-content: flex-end; text-align: right; flex: 0 1 auto; }
  .exp-score .stamp { order: -1; margin-top: 0; }
  .score-big { font-family: var(--f-serif); font-weight: 600; font-size: clamp(2.6rem, 6vw, 3.6rem); line-height: 0.95; font-variant-numeric: lining-nums tabular-nums; }
  .score-big small { font-size: 0.4em; color: var(--muted); font-weight: 400; }
  .badge { margin-top: 6px; }
  .keyfig { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 4px 18px; align-items: baseline; margin: 20px 0 4px; padding: 14px 0; border-top: 1px solid var(--line); border-bottom: 1px solid var(--line); }
  .keyfig .figure { font-size: clamp(2.2rem, 5vw, 3rem); line-height: 1; }
  .keyfig p { margin: 0; color: var(--ink-2); }
  .keyfig p b { color: var(--ink); }
  .keyfig .k { grid-column: 1 / -1; }

  /* split check vs integrity */
  .contrast { display: grid; grid-template-columns: 1fr 1fr; gap: 0; margin-top: 18px; border: 1px solid var(--line); background: rgba(255,255,255,0.45); }
  .contrast-cell { padding: 12px 16px; min-width: 0; }
  .contrast-cell + .contrast-cell { border-left: 1px solid var(--line); }
  .contrast-cell .k { font: 500 11px/1.4 var(--f-mono); letter-spacing: 0.06em; color: var(--muted); overflow-wrap: anywhere; }
  .contrast-cell .k:first-child { text-transform: uppercase; letter-spacing: 0.1em; }
  .contrast-cell .big { font-family: var(--f-serif); font-weight: 600; font-size: 1.55rem; margin: 4px 0; }
  .contrast-cap { grid-column: 1 / -1; margin: 0; padding: 10px 16px; border-top: 1px solid var(--line); font-weight: 600; }

  .summary-box { border-left: 3px solid var(--pen); padding: 4px 0 4px 16px; font-family: var(--f-serif); font-size: 1.12rem; line-height: 1.55; color: var(--ink); }
  code { font-family: var(--f-mono); font-size: 0.86em; background: var(--code-bg); padding: 1px 5px; border-radius: 2px; overflow-wrap: anywhere; }
  pre { font-family: var(--f-mono); background: var(--paper-2); border: 1px solid var(--line); padding: 12px 14px; overflow-x: auto; font-size: 0.8rem; line-height: 1.5; }

  /* tables */
  table { width: 100%; border-collapse: collapse; font-size: 0.9rem; }
  th, td { text-align: left; padding: 10px 8px; border-bottom: 1px solid var(--line); vertical-align: top; }
  td > code, .tl-row strong { white-space: nowrap; }
  th { font: 500 10.5px/1.3 var(--f-mono); letter-spacing: 0.1em; text-transform: uppercase; color: var(--muted); border-bottom: 1.5px solid var(--ink); }
  .sev { font: 600 12px var(--f-mono); white-space: nowrap; }
  .sev .mark { letter-spacing: -0.05em; margin-right: 4px; }
  .sev-critical { color: var(--crit); } .sev-high { color: var(--high); } .sev-medium { color: var(--med); } .sev-low { color: var(--info); } .sev-info { color: var(--info); }
  .status { display: inline-block; font: 600 10.5px/1 var(--f-mono); letter-spacing: 0.08em; padding: 3px 6px; border: 1.5px solid currentColor; border-radius: 2px; margin-right: 6px; vertical-align: 2px; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .status-fail { color: var(--pen); } .status-warn { color: var(--med); } .status-pass { color: var(--ok); }
  .measured { font: 12px/1.45 var(--f-mono); color: var(--ink-2); margin-top: 5px; }
  ol.findings { list-style: none; margin: 0; padding: 0; border-top: 1.5px solid var(--ink); }
  .finding { display: grid; grid-template-columns: 150px minmax(0, 1fr) auto; gap: 6px 22px; padding: 18px 0 20px; border-bottom: 1.5px dotted rgba(24, 25, 28, 0.45); }
  .f-num .figure { display: block; font-size: clamp(2.6rem, 6vw, 3.6rem); line-height: 0.95; }
  .f-raw { display: block; margin-top: 6px; font: 11.5px var(--f-mono); color: var(--muted); }
  .f-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 10px; }
  .f-head strong { font-family: var(--f-display); font-size: 1.15rem; }
  .f-statement { margin: 6px 0 0; font-family: var(--f-serif); font-size: 1.18rem; line-height: 1.4; color: var(--ink); }
  .f-baseline { margin: 4px 0 0; font-size: 0.86rem; color: var(--ink-2); }
  .f-fix { white-space: nowrap; }
  .f-fix .label { display: block; margin-bottom: 4px; }
  .rate { font-family: var(--f-serif); font-weight: 600; font-size: 1.15rem; }
  details summary { cursor: pointer; color: var(--evidence); font: 500 12px var(--f-mono); letter-spacing: 0.04em; }
  .shots-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 14px; margin-top: 10px; }
  .shot-card { background: #fff; padding: 8px 8px 0; border: 1px solid var(--line); box-shadow: 0 1px 3px rgba(0,0,0,0.08); }
  .shot-card:nth-child(odd) { transform: rotate(-0.6deg); } .shot-card:nth-child(even) { transform: rotate(0.5deg); }
  .shot-card img { width: 100%; display: block; max-height: 360px; object-fit: contain; background: #111; }
  .shot-cap { padding: 6px 2px 8px; font: 11px/1.4 var(--f-mono); color: var(--ink-2); }
  .frame-strip { display: flex; gap: 8px; overflow-x: auto; padding: 8px 0; }
  .frame-strip img { height: 110px; border: 1px solid var(--line); background: #fff; }
  figure.film { margin: 0; flex: none; text-align: center; font: 11px var(--f-mono); color: var(--muted); }
  figure.film img { height: 110px; border: 1px solid var(--line); display: block; }

  /* timelines */
  .legend { display: flex; gap: 6px 14px; flex-wrap: wrap; font: 11.5px var(--f-mono); color: var(--ink-2); margin-bottom: 10px; }
  .dot { display: inline-block; width: 10px; height: 10px; border-radius: 1px; margin-right: 5px; vertical-align: -1px; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .tl-controls { display: flex; gap: 10px; flex-wrap: wrap; margin-bottom: 10px; }
  select { font: 500 12.5px var(--f-mono); padding: 6px 8px; border: 1px solid var(--line); border-radius: 2px; background: #fff; color: var(--ink); }
  .tl-row { display: grid; grid-template-columns: 220px 1fr; gap: 12px; align-items: center; padding: 7px 0; border-bottom: 1px solid var(--line); font-size: 0.82rem; }
  .tl-row strong { font: 600 12px var(--f-mono); }
  .tl-meta { color: var(--muted); font: 11.5px var(--f-mono); }
  .tl-track { position: relative; height: 20px; background: rgba(24,25,28,0.045); border-left: 1.5px solid var(--ink-2); }
  .tl-tick { position: absolute; top: 2px; width: 4px; height: 16px; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .tick-fetch { background: #6a707a; } .tick-paint { background: var(--evidence); } .tick-vis { background: var(--ok); }
  .tick-exp-nat { background: #d28a00; } .tick-exp-flush { background: #7a4fb5; } .tick-conv { background: #b5367a; }

  /* funnel */
  .funnel-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 18px 28px; }
  .funnel-head { display: flex; justify-content: space-between; gap: 8px; flex-wrap: wrap; font-size: 0.85rem; margin-bottom: 4px; }
  .funnel-head span { color: var(--muted); font: 11.5px var(--f-mono); }
  .f-row { display: grid; grid-template-columns: 150px 1fr 34px 34px; gap: 8px; align-items: center; font-size: 0.82rem; height: 26px; }
  .f-track { height: 8px; background: rgba(24,25,28,0.06); display: block; }
  .f-fill { display: block; height: 100%; background: var(--evidence); -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .f-fill.seen { background: var(--ok); }
  .f-row .n { text-align: right; font: 600 12.5px var(--f-mono); }
  .f-row .drop { text-align: right; color: var(--pen); font: 11px var(--f-mono); }
  .f-fs { display: flex; justify-content: space-between; gap: 10px; border-top: 1px solid var(--line); margin-top: 6px; padding-top: 6px; font-size: 0.82rem; color: var(--muted); }
  .f-fs strong { font-family: var(--f-mono); color: var(--ink); }
  .est { display: inline-block; font: 600 10.5px var(--f-mono); letter-spacing: 0.08em; text-transform: uppercase; color: var(--med); border: 1.5px dashed currentColor; padding: 4px 8px; border-radius: 2px; }
  .muted { color: var(--muted); }
  .note { font-size: 0.86rem; color: var(--ink-2); }

  @media (max-width: 700px) {
    body { font-size: 15px; }
    .wrap { padding: 14px 10px 48px; }
    .card { transform: none !important; --pad: 26px; padding: 18px 14px 22px var(--pad); }
    .cover-grid { grid-template-columns: minmax(0, 1fr); }
    .overall { text-align: left; }
    .exp-score { text-align: left; justify-content: flex-start; flex-wrap: wrap; }
    .exp-score .stamp { order: 1; }
    .contrast { grid-template-columns: 1fr; }
    .contrast-cell + .contrast-cell { border-left: 0; border-top: 1px solid var(--line); }
    table { display: block; overflow-x: auto; }
    .finding { grid-template-columns: minmax(0, 1fr); }
    .f-num { display: flex; align-items: baseline; gap: 12px; }
    .measured { overflow-wrap: anywhere; }
    .tl-row { grid-template-columns: 110px 1fr; }
    .tl-row strong { white-space: normal; overflow-wrap: anywhere; }
    .shots-grid { grid-template-columns: 1fr; }
    pre { white-space: pre-wrap; overflow-wrap: anywhere; }
    .f-row { grid-template-columns: 104px 1fr 28px 30px; font-size: 0.76rem; }
    .keyfig { grid-template-columns: minmax(0, 1fr); }
    .contents a { grid-template-columns: 40px minmax(0, 1fr) auto; }
    .contents .c-codes { display: none; }
  }
  @media print {
    :root { --desk: #fff; }
    body { background: #fff; font-size: 11pt; }
    .wrap { max-width: none; padding: 0; }
    .deskbar .tools, .tl-controls { display: none; }
    .card { transform: none !important; box-shadow: none; margin: 0 0 18pt; padding: 0 0 0 26pt; background-image: linear-gradient(90deg, transparent 12pt, var(--margin) 12pt, var(--margin) 13pt, transparent 13pt); break-inside: auto; }
    .card.exp { break-before: page; }
    .shot-card { transform: none; break-inside: avoid; }
    .tl-row, tr, .f-row, .keyfig, .contrast, .f-head, .f-num { break-inside: avoid; }
    a { color: var(--ink); }
  }
</style>
</head>
<body>
<div class="wrap">
  <div class="deskbar">
    <span>Exposcope · audit file · <b><%= it.run.runId %></b></span>
    <span class="tools">
      <button type="button" onclick="window.print()">Print / PDF</button>
      <button type="button" id="themeBtn" onclick="toggleTheme()">Toggle Light/Dark desk</button>
    </span>
  </div>

  <article class="card cover">
    <header class="paper-head"><span>Exposcope audit report</span><span>Run <%= it.run.runId %> · <%= it.generatedLabel %></span></header>
    <div class="cover-grid">
      <div>
        <h1>Exposure is a claim. Exposcope checks it.</h1>
        <p class="provenance"><%= it.provenance %></p>
        <div class="meta-grid">
          <span class="pill">Run: <b><%= it.run.runId %></b></span>
          <span class="pill">Overall Score: <b><%= it.run.overallScore %>/100</b></span>
          <span class="pill">Flagsmith: <b><%= it.run.flagsmithApiUrl %></b></span>
          <span class="pill">App: <b><%= it.run.appBaseUrl %></b></span>
          <span class="pill">CLI calls: <b><%= it.run.cliCallsCount %></b></span>
        </div>
      </div>
      <div class="overall">
        <span class="label">Overall exposure integrity</span>
        <span class="figure <%= it.run.overallScore >= 80 ? 'score-ok' : (it.run.overallScore >= 50 ? 'score-warn' : 'score-bad') %>"><%= it.run.overallScore %><small>/100</small></span>
        <span class="stamp <%= it.overallVerdict.pass ? 'stamp-ok' : 'stamp-crit' %>"><%= it.overallVerdict.title %><small><%= it.overallVerdict.sub %></small></span>
      </div>
    </div>
    <ol class="contents">
      <% it.experiments.forEach(function(exp) { %>
      <li><a href="#exp-<%= exp.feature %>"><span class="c-no">Case <%= exp.caseNo %></span><span><span class="c-name"><%= exp.experimentName %></span> <code><%= exp.feature %></code></span><span><span class="c-codes"><%= exp.codesLabel %></span> <span class="figure <%= exp.score >= 80 ? 'score-ok' : (exp.score >= 50 ? 'score-warn' : 'score-bad') %>"><%= exp.score %></span></span></a></li>
      <% }) %>
    </ol>
  </article>

  <% it.experiments.forEach(function(exp) { %>
  <section class="card exp" id="exp-<%= exp.feature %>">
    <header class="paper-head"><span>Case <%= exp.caseNo %> · <%= exp.feature %></span><span>Experiment #<%= exp.experimentId %> · <%= exp.codesLabel %></span></header>
    <!-- 1. Header -->
    <div class="header-row">
      <div class="exp-title">
        <h2><%= exp.experimentName %> (<code><%= exp.feature %></code>)</h2>
        <div class="meta-grid">
          <span>Experiment #<%= exp.experimentId %></span>
          <span>Identities: <%= exp.identityCount %></span>
          <span>Profiles: <%= exp.profileCount %></span>
          <% if (exp.sdkVersion) { %><span>SDK: flagsmith-js-sdk/<%= exp.sdkVersion %></span><% } %>
        </div>
      </div>
      <div class="exp-score">
        <div class="score-col">
        <div class="score-big <%= exp.score >= 80 ? 'score-ok' : (exp.score >= 50 ? 'score-warn' : 'score-bad') %>" title="<%= exp.scoreBreakdownText %>" tabindex="0">
          <%= exp.score %>/100
        </div>
        <div class="badge"><%~ exp.badgeSvg %></div>
        </div>
        <span class="stamp <%= exp.verdict.pass ? 'stamp-ok' : 'stamp-crit' %>"><%= exp.verdict.title %><small><%= exp.verdict.sub %></small></span>
      </div>
    </div>

    <!-- Key measured number (highlighted) -->
    <div class="keyfig">
      <span class="k">Key measurement</span>
      <span class="figure <%= exp.keyFigure.ok ? 'score-ok' : 'score-bad' %>"><span class="hl"><%= exp.keyFigure.value %></span></span>
      <p><b><%= exp.keyFigure.text %></b><br /><span class="muted"><%= exp.keyFigure.raw %></span></p>
    </div>

    <!-- 1b. Split check vs exposure integrity -->
    <div class="contrast">
      <div class="contrast-cell">
        <div class="k">Split check · Traffic split (SRM)</div>
        <div class="big"><%= exp.contrast.balanced === null ? '? Not computed' : (exp.contrast.balanced ? '✔ Balanced' : '✘ Mismatch') %></div>
        <div class="k">χ² p = <%= exp.contrast.pValue === null ? 'n/a' : exp.contrast.pValue.toFixed(3) %> (alarm below 0.01) · Flagsmith <code>srm_p_value</code>: <%= exp.contrast.flagsmithPValue === null ? 'null / not computed' : exp.contrast.flagsmithPValue.toFixed(3) %></div>
      </div>
      <div class="contrast-cell">
        <div class="k">Exposure Integrity Score</div>
        <div class="big <%= exp.score >= 80 ? 'score-ok' : (exp.score >= 50 ? 'score-warn' : 'score-bad') %>"><%= exp.score >= (exp.thresholdsUsed?.failBelowScore ?? 80) ? '✔' : '✘' %> <%= exp.score %>/100</div>
        <div class="k"><%= exp.scoreBreakdownText %></div>
      </div>
      <% if (exp.exposureQuality && exp.exposureQuality.totalExposures > 0) { %>
      <div class="contrast-cell">
        <div class="k">Exposure Quality · Never on screen</div>
        <div class="big <%= exp.exposureQuality.neverOnScreenRate === 0 ? 'score-ok' : (exp.exposureQuality.neverOnScreenRate < 0.2 ? 'score-warn' : 'score-bad') %>"><%= Math.round(exp.exposureQuality.neverOnScreenRate * 100) %>% never on screen</div>
        <div class="k"><%= exp.exposureQuality.neverOnScreenCount %> / <%= exp.exposureQuality.totalExposures %> exposures<% if (Object.keys(exp.exposureQuality.byArm).length) { %> · <%= Object.entries(exp.exposureQuality.byArm).map(([k,v]) => k + ': ' + Math.round(v.neverOnScreenRate * 100) + '%').join(', ') %><% } %></div>
      </div>
      <% } %>
      <p class="contrast-cap"><%= exp.contrast.caption %></p>
    </div>

    <!-- 2. What this means -->
    <h3 data-n="01">What this means</h3>
    <div class="summary-box"><%~ exp.whatThisMeansHtml %></div>

    <!-- 3. Findings table + 4. Evidence -->
    <h3 data-n="02">Findings (<%= exp.findings.length %>)</h3>
    <% if (exp.findings.length === 0) { %>
      <p class="score-ok" style="font-weight:600">✔ No exposure integrity findings detected.</p>
    <% } else { %>
    <ol class="findings">
      <% exp.findings.forEach(function(f) { %>
      <li class="finding">
        <div class="f-num">
          <span class="figure <%= f.status === 'pass' ? 'score-ok' : 'score-bad' %>"><%= Math.round(f.rate * 100) %>%</span>
          <span class="f-raw">raw (<%= f.affectedSessions.length %>/<%= f.applicableSessions %> sessions)</span>
        </div>
        <div class="f-body">
          <div class="f-head">
            <span class="status status-<%= f.status %>"><%= f.status.toUpperCase() %></span>
            <code><%= f.code %></code>
            <strong><%= f.title %></strong>
            <span class="sev sev-<%= f.severity %>"><span class="mark" aria-hidden="true"><%= f.icon %></span> <%= f.severity %></span>
          </div>
          <p class="f-statement"><%= f.statement %></p>
          <% if (f.baseline) { %><p class="f-baseline"><span class="label">Baseline</span> <%= f.baseline %> · a correct build measures 0%</p><% } %>
          <div class="measured"><%= f.measured %></div>
              <div style="font-size:0.86rem;margin-top:6px"><strong>Why Flagsmith miscounts it:</strong> <%~ f.whyHtml %></div>
              <div class="muted" style="font-size:0.86rem;margin-top:3px"><%~ f.explanationHtml %></div>
              <details style="margin-top:8px">
                <summary>Evidence &amp; Breakdown</summary>
                <div style="margin-top:8px">
                  <% if (f.ratesByVariant && Object.keys(f.ratesByVariant).length) { %>
                    <div><strong>By variant:</strong> <%= Object.entries(f.ratesByVariant).map(([k,v]) => k + ': ' + Math.round(v*100) + '%').join(', ') %></div>
                  <% } %>
                  <% if (f.ratesByProfile && Object.keys(f.ratesByProfile).length) { %>
                    <div><strong>By profile:</strong> <%= Object.entries(f.ratesByProfile).map(([k,v]) => k + ': ' + Math.round(v*100) + '%').join(', ') %></div>
                  <% } %>
                  <% if (f.code === 'XS-07') { %>
                    <p style="font-size:0.86rem"><strong>Timeline:</strong> Page closed at ~3.0 s; SDK default flush scheduled at 10.0 s.</p>
                  <% } %>
                  <% if (f.evidenceShots && f.evidenceShots.length) { %>
                    <div class="shots-grid">
                      <% f.evidenceShots.forEach(function(s) { %>
                        <div class="shot-card">
                          <img src="<%= s.src %>" alt="<%= s.caption %>" />
                          <div class="shot-cap"><%= s.caption %></div>
                        </div>
                      <% }) %>
                    </div>
                  <% } %>
                  <% if (f.evidenceFrames && f.evidenceFrames.length) { %>
                    <div class="frame-strip">
                      <% f.evidenceFrames.forEach(function(fr) { %>
                        <img src="<%= fr %>" alt="Flicker frame" />
                      <% }) %>
                    </div>
                  <% } %>
                  <% if (f.filmstrip) { %>
                    <div class="label" style="margin-top:10px">Screencast · <%= f.filmstrip.label %></div>
                    <div class="frame-strip">
                      <% f.filmstrip.frames.forEach(function(fr) { %>
                        <figure class="film"><img src="<%= fr.src %>" alt="Frame at <%= (fr.t/1000).toFixed(1) %> s" /><figcaption><%= (fr.t/1000).toFixed(1) %> s</figcaption></figure>
                      <% }) %>
                    </div>
                    <div class="measured"><%= f.filmstrip.caption %></div>
                  <% } %>
                  <% if (f.sampleEventJson) { %>
                    <pre><%= f.sampleEventJson %></pre>
                  <% } %>
                </div>
              </details>
        </div>
        <div class="f-fix"><span class="label">Fix</span> <code><%= f.fixHint || 'Review' %></code></div>
      </li>
      <% }) %>
    </ol>
    <% } %>

    <!-- 5. Identity timeline -->
    <h3 data-n="03">Identity Timelines</h3>
    <div class="legend">
      <span><span class="dot tick-fetch"></span>Flags fetch</span>
      <span><span class="dot tick-paint"></span>First paint</span>
      <span><span class="dot tick-vis"></span>Visible (&ge;50% 500ms)</span>
      <span><span class="dot tick-exp-nat"></span>$flag_exposure (natural)</span>
      <span><span class="dot tick-exp-flush"></span>$flag_exposure (flush)</span>
      <span><span class="dot tick-conv"></span>Conversion metric</span>
    </div>
    <div class="tl-controls">
      <select class="tl-filter-variant" data-feat="<%= exp.feature %>" onchange="filterTimeline('<%= exp.feature %>')" aria-label="Filter timelines by variant">
        <option value="">All variants</option>
        <% exp.variants.forEach(function(v) { %><option value="<%= v %>"><%= v %></option><% }) %>
      </select>
      <select class="tl-filter-profile" data-feat="<%= exp.feature %>" onchange="filterTimeline('<%= exp.feature %>')" aria-label="Filter timelines by profile">
        <option value="">All profiles</option>
        <% exp.profiles.forEach(function(p) { %><option value="<%= p %>"><%= p %></option><% }) %>
      </select>
    </div>
    <div id="tl-<%= exp.feature %>">
      <% exp.timelines.forEach(function(tl) { %>
      <div class="tl-row" data-variant="<%= tl.variant %>" data-profile="<%= tl.profile %>">
        <div>
          <strong><%= tl.identity %></strong><br/>
          <span class="tl-meta"><%= tl.variant %> · <%= tl.profile %> · <%= tl.flagsSource %></span>
        </div>
        <div class="tl-track" title="<%= tl.summary %>">
          <% tl.ticks.forEach(function(tk) { %>
            <div class="tl-tick <%= tk.cls %>" style="left:<%= tk.pct %>%" title="<%= tk.label %>"></div>
          <% }) %>
        </div>
      </div>
      <% }) %>
    </div>

    <!-- 6. Flagsmith cross-check & Metric semantics -->
    <h3 data-n="04">Flagsmith Cross-Check &amp; Metric Semantics</h3>
    <table>
      <thead><tr><th>Source</th><th>Counts / Status</th></tr></thead>
      <tbody>
        <tr><td>Crawl sent ($flag_exposure)</td><td><code><%= JSON.stringify(exp.crossCheck?.crawlSentByVariant || {}) %></code></td></tr>
        <tr><td>Flagsmith API /exposures/</td><td><%= exp.crossCheck?.flagsmithCountedByVariant ? JSON.stringify(exp.crossCheck.flagsmithCountedByVariant) : (exp.crossCheck?.pendingNote || 'Pending') %></td></tr>
        <% if (exp.crossCheck?.warehouseRowsByVariant) { %>
        <tr><td>Warehouse SQL (<code>experimentation_sdkexperimentationevent</code>)</td><td><code><%= JSON.stringify(exp.crossCheck.warehouseRowsByVariant) %></code></td></tr>
        <% } %>
        <% if (exp.seenComparison) { %>
        <tr><td>Exposcope Seen (real traffic vs crawl predicted)</td><td>Real: <%= JSON.stringify(exp.seenComparison.perVariantSeenRate) %> | Crawl predicted: <%= JSON.stringify(exp.seenComparison.crawlPredictedSeenRate) %></td></tr>
        <% } %>
        <tr><td>SRM Preview</td><td><%~ it.inlineCode(exp.srm?.warning ?? '') %> (crawl/API p=<%= exp.srm?.pValue ?? 'n/a' %>, Flagsmith p=<%= exp.srm?.flagsmithSrmPValue ?? 'null' %>)</td></tr>
      </tbody>
    </table>
    <% if (exp.metricSemantics && exp.metricSemantics.length) { %>
    <ul class="note">
      <% exp.metricSemantics.forEach(function(ms) { %>
        <li><strong><%= ms.metricName %></strong> (<code><%= ms.eventName %></code>, <%= ms.aggregation %>): <%~ it.inlineCode(ms.note) %></li>
      <% }) %>
    </ul>
    <% } %>

    <!-- 6b. Exposure funnel per variant -->
    <h3 data-n="05">Exposure Funnel per Variant</h3>
    <div class="funnel-grid">
      <% exp.funnel.forEach(function(row) { %>
      <div class="funnel-col">
        <div class="funnel-head"><strong><code><%= row.variant %></code></strong><span><%= row.identities %> identities · seen rate <%= Math.round(row.seenRate * 100) %>%</span></div>
        <% row.stages.forEach(function(st, i) { %>
          <div class="f-row">
            <span><%= st.label %></span>
            <span class="f-track"><span class="f-fill<%= st.key === 'seen' ? ' seen' : '' %>" style="width:<%= Math.round(st.count / Math.max(1, row.stages[0].count) * 100) %>%"></span></span>
            <span class="n"><%= st.count %></span>
            <span class="drop"><%= i > 0 && row.stages[i-1].count - st.count > 0 ? '−' + (row.stages[i-1].count - st.count) : '' %></span>
          </div>
        <% }) %>
        <div class="f-fs"><span>Flagsmith /exposures/ (environment-wide)</span><strong><%= row.flagsmithCounted === null ? 'not fetched' : row.flagsmithCounted.toLocaleString('en-US') %></strong></div>
      </div>
      <% }) %>
    </div>
    <p class="note"><strong>Seen-rate gap between arms:</strong> <span class="figure" style="font-size:1.1rem"><%= exp.seenGap.gap === null ? 'n/a' : Math.round(exp.seenGap.gap * 100) + ' pp' %></span>
      <span class="muted">(<%= exp.seenGap.source === 'flagsmith-seen-metric' ? 'from the Flagsmith "Seen" metric, real traffic' : 'from this crawl; install the Seen metric for real traffic' %>). Raw crawl counts across all profiles; "Received" = HTTP 2xx from Flagsmith's events endpoint.</span></p>

    <!-- 7. Bias arithmetic -->
    <h3 data-n="06">Bias &amp; Dilution Arithmetic</h3>
    <p style="font-size:0.92rem">Dilution by variant, <strong>weighted</strong> to a typical traffic mix (<%= exp.profileMix %>):
      <span class="figure"><%= Object.entries(exp.dilution).map(([k, v]) => k + ' ' + Math.round(v * 100) + '%').join(' · ') || 'n/a' %></span>.
      <span class="muted">The findings table above shows <strong>raw</strong> crawl rates (affected / applicable sessions), so the two numbers differ.</span></p>
    <% if (exp.effectView) { %>
      <p><span class="est">Estimate · not significance-tested</span></p>
      <pre><%= exp.effectText %></pre>
      <p class="note"><strong>Assumptions:</strong></p>
      <ul class="note" style="margin-top:0">
        <% exp.correctedEffect.assumptions.forEach(function(a) { %><li><%~ it.inlineCode(a) %></li><% }) %>
      </ul>
      <p class="note muted"><%~ it.inlineCode(exp.correctedEffect.disclaimer) %></p>
    <% } %>
    <% if (exp.bounceLoss) { %>
      <p class="note"><strong>Bounce-loss bias (ℓ):</strong> <%= Math.round(exp.bounceLoss.lossRate * 100) %>% (<%= exp.bounceLoss.lostCount %>/<%= exp.bounceLoss.totalBounceSessions %>). <%~ it.inlineCode(exp.bounceLoss.directionNote) %></p>
    <% } %>
  </section>
  <% }) %>

  <% if (it.coExposureFindings.length) { %>
  <section class="card">
    <header class="paper-head"><span>Annex · co-exposure</span><span>Informational</span></header>
    <h3 data-n="A">Cross-Experiment Co-Exposure Notes (Informational)</h3>
    <% it.coExposureFindings.forEach(function(f) { %>
      <p><span class="label">Note</span> <strong><%= f.title %></strong>: <%~ it.inlineCode(f.explanation) %></p>
    <% }) %>
  </section>
  <% } %>

  <!-- 8. Fix section -->
  <section class="card">
    <header class="paper-head"><span>Fix &amp; verification</span><span>Run <%= it.run.runId %></span></header>
    <h3 data-n="07">Fix &amp; Verification</h3>
    <% if (it.fixDetails) { %>
      <p><strong>Before / After Score:</strong> <span class="figure"><%= it.fixDetails.beforeScore ?? '—' %> → <%= it.fixDetails.afterScore ?? '—' %></span>
      <% if (it.fixDetails.prUrl) { %> · <a href="<%= it.fixDetails.prUrl %>">Draft PR</a><% } %></p>
      <% if (it.fixDetails.diff) { %><pre><%= it.fixDetails.diff %></pre><% } %>
    <% } else { %>
      <p class="muted">Run <code>exposcope fix --run <%= it.run.runId %></code> to apply deterministic codemods on a branch, re-crawl to verify, and open a draft PR with your approval.</p>
    <% } %>
  </section>

  <!-- 9. Appendix -->
  <section class="card">
    <header class="paper-head"><span>Appendix</span><span>Thresholds &amp; CLI log</span></header>
    <h3 data-n="08">Appendix</h3>
    <p class="note">Thresholds: <code><%= JSON.stringify(it.thresholds) %></code></p>
    <details>
      <summary>Flagsmith CLI Calls Log (<code>.exposcope/flagsmith-calls.log</code>)</summary>
      <pre><%= it.cliLogExcerpt %></pre>
    </details>
  </section>
</div>
<script>
function toggleTheme() {
  const root = document.documentElement;
  const cur = root.getAttribute('data-theme') || (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
  root.setAttribute('data-theme', cur === 'dark' ? 'light' : 'dark');
}
function filterTimeline(feat) {
  const v = document.querySelector('.tl-filter-variant[data-feat="' + feat + '"]').value;
  const p = document.querySelector('.tl-filter-profile[data-feat="' + feat + '"]').value;
  document.querySelectorAll('#tl-' + feat + ' .tl-row').forEach((row) => {
    const mv = !v || row.getAttribute('data-variant') === v;
    const mp = !p || row.getAttribute('data-profile') === p;
    row.style.display = (mv && mp) ? 'grid' : 'none';
  });
}
// printing: open every evidence drawer so the PDF carries the evidence, then restore
(function () {
  let opened = [];
  window.addEventListener('beforeprint', function () {
    opened = Array.prototype.filter.call(document.querySelectorAll('details'), function (d) { return !d.open; });
    opened.forEach(function (d) { d.open = true; });
  });
  window.addEventListener('afterprint', function () { opened.forEach(function (d) { d.open = false; }); opened = []; });
})();
</script>
</body>
</html>`;

export function generateHtmlReport(opts: HtmlReportOptions): string {
  const reportDir = opts.outDir ?? path.join(opts.runDir, 'report');
  fs.mkdirSync(reportDir, { recursive: true });
  const secrets = opts.secrets ?? [];
  const eta = new Eta({ autoEscape: true });
  const fontFaces = copyReportFonts(reportDir);

  const experimentsView = opts.run.experiments.map((exp, expIndex) => {
    const expSessions = opts.sessions.filter((s) => s.identity.feature === exp.feature);
    const identities = new Set(expSessions.map((s) => s.identity.id));
    const profiles = [...new Set(expSessions.map((s) => s.profile))];
    const variants = [...new Set(expSessions.map((s) => s.identity.expected))];

    const findingsView = exp.findings.map((f) => {
      const affectedSet = new Set(f.affectedSessions);
      const affectedSessionObjs = expSessions.filter((s) => affectedSet.has(s.sessionId));
      const evidenceShots: { src: string; caption: string }[] = [];
      for (const s of affectedSessionObjs.slice(0, 2)) {
        const atExp = copyAssetIfExists(opts.runDir, reportDir, s.screenshots?.atExposure);
        if (atExp)
          evidenceShots.push({
            src: atExp,
            caption: `${s.identity.id} (${s.profile}) at exposure`,
          });
        const full = copyAssetIfExists(opts.runDir, reportDir, s.screenshots?.fullPage);
        if (full)
          evidenceShots.push({
            src: full,
            caption: `${s.identity.id} (${s.profile}) full page X-ray`,
          });
      }
      const evidenceFrames: string[] = [];
      for (const frPath of (f.evidence.frames ?? []).slice(0, 6)) {
        const copied = copyAssetIfExists(opts.runDir, reportDir, frPath);
        if (copied) evidenceFrames.push(copied);
      }

      // Screencast filmstrip (<= 6 frames of one affected session, ~50 KB each) keeps the report small.
      const strip = filmstripFor(f, expSessions, 6);
      const filmFrames = strip
        ? strip.frames
            .map((fr) => ({ t: fr.t, src: copyAssetIfExists(opts.runDir, reportDir, fr.path) }))
            .filter((fr): fr is { t: number; src: string } => fr.src !== null)
        : [];
      const filmView =
        strip && filmFrames.length > 0
          ? { label: strip.label, caption: strip.caption, frames: filmFrames }
          : null;

      const sampleSess = affectedSessionObjs[0] ?? expSessions[0];
      const sampleEv =
        sampleSess?.events.find((e) => e.event === '$flag_exposure') ?? sampleSess?.events[0];
      const sampleEventJson = sampleEv
        ? redactKnownSecrets(
            JSON.stringify(
              {
                headers: { 'X-Environment-Key': '[REDACTED]' },
                event: sampleEv,
              },
              null,
              2,
            ),
            secrets,
          )
        : '';

      return {
        ...f,
        icon: severityIcon(f.severity),
        explanationHtml: renderInlineCode(f.explanation),
        status: checkStatus(f),
        measured: measuredVsThreshold(f, exp),
        ...splitMeasured(measuredVsThreshold(f, exp), f.title),
        whyHtml: renderInlineCode(WHY_FLAGSMITH_MISCOUNTS[f.code] ?? ''),
        filmstrip: filmView,
        evidenceShots,
        evidenceFrames,
        sampleEventJson,
      };
    });

    const timelines = expSessions.slice(0, 80).map((s) => {
      const totalMs = Math.max(1000, s.endedAt - s.startedAt);
      const pct = (relMs: number) => Math.max(1, Math.min(97, Math.round((relMs / totalMs) * 96)));
      const ticks: { cls: string; pct: number; label: string }[] = [];
      for (const ff of s.flagsFetches) {
        ticks.push({ cls: 'tick-fetch', pct: pct(ff.t), label: `Flags fetch (${ff.t}ms)` });
      }
      const vis = s.visibility.find((v) => v.feature === exp.feature);
      if (vis?.firstPaint !== undefined) {
        ticks.push({
          cls: 'tick-paint',
          pct: pct(vis.firstPaint),
          label: `First paint (${vis.firstPaint}ms)`,
        });
      }
      if (vis?.firstQualifyingVisMs !== undefined) {
        ticks.push({
          cls: 'tick-vis',
          pct: pct(vis.firstQualifyingVisMs),
          label: `Visible >=50% (${vis.firstQualifyingVisMs}ms)`,
        });
      }
      for (const ev of s.events) {
        const rel = Math.max(0, ev.timestamp - s.navigationStartMs);
        if (ev.event === '$flag_exposure') {
          ticks.push({
            cls: ev.phase === 'flush' ? 'tick-exp-flush' : 'tick-exp-nat',
            pct: pct(rel),
            label: `$flag_exposure (${ev.phase}, ${rel}ms)`,
          });
        } else {
          ticks.push({ cls: 'tick-conv', pct: pct(rel), label: `${ev.event} (${rel}ms)` });
        }
      }
      return {
        identity: s.identity.id,
        variant: s.identity.expected,
        profile: s.profile,
        flagsSource: s.flagsSource,
        ticks,
        summary: ticks.map((t) => t.label).join(' -> '),
      };
    });

    const funnel = exposureFunnel(exp, expSessions);
    const threshold = exp.thresholdsUsed?.failBelowScore ?? 80;
    const top = exp.findings.find((f) => f.severity !== 'info');
    const issueCodes = [
      ...new Set(exp.findings.filter((f) => f.severity !== 'info').map((f) => f.code)),
    ];

    return {
      ...exp,
      caseNo: String(expIndex + 1).padStart(2, '0'),
      codesLabel: issueCodes.length ? issueCodes.join(' · ') : 'clean',
      // the one number the highlighter marks: the top finding's measured rate, or zero findings for a clean run
      keyFigure: top
        ? {
            value: `${Math.round(top.rate * 100)}%`,
            text: `${top.code} · ${top.title}`,
            raw: `${top.affectedSessions.length} of ${top.applicableSessions} audited sessions (raw crawl count)`,
            ok: false,
          }
        : {
            value: '0',
            text: 'exposure integrity findings',
            raw: `${expSessions.length} sessions crawled · score ${exp.score}/100`,
            ok: true,
          },
      verdict:
        exp.score >= threshold
          ? { pass: true, title: 'Claims hold', sub: `score ${exp.score} ≥ ${threshold}` }
          : {
              pass: false,
              title: 'Claim not supported',
              sub: top ? `${top.code} · ${top.title}` : `score ${exp.score} < ${threshold}`,
            },
      identityCount: identities.size,
      profileCount: profiles.length,
      variants,
      profiles,
      badgeSvg: renderScoreBadgeSvg(exp.score),
      contrast: srmContrast(exp),
      funnel,
      seenGap: seenRateGap(exp, funnel),
      scoreBreakdownText:
        exp.scoreBreakdown.length === 0
          ? 'No penalties: every check passed.'
          : `100 − ${exp.scoreBreakdown.map((b) => `${b.code} ${b.weight}×${Math.round(b.rate * 100)}%=${b.penalty.toFixed(1)}`).join(' − ')}${exp.scoreBreakdown.some((b) => b.cappedAt !== undefined) ? ', capped at 20' : ''} → ${exp.score}`,
      whatThisMeansHtml: renderInlineCode(
        opts.customSummaryByFeature?.[exp.feature] ?? deterministicWhatThisMeans(exp),
      ),
      profileMix: describeProfileMix(exp.thresholdsUsed?.profileWeights),
      effectView: exp.correctedEffect ? correctedEffectView(exp.correctedEffect) : null,
      effectText: exp.correctedEffect
        ? effectFormulaLines(exp.correctedEffect).join(String.fromCharCode(10))
        : '',
      findings: findingsView,
      timelines,
    };
  });

  let cliLogExcerpt = 'No CLI calls recorded yet.';
  const logPath = opts.cliCallsLogPath ?? path.resolve('.exposcope', 'flagsmith-calls.log');
  if (fs.existsSync(logPath)) {
    const lines = fs.readFileSync(logPath, 'utf8').trim().split(/\r?\n/);
    cliLogExcerpt = lines.slice(-40).join('\n');
  }

  const failing = experimentsView.filter((e) => !e.verdict.pass).length;
  const total = experimentsView.length;
  const genDate = new Date(opts.run.generatedAt);
  const generatedLabel = Number.isNaN(genDate.getTime())
    ? opts.run.generatedAt
    : `${genDate.toISOString().slice(0, 16).replace('T', ' ')} UTC`;

  const firstStart = opts.sessions.reduce(
    (m, s) => (s.startedAt > 0 && s.startedAt < m ? s.startedAt : m),
    Number.POSITIVE_INFINITY,
  );
  const crawlDate = Number.isFinite(firstStart) ? new Date(firstStart) : genDate;
  const crawlDay = Number.isNaN(crawlDate.getTime())
    ? opts.run.generatedAt
    : crawlDate.toISOString().slice(0, 10);
  const nProfiles = new Set(opts.sessions.map((s) => s.profile)).size;
  const nIdentities = new Set(opts.sessions.map((s) => s.identity.id)).size;
  const provenance = `Crawled ${opts.run.appBaseUrl} on ${crawlDay} with a headless browser (Chromium via Playwright): ${opts.sessions.length} session${opts.sessions.length === 1 ? '' : 's'}, ${nIdentities} Flagsmith identit${nIdentities === 1 ? 'y' : 'ies'}, ${nProfiles} scroll profile${nProfiles === 1 ? '' : 's'}.`;

  const rendered = eta.renderString(REPORT_TEMPLATE, {
    run: opts.run,
    provenance,
    fontFaces,
    generatedLabel,
    overallVerdict:
      failing === 0
        ? {
            pass: true,
            title: 'Claims hold',
            sub: `${total} experiment${total === 1 ? '' : 's'} at or above threshold`,
          }
        : {
            pass: false,
            title: 'Claim not supported',
            sub: `${failing} of ${total} experiment${total === 1 ? '' : 's'} below threshold`,
          },
    experiments: experimentsView,
    coExposureFindings: opts.run.coExposureFindings,
    fixDetails: opts.fixDetails ?? null,
    thresholds: opts.run.experiments[0]?.thresholdsUsed ?? {},
    cliLogExcerpt: redactKnownSecrets(cliLogExcerpt, secrets),
    inlineCode: renderInlineCode,
  });

  const html = redactKnownSecrets(rendered, secrets);
  const outPath = path.join(reportDir, 'index.html');
  fs.writeFileSync(outPath, html, 'utf8');
  return outPath;
}
