/**
 * @module @exposcope/report/html
 * What: Generates a self-contained offline HTML report (`index.html` + copied relative `assets/`)
 *       supporting light/dark mode, severity icons, X-ray screenshot pairs, frame strips,
 *       interactive per-identity timelines, Flagsmith cross-check, and bias arithmetic (F-28).
 * Why: Meets Track 02 T2-4 ("clear output") so PMs grasp impact in 30s and engineers debug in 5m.
 * Flagsmith source: Visualizes `$flag_exposure` timelines alongside Flagsmith `/exposures/` and `/results/`.
 */

import fs from 'node:fs';
import path from 'node:path';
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

function severityIcon(sev: Finding['severity']): string {
  switch (sev) {
    case 'critical':
      return '⛔';
    case 'high':
      return '⚠️';
    case 'medium':
      return '🔶';
    case 'low':
      return '🔹';
    case 'info':
      return 'ℹ️';
  }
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
export function correctedEffectView(ce: NonNullable<ExperimentAudit['correctedEffect']>): CorrectedEffectView {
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
  if (v.low !== null && v.high !== null) lines.push(`Same scaling of Flagsmith's interval: ${p0(v.low)} to ${p0(v.high)}`);
  if (v.ifLessDiluted !== null && v.ifMoreDiluted !== null) lines.push(`If d were ±10 pp off: ${p0(v.ifLessDiluted)} … ${p0(v.ifMoreDiluted)}`);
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
  :root {
    --bg: #f8fafc; --surface: #ffffff; --ink: #0f172a; --muted: #475569;
    --border: #e2e8f0; --accent: #2563eb; --code-bg: #f1f5f9;
    --crit: #b91c1c; --high: #c2410c; --med: #b45309; --ok: #15803d; --info: #0369a1;
  }
  html[data-theme="dark"] {
    --bg: #0b1120; --surface: #111827; --ink: #f1f5f9; --muted: #94a3b8;
    --border: #1e293b; --accent: #60a5fa; --code-bg: #1e293b;
    --crit: #f87171; --high: #fb923c; --med: #fbbf24; --ok: #4ade80; --info: #38bdf8;
  }
  @media (prefers-color-scheme: dark) {
    html:not([data-theme="light"]) {
      --bg: #0b1120; --surface: #111827; --ink: #f1f5f9; --muted: #94a3b8;
      --border: #1e293b; --accent: #60a5fa; --code-bg: #1e293b;
      --crit: #f87171; --high: #fb923c; --med: #fbbf24; --ok: #4ade80; --info: #38bdf8;
    }
  }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: var(--bg); color: var(--ink); line-height: 1.55; }
  .wrap { max-width: 1120px; margin: 0 auto; padding: 24px 20px 64px; }
  .card { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 20px; margin-bottom: 20px; }
  .header-row { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; flex-wrap: wrap; }
  .score-big { font-size: 2.5rem; font-weight: 800; line-height: 1; }
  .score-ok { color: var(--ok); } .score-warn { color: var(--med); } .score-bad { color: var(--crit); }
  .meta-grid { display: flex; flex-wrap: wrap; gap: 12px; font-size: 0.85rem; color: var(--muted); margin-top: 8px; }
  .pill { background: var(--code-bg); padding: 3px 10px; border-radius: 999px; font-size: 0.8rem; }
  .summary-box { border-left: 4px solid var(--accent); padding: 12px 16px; background: var(--code-bg); border-radius: 0 8px 8px 0; font-size: 1.02rem; }
  table { width: 100%; border-collapse: collapse; font-size: 0.9rem; }
  th, td { text-align: left; padding: 10px 8px; border-bottom: 1px solid var(--border); vertical-align: top; }
  th { color: var(--muted); font-weight: 600; font-size: 0.8rem; text-transform: uppercase; letter-spacing: 0.04em; }
  .sev-critical { color: var(--crit); font-weight: 700; }
  .sev-high { color: var(--high); font-weight: 700; }
  .sev-medium { color: var(--med); font-weight: 700; }
  .sev-info { color: var(--info); font-weight: 600; }
  .shots-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 12px; margin-top: 10px; }
  .shot-card { border: 1px solid var(--border); border-radius: 8px; overflow: hidden; background: var(--code-bg); }
  .shot-card img { width: 100%; display: block; max-height: 360px; object-fit: contain; background: #000; }
  .shot-cap { padding: 6px 10px; font-size: 0.8rem; color: var(--muted); }
  .frame-strip { display: flex; gap: 8px; overflow-x: auto; padding: 8px 0; }
  .frame-strip img { height: 110px; border-radius: 6px; border: 1px solid var(--border); }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.88em; background: var(--code-bg); padding: 1px 5px; border-radius: 4px; }
  .summary-box code { background: var(--surface); }
  pre { background: var(--code-bg); padding: 12px; border-radius: 8px; overflow-x: auto; font-size: 0.82rem; }
  .tl-controls { display: flex; gap: 10px; flex-wrap: wrap; margin-bottom: 12px; }
  select, button { padding: 6px 10px; border-radius: 6px; border: 1px solid var(--border); background: var(--surface); color: var(--ink); cursor: pointer; }
  .tl-row { display: grid; grid-template-columns: 220px 1fr; gap: 12px; align-items: center; padding: 8px 0; border-bottom: 1px solid var(--border); font-size: 0.82rem; }
  .tl-track { position: relative; height: 22px; background: var(--code-bg); border-radius: 6px; }
  .tl-tick { position: absolute; top: 3px; width: 10px; height: 16px; border-radius: 3px; }
  .tick-fetch { background: #64748b; } .tick-paint { background: #0ea5e9; } .tick-vis { background: #16a34a; }
  .tick-exp-nat { background: #f59e0b; } .tick-exp-flush { background: #a855f7; } .tick-conv { background: #ec4899; }
  .contrast { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-top: 16px; }
  .contrast-cell { border: 1px solid var(--border); border-radius: 10px; padding: 12px 14px; }
  .contrast-cell .k { font-size: 0.82rem; color: var(--muted); }
  .contrast-cell .big { font-size: 1.4rem; font-weight: 700; margin: 4px 0; }
  .contrast-cap { grid-column: 1 / -1; margin: 0; font-weight: 600; }
  .status { display: inline-block; font-size: 0.7rem; font-weight: 700; padding: 1px 7px; border-radius: 999px; margin-right: 4px; vertical-align: 1px; }
  .status-fail { background: var(--crit); color: #fff; } .status-warn { background: var(--med); color: #000; } .status-pass { background: var(--ok); color: #fff; }
  .measured { font-family: ui-monospace, monospace; font-size: 0.8rem; margin-top: 4px; }
  .funnel-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 18px; }
  .f-row { display: grid; grid-template-columns: 150px 1fr 32px 32px; gap: 8px; align-items: center; font-size: 0.82rem; height: 24px; }
  .f-track { height: 10px; background: var(--code-bg); border-radius: 4px; display: block; }
  .f-fill { display: block; height: 100%; background: var(--accent); border-radius: 0 4px 4px 0; }
  .f-fill.seen { background: var(--ok); }
  .f-row .n { text-align: right; font-family: ui-monospace, monospace; }
  .f-row .drop { text-align: right; color: var(--med); font-size: 0.75rem; }
  .f-fs { display: flex; justify-content: space-between; border-top: 1px solid var(--border); margin-top: 6px; padding-top: 6px; font-size: 0.82rem; color: var(--muted); }
  figure.film { margin: 0; flex: none; text-align: center; font-size: 0.72rem; color: var(--muted); }
  figure.film img { height: 110px; border-radius: 6px; border: 1px solid var(--border); display: block; }
  @media (max-width: 700px) {
    table { display: block; overflow-x: auto; }
    .tl-row { grid-template-columns: 110px 1fr; }
    .shots-grid { grid-template-columns: 1fr; }
    .wrap { padding-left: 12px; padding-right: 12px; }
    .card { padding: 14px; }
    pre { white-space: pre-wrap; overflow-wrap: anywhere; }
    code { overflow-wrap: anywhere; word-break: break-word; }
  }
  @media (max-width: 700px) { .contrast { grid-template-columns: 1fr; } .f-row { grid-template-columns: 110px 1fr 28px 30px; } }
  .legend { display: flex; gap: 12px; flex-wrap: wrap; font-size: 0.78rem; color: var(--muted); margin-bottom: 8px; }
  .dot { display: inline-block; width: 10px; height: 10px; border-radius: 2px; margin-right: 4px; }
</style>
</head>
<body>
<div class="wrap">
  <div class="header-row" style="margin-bottom:16px">
    <div>
      <div style="font-size:0.85rem;color:var(--muted);font-weight:600">EXPOSCOPE AUDIT REPORT</div>
      <h1 style="margin:4px 0">Exposure is a claim. Exposcope checks it.</h1>
      <div class="meta-grid">
        <span class="pill">Run: <%= it.run.runId %></span>
        <span class="pill">Overall Score: <%= it.run.overallScore %>/100</span>
        <span class="pill">Flagsmith: <%= it.run.flagsmithApiUrl %></span>
        <span class="pill">App: <%= it.run.appBaseUrl %></span>
        <span class="pill">CLI calls: <%= it.run.cliCallsCount %></span>
      </div>
    </div>
    <button type="button" id="themeBtn" onclick="toggleTheme()">Toggle Light/Dark</button>
  </div>

  <% it.experiments.forEach(function(exp) { %>
  <section class="card" id="exp-<%= exp.feature %>">
    <!-- 1. Header -->
    <div class="header-row">
      <div>
        <h2 style="margin:0"><%= exp.experimentName %> (<code><%= exp.feature %></code>)</h2>
        <div class="meta-grid">
          <span>Experiment #<%= exp.experimentId %></span>
          <span>Identities: <%= exp.identityCount %></span>
          <span>Profiles: <%= exp.profileCount %></span>
          <% if (exp.sdkVersion) { %><span>SDK: flagsmith-js-sdk/<%= exp.sdkVersion %></span><% } %>
        </div>
      </div>
      <div style="text-align:right">
        <div class="score-big <%= exp.score >= 80 ? 'score-ok' : (exp.score >= 50 ? 'score-warn' : 'score-bad') %>" title="<%= exp.scoreBreakdownText %>" tabindex="0">
          <%= exp.score %>/100
        </div>
        <div><%~ exp.badgeSvg %></div>
      </div>
    </div>

    <!-- 1b. Split check vs exposure integrity -->
    <div class="contrast">
      <div class="contrast-cell">
        <div class="k">Traffic split (SRM)</div>
        <div class="big"><%= exp.contrast.balanced === null ? '? Not computed' : (exp.contrast.balanced ? '✔ Balanced' : '✘ Mismatch') %></div>
        <div class="k">χ² p = <%= exp.contrast.pValue === null ? 'n/a' : exp.contrast.pValue.toFixed(3) %> (alarm below 0.01) · Flagsmith <code>srm_p_value</code>: <%= exp.contrast.flagsmithPValue === null ? 'null / not computed' : exp.contrast.flagsmithPValue.toFixed(3) %></div>
      </div>
      <div class="contrast-cell">
        <div class="k">Exposure Integrity Score</div>
        <div class="big <%= exp.score >= 80 ? 'score-ok' : (exp.score >= 50 ? 'score-warn' : 'score-bad') %>"><%= exp.score >= (exp.thresholdsUsed?.failBelowScore ?? 80) ? '✔' : '✘' %> <%= exp.score %>/100</div>
        <div class="k"><%= exp.scoreBreakdownText %></div>
      </div>
      <p class="contrast-cap"><%= exp.contrast.caption %></p>
    </div>

    <!-- 2. What this means -->
    <h3>What this means</h3>
    <div class="summary-box"><%~ exp.whatThisMeansHtml %></div>

    <!-- 3. Findings table + 4. Evidence -->
    <h3>Findings (<%= exp.findings.length %>)</h3>
    <% if (exp.findings.length === 0) { %>
      <p style="color:var(--ok);font-weight:600">✔ No exposure integrity findings detected.</p>
    <% } else { %>
    <table>
      <thead>
        <tr>
          <th>Code</th><th>Finding</th><th>Severity</th><th>Rate</th><th>Fix</th>
        </tr>
      </thead>
      <tbody>
        <% exp.findings.forEach(function(f) { %>
        <tr>
          <td><code><%= f.code %></code></td>
          <td>
            <span class="status status-<%= f.status %>"><%= f.status.toUpperCase() %></span> <strong><%= f.title %></strong>
            <div class="measured"><%= f.measured %></div>
            <div style="font-size:0.84rem;margin-top:4px"><strong>Why Flagsmith miscounts it:</strong> <%~ f.whyHtml %></div>
            <div style="color:var(--muted);font-size:0.84rem;margin-top:2px"><%~ f.explanationHtml %></div>
            <details style="margin-top:6px">
              <summary style="cursor:pointer;color:var(--accent);font-size:0.82rem">Evidence &amp; Breakdown</summary>
              <div style="margin-top:8px">
                <% if (f.ratesByVariant && Object.keys(f.ratesByVariant).length) { %>
                  <div><strong>By variant:</strong> <%= Object.entries(f.ratesByVariant).map(([k,v]) => k + ': ' + Math.round(v*100) + '%').join(', ') %></div>
                <% } %>
                <% if (f.ratesByProfile && Object.keys(f.ratesByProfile).length) { %>
                  <div><strong>By profile:</strong> <%= Object.entries(f.ratesByProfile).map(([k,v]) => k + ': ' + Math.round(v*100) + '%').join(', ') %></div>
                <% } %>
                <% if (f.code === 'XS-07') { %>
                  <p style="font-size:0.84rem"><strong>Timeline:</strong> Page closed at ~3.0 s; SDK default flush scheduled at 10.0 s.</p>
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
                  <div style="font-size:0.8rem;color:var(--muted);margin-top:8px">Screencast · <%= f.filmstrip.label %></div>
                  <div class="frame-strip">
                    <% f.filmstrip.frames.forEach(function(fr) { %>
                      <figure class="film"><img src="<%= fr.src %>" alt="Frame at <%= (fr.t/1000).toFixed(1) %> s" /><figcaption><%= (fr.t/1000).toFixed(1) %> s</figcaption></figure>
                    <% }) %>
                  </div>
                  <div style="font-size:0.8rem;font-family:ui-monospace,monospace"><%= f.filmstrip.caption %></div>
                <% } %>
                <% if (f.sampleEventJson) { %>
                  <pre><%= f.sampleEventJson %></pre>
                <% } %>
              </div>
            </details>
          </td>
          <td class="sev-<%= f.severity %>"><%= f.icon %> <%= f.severity %></td>
          <td><%= Math.round(f.rate * 100) %>% <span style="color:var(--muted);font-size:0.8rem">raw (<%= f.affectedSessions.length %>/<%= f.applicableSessions %> sessions)</span></td>
          <td><code><%= f.fixHint || 'Review' %></code></td>
        </tr>
        <% }) %>
      </tbody>
    </table>
    <% } %>

    <!-- 5. Identity timeline -->
    <h3>Identity Timelines</h3>
    <div class="legend">
      <span><span class="dot tick-fetch"></span>Flags fetch</span>
      <span><span class="dot tick-paint"></span>First paint</span>
      <span><span class="dot tick-vis"></span>Visible (&ge;50% 500ms)</span>
      <span><span class="dot tick-exp-nat"></span>$flag_exposure (natural)</span>
      <span><span class="dot tick-exp-flush"></span>$flag_exposure (flush)</span>
      <span><span class="dot tick-conv"></span>Conversion metric</span>
    </div>
    <div class="tl-controls">
      <select class="tl-filter-variant" data-feat="<%= exp.feature %>" onchange="filterTimeline('<%= exp.feature %>')">
        <option value="">All variants</option>
        <% exp.variants.forEach(function(v) { %><option value="<%= v %>"><%= v %></option><% }) %>
      </select>
      <select class="tl-filter-profile" data-feat="<%= exp.feature %>" onchange="filterTimeline('<%= exp.feature %>')">
        <option value="">All profiles</option>
        <% exp.profiles.forEach(function(p) { %><option value="<%= p %>"><%= p %></option><% }) %>
      </select>
    </div>
    <div id="tl-<%= exp.feature %>">
      <% exp.timelines.forEach(function(tl) { %>
      <div class="tl-row" data-variant="<%= tl.variant %>" data-profile="<%= tl.profile %>">
        <div>
          <strong><%= tl.identity %></strong><br/>
          <span style="color:var(--muted)"><%= tl.variant %> · <%= tl.profile %> · <%= tl.flagsSource %></span>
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
    <h3>Flagsmith Cross-Check &amp; Metric Semantics</h3>
    <table>
      <thead><tr><th>Source</th><th>Counts / Status</th></tr></thead>
      <tbody>
        <tr><td>Crawl sent ($flag_exposure)</td><td><%= JSON.stringify(exp.crossCheck?.crawlSentByVariant || {}) %></td></tr>
        <tr><td>Flagsmith API /exposures/</td><td><%= exp.crossCheck?.flagsmithCountedByVariant ? JSON.stringify(exp.crossCheck.flagsmithCountedByVariant) : (exp.crossCheck?.pendingNote || 'Pending') %></td></tr>
        <% if (exp.crossCheck?.warehouseRowsByVariant) { %>
        <tr><td>Warehouse SQL (<code>experimentation_sdkexperimentationevent</code>)</td><td><%= JSON.stringify(exp.crossCheck.warehouseRowsByVariant) %></td></tr>
        <% } %>
        <% if (exp.seenComparison) { %>
        <tr><td>Exposcope Seen (real traffic vs crawl predicted)</td><td>Real: <%= JSON.stringify(exp.seenComparison.perVariantSeenRate) %> | Crawl predicted: <%= JSON.stringify(exp.seenComparison.crawlPredictedSeenRate) %></td></tr>
        <% } %>
        <tr><td>SRM Preview</td><td><%~ it.inlineCode(exp.srm?.warning ?? '') %> (crawl/API p=<%= exp.srm?.pValue ?? 'n/a' %>, Flagsmith p=<%= exp.srm?.flagsmithSrmPValue ?? 'null' %>)</td></tr>
      </tbody>
    </table>
    <% if (exp.metricSemantics && exp.metricSemantics.length) { %>
    <ul style="font-size:0.86rem;color:var(--muted)">
      <% exp.metricSemantics.forEach(function(ms) { %>
        <li><strong><%= ms.metricName %></strong> (<code><%= ms.eventName %></code>, <%= ms.aggregation %>): <%~ it.inlineCode(ms.note) %></li>
      <% }) %>
    </ul>
    <% } %>

    <!-- 6b. Exposure funnel per variant -->
    <h3>Exposure Funnel per Variant</h3>
    <div class="funnel-grid">
      <% exp.funnel.forEach(function(row) { %>
      <div class="funnel-col">
        <div style="display:flex;justify-content:space-between;font-size:0.85rem"><strong><code><%= row.variant %></code></strong><span style="color:var(--muted)"><%= row.identities %> identities · seen rate <%= Math.round(row.seenRate * 100) %>%</span></div>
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
    <p style="font-size:0.86rem"><strong>Seen-rate gap between arms:</strong> <%= exp.seenGap.gap === null ? 'n/a' : Math.round(exp.seenGap.gap * 100) + ' pp' %>
      <span style="color:var(--muted)">(<%= exp.seenGap.source === 'flagsmith-seen-metric' ? 'from the Flagsmith "Seen" metric, real traffic' : 'from this crawl; install the Seen metric for real traffic' %>). Raw crawl counts across all profiles; "Received" = HTTP 2xx from Flagsmith's events endpoint.</span></p>

    <!-- 7. Bias arithmetic -->
    <h3>Bias &amp; Dilution Arithmetic</h3>
    <p style="font-size:0.9rem">Dilution by variant, <strong>weighted</strong> to a typical traffic mix (<%= exp.profileMix %>):
      <%= Object.entries(exp.dilution).map(([k, v]) => k + ' ' + Math.round(v * 100) + '%').join(' · ') || 'n/a' %>.
      <span style="color:var(--muted)">The findings table above shows <strong>raw</strong> crawl rates (affected / applicable sessions), so the two numbers differ.</span></p>
    <% if (exp.effectView) { %>
      <p style="font-size:0.9rem"><span class="pill" style="border:1px solid var(--med);color:var(--med)">Estimate · not significance-tested</span></p>
      <pre><%= exp.effectText %></pre>
      <p style="font-size:0.86rem;color:var(--muted)"><strong>Assumptions:</strong></p>
      <ul style="font-size:0.86rem;color:var(--muted);margin-top:0">
        <% exp.correctedEffect.assumptions.forEach(function(a) { %><li><%~ it.inlineCode(a) %></li><% }) %>
      </ul>
      <p style="font-size:0.86rem;color:var(--muted)"><%~ it.inlineCode(exp.correctedEffect.disclaimer) %></p>
    <% } %>
    <% if (exp.bounceLoss) { %>
      <p style="font-size:0.88rem;color:var(--muted)"><strong>Bounce-loss bias (ℓ):</strong> <%= Math.round(exp.bounceLoss.lossRate * 100) %>% (<%= exp.bounceLoss.lostCount %>/<%= exp.bounceLoss.totalBounceSessions %>). <%~ it.inlineCode(exp.bounceLoss.directionNote) %></p>
    <% } %>
  </section>
  <% }) %>

  <% if (it.coExposureFindings.length) { %>
  <section class="card">
    <h3>Cross-Experiment Co-Exposure Notes (Informational)</h3>
    <% it.coExposureFindings.forEach(function(f) { %>
      <p>ℹ️ <strong><%= f.title %></strong>: <%~ it.inlineCode(f.explanation) %></p>
    <% }) %>
  </section>
  <% } %>

  <!-- 8. Fix section -->
  <section class="card">
    <h3>Fix &amp; Verification</h3>
    <% if (it.fixDetails) { %>
      <p><strong>Before / After Score:</strong> <%= it.fixDetails.beforeScore ?? '—' %> → <%= it.fixDetails.afterScore ?? '—' %>
      <% if (it.fixDetails.prUrl) { %> · <a href="<%= it.fixDetails.prUrl %>">Draft PR</a><% } %></p>
      <% if (it.fixDetails.diff) { %><pre><%= it.fixDetails.diff %></pre><% } %>
    <% } else { %>
      <p style="color:var(--muted)">Run <code>exposcope fix --run <%= it.run.runId %></code> to apply deterministic codemods on a branch, re-crawl to verify, and open a draft PR with your approval.</p>
    <% } %>
  </section>

  <!-- 9. Appendix -->
  <section class="card">
    <h3>Appendix</h3>
    <p style="font-size:0.85rem;color:var(--muted)">Thresholds: <code><%= JSON.stringify(it.thresholds) %></code></p>
    <details>
      <summary style="cursor:pointer;font-size:0.85rem">Flagsmith CLI Calls Log (<code>.exposcope/flagsmith-calls.log</code>)</summary>
      <pre><%= it.cliLogExcerpt %></pre>
    </details>
  </section>
</div>
<script>
function toggleTheme() {
  const cur = document.documentElement.getAttribute('data-theme');
  document.documentElement.setAttribute('data-theme', cur === 'dark' ? 'light' : 'dark');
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
</script>
</body>
</html>`;

export function generateHtmlReport(opts: HtmlReportOptions): string {
  const reportDir = opts.outDir ?? path.join(opts.runDir, 'report');
  fs.mkdirSync(reportDir, { recursive: true });
  const secrets = opts.secrets ?? [];
  const eta = new Eta({ autoEscape: true });

  const experimentsView = opts.run.experiments.map((exp) => {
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
        if (atExp) evidenceShots.push({ src: atExp, caption: `${s.identity.id} (${s.profile}) at exposure` });
        const full = copyAssetIfExists(opts.runDir, reportDir, s.screenshots?.fullPage);
        if (full) evidenceShots.push({ src: full, caption: `${s.identity.id} (${s.profile}) full page X-ray` });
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
      const filmView = strip && filmFrames.length > 0 ? { label: strip.label, caption: strip.caption, frames: filmFrames } : null;

      const sampleSess = affectedSessionObjs[0] ?? expSessions[0];
      const sampleEv = sampleSess?.events.find((e) => e.event === '$flag_exposure') ?? sampleSess?.events[0];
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
        ticks.push({ cls: 'tick-paint', pct: pct(vis.firstPaint), label: `First paint (${vis.firstPaint}ms)` });
      }
      if (vis?.firstQualifyingVisMs !== undefined) {
        ticks.push({ cls: 'tick-vis', pct: pct(vis.firstQualifyingVisMs), label: `Visible >=50% (${vis.firstQualifyingVisMs}ms)` });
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

    return {
      ...exp,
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
      effectText: exp.correctedEffect ? effectFormulaLines(exp.correctedEffect).join(String.fromCharCode(10)) : '',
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

  const rendered = eta.renderString(REPORT_TEMPLATE, {
    run: opts.run,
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
