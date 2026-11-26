/**
 * @module brewbox/lab
 * What: Clean reference `fixed` branch implementation locking all `?lab=B1..B10` switches off.
 * Why: Verifies Exposcope reports 100/100 and 0 false positives on the fixed branch.
 * Flagsmith source: Uses `useExposureOnView` + `keepalive` exit flush throughout.
 */

export type BugId = 'B1' | 'B2' | 'B3' | 'B4' | 'B5' | 'B6' | 'B7' | 'B8' | 'B9' | 'B10';

export interface LabState {
  active: Set<BugId>;
  raw: string;
  isActive(bug: BugId): boolean;
}

export function readLabState(): LabState {
  return {
    active: new Set<BugId>(),
    raw: 'none',
    isActive: () => false,
  };
}
