/**
 * @module @exposcope/test
 * What: Playwright custom `expect` matchers (`toRecordExposureWhenVisible`, `toRecordExposureBeforeVisible`,
 *       `toFlushExposuresOnExit`) built on top of Exposcope's session capture and detectors.
 * Why: Lets teams lock in exposure correctness in their existing Playwright E2E test suites.
 * Flagsmith source: JS SDK `POST /api/v1/events` (`$flag_exposure`) and `flushEvents` behavior.
 */

export const EXPOSCOPE_TEST_VERSION = '0.1.0';
