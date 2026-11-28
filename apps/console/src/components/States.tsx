/**
 * @module console/components/States
 * What: Loading skeleton, error and empty states, plus a copy-to-clipboard command chip.
 * Why: Nothing in the console should look empty or broken: every state explains itself and offers the
 *      exact command to fix it (e.g. start `exposcope ui` or run an audit).
 * Data source: none.
 */
import { Check, Copy, TriangleAlert } from 'lucide-react';
import { useState, type CSSProperties, type ReactNode } from 'react';

export function Skeleton({
  h = 16,
  w = '100%',
  style,
}: {
  h?: number;
  w?: number | string;
  style?: CSSProperties;
}) {
  return <div className="skeleton" style={{ height: h, width: w, ...style }} aria-hidden />;
}

export function LoadingBlock({ rows = 3 }: { rows?: number }) {
  return (
    <div className="grid" role="status" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} h={i === 0 ? 120 : 64} />
      ))}
    </div>
  );
}

export function ErrorState({ title, detail }: { title: string; detail?: ReactNode }) {
  return (
    <div
      className="panel panel-pad"
      role="alert"
      style={{ display: 'flex', gap: 14, alignItems: 'flex-start' }}
    >
      <TriangleAlert size={20} color="var(--warn)" style={{ flex: 'none', marginTop: 2 }} />
      <div>
        <div style={{ fontWeight: 600 }}>{title}</div>
        {detail && (
          <div className="muted" style={{ marginTop: 4, fontSize: 14 }}>
            {detail}
          </div>
        )}
        <div style={{ marginTop: 12 }}>
          <CopyCommand command="node packages/cli/dist/index.js ui" />
        </div>
      </div>
    </div>
  );
}

export function CopyCommand({ command, prompt = '$' }: { command: string; prompt?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard
      ?.writeText(command)
      .then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1400);
      })
      .catch(() => undefined);
  };
  return (
    <div className="cmd">
      <span className="prompt" aria-hidden>
        {prompt}
      </span>
      <code>{command}</code>
      <button
        type="button"
        className="icon-btn"
        style={{ width: 28, height: 28 }}
        onClick={copy}
        aria-label={copied ? 'Copied' : `Copy command: ${command}`}
      >
        {copied ? <Check size={14} color="var(--seen)" /> : <Copy size={14} />}
      </button>
    </div>
  );
}
