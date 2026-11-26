/**
 * @module console/components/Prose
 * What: Renders prose that contains Markdown-style inline code (`like this`) as real <code> elements.
 * Why: Finding explanations and assumptions in audit.json use backticks; showing them literally was a
 *      screenshot-review defect. Text is rendered as React children (never innerHTML).
 * Data source: free-text fields of audit.json (explanation, assumptions, notes).
 */
import { Fragment } from 'react';

export function Prose({ text, className }: { text: string; className?: string }) {
  const parts = text.split(/(`[^`]+`)/g);
  return (
    <span className={className}>
      {parts.map((p, i) =>
        p.startsWith('`') && p.endsWith('`') && p.length > 2 ? (
          <code key={i} className="inline">
            {p.slice(1, -1)}
          </code>
        ) : (
          <Fragment key={i}>{p}</Fragment>
        ),
      )}
    </span>
  );
}
