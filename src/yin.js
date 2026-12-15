// YIN (de Cheveigne and Kawahara, 2002).
//
// Steps follow the paper: difference function, cumulative mean normalisation,
// absolute threshold, parabolic interpolation. Step 6 ("best local estimate") is a
// tracking heuristic and lives in tracker.js / pyin.js instead of here.

import { differenceDirect, differenceFFT, cumulativeMeanNormalized, parabolic, lagRange } from './difference.js';

export const YIN_DEFAULTS = Object.freeze({ threshold: 0.1, minFreq: 50, maxFreq: 1000, useFFT: true });

/** Lag analysis shared by YIN and pYIN: returns the normalised curve and search bounds. */
export function yinCurve(frame, sampleRate, opts = {}) {
  const o = { ...YIN_DEFAULTS, ...opts };
  const { minTau, maxTau } = lagRange(sampleRate, o.minFreq, o.maxFreq);
  const windowSize = frame.length - maxTau + 1;
  if (windowSize < 1) {
    throw new RangeError(`frame of ${frame.length} samples is too short for minFreq ${o.minFreq} Hz at ${sampleRate} Hz`);
  }
  const d = o.useFFT ? differenceFFT(frame, windowSize, maxTau) : differenceDirect(frame, windowSize, maxTau);
  const dn = cumulativeMeanNormalized(d);
  return { d, dn, minTau, maxTau, windowSize };
}

/**
 * First lag at or after `from` whose normalised difference dips below `threshold`,
 * then followed downhill to the bottom of that dip. Returns -1 if none.
 */
export function firstDipBelow(dn, threshold, minTau, maxTau) {
  for (let tau = minTau; tau < maxTau - 1; tau++) {
    if (dn[tau] < threshold) {
      while (tau + 1 < maxTau - 1 && dn[tau + 1] < dn[tau]) tau++;
      return tau;
    }
  }
  return -1;
}

export function globalMinimum(dn, minTau, maxTau) {
  let best = minTau;
  for (let tau = minTau + 1; tau < maxTau - 1; tau++) if (dn[tau] < dn[best]) best = tau;
  return best;
}

export function yin(frame, sampleRate, opts = {}) {
  const o = { ...YIN_DEFAULTS, ...opts };
  const { dn, minTau, maxTau } = yinCurve(frame, sampleRate, o);
  let tau = firstDipBelow(dn, o.threshold, minTau, maxTau);
  const voiced = tau >= 0;
  if (!voiced) tau = globalMinimum(dn, minTau, maxTau);
  const p = parabolic(dn, tau);
  const aperiodicity = Math.min(1, Math.max(0, p.y));
  return {
    frequency: sampleRate / p.x,
    period: p.x,
    voiced,
    aperiodicity,
    confidence: 1 - aperiodicity,
  };
}
