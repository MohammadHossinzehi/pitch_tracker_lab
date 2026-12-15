import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fft, ifft, crossCorrelate, nextPow2, hann } from '../src/fft.js';
import { rng } from '../src/signals.js';

function dft(re, im) {
  const n = re.length, oR = new Float64Array(n), oI = new Float64Array(n);
  for (let k = 0; k < n; k++) for (let j = 0; j < n; j++) {
    const a = (-2 * Math.PI * k * j) / n;
    oR[k] += re[j] * Math.cos(a) - im[j] * Math.sin(a);
    oI[k] += re[j] * Math.sin(a) + im[j] * Math.cos(a);
  }
  return [oR, oI];
}

test('fft matches a naive DFT for every power of two up to 256', () => {
  const r = rng(11);
  for (let n = 1; n <= 256; n *= 2) {
    const re = Float64Array.from({ length: n }, () => r() - 0.5);
    const im = Float64Array.from({ length: n }, () => r() - 0.5);
    const [eR, eI] = dft(re, im);
    fft(re, im);
    for (let k = 0; k < n; k++) {
      assert.ok(Math.abs(re[k] - eR[k]) < 1e-9 && Math.abs(im[k] - eI[k]) < 1e-9, `n=${n} k=${k}`);
    }
  }
});

test('ifft inverts fft', () => {
  const r = rng(5);
  const re = Float64Array.from({ length: 512 }, () => r());
  const im = new Float64Array(512);
  const copy = re.slice();
  fft(re, im); ifft(re, im);
  for (let i = 0; i < 512; i++) assert.ok(Math.abs(re[i] - copy[i]) < 1e-12 && Math.abs(im[i]) < 1e-12);
});

test('fft rejects sizes that are not powers of two', () => {
  assert.throws(() => fft(new Float64Array(6), new Float64Array(6)), RangeError);
});

test('crossCorrelate equals the direct linear sum (no circular wrap)', () => {
  const r = rng(9);
  const a = Float64Array.from({ length: 37 }, () => r() - 0.5);
  const b = Float64Array.from({ length: 81 }, () => r() - 0.5);
  const c = crossCorrelate(a, b, 45);
  for (let tau = 0; tau < 45; tau++) {
    let s = 0;
    for (let j = 0; j < a.length; j++) if (j + tau < b.length) s += a[j] * b[j + tau];
    assert.ok(Math.abs(c[tau] - s) < 1e-10, `tau=${tau}`);
  }
});

test('helpers', () => {
  assert.equal(nextPow2(1), 1);
  assert.equal(nextPow2(1025), 2048);
  const w = hann(9);
  assert.equal(w[0], 0); assert.ok(Math.abs(w[4] - 1) < 1e-15); assert.ok(Math.abs(w[8]) < 1e-15);
});
