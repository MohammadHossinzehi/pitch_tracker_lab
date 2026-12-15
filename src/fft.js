// Iterative radix 2 Cooley Tukey FFT on split real/imaginary arrays.
// Twiddle factors and bit reversal tables are cached per size, because pitch
// trackers call the transform thousands of times at the same length.

const plans = new Map();

export function nextPow2(n) {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}

function plan(n) {
  let p = plans.get(n);
  if (p) return p;
  if (n < 1 || (n & (n - 1)) !== 0) throw new RangeError(`FFT size must be a power of two, got ${n}`);
  const rev = new Uint32Array(n);
  let bits = 0;
  while ((1 << bits) < n) bits++;
  for (let i = 0; i < n; i++) {
    let r = 0;
    for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
    rev[i] = r;
  }
  const cos = new Float64Array(n >> 1);
  const sin = new Float64Array(n >> 1);
  for (let k = 0; k < n >> 1; k++) {
    cos[k] = Math.cos((2 * Math.PI * k) / n);
    sin[k] = Math.sin((2 * Math.PI * k) / n);
  }
  p = { rev, cos, sin };
  plans.set(n, p);
  return p;
}

/**
 * In place complex FFT. `inverse` computes the unnormalised inverse; divide by n yourself
 * or use ifft() which does it for you.
 */
export function fft(re, im, inverse = false) {
  const n = re.length;
  if (im.length !== n) throw new RangeError('re and im must have equal length');
  if (n === 1) return;
  const { rev, cos, sin } = plan(n);
  for (let i = 0; i < n; i++) {
    const j = rev[i];
    if (j > i) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  const sign = inverse ? 1 : -1;
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    const step = n / size;
    for (let start = 0; start < n; start += size) {
      for (let k = 0; k < half; k++) {
        const wr = cos[k * step];
        const wi = sign * sin[k * step];
        const a = start + k;
        const b = a + half;
        const xr = re[b] * wr - im[b] * wi;
        const xi = re[b] * wi + im[b] * wr;
        re[b] = re[a] - xr; im[b] = im[a] - xi;
        re[a] += xr; im[a] += xi;
      }
    }
  }
}

export function ifft(re, im) {
  fft(re, im, true);
  const n = re.length;
  for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}

/**
 * Linear cross correlation c[tau] = sum_j a[j] * b[j + tau] for tau = 0..maxLag-1,
 * computed in O(N log N) with zero padding large enough to avoid circular wrap.
 */
export function crossCorrelate(a, b, maxLag) {
  const n = nextPow2(a.length + b.length);
  const ar = new Float64Array(n), ai = new Float64Array(n);
  const br = new Float64Array(n), bi = new Float64Array(n);
  ar.set(a); br.set(b);
  fft(ar, ai); fft(br, bi);
  // conj(A) * B
  for (let k = 0; k < n; k++) {
    const r = ar[k] * br[k] + ai[k] * bi[k];
    const i = ar[k] * bi[k] - ai[k] * br[k];
    ar[k] = r; ai[k] = i;
  }
  ifft(ar, ai);
  return ar.slice(0, maxLag);
}

/** Magnitude spectrum of a real signal zero padded to n (power of two). Returns n/2+1 bins. */
export function magnitudeSpectrum(x, n) {
  const re = new Float64Array(n), im = new Float64Array(n);
  re.set(x.length > n ? x.subarray(0, n) : x);
  fft(re, im);
  const out = new Float64Array((n >> 1) + 1);
  for (let k = 0; k < out.length; k++) out[k] = Math.hypot(re[k], im[k]);
  return out;
}

export function hann(n) {
  const w = new Float64Array(n);
  if (n === 1) { w[0] = 1; return w; }
  for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
  return w;
}
