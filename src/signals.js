// Deterministic synthetic test signals with exact ground truth. Every generator is
// driven by a per sample f0 trajectory and integrates phase, so vibrato and glides
// have a well defined instantaneous frequency to score against.

export function rng(seed = 1) {
  let a = seed >>> 0;
  return function mulberry32() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function gaussian(rand) {
  let u = 0;
  while (u === 0) u = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand());
}

/** Harmonic amplitude presets. Index 0 is the fundamental. */
export const TIMBRES = Object.freeze({
  sine: [1],
  saw: Array.from({ length: 30 }, (_, k) => 1 / (k + 1)),
  square: Array.from({ length: 30 }, (_, k) => ((k + 1) % 2 ? 1 / (k + 1) : 0)),
  // Telephone style: fundamental and second harmonic removed, the ear still hears f0.
  missingFundamental: Array.from({ length: 12 }, (_, k) => (k < 2 ? 0 : 1 / (k + 1))),
  // Strong even harmonics: classic bait for octave high errors.
  brightEven: [0.3, 1, 0.4, 0.8, 0.2, 0.5, 0.1, 0.3],
  // Odd harmonics at a quarter of the even ones: the comb at 2 f0 looks cleaner than
  // the true comb at f0, so a plain HPS argmax reports the octave above.
  weakOdd: Array.from({ length: 12 }, (_, k) => (k % 2 ? 1 : 0.25)),
});

/**
 * Additive synthesis from a per sample f0 trajectory (NaN = silence). Harmonics above
 * Nyquist are skipped per sample, so glides stay alias free.
 */
export function synthesize(f0, sampleRate, { harmonics = TIMBRES.saw, amplitude = 0.5, phase = 0 } = {}) {
  const out = new Float64Array(f0.length);
  let norm = 0;
  for (const a of harmonics) norm += Math.abs(a);
  const scale = norm > 0 ? amplitude / norm : 0;
  let ph = phase;
  for (let i = 0; i < f0.length; i++) {
    const f = f0[i];
    if (!Number.isFinite(f) || f <= 0) { out[i] = 0; continue; }
    let s = 0;
    for (let k = 0; k < harmonics.length; k++) {
      if ((k + 1) * f >= sampleRate / 2) break;
      if (harmonics[k] !== 0) s += harmonics[k] * Math.sin((k + 1) * ph);
    }
    out[i] = s * scale;
    ph += (2 * Math.PI * f) / sampleRate;
    if (ph > 2 * Math.PI * 1e6) ph %= 2 * Math.PI;
  }
  return out;
}

export function constantTrack(freq, seconds, sampleRate) {
  return new Float64Array(Math.round(seconds * sampleRate)).fill(freq);
}

export function vibratoTrack(freq, seconds, sampleRate, { rate = 5.5, depthCents = 50 } = {}) {
  const n = Math.round(seconds * sampleRate);
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) out[i] = freq * 2 ** ((depthCents / 1200) * Math.sin((2 * Math.PI * rate * i) / sampleRate));
  return out;
}

export function glideTrack(from, to, seconds, sampleRate) {
  const n = Math.round(seconds * sampleRate);
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) out[i] = from * (to / from) ** (i / Math.max(1, n - 1));
  return out;
}

export const midiToHz = (m) => 440 * 2 ** ((m - 69) / 12);

/** notes: [{ midi } | { freq } | { rest: true }, each with seconds]. Returns a trajectory. */
export function melodyTrack(notes, sampleRate) {
  const parts = notes.map((n) => {
    const len = Math.round(n.seconds * sampleRate);
    const f = n.rest ? NaN : n.freq ?? midiToHz(n.midi);
    return new Float64Array(len).fill(f);
  });
  return concat(parts);
}

export function concat(parts) {
  const out = new Float64Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/** Add white Gaussian noise at a given SNR measured over the non silent samples. */
export function addNoise(signal, snrDb, rand = rng(7)) {
  let p = 0, n = 0;
  for (const v of signal) if (v !== 0) { p += v * v; n++; }
  const power = n ? p / n : 0;
  const sigma = Math.sqrt(power / 10 ** (snrDb / 10));
  return Float64Array.from(signal, (v) => v + sigma * gaussian(rand));
}

/** Ground truth f0 sampled at each frame centre (NaN = unvoiced). */
export function truthAtFrames(f0Track, frameSize, hop) {
  const T = f0Track.length < frameSize ? 0 : Math.floor((f0Track.length - frameSize) / hop) + 1;
  const out = new Float64Array(T);
  for (let t = 0; t < T; t++) out[t] = f0Track[t * hop + (frameSize >> 1)];
  return out;
}

/**
 * Predicate for metrics.evaluate({ ignore }): true for frames whose span contains a
 * change of f0 or voicing. Such frames have no single correct answer.
 */
export function transitionFrames(f0Track, frameSize, hop) {
  const T = f0Track.length < frameSize ? 0 : Math.floor((f0Track.length - frameSize) / hop) + 1;
  const mark = new Uint8Array(T);
  const same = (a, b) => (Number.isNaN(a) && Number.isNaN(b)) || a === b;
  for (let t = 0; t < T; t++) {
    const s = t * hop;
    for (let i = s + 1; i < s + frameSize; i++) if (!same(f0Track[i], f0Track[s])) { mark[t] = 1; break; }
  }
  return (t) => mark[t] === 1;
}
