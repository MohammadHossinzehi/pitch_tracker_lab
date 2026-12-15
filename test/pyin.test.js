import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pyin, pyinCandidates, thresholdPrior, viterbi, pitchBins } from '../src/pyin.js';
import { track } from '../src/tracker.js';
import { evaluate, centsBetween } from '../src/metrics.js';
import * as S from '../src/signals.js';

const SR = 22050, FS = 1024, HOP = 128;
const OPTS = { frameSize: FS, hop: HOP, minFreq: 60, maxFreq: 900 };

const MELODY = [
  { rest: true, seconds: 0.25 }, { midi: 57, seconds: 0.35 }, { midi: 60, seconds: 0.3 }, { rest: true, seconds: 0.2 },
  { midi: 64, seconds: 0.35 }, { midi: 69, seconds: 0.4 }, { midi: 45, seconds: 0.4 }, { midi: 52, seconds: 0.3 }, { rest: true, seconds: 0.25 },
];

test('Beta threshold prior is a normalised distribution with the requested mean', () => {
  for (const mean of [0.1, 0.15, 0.2]) {
    const { thresholds, weights } = thresholdPrior(mean, 100);
    const total = weights.reduce((a, b) => a + b, 0);
    const m = weights.reduce((a, w, i) => a + w * thresholds[i], 0);
    assert.ok(Math.abs(total - 1) < 1e-12);
    assert.ok(Math.abs(m - mean) < 0.006, `mean ${mean} -> ${m}`);
  }
  assert.throws(() => thresholdPrior(0.3), RangeError);
});

test('candidates on a clean tone put nearly all mass on the true period', () => {
  const x = S.synthesize(S.constantTrack(196, 0.2, SR), SR).subarray(500, 500 + FS);
  const c = pyinCandidates(x, SR, OPTS);
  assert.ok(Math.abs(centsBetween(c[0].frequency, 196)) < 2);
  assert.ok(c[0].probability > 0.95, `top probability ${c[0].probability}`);
});

test('candidates on noise carry little total mass (low voicing probability)', () => {
  const r = S.rng(8);
  const x = Float64Array.from({ length: FS }, () => S.gaussian(r));
  const total = pyinCandidates(x, SR, OPTS).reduce((a, c) => a + c.probability, 0);
  assert.ok(total < 0.1, `total ${total}`);
});

// Brute force oracle for the Viterbi decoder: enumerate every state path.
function pathScore(path, obs, M, maxJump, sw) {
  const tri = (d) => (Math.abs(d) <= maxJump ? maxJump + 1 - Math.abs(d) : 0);
  const rowNorm = (b) => { let s = 0; for (let c = 0; c < M; c++) s += tri(c - b); return s; };
  let score = Math.log(obs[0][path[0]] + 1e-300) - Math.log(2 * M);
  for (let t = 1; t < path.length; t++) {
    const [i, j] = [path[t - 1], path[t]];
    const bi = i % M, bj = j % M, vi = i < M, vj = j < M;
    const p = tri(bj - bi) / rowNorm(bi) * (vi === vj ? 1 - sw : sw);
    score += Math.log(p) + Math.log(obs[t][j] + 1e-300);
  }
  return score;
}

test('viterbi equals exhaustive search on random small models', () => {
  const r = S.rng(42);
  for (let trial = 0; trial < 30; trial++) {
    const M = 2 + Math.floor(r() * 2), T = 2 + Math.floor(r() * 3), maxJump = 1 + Math.floor(r() * 2), sw = 0.05 + 0.4 * r();
    const S2 = 2 * M;
    const obs = Array.from({ length: T }, () => Float64Array.from({ length: S2 }, () => r()));
    let best = -Infinity;
    const walk = (prefix) => {
      if (prefix.length === T) { best = Math.max(best, pathScore(prefix, obs, M, maxJump, sw)); return; }
      for (let s = 0; s < S2; s++) walk([...prefix, s]);
    };
    walk([]);
    const got = pathScore(Array.from(viterbi(obs, M, maxJump, sw)), obs, M, maxJump, sw);
    assert.ok(Math.abs(got - best) < 1e-9, `trial ${trial}: ${got} vs ${best}`);
  }
});

test('viterbi refuses a one frame octave jump the transition band forbids', () => {
  const M = 30, T = 9;
  const obs = Array.from({ length: T }, (_, t) => {
    const o = new Float64Array(2 * M).fill(1e-3);
    o[t === 4 ? 25 : 5] = 0.9;
    o[t === 4 ? 5 : 25] = 0.1;
    return o;
  });
  const path = viterbi(obs, M, 3, 0.01);
  assert.deepEqual(Array.from(path), new Array(T).fill(5));
});

test('pitchBins spans the range at the requested resolution', () => {
  const b = pitchBins(55, 880, 10);
  assert.equal(b.length, 481);
  assert.ok(Math.abs(b[480] - 880) < 1e-9);
});

function melodyScore(method, snr, timbre = 'saw') {
  const tr = S.melodyTrack(MELODY, SR);
  let x = S.synthesize(tr, SR, { harmonics: S.TIMBRES[timbre] });
  if (snr !== undefined) x = S.addNoise(x, snr, S.rng(3));
  const r = track(x, SR, { method, ...OPTS });
  const ref = S.truthAtFrames(tr, FS, HOP);
  return evaluate(ref, r.f0, { ignore: S.transitionFrames(tr, FS, HOP) });
}

test('pYIN tracks a melody with rests: clean and at 10 dB and 5 dB SNR', () => {
  // The melody leaps two octaves (A4 to A2). pYIN's transition model caps pitch speed
  // at ~36 octaves/s for voiced and unvoiced states alike, so a few frames after that
  // leap are spent "travelling"; that is the model working as designed, hence 0.98.
  for (const snr of [undefined, 10, 5]) {
    const e = melodyScore('pyin', snr);
    assert.ok(e.rawPitchAccuracy > 0.98, `snr ${snr} RPA ${e.rawPitchAccuracy}`);
    assert.ok(e.voicingFalseAlarm < 0.02, `snr ${snr} VFA ${e.voicingFalseAlarm}`);
    assert.ok(e.octaveErrorRate === 0, `snr ${snr} octave errors ${e.octaveErrorRate}`);
  }
});

test('at 5 dB pYIN keeps voicing where fixed threshold YIN gives up', () => {
  const p = melodyScore('pyin', 5), y = melodyScore('yin', 5);
  assert.ok(p.voicingRecall > 0.95 && y.voicingRecall < 0.5, `pyin ${p.voicingRecall} yin ${y.voicingRecall}`);
});

test('pYIN follows vibrato and a two octave glide', () => {
  for (const tr of [S.vibratoTrack(330, 1.5, SR, { rate: 5.5, depthCents: 60 }), S.glideTrack(80, 640, 2, SR)]) {
    const x = S.synthesize(tr, SR);
    const r = pyin(x, SR, OPTS);
    const e = evaluate(S.truthAtFrames(tr, FS, HOP), r.f0);
    assert.ok(e.rawPitchAccuracy > 0.97, `RPA ${e.rawPitchAccuracy}`);
    assert.ok(e.medianCentsError < 15, `median ${e.medianCentsError}`);
  }
});
