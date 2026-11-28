/**
 * @module console/components/ViewToggle
 * What: A small "Chart / Table" toggle button used in chart panel headers (dilution lens, funnel,
 *       identity timeline) to switch to an accessible data-table view of the same numbers.
 * Why: Every chart needs a non-visual equivalent (WCAG; dataviz "a table view exists"); the toggle is
 *      a real button with aria-pressed and a text label, at least 28 px tall.
 * Data source: none.
 */
import { BarChart3, Table2 } from 'lucide-react';

export function ViewToggle({
  table,
  onChange,
  label,
}: {
  table: boolean;
  onChange: (table: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      className="btn btn-sm btn-ghost view-toggle"
      aria-pressed={table}
      aria-label={table ? `Show ${label} as chart` : `View ${label} as table`}
      onClick={() => onChange(!table)}
    >
      {table ? <BarChart3 size={14} aria-hidden /> : <Table2 size={14} aria-hidden />}
      {table ? 'Chart' : 'Table'}
    </button>
  );
}
