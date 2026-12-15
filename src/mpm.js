// McLeod Pitch Method (McLeod and Wyvill, "A smarter way to find pitch", 2005).
//
// The normalised square difference function
//
//   n(tau) = 2 r(tau) / m(tau),   r(tau) = sum x[j] x[j+tau],   m(tau) = sum x[j]^2 + x[j+tau]^2
//
// lives in [-1, 1] regardless of signal level, which makes the peak height a
// usable "clarity" score. Peak picking uses key maxima: the highest point of each
// positive lobe after the first negative going zero crossing. The first key maximum
// within k of the tallest is taken, which is what keeps MPM off the octave below.

import { crossCorrelate } from './fft.js';
import { parabolic, lagRange } from './difference.js';

export const MPM_DEFAULTS = Object.freeze({ k: 0.9, minFreq: 50, maxFreq: 1000, minClarity: 0.6 });

export function nsdf(frame, maxTau) {
  const L = frame.length;
  const lags = Math.min(maxTau, L);
  const r = crossCorrelate(frame, frame, lags);
  const n = new Float64Array(lags);
  let m = 0;
  for (let j = 0; j < L; j++) m += 2 * frame[j] * frame[j];
  for (let tau = 0; tau < lags; tau++) {
    if (tau > 0) m -= frame[tau - 1] * frame[tau - 1] + frame[L - tau] * frame[L - tau];
    n[tau] = m > 1e-12 ? (2 * r[tau]) / m : 0;
  }
  return n;
}

/** Indices of key maxima of an NSDF curve. */
export function keyMaxima(n) {
  const peaks = [];
  let tau = 0;
  while (tau < n.length && n[tau] > 0) tau++; // skip the zero lag lobe
  let best = -1;
  for (; tau < n.length; tau++) {
    if (n[tau] > 0) {
      if (best < 0 || n[tau] > n[best]) best = tau;
    } else if (best >= 0) {
      peaks.push(best);
      best = -1;
    }
  }
  // A final lobe cut off by the end of the analysed range is only kept when it has
  // actually peaked; otherwise its "maximum" is just the last sample.
  if (best >= 0 && best < n.length - 1) peaks.push(best);
  return peaks;
}

export function mpm(frame, sampleRate, opts = {}) {
  const o = { ...MPM_DEFAULTS, ...opts };
  const { minTau, maxTau } = lagRange(sampleRate, o.minFreq, o.maxFreq);
  const n = nsdf(frame, maxTau);
  const peaks = keyMaxima(n).filter((t) => t >= minTau && t < n.length - 1);
  if (peaks.length === 0) return { frequency: NaN, period: NaN, voiced: false, clarity: 0, confidence: 0 };
  const refined = peaks.map((t) => parabolic(n, t));
  let top = 0;
  for (const p of refined) top = Math.max(top, p.y);
  const chosen = refined.find((p) => p.y >= o.k * top);
  const clarity = Math.max(0, Math.min(1, chosen.y));
  return {
    frequency: sampleRate / chosen.x,
    period: chosen.x,
    voiced: clarity >= o.minClarity,
    clarity,
    confidence: clarity,
  };
}
