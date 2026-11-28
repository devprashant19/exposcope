/**
 * @module console/components/Chips
 * What: Status, severity and finding-code chips. Every chip pairs colour with a text label (and a dot),
 *       so state is never communicated by colour alone.
 * Why: Colour is reserved for status: seen = green, exposed-not-seen = amber, missing/critical = red,
 *      info = blue. Everything else is neutral.
 * Data source: finding severities/codes from audit.json; X-ray states from sessions.
 */
import type { Severity } from '../lib/types';
import { XRAY_LABEL, XRAY_TONE, type XrayState } from '../lib/xray';
import { findingMeta } from '../lib/catalog';

const SEV_TONE: Record<Severity, string> = {
  critical: 'chip-crit',
  high: 'chip-warn',
  medium: 'chip-warn',
  low: 'chip-info',
  info: 'chip-info',
};

export function SeverityChip({ severity }: { severity: Severity }) {
  return (
    <span className={`chip ${SEV_TONE[severity]}`}>
      <span className="dot" aria-hidden />
      {severity}
    </span>
  );
}

export function XrayChip({ state, compact = false }: { state: XrayState; compact?: boolean }) {
  const tone = XRAY_TONE[state];
  return (
    <span
      className={`chip ${tone === 'ghost' ? 'chip-ghost' : `chip-${tone}`}`}
      title={XRAY_LABEL[state]}
    >
      <span className="dot" aria-hidden />
      {compact ? XRAY_LABEL[state].split(' · ')[0] : XRAY_LABEL[state]}
    </span>
  );
}

export function CodeChip({ code, severity }: { code: string; severity?: Severity }) {
  const sev = severity ?? findingMeta(code).severity;
  const tone = sev === 'critical' ? 'chip-crit' : sev === 'info' ? 'chip-info' : 'chip-warn';
  return (
    <span className={`chip mono ${tone}`} title={`${code} · ${findingMeta(code).name}`}>
      {code}
    </span>
  );
}

export function CleanChip({ label = 'clean' }: { label?: string }) {
  return (
    <span className="chip chip-seen">
      <span className="dot" aria-hidden />
      {label}
    </span>
  );
}
