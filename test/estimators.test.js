import { test } from 'node:test';
import assert from 'node:assert/strict';
import { yin } from '../src/yin.js';
import { mpm, nsdf, keyMaxima } from '../src/mpm.js';
import { cepstrum, hps, harmonicity } from '../src/spectral.js';
import { centsBetween } from '../src/metrics.js';
import { synthesize, constantTrack, TIMBRES, addNoise, rng, gaussian } from '../src/signals.js';

const SR = 44100;
const OPTS = { minFreq: 60, maxFreq: 1000 };
const FREQS = [65.4, 98, 146.8, 220, 329.6, 493.9, 740, 987.8];

function frameOf(freq, timbre, n = 2048) {
  const x = synthesize(constantTrack(freq, (n + 4000) / SR, SR), SR, { harmonics: TIMBRES[timbre] });
  return x.subarray(2000, 2000 + n);
}

for (const [name, fn, timbres, tol] of [
  ['yin', yin, ['sine', 'saw', 'square', 'missingFundamental', 'brightEven', 'weakOdd'], 3],
  ['mpm', mpm, ['sine', 'saw', 'square', 'missingFundamental', 'brightEven', 'weakOdd'], 3],
]) {
  test(`${name} is within ${tol} cents across ${FREQS.length} pitches and ${timbres.length} timbres`, () => {
    for (const timbre of timbres) for (const f of FREQS) {
      const r = fn(frameOf(f, timbre), SR, OPTS);
      const c = centsBetween(r.frequency, f);
      assert.ok(Math.abs(c) < tol, `${name} ${timbre} ${f} Hz -> ${r.frequency.toFixed(2)} Hz (${c.toFixed(2)} cents)`);
      assert.ok(r.voiced, `${name} ${timbre} ${f} Hz should be voiced`);
    }
  });
}

test('cepstrum is within 6 cents on rich timbres given a 4096 sample frame', () => {
  for (const timbre of ['saw', 'square', 'brightEven']) for (const f of FREQS) {
    const r = cepstrum(frameOf(f, timbre, 4096), SR, OPTS);
    assert.ok(Math.abs(centsBetween(r.frequency, f)) < 6, `${timbre} ${f}: ${r.frequency}`);
    // Voicing by cepstral peak prominence is only reliable for dense harmonic series.
    if (timbre === 'saw') assert.ok(r.voiced, `saw ${f} should be voiced (prominence ${r.prominence})`);
  }
});

test('hps is accurate on rich timbres', () => {
  // Square waves are deliberately absent: with every even harmonic missing, the
  // products at f0 and f0/2 both contain empty bins and HPS has no basis to choose.
  for (const timbre of ['saw', 'brightEven']) for (const f of FREQS) {
    const r = hps(frameOf(f, timbre, 4096), SR, OPTS);
    assert.ok(Math.abs(centsBetween(r.frequency, f)) < 3, `${timbre} ${f}: ${r.frequency}`);
  }
});

test('hps octave check recovers f0 when odd harmonics are weak, and is what makes the difference', () => {
  let rescued = 0;
  for (const f of FREQS.slice(0, 6)) {
    const x = frameOf(f, 'weakOdd', 4096);
    assert.ok(Math.abs(centsBetween(hps(x, SR, OPTS).frequency, f)) < 3, `weakOdd ${f}`);
    if (Math.abs(centsBetween(hps(x, SR, { ...OPTS, octaveRatio: 0 }).frequency, 2 * f)) < 3) rescued++;
  }
  assert.ok(rescued >= 4, `without the check HPS should report 2 f0 on most of these, got ${rescued}`);
});

test('hps documented failure: with f0 and 2f0 both missing it can jump an octave', () => {
  const r = hps(frameOf(440, 'missingFundamental', 2048), SR, OPTS);
  assert.ok(Math.abs(Math.abs(centsBetween(r.frequency, 440)) - 1200) < 5);
});

test('cepstrum documented failure: a pure sine has no harmonic ripple to find', () => {
  const misses = FREQS.filter((f) => {
    const r = cepstrum(frameOf(f, 'sine'), SR, OPTS);
    return !(r.voiced && Math.abs(centsBetween(r.frequency, f)) < 50);
  });
  assert.ok(misses.length >= FREQS.length / 2);
});

test('yin and mpm stay within 10 cents at 10 dB SNR', () => {
  const r0 = rng(21);
  for (const f of [110, 220, 440]) {
    const x = addNoise(frameOf(f, 'saw'), 10, r0);
    assert.ok(Math.abs(centsBetween(mpm(x, SR, OPTS).frequency, f)) < 10, `mpm ${f}`);
    // YIN still finds the right lag, though d' rises above the 0.1 threshold in noise.
    assert.ok(Math.abs(centsBetween(yin(x, SR, { ...OPTS, threshold: 0.3 }).frequency, f)) < 10, `yin ${f}`);
  }
});

test('every estimator calls white noise unvoiced', () => {
  const r0 = rng(99);
  let votes = { yin: 0, mpm: 0, cepstrum: 0, hps: 0 };
  for (let trial = 0; trial < 20; trial++) {
    const x = Float64Array.from({ length: 2048 }, () => 0.1 * gaussian(r0));
    if (yin(x, SR, OPTS).voiced) votes.yin++;
    if (mpm(x, SR, OPTS).voiced) votes.mpm++;
    if (cepstrum(x, SR, OPTS).voiced) votes.cepstrum++;
    if (hps(x, SR, OPTS).voiced) votes.hps++;
  }
  for (const [k, v] of Object.entries(votes)) assert.ok(v <= 2, `${k} voiced ${v}/20 noise frames`);
});

test('nsdf is bounded by 1 and equals 1 at lag 0', () => {
  const r0 = rng(4);
  const x = Float64Array.from({ length: 700 }, () => gaussian(r0));
  const n = nsdf(x, 300);
  assert.ok(Math.abs(n[0] - 1) < 1e-12);
  for (const v of n) assert.ok(v <= 1 + 1e-12 && v >= -1 - 1e-12);
});

test('keyMaxima picks one peak per positive lobe after the first zero crossing', () => {
  const n = Float64Array.from([1, 0.5, -0.2, 0.3, 0.6, 0.4, -0.1, 0.9, 0.2, -0.3, 0.1]);
  assert.deepEqual(keyMaxima(n), [4, 7]); // trailing lobe [0.1] never peaked
});

test('harmonicity is ~1 for a harmonic comb and small for noise', () => {
  const mag = new Float64Array(1000);
  for (let r = 1; r * 50 < 1000; r++) mag[r * 50] = 1 / r;
  assert.ok(harmonicity(mag, 50, 2, 20) > 0.999);
  const r0 = rng(1);
  const noise = Float64Array.from({ length: 1000 }, () => Math.abs(gaussian(r0)));
  assert.ok(harmonicity(noise, 50, 2, 20) < 0.15);
});

test('mpm returns unvoiced NaN on silence instead of throwing', () => {
  const r = mpm(new Float64Array(2048), SR, OPTS);
  assert.equal(r.voiced, false);
  assert.ok(Number.isNaN(r.frequency));
});
