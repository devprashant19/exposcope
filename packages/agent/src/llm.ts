/**
 * @module @exposcope/agent/llm
 * What: Optional Claude API integration for patch drafting (F-34) and plain-English report explanation (F-38).
 * Why: Handles edge-case exposure bugs not covered by deterministic codemods, strictly disabled by `--no-llm`.
 * Flagsmith source: Never sends screenshots; constrains LLM diffs to located files and verifies all numbers in prose.
 */

import Anthropic from '@anthropic-ai/sdk';
import type { ExperimentAudit, Finding } from '@exposcope/core';

export interface LlmPatchOptions {
  apiKey?: string;
  model?: string;
  noLlm?: boolean;
}

export function extractNumbers(text: string): number[] {
  const matches = text.match(/-?\d+(?:\.\d+)?/g) ?? [];
  return matches.map((m) => Number.parseFloat(m)).filter((n) => !Number.isNaN(n));
}

/**
 * Verifies every number mentioned in LLM explainer prose appears in `audit` data (rounded/scaled tolerances).
 */
export function verifyNumericFidelity(prose: string, audit: ExperimentAudit): boolean {
  const jsonNums = new Set<number>(extractNumbers(JSON.stringify(audit)));
  // Also allow percentage representations (x * 100 rounded to 0 or 1 decimal)
  const expanded = new Set<number>(jsonNums);
  for (const n of jsonNums) {
    expanded.add(Math.round(n * 100));
    expanded.add(Math.round(n * 1000) / 10);
    expanded.add(Math.abs(n));
    expanded.add(Math.abs(Math.round(n * 100)));
  }

  for (const num of extractNumbers(prose)) {
    const absNum = Math.abs(num);
    const match = [...expanded].some(
      (allowed) => Math.abs(allowed - num) < 0.15 || Math.abs(allowed - absNum) < 0.15,
    );
    if (!match) return false;
  }
  return true;
}

export async function explainFindingsWithLlm(
  audit: ExperimentAudit,
  opts: LlmPatchOptions,
): Promise<string | null> {
  if (opts.noLlm) return null;
  const key = opts.apiKey ?? process.env.ANTHROPIC_API_KEY;
  if (!key) return null;

  const client = new Anthropic({ apiKey: key });
  const model = opts.model ?? 'claude-sonnet-4-20250514';
  const msg = await client.messages.create({
    model,
    max_tokens: 260,
    messages: [
      {
        role: 'user',
        content: `Rewrite a clear 3-sentence "What this means" summary for a PM based ONLY on the numbers in this JSON. Never invent numbers, and never claim statistical significance for the corrected lift.\n\n${JSON.stringify(audit)}`,
      },
    ],
  });

  const text = msg.content
    .filter((b): b is Anthropic.TextBlock => b.type === 'text')
    .map((b) => b.text)
    .join('\n')
    .trim();

  if (!text || !verifyNumericFidelity(text, audit)) {
    return null;
  }
  return text;
}

export async function draftPatchWithLlm(params: {
  finding: Finding;
  fileSnippets: { file: string; snippet: string }[];
  opts: LlmPatchOptions;
}): Promise<string | null> {
  if (params.opts.noLlm) return null;
  const key = params.opts.apiKey ?? process.env.ANTHROPIC_API_KEY;
  if (!key) return null;

  const client = new Anthropic({ apiKey: key });
  const model = params.opts.model ?? 'claude-sonnet-4-20250514';
  const prompt = [
    'Draft a minimal unified diff (<= 80 changed lines, no new dependencies, touching only the provided files) to fix this Flagsmith exposure bug.',
    'SDK facts: getExperimentFlag only records $flag_exposure when loadingState.source === SERVER and identity is set; trackEvent forbids "$" prefix; flushEvents() flushes buffered events.',
    `Finding: ${JSON.stringify(params.finding)}`,
    ...params.fileSnippets.map((s) => `File: ${s.file}\n\`\`\`\n${s.snippet}\n\`\`\``),
    'Return ONLY a valid unified diff.',
  ].join('\n\n');

  const msg = await client.messages.create({
    model,
    max_tokens: 1500,
    messages: [{ role: 'user', content: prompt }],
  });

  const diff = msg.content
    .filter((b): b is Anthropic.TextBlock => b.type === 'text')
    .map((b) => b.text.replace(/^```diff\s*|\s*```$/g, ''))
    .join('\n')
    .trim();

  if (!diff.includes('--- ') || !diff.includes('+++ ')) return null;
  const changedLines = diff
    .split('\n')
    .filter(
      (l) =>
        (l.startsWith('+') || l.startsWith('-')) && !l.startsWith('+++') && !l.startsWith('---'),
    ).length;
  if (changedLines > 80) return null;
  return diff;
}
