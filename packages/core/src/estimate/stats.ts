/**
 * @module @exposcope/core/estimate/stats
 * What: Statistical primitives ported directly from Flagsmith's experimentation engine (`stats.py`):
 *       chi-squared survival function for SRM p-values, delta-method lift/CI, and sample-size readout planner.
 * Why: Keeps SRM preview (F-26) and v2 readout date estimation (U8) consistent with Flagsmith's math.
 * Flagsmith source: `api/experimentation/stats.py` (`srm_p_value`, `_chi_squared_survival`, `compare_to_control`).
 */

export function erf(x: number): number {
  const sign = x >= 0 ? 1 : -1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y =
    1 -
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t) *
      Math.exp(-ax * ax);
  return sign * y;
}

export function erfc(x: number): number {
  return 1 - erf(x);
}

function logGamma(z: number): number {
  const coeffs = [
    76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155,
    0.1208650973866179e-2, -0.5395239384953e-5,
  ];
  let x = z;
  let y = z;
  let tmp = x + 5.5;
  tmp -= (x + 0.5) * Math.log(tmp);
  let ser = 1.000000000190015;
  for (let j = 0; j < coeffs.length; j++) {
    y += 1;
    ser += (coeffs[j] ?? 0) / y;
  }
  return -tmp + Math.log((2.5066282746310005 * ser) / x);
}

/**
 * Chi-squared survival function P(X >= statistic) matching Flagsmith `stats.py::_chi_squared_survival`.
 */
export function chiSquaredSurvival(statistic: number, degreesOfFreedom: number): number {
  if (statistic <= 0) return 1.0;
  if (degreesOfFreedom <= 0) return 1.0;
  const y = statistic / 2.0;
  let a: number;
  let survival: number;
  if (degreesOfFreedom % 2 === 1) {
    a = 0.5;
    survival = erfc(Math.sqrt(y));
  } else {
    a = 1.0;
    survival = Math.exp(-y);
  }
  while (a + 1.0 <= degreesOfFreedom / 2.0) {
    survival += Math.exp(a * Math.log(y) - y - logGamma(a + 1.0));
    a += 1.0;
  }
  return Math.max(0, Math.min(1, survival));
}

/**
 * Sample Ratio Mismatch p-value (`stats.py::srm_p_value`).
 */
export function srmPValue(observed: number[], expectedShares: number[]): number | null {
  const total = observed.reduce((acc, n) => acc + n, 0);
  if (observed.length < 2 || observed.length !== expectedShares.length || total === 0) {
    return null;
  }
  if (expectedShares.some((s) => s <= 0)) {
    return null;
  }
  const statistic = observed.reduce((sum, count, idx) => {
    const share = expectedShares[idx] ?? 0;
    const expected = total * share;
    return sum + (count - expected) ** 2 / expected;
  }, 0);
  return chiSquaredSurvival(statistic, observed.length - 1);
}

/**
 * Standard two-proportion sample size per arm (two-sided alpha=0.05, power=0.80) for v2 readout pre-registration (U8).
 */
export function estimateRequiredSamplePerArm(
  baselineRate: number,
  relativeMde = 0.1,
  alpha = 0.05,
  power = 0.8,
): number {
  const p1 = Math.max(0.01, Math.min(0.95, baselineRate));
  const p2 = Math.max(0.01, Math.min(0.99, p1 * (1 + relativeMde)));
  if (Math.abs(p2 - p1) < 1e-6) return 1000;
  const zAlpha = alpha <= 0.01 ? 2.5758 : 1.95996;
  const zBeta = power >= 0.9 ? 1.2816 : 0.8416;
  const pBar = (p1 + p2) / 2;
  const num =
    (zAlpha * Math.sqrt(2 * pBar * (1 - pBar)) +
      zBeta * Math.sqrt(p1 * (1 - p1) + p2 * (1 - p2))) **
    2;
  const den = (p2 - p1) ** 2;
  return Math.max(50, Math.ceil(num / den));
}

export function computeReadoutDate(params: {
  baselineRate: number;
  dailyExposuresTotal: number;
  relativeMde?: number;
  arms?: number;
  fromDate?: Date;
}): { requiredPerArm: number; daysNeeded: number; readoutDateIso: string } {
  const arms = Math.max(2, params.arms ?? 2);
  const requiredPerArm = estimateRequiredSamplePerArm(
    params.baselineRate,
    params.relativeMde ?? 0.1,
  );
  const dailyPerArm = Math.max(10, params.dailyExposuresTotal / arms);
  const daysNeeded = Math.max(7, Math.min(90, Math.ceil(requiredPerArm / dailyPerArm)));
  const start = params.fromDate ?? new Date();
  const target = new Date(start.getTime() + daysNeeded * 24 * 60 * 60 * 1000);
  return {
    requiredPerArm,
    daysNeeded,
    readoutDateIso: target.toISOString().slice(0, 10),
  };
}
