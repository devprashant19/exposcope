/**
 * @module @exposcope/react
 * What: Public entrypoint exporting `<Exposure>`, `useExposureOnView`, and `resolveFeatureContext`.
 * Why: Single import path for React apps (also re-exported at `exposcope/react`).
 * Flagsmith source: `@flagsmith/flagsmith` (`getAllFlags`, `trackExposureEvent`, `loadingState.source`).
 */

export const EXPOSCOPE_REACT_VERSION = '0.1.0';
export * from './Exposure.js';
