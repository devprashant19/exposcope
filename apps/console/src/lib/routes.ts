/**
 * @module console/lib/routes
 * What: A preloadable loader for the audit detail page. `loadAuditDetail()` starts (or reuses) the chunk import and
 *       remembers the resolved module, so the router can render the page synchronously once it is loaded.
 * Why: The trace handoff (Audits card -> case sheet) needs the detail page mounted in the same frame as the click.
 *      React.lazy alone always suspends on first render, even when the chunk is already cached, which made the
 *      travelling trace wait ~0.6 s. Audits cards call this on hover/focus.
 * Data source: none.
 */
type AuditDetailModule = typeof import('../pages/AuditDetail');

let mod: AuditDetailModule | null = null;
let pending: Promise<AuditDetailModule> | null = null;

export function loadAuditDetail(): Promise<AuditDetailModule> {
  if (mod) return Promise.resolve(mod);
  if (!pending) {
    pending = import('../pages/AuditDetail').then((m) => {
      mod = m;
      return m;
    });
    pending.catch(() => {
      pending = null;
    });
  }
  return pending;
}

export function loadedAuditDetail(): AuditDetailModule | null {
  return mod;
}
