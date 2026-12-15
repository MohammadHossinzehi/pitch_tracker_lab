// Two frequency domain estimators: the real cepstrum and the harmonic product spectrum.
// Both are classic, both fail in instructive ways (cepstrum needs several harmonics,
// HPS loves octave errors), which is exactly why the benchmark includes them.

import { fft, ifft, nextPow2, hann, magnitudeSpectrum } from './fft.js';
import { parabolic, lagRange } from './difference.js';

const EPS = 1e-12;

function windowed(frame) {
  const w = hann(frame.length);
  const x = new Float64Array(frame.length);
  for (let i = 0; i < frame.length; i++) x[i] = frame[i] * w[i];
  return x;
}

export const CEPSTRUM_DEFAULTS = Object.freeze({ minFreq: 50, maxFreq: 1000, minProminence: 5 });

/** Real cepstrum: inverse FFT of the log magnitude spectrum. */
export function realCepstrum(frame, n = nextPow2(frame.length)) {
  const re = new Float64Array(n), im = new Float64Array(n);
  re.set(windowed(frame));
  fft(re, im);
  for (let k = 0; k < n; k++) {
    re[k] = Math.log(Math.hypot(re[k], im[k]) + EPS);
    im[k] = 0;
  }
  ifft(re, im);
  return re;
}

export function cepstrum(frame, sampleRate, opts = {}) {
  const o = { ...CEPSTRUM_DEFAULTS, ...opts };
  const n = nextPow2(frame.length);
  const c = realCepstrum(frame, n);
  const { minTau } = lagRange(sampleRate, o.minFreq, o.maxFreq);
  const maxTau = Math.min(Math.ceil(sampleRate / o.minFreq), (n >> 1) - 1);
  let best = minTau;
  let sum = 0, sumSq = 0, count = 0;
  for (let q = minTau; q <= maxTau; q++) {
    if (c[q] > c[best]) best = q;
    sum += c[q]; sumSq += c[q] * c[q]; count++;
  }
  const mean = sum / count;
  const sd = Math.sqrt(Math.max(EPS, sumSq / count - mean * mean));
  const prominence = (c[best] - mean) / sd;
  const p = parabolic(c, best);
  return {
    frequency: sampleRate / p.x,
    period: p.x,
    voiced: prominence >= o.minProminence,
    prominence,
    confidence: Math.max(0, Math.min(1, (prominence - 2) / 8)),
  };
}

export const HPS_DEFAULTS = Object.freeze({
  minFreq: 50, maxFreq: 1000, harmonics: 5, zeroPad: 4, octaveRatio: 0.2, minHarmonicity: 0.5, voicingHarmonics: 20,
});

/** Log harmonic product spectrum: H[k] = mean_r log|X[r k]|, i.e. the log of the geometric mean. */
export function harmonicProductSpectrum(mag, harmonics) {
  const len = Math.floor((mag.length - 1) / harmonics) + 1;
  const h = new Float64Array(len);
  for (let k = 0; k < len; k++) {
    let s = 0;
    for (let r = 1; r <= harmonics; r++) s += Math.log(mag[k * r] + EPS);
    h[k] = s / harmonics;
  }
  return h;
}

function peakNear(logMag, centre, radius) {
  let best = Math.max(1, Math.round(centre - radius));
  const end = Math.min(logMag.length - 2, Math.round(centre + radius));
  for (let k = best + 1; k <= end; k++) if (logMag[k] > logMag[best]) best = k;
  return parabolic(logMag, best);
}

export function hps(frame, sampleRate, opts = {}) {
  const o = { ...HPS_DEFAULTS, ...opts };
  const n = nextPow2(frame.length) * o.zeroPad;
  const mag = magnitudeSpectrum(windowed(frame), n);
  const h = harmonicProductSpectrum(mag, o.harmonics);
  const binHz = sampleRate / n;
  const lo = Math.max(1, Math.ceil(o.minFreq / binHz));
  const hi = Math.min(h.length - 2, Math.floor(o.maxFreq / binHz));
  let k = lo;
  for (let i = lo + 1; i <= hi; i++) if (h[i] > h[k]) k = i;

  // Octave correction: HPS tends to land an octave high when the true fundamental's
  // product is only slightly weaker. If the half frequency bin is within octaveRatio
  // (in geometric mean amplitude) of the winner, prefer it.
  if (o.octaveRatio > 0) {
    const half = Math.round(k / 2);
    if (half >= lo) {
      let hb = half;
      for (let i = Math.max(lo, half - 1); i <= half + 1; i++) if (h[i] > h[hb]) hb = i;
      if (h[hb] >= h[k] + Math.log(o.octaveRatio)) k = hb;
    }
  }

  // Refine: locate each harmonic's interpolated peak and take an amplitude weighted
  // average of peak_r / r. Far more precise than interpolating H itself, and it still
  // works when the fundamental is missing.
  const logMag = Float64Array.from(mag, (v) => Math.log(v + EPS));
  let num = 0, den = 0;
  for (let r = 1; r <= o.harmonics; r++) {
    if (k * r >= logMag.length - 2) break;
    const p = peakNear(logMag, k * r, o.zeroPad);
    const w = Math.exp(p.y);
    num += w * (p.x / r);
    den += w;
  }
  const refinedBin = den > 0 ? num / den : k;

  // Voicing: what fraction of the spectrum's power sits within a main lobe of the
  // estimated harmonic comb? Near 1 for a clean harmonic tone, near 0 for noise.
  const harm = harmonicity(mag, refinedBin, 2 * o.zeroPad, o.voicingHarmonics);
  return {
    frequency: refinedBin * binHz,
    voiced: harm >= o.minHarmonicity,
    harmonicity: harm,
    confidence: harm,
  };
}

/** Share of spectral power within `radius` bins of the first `count` multiples of f0Bin. */
export function harmonicity(mag, f0Bin, radius, count) {
  let total = 0;
  for (let k = 1; k < mag.length; k++) total += mag[k] * mag[k];
  if (total <= 0 || !(f0Bin > 0)) return 0;
  const inComb = new Uint8Array(mag.length);
  for (let r = 1; r <= count; r++) {
    const c = r * f0Bin;
    if (c >= mag.length) break;
    const lo = Math.max(1, Math.floor(c - radius)), hi = Math.min(mag.length - 1, Math.ceil(c + radius));
    for (let k = lo; k <= hi; k++) inComb[k] = 1;
  }
  let comb = 0;
  for (let k = 1; k < mag.length; k++) if (inComb[k]) comb += mag[k] * mag[k];
  return comb / total;
}
