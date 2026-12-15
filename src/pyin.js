// Probabilistic YIN (Mauch and Dixon, ICASSP 2014).
//
// Plain YIN makes one hard decision per frame with one threshold. pYIN instead runs
// the threshold step under a Beta prior over thresholds, turning each frame into a
// small distribution over period candidates. A hidden Markov model over (pitch bin,
// voiced/unvoiced) states then picks the most plausible path with Viterbi, which
// removes isolated octave jumps and gives a principled voicing decision.

import { yinCurve, firstDipBelow, globalMinimum } from './yin.js';
import { parabolic } from './difference.js';
import { frameCount, frameAt, frameTime } from './frames.js';

export const PYIN_DEFAULTS = Object.freeze({
  minFreq: 50,
  maxFreq: 1000,
  frameSize: 2048,
  hop: 256,
  betaMean: 0.1, // 0.1, 0.15 or 0.2 in the paper
  thresholds: 100,
  absoluteMinProb: 0.01, // "pa": weight given to the global minimum when no dip is below threshold
  binCents: 10,
  maxTransitionRate: 35.92, // octaves per second, as in librosa
  switchProb: 0.01,
});

const BETA_PARAMS = { 0.1: [2, 18], 0.15: [2, 34 / 3], 0.2: [2, 8] };

function lgamma(z) {
  // Lanczos approximation, plenty accurate for Beta normalisation.
  const g = 7;
  const c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313,
    -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - lgamma(1 - z);
  z -= 1;
  let x = c[0];
  for (let i = 1; i < g + 2; i++) x += c[i] / (z + i);
  const t = z + g + 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(x);
}

/** Discretised Beta prior over thresholds 1/n, 2/n, ..., n/n (weights sum to 1). */
export function thresholdPrior(betaMean = 0.1, n = 100) {
  const ab = BETA_PARAMS[betaMean];
  if (!ab) throw new RangeError('betaMean must be 0.1, 0.15 or 0.2');
  const [a, b] = ab;
  const logB = lgamma(a) + lgamma(b) - lgamma(a + b);
  const thresholds = new Float64Array(n);
  const weights = new Float64Array(n);
  let total = 0;
  for (let i = 0; i < n; i++) {
    const s = (i + 1) / n;
    thresholds[i] = s;
    const pdf = s >= 1 ? 0 : Math.exp((a - 1) * Math.log(s) + (b - 1) * Math.log(1 - s) - logB);
    weights[i] = pdf;
    total += pdf;
  }
  for (let i = 0; i < n; i++) weights[i] /= total;
  return { thresholds, weights };
}

/** Period candidates for one frame: [{ frequency, probability }], probabilities sum to <= 1. */
export function pyinCandidates(frame, sampleRate, opts = {}, prior = null) {
  const o = { ...PYIN_DEFAULTS, ...opts };
  const pr = prior ?? thresholdPrior(o.betaMean, o.thresholds);
  const { dn, minTau, maxTau } = yinCurve(frame, sampleRate, o);
  const mass = new Map();
  let fallback = -1;
  for (let i = 0; i < pr.thresholds.length; i++) {
    let tau = firstDipBelow(dn, pr.thresholds[i], minTau, maxTau);
    let w = pr.weights[i];
    if (tau < 0) {
      if (fallback < 0) fallback = globalMinimum(dn, minTau, maxTau);
      tau = fallback;
      w *= o.absoluteMinProb;
    }
    mass.set(tau, (mass.get(tau) ?? 0) + w);
  }
  const out = [];
  for (const [tau, probability] of mass) {
    const p = parabolic(dn, tau);
    out.push({ frequency: sampleRate / p.x, probability });
  }
  out.sort((a, b) => b.probability - a.probability);
  return out;
}

export function pitchBins(minFreq, maxFreq, binCents) {
  const count = Math.floor((1200 * Math.log2(maxFreq / minFreq)) / binCents) + 1;
  const freqs = new Float64Array(count);
  for (let b = 0; b < count; b++) freqs[b] = minFreq * 2 ** ((b * binCents) / 1200);
  return freqs;
}

function binOf(freq, minFreq, binCents, count) {
  const b = Math.round((1200 * Math.log2(freq / minFreq)) / binCents);
  return b < 0 || b >= count ? -1 : b;
}

/**
 * Viterbi decode over 2M states (M voiced bins then M unvoiced bins) with a banded,
 * triangular pitch transition and a symmetric voicing switch probability.
 * `obs` is an array of Float64Array(2M) observation likelihoods per frame.
 */
