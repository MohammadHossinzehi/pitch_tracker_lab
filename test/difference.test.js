import { test } from 'node:test';
import assert from 'node:assert/strict';
import { differenceDirect, differenceFFT, cumulativeMeanNormalized, parabolic, lagRange } from '../src/difference.js';
import { rng, gaussian } from '../src/signals.js';

test('FFT difference function equals the literal definition', () => {
  const r = rng(3);
  for (const [W, maxTau] of [[64, 40], [300, 211], [1000, 512], [17, 17]]) {
    const x = Float64Array.from({ length: W + maxTau - 1 }, () => gaussian(r));
    const a = differenceDirect(x, W, maxTau);
    const b = differenceFFT(x, W, maxTau);
    const scale = a.reduce((m, v) => Math.max(m, v), 1);
    for (let t = 1; t < maxTau; t++) assert.ok(Math.abs(a[t] - b[t]) <= 1e-9 * scale, `W=${W} tau=${t}`);
  }
});

test('difference function is zero at the period of an exactly periodic signal', () => {
  const P = 25;
  const x = Float64Array.from({ length: 400 }, (_, i) => Math.sin((2 * Math.PI * i) / P) + 0.3 * Math.sin((6 * Math.PI * i) / P));
  const d = differenceFFT(x, 300, 80);
  assert.ok(d[P] < 1e-9 && d[2 * P] < 1e-9 && d[3 * P] < 1e-9);
  assert.ok(d[P + 3] > 1);
});

test('too short input is rejected with a useful message', () => {
  assert.throws(() => differenceDirect(new Float64Array(10), 8, 8), /= 15 samples, got 10/);
});

test('cumulative mean normalisation matches its definition', () => {
  const d = Float64Array.from([0, 4, 2, 6, 0.5]);
  const n = cumulativeMeanNormalized(d);
  assert.deepEqual(Array.from(n), [1, 1, 2 * 2 / 6, 6 * 3 / 12, 0.5 * 4 / 12.5]);
});

test('parabolic interpolation recovers the vertex of a sampled parabola', () => {
  const vx = 7.3, vy = -2;
  const y = Float64Array.from({ length: 15 }, (_, i) => 0.8 * (i - vx) ** 2 + vy);
  const p = parabolic(y, 7);
  assert.ok(Math.abs(p.x - vx) < 1e-12 && Math.abs(p.y - vy) < 1e-12);
  assert.deepEqual(parabolic(y, 0), { x: 0, y: y[0] });
});

test('lagRange', () => {
  assert.deepEqual(lagRange(44100, 100, 1000), { minTau: 44, maxTau: 443 });
  assert.throws(() => lagRange(44100, 500, 100), RangeError);
});
