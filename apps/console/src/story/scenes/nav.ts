/**
 * @module console/story/scenes/nav
 * What: The home page's header links; each id is a scene id the engine scrolls to.
 * Why: Kept apart from the scene registry so the header does not import every scene module.
 * Data source: none.
 */
/** Header links on the home page: each scrolls to its section. */
export const HOME_NAV: { id: string; label: string }[] = [
  { id: 'hero', label: 'Overview' },
  { id: 'p-audits', label: 'Audits' },
  { id: 'p-live', label: 'Live' },
  { id: 'p-lab', label: 'Bug-lab' },
  { id: 'p-how', label: 'How it breaks' },
  { id: 'video', label: 'Demo' },
];