export function viterbi(obs, M, maxJump, switchProb) {
  const T = obs.length;
  if (T === 0) return new Int32Array(0);
  const S = 2 * M;
  // log transition for a pitch move of size |d| from source bin b, normalised per row.
  const tri = new Float64Array(maxJump + 1);
  for (let d = 0; d <= maxJump; d++) tri[d] = maxJump + 1 - d;
  const logRowNorm = new Float64Array(M);
  for (let b = 0; b < M; b++) {
    let s = 0;
    for (let d = -maxJump; d <= maxJump; d++) if (b + d >= 0 && b + d < M) s += tri[Math.abs(d)];
    logRowNorm[b] = Math.log(s);
  }
  const logTri = Float64Array.from(tri, Math.log);
  const logStay = Math.log(1 - switchProb);
  const logSwitch = Math.log(switchProb);
  const FLOOR = 1e-300;

  let delta = new Float64Array(S);
  for (let s = 0; s < S; s++) delta[s] = Math.log(obs[0][s] + FLOOR) - Math.log(S);
  const back = [];
  let next = new Float64Array(S);
  for (let t = 1; t < T; t++) {
    const bp = new Int32Array(S);
    const o = obs[t];
    for (let j = 0; j < S; j++) {
      const vj = j < M ? 0 : 1;
      const bj = j - vj * M;
      let best = -Infinity, arg = 0;
      const lo = Math.max(0, bj - maxJump), hi = Math.min(M - 1, bj + maxJump);
      for (let bi = lo; bi <= hi; bi++) {
        const pitch = logTri[Math.abs(bi - bj)] - logRowNorm[bi];
        const fromV = delta[bi] + pitch + (vj === 0 ? logStay : logSwitch);
        if (fromV > best) { best = fromV; arg = bi; }
        const fromU = delta[bi + M] + pitch + (vj === 1 ? logStay : logSwitch);
        if (fromU > best) { best = fromU; arg = bi + M; }
      }
      next[j] = best + Math.log(o[j] + FLOOR);
      bp[j] = arg;
    }
    back.push(bp);
    [delta, next] = [next, delta];
  }
  const path = new Int32Array(T);
  let s = 0;
  for (let i = 1; i < S; i++) if (delta[i] > delta[s]) s = i;
  path[T - 1] = s;
  for (let t = T - 1; t > 0; t--) { s = back[t - 1][s]; path[t - 1] = s; }
  return path;
}

export function pyin(signal, sampleRate, opts = {}) {
  const o = { ...PYIN_DEFAULTS, ...opts };
  const prior = thresholdPrior(o.betaMean, o.thresholds);
  const bins = pitchBins(o.minFreq, o.maxFreq, o.binCents);
  const M = bins.length;
  const T = frameCount(signal.length, o.frameSize, o.hop);
  const obs = [];
  const cands = [];
  const voicedProb = new Float64Array(T);
  for (let t = 0; t < T; t++) {
    const frame = frameAt(signal, t, o.frameSize, o.hop);
    const c = pyinCandidates(frame, sampleRate, o, prior);
    cands.push(c);
    const ob = new Float64Array(2 * M);
    let total = 0;
    for (const { frequency, probability } of c) {
      const b = binOf(frequency, o.minFreq, o.binCents, M);
      if (b >= 0) { ob[b] += probability; total += probability; }
    }
    const v = Math.min(1, total);
    voicedProb[t] = v;
    const u = (1 - v) / M;
    for (let b = 0; b < M; b++) ob[M + b] = u;
    obs.push(ob);
  }
  const jumpCents = (1200 * o.maxTransitionRate * o.hop) / sampleRate;
  const maxJump = Math.max(1, Math.round(jumpCents / o.binCents));
  const path = viterbi(obs, M, maxJump, o.switchProb);

  const times = new Float64Array(T);
  const f0 = new Float64Array(T);
  const voiced = new Array(T);
  for (let t = 0; t < T; t++) {
    times[t] = frameTime(t, o.frameSize, o.hop, sampleRate);
    const s = path[t];
    const isVoiced = s < M;
    const b = isVoiced ? s : s - M;
    voiced[t] = isVoiced;
    // The bin centre is only 10 cents precise; snap to the strongest raw candidate that
    // agrees with the decoded bin to recover YIN's sub sample accuracy.
    let freq = bins[b];
    for (const c of cands[t]) {
      const cb = binOf(c.frequency, o.minFreq, o.binCents, M);
      if (cb >= 0 && Math.abs(cb - b) <= 2) { freq = c.frequency; break; }
    }
    f0[t] = isVoiced ? freq : NaN;
  }
  return { times, f0, voiced, voicedProb, confidence: voicedProb };
}
