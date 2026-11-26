/**
 * @module exposcope/seen
 * What: Public subpath export re-exporting `@exposcope/seen`.
 * Why: Allows consumers to install a single `exposcope` package and import `exposcope/seen`.
 * Flagsmith source: Emits non-`$` `seen_<feature>` events tracked by Flagsmith experimentation metrics.
 */
export * from '@exposcope/seen';
