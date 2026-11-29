/**
 * @module @exposcope/core/estimate/quality
 * What: Computes exposure quality metric: for an experiment and each arm,
 *       the share of `$flag_exposure` events whose element was never on screen in that session.
 * Why: Helps Flagsmith users immediately identify what fraction of counted exposures never reached the user's viewport.
 */

import type { ArmExposureQuality, ExposureQuality, Session } from '../model.js';

export function computeExposureQuality(sessions: Session[], feature: string): ExposureQuality {
  const byArm: Record<string, { total: number; neverOnScreen: number; onScreen: number }> = {};

  let totalExposures = 0;
  let neverOnScreenCount = 0;
  let onScreenCount = 0;

  for (const s of sessions) {
    if (s.identity.feature !== feature) continue;

    const expEvents = s.events.filter(
      (e) =>
        e.event === '$flag_exposure' &&
        (e.feature_name === feature || e.metadata?.feature === feature) &&
        e.delivered !== false,
    );

    if (expEvents.length === 0) continue;

    const vis = s.visibility.find((v) => v.feature === feature);
    const onScreen = Boolean(
      vis &&
      ((vis.maxRatio ?? 0) > 0 ||
        (vis.inViewMs ?? 0) > 0 ||
        vis.enteredAt !== undefined ||
        vis.firstQualifyingVisMs !== undefined),
    );

    for (const ev of expEvents) {
      const arm =
        (typeof ev.value === 'string' && ev.value ? ev.value : s.identity.expected) || 'control';

      if (!byArm[arm]) {
        byArm[arm] = { total: 0, neverOnScreen: 0, onScreen: 0 };
      }

      totalExposures += 1;
      byArm[arm]!.total += 1;

      if (onScreen) {
        onScreenCount += 1;
        byArm[arm]!.onScreen += 1;
      } else {
        neverOnScreenCount += 1;
        byArm[arm]!.neverOnScreen += 1;
      }
    }
  }

  const armResults: Record<string, ArmExposureQuality> = {};
  for (const [arm, counts] of Object.entries(byArm)) {
    const neverRate =
      counts.total > 0 ? Math.round((counts.neverOnScreen / counts.total) * 1000) / 1000 : 0;
    const onScreenRate =
      counts.total > 0 ? Math.round((counts.onScreen / counts.total) * 1000) / 1000 : 0;
    armResults[arm] = {
      totalExposures: counts.total,
      neverOnScreenCount: counts.neverOnScreen,
      neverOnScreenRate: neverRate,
      onScreenCount: counts.onScreen,
      onScreenRate,
    };
  }

  const overallNeverRate =
    totalExposures > 0 ? Math.round((neverOnScreenCount / totalExposures) * 1000) / 1000 : 0;
  const overallOnScreenRate =
    totalExposures > 0 ? Math.round((onScreenCount / totalExposures) * 1000) / 1000 : 0;

  return {
    totalExposures,
    neverOnScreenCount,
    neverOnScreenRate: overallNeverRate,
    onScreenCount,
    onScreenRate: overallOnScreenRate,
    byArm: armResults,
  };
}
