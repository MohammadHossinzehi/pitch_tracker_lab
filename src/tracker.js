// One entry point for every estimator: slice a signal into frames, run a single frame
// method (or pYIN, which needs the whole sequence), and return aligned arrays.

import { yin } from './yin.js';
import { mpm } from './mpm.js';
import { cepstrum, hps } from './spectral.js';
import { pyin } from './pyin.js';
import { frameCount, frameAt, frameTime, rms } from './frames.js';

export const FRAME_METHODS = Object.freeze({ yin, mpm, cepstrum, hps });
export const METHODS = Object.freeze(['yin', 'mpm', 'cepstrum', 'hps', 'pyin']);

export const TRACK_DEFAULTS = Object.freeze({
  method: 'pyin', frameSize: 2048, hop: 256, minFreq: 50, maxFreq: 1000, rmsGate: 1e-4,
});

/**
 * @returns {{ times: Float64Array, f0: Float64Array, voiced: boolean[], confidence: Float64Array }}
 * f0 is NaN on unvoiced frames.
 */
export function track(signal, sampleRate, opts = {}) {
  const o = { ...TRACK_DEFAULTS, ...opts };
  if (!METHODS.includes(o.method)) throw new RangeError(`unknown method "${o.method}", expected one of ${METHODS.join(', ')}`);
  if (o.method === 'pyin') {
    const r = pyin(signal, sampleRate, o);
    if (o.rmsGate > 0) {
      for (let t = 0; t < r.times.length; t++) {
        if (rms(frameAt(signal, t, o.frameSize, o.hop)) < o.rmsGate) { r.voiced[t] = false; r.f0[t] = NaN; }
      }
    }
    return r;
  }
  const estimate = FRAME_METHODS[o.method];
  const T = frameCount(signal.length, o.frameSize, o.hop);
  const times = new Float64Array(T);
  const f0 = new Float64Array(T);
  const confidence = new Float64Array(T);
  const voiced = new Array(T);
  for (let t = 0; t < T; t++) {
    times[t] = frameTime(t, o.frameSize, o.hop, sampleRate);
    const frame = frameAt(signal, t, o.frameSize, o.hop);
    if (rms(frame) < o.rmsGate) { voiced[t] = false; f0[t] = NaN; continue; }
    const r = estimate(frame, sampleRate, o);
    voiced[t] = r.voiced && Number.isFinite(r.frequency);
    f0[t] = voiced[t] ? r.frequency : NaN;
    confidence[t] = r.confidence;
  }
  return { times, f0, voiced, confidence };
}
