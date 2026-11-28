/**
 * @module @exposcope/core/estimate/parity
 * What: Post-fix exposure parity check. For one feature, compares each arm's exposure rate
 *       (sessions that emitted `$flag_exposure` / planned sessions of that arm), restricted to the crawl
 *       profiles that ran in every arm, and fails when the max−min gap exceeds a threshold (default 0.10).
 * Why: A visibility-gated exposure fix is only safe if "seen" means the same thing in every arm. If the anchor
 *      only renders for treatment, control can never be exposed: that differential exposure causes SRM and biases
 *      the readout. The fix agent runs this on the re-crawl of the patched app and refuses to open a PR on failure.
 *      The gap is the same max−min definition as `SeenMetricComparison.differentialDilutionGap`.
 * Flagsmith source: `results_query.py` (`exposures_cte`): only exposed identities enter the per-variation results,
 *                   so unequal exposure rates between arms change who is compared.
 */

import type { Session } from '../model.js';

export const DEFAULT_MAX_EXPOSURE_GAP = 0.1;

export interface ExposureParityArm {
  arm: string;
  planned: number;
  exposed: number;
  rate: number;
}

export interface ExposureParityResult {
  feature: string;
  /** pass: within threshold; fail: differential exposure; inconclusive: not enough evidence to call it safe */
  status: 'pass' | 'fail' | 'inconclusive';
  /** absolute max−min exposure-rate gap across arms (0..1) */
  gap: number;
  maxGap: number;
  arms: ExposureParityArm[];
  /** profiles that ran in every arm (only these are compared) */
  profiles: string[];
  /** per-profile exposure rate by arm, for the report */
  byProfile: Record<string, Record<string, number>>;
  message: string;
}

/** max − min, rounded to 3 decimals (shared with the Seen differential-dilution gap). */
export function rateGap(rates: number[]): number {
  if (rates.length < 2) return 0;
  return Math.round((Math.max(...rates) - Math.min(...rates)) * 1000) / 1000;
}

const pct = (r: number) => `${Math.round(r * 1000) / 10}%`;
const pts = (r: number) => `${Math.round(r * 1000) / 10} pts`;
const armLabel = (arm: string) => (arm === 'control' ? 'control' : `treatment (${arm})`);

function exposedFor(s: Session, feature: string): boolean {
  return s.events.some((e) => e.event === '$flag_exposure' && e.feature_name === feature);
}

function anchorBoxFor(s: Session, feature: string): { width: number; height: number } | undefined {
  const v = s.visibility.find((x) => x.feature === feature && x.existsInDom && x.boundingBox);
  return v?.boundingBox ? { width: v.boundingBox.width, height: v.boundingBox.height } : undefined;
}

