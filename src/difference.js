// The YIN difference function and its cumulative mean normalised form.
//
//   d(tau) = sum_{j=0}^{W-1} (x[j] - x[j+tau])^2
//
// Expanding the square gives d(tau) = e(0) + e(tau) - 2 c(tau), where e(tau) is the
// energy of the window starting at tau and c(tau) is a cross correlation. Energies come
// from a prefix sum and the correlation from one FFT, so the whole curve costs
// O(N log N) instead of O(W * maxTau). differenceDirect() is the literal definition and
// is kept as the oracle the fast path is tested against.

import { crossCorrelate } from './fft.js';

function checkLengths(x, windowSize, maxTau) {
  if (!(windowSize > 0) || !(maxTau > 0)) throw new RangeError('windowSize and maxTau must be positive');
  if (x.length < windowSize + maxTau - 1) {
    throw new RangeError(`need at least windowSize + maxTau - 1 = ${windowSize + maxTau - 1} samples, got ${x.length}`);
  }
}

export function differenceDirect(x, windowSize, maxTau) {
  checkLengths(x, windowSize, maxTau);
  const d = new Float64Array(maxTau);
  for (let tau = 1; tau < maxTau; tau++) {
    let s = 0;
    for (let j = 0; j < windowSize; j++) {
      const v = x[j] - x[j + tau];
      s += v * v;
    }
    d[tau] = s;
  }
  return d;
}

export function differenceFFT(x, windowSize, maxTau) {
  checkLengths(x, windowSize, maxTau);
  const span = windowSize + maxTau - 1;
  const seg = x.length === span ? x : x.subarray ? x.subarray(0, span) : x.slice(0, span);
  const prefix = new Float64Array(span + 1);
  for (let i = 0; i < span; i++) prefix[i + 1] = prefix[i] + seg[i] * seg[i];
  const head = seg.subarray ? seg.subarray(0, windowSize) : seg.slice(0, windowSize);
  const c = crossCorrelate(head, seg, maxTau);
  const e0 = prefix[windowSize];
  const d = new Float64Array(maxTau);
  for (let tau = 1; tau < maxTau; tau++) {
    const et = prefix[tau + windowSize] - prefix[tau];
    // Rounding can push tiny values below zero; the true quantity is a sum of squares.
    d[tau] = Math.max(0, e0 + et - 2 * c[tau]);
  }
  return d;
}

/** d'(0) = 1, d'(tau) = d(tau) * tau / sum_{j=1}^{tau} d(j). */
export function cumulativeMeanNormalized(d) {
  const out = new Float64Array(d.length);
  out[0] = 1;
  let running = 0;
  for (let tau = 1; tau < d.length; tau++) {
    running += d[tau];
    out[tau] = running > 0 ? (d[tau] * tau) / running : 1;
  }
  return out;
}

/**
 * Vertex of the parabola through (i-1, y[i-1]), (i, y[i]), (i+1, y[i+1]).
 * Returns { x, y } with x the refined abscissa. Falls back to the sample at the edges.
 */
export function parabolic(y, i) {
  if (i <= 0 || i >= y.length - 1) return { x: i, y: y[i] };
  const a = y[i - 1], b = y[i], c = y[i + 1];
  const denom = a - 2 * b + c;
  if (denom === 0) return { x: i, y: b };
  const offset = (0.5 * (a - c)) / denom;
  if (Math.abs(offset) > 1) return { x: i, y: b };
  return { x: i + offset, y: b - 0.25 * (a - c) * offset };
}

/** Lag bounds for a frequency range, clamped to what the frame can support. */
export function lagRange(sampleRate, minFreq, maxFreq) {
  if (!(minFreq > 0) || !(maxFreq > minFreq)) throw new RangeError('need 0 < minFreq < maxFreq');
  const minTau = Math.max(2, Math.floor(sampleRate / maxFreq));
  const maxTau = Math.ceil(sampleRate / minFreq) + 2;
  return { minTau, maxTau };
}
