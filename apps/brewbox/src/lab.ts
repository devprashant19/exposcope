/**
 * @module brewbox/lab
 * What: Parses `?lab=` query param (or `VITE_LAB` env var, persisted in sessionStorage) to toggle
 *       planted exposure bugs B1..B10 for the bug lab and live demo.
 * Why: Allows testing each exposure bug in isolation or combination (`?lab=B1,B2,B7`), while `?lab=none`
 *      and the `fixed` branch turn every switch off.
 * Flagsmith source: Maps each bug to a specific JS SDK / Experimentation failure mode (`01-product-vision-and-features.md`).
 */

export type BugId = 'B1' | 'B2' | 'B3' | 'B4' | 'B5' | 'B6' | 'B7' | 'B8' | 'B9' | 'B10';

export interface LabState {
  active: Set<BugId>;
  raw: string;
  isActive(bug: BugId): boolean;
}

const VALID_BUGS = new Set<BugId>(['B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7', 'B8', 'B9', 'B10']);
const STORAGE_KEY = 'bb_lab';

export function readLabState(): LabState {
  let raw = '';
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    const qp = params.get('lab');
    if (qp !== null) {
      raw = qp.trim();
      try {
        sessionStorage.setItem(STORAGE_KEY, raw);
      } catch {
        // ignore storage restrictions
      }
    } else {
      try {
        raw = sessionStorage.getItem(STORAGE_KEY) ?? '';
      } catch {
        raw = '';
      }
    }
  }
  if (!raw && typeof import.meta !== 'undefined' && import.meta.env?.VITE_LAB) {
    raw = String(import.meta.env.VITE_LAB).trim();
  }

  const active = new Set<BugId>();
  if (raw && raw.toLowerCase() !== 'none') {
    for (const token of raw.split(',').map((s) => s.trim().toUpperCase())) {
      if (VALID_BUGS.has(token as BugId)) {
        active.add(token as BugId);
      }
    }
  }

  return {
    active,
    raw: raw || 'none',
    isActive: (bug: BugId) => active.has(bug),
  };
}