export function computeExposureParity(params: {
  sessions: Session[];
  feature: string;
  /** arms to compare; defaults to the planned variants seen in `sessions` */
  arms?: string[];
  maxGap?: number;
}): ExposureParityResult {
  const { feature } = params;
  const maxGap = params.maxGap ?? DEFAULT_MAX_EXPOSURE_GAP;
  const sessions = params.sessions.filter(
    (s) => s.identity.feature === feature && s.identity.enrolled !== false,
  );
  const arms = (
    params.arms?.length ? params.arms : [...new Set(sessions.map((s) => s.identity.expected))]
  ).sort((a, b) => (a === 'control' ? -1 : b === 'control' ? 1 : a.localeCompare(b)));

  const profilesByArm = arms.map(
    (arm) => new Set(sessions.filter((s) => s.identity.expected === arm).map((s) => s.profile)),
  );
  const profiles = [...(profilesByArm[0] ?? [])]
    .filter((p) => profilesByArm.every((set) => set.has(p)))
    .sort();
  const compared = sessions.filter((s) => profiles.includes(s.profile));

  const armStats: ExposureParityArm[] = arms.map((arm) => {
    const inArm = compared.filter((s) => s.identity.expected === arm);
    const exposed = inArm.filter((s) => exposedFor(s, feature)).length;
    return { arm, planned: inArm.length, exposed, rate: inArm.length ? exposed / inArm.length : 0 };
  });

  const byProfile: Record<string, Record<string, number>> = {};
  for (const p of profiles) {
    byProfile[p] = {};
    for (const arm of arms) {
      const inCell = compared.filter((s) => s.profile === p && s.identity.expected === arm);
      byProfile[p]![arm] = inCell.length
        ? Math.round((inCell.filter((s) => exposedFor(s, feature)).length / inCell.length) * 1000) /
          1000
        : 0;
    }
  }

  const base = { feature, maxGap, arms: armStats, profiles, byProfile };
  if (armStats.length < 2 || armStats.some((a) => a.planned === 0)) {
    return {
      ...base,
      status: 'inconclusive',
      gap: 0,
      message: `Exposure parity inconclusive for ${feature}: need re-crawl sessions for at least two arms on the same profiles`,
    };
  }

  const gap = rateGap(armStats.map((a) => a.rate));
  const lo = armStats.reduce((m, a) => (a.rate < m.rate ? a : m));
  const hi = armStats.reduce((m, a) => (a.rate > m.rate ? a : m));
  // Report the extreme pair as "control X% vs treatment Y%": control first when it is an extreme (or all rates tie).
  const control = armStats.find((a) => a.arm === 'control');
  let first = lo;
  let second = hi;
  if (control && (control.rate === lo.rate || control.rate === hi.rate)) {
    first = control;
    const target = control.rate === lo.rate ? hi.rate : lo.rate;
    second =
      armStats.find((a) => a !== control && a.rate === target) ??
      armStats.find((a) => a !== control)!;
  } else if (lo === hi) {
    second = armStats.find((a) => a !== lo)!;
  }
  const pair = `${armLabel(first.arm)} ${pct(first.rate)} vs ${armLabel(second.arm)} ${pct(second.rate)}`;

  if (armStats.every((a) => a.exposed === 0)) {
    return {
      ...base,
      status: 'inconclusive',
      gap,
      message: `Exposure parity inconclusive for ${feature}: no exposures recorded in any arm after the fix (${pair})`,
    };
  }
  if (gap > maxGap + 1e-9) {
    return {
      ...base,
      status: 'fail',
      gap,
      message: `Fix would create differential exposure between arms (SRM risk): ${pair} (gap ${pts(gap)} > ${pts(maxGap)})`,
    };
  }

  // Empty control slot check: if re-crawl measured bounding boxes and one arm's anchor collapsed
  // to 0px width or height while another arm rendered non-zero dimensions, fail parity.
  const armBoxes = arms.map((arm) => {
    const inArm = compared.filter((s) => s.identity.expected === arm);
    const boxes = inArm
      .map((s) => anchorBoxFor(s, feature))
      .filter((b): b is { width: number; height: number } => Boolean(b));
    const nonZero = boxes.filter((b) => b.width > 0 && b.height > 0).length;
    return { arm, measured: boxes.length, nonZero };
  });
  const hasNonZeroArm = armBoxes.some((b) => b.nonZero > 0);
  const collapsedArms = armBoxes.filter((b) => b.measured > 0 && b.nonZero === 0);
  if (hasNonZeroArm && collapsedArms.length > 0) {
    const collapsedNames = collapsedArms.map((b) => armLabel(b.arm)).join(', ');
    const renderedNames = armBoxes
      .filter((b) => b.nonZero > 0)
      .map((b) => armLabel(b.arm))
      .join(', ');
    return {
      ...base,
      status: 'fail',
      gap,
      message: `Fix collapsed the exposure anchor in ${collapsedNames} (0px width/height) while ${renderedNames} rendered non-zero dimensions (SRM risk: set minHeight on the placeholder)`,
    };
  }

  return {
    ...base,
    status: 'pass',
    gap,
    message: `SRM-safe: per-arm exposure rates within ${pts(maxGap)} (${pair}, gap ${pts(gap)})`,
  };
}
