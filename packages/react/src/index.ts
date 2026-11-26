/**
 * @module @exposcope/react
 * What: React `<Exposure>` wrapper and `useExposureOnView` hook combining visibility-gated
 *       `$flag_exposure` recording with `trackSeen` measurement.
 * Why: Prevents XS-01 diluted exposures and XS-02 missing exposures in React applications.
 * Flagsmith source: `@flagsmith/flagsmith/react` (`useFlags`, `useFlagsmith`) and `trackExposureEvent`.
 */

export const EXPOSCOPE_REACT_VERSION = '0.1.0';
