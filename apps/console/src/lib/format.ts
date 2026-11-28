/**
 * @module console/lib/format
 * What: Number, percent, score and date formatting shared by every console view.
 * Why: One formatting rule per unit so the same value never renders two ways (e.g. 71% vs 71.4%).
 * Data source: none (pure helpers).
 */

export function pct(v: number, digits = 0): string {
  return `${(v * 100).toFixed(digits)}%`;
}

export function signedPct(v: number, digits = 1): string {
  const s = (Math.abs(v) * 100).toFixed(digits);
  return `${v < 0 ? '−' : '+'}${s}%`;
}

export function int(v: number): string {
  return Math.round(v).toLocaleString('en-US');
}

export function scoreTone(score: number): 'seen' | 'warn' | 'crit' {
  return score >= 80 ? 'seen' : score >= 50 ? 'warn' : 'crit';
}

export function scoreColor(score: number): string {
  const tone = scoreTone(score);
  return tone === 'seen' ? 'var(--seen)' : tone === 'warn' ? 'var(--warn)' : 'var(--crit)';
}

export function shortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export function ms(v: number): string {
  return v >= 1000 ? `${(v / 1000).toFixed(v >= 10000 ? 0 : 1)} s` : `${Math.round(v)} ms`;
}
