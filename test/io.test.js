import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeWav, encodeWav } from '../src/wav.js';
import { evaluate, centsBetween } from '../src/metrics.js';
import { nearestNote, parseNote, hzToMidi, midiToHz } from '../src/notes.js';
import { track, METHODS } from '../src/tracker.js';
import * as S from '../src/signals.js';

test('wav round trips at every supported depth within quantisation error', () => {
  const x = Float64Array.from({ length: 1000 }, (_, i) => 0.9 * Math.sin(i / 7));
  for (const [bitDepth, float, tol] of [[8, false, 1 / 120], [16, false, 1 / 32000], [24, false, 1e-6], [32, false, 1e-9], [32, true, 1e-7], [64, true, 0]]) {
    const w = decodeWav(encodeWav(x, 16000, { bitDepth, float }));
    assert.equal(w.sampleRate, 16000);
    assert.equal(w.samples.length, 1000);
    assert.equal(w.bitDepth, bitDepth);
    for (let i = 0; i < x.length; i++) assert.ok(Math.abs(w.samples[i] - x[i]) <= tol, `${bitDepth}${float ? 'f' : ''} i=${i}`);
  }
});

test('integer encoding clips instead of wrapping', () => {
  const w = decodeWav(encodeWav(Float64Array.from([2, -2]), 8000));
  assert.ok(w.samples[0] > 0.999 && w.samples[1] === -1);
});

function handmadeStereoExtensible() {
  // 2 channel, 16 bit PCM in WAVE_FORMAT_EXTENSIBLE, preceded by an odd sized LIST chunk.
  const frames = [[1000, -1000], [32767, 32767], [-32768, 0]];
  const parts = [];
  const u32 = (n) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
  const u16 = (n) => [n & 255, (n >> 8) & 255];
  const str = (s) => [...s].map((c) => c.charCodeAt(0));
  const fmt = [...u16(0xfffe), ...u16(2), ...u32(48000), ...u32(48000 * 4), ...u16(4), ...u16(16), ...u16(22), ...u16(16), ...u32(3), ...u16(1), 0, 0, 0, 0, 0x10, 0, 0x80, 0, 0, 0xaa, 0, 0x38, 0x9b, 0x71];
  const list = [...str('INFO'), 0x61];
  const data = frames.flatMap(([l, r]) => [...u16(l & 0xffff), ...u16(r & 0xffff)]);
  parts.push(...str('fmt '), ...u32(fmt.length), ...fmt);
  parts.push(...str('LIST'), ...u32(list.length), ...list, 0); // pad byte
  parts.push(...str('data'), ...u32(data.length), ...data);
  return Uint8Array.from([...str('RIFF'), ...u32(parts.length + 4), ...str('WAVE'), ...parts]);
}

test('decodes WAVE_FORMAT_EXTENSIBLE stereo, skips padded chunks, downmixes to mono', () => {
  const w = decodeWav(handmadeStereoExtensible());
  assert.equal(w.channels, 2);
  assert.equal(w.sampleRate, 48000);
  assert.deepEqual(Array.from(w.channelData[0]), [1000 / 32768, 32767 / 32768, -1]);
  assert.deepEqual(Array.from(w.samples), [0, 32767 / 32768, -0.5]);
});

test('wav errors are explicit', () => {
  assert.throws(() => decodeWav(new Uint8Array(20)), /RIFF/);
  const w = encodeWav(new Float64Array(4), 8000);
  w[20] = 2; // ADPCM
  assert.throws(() => decodeWav(w), /format tag 2/);
});

test('evaluate matches a hand computed example', () => {
  const ref = [NaN, 100, 100, 100, 200, NaN, 200, 300];
  const est = [NaN, 100.5, 201, NaN, 199, 150, 400, 300];
  const e = evaluate(ref, est);
  // voiced ref frames: 1,2,3,4,6,7 (6). est voiced on 1,2,4,6,7 (5).
  assert.equal(e.voicingRecall, 5 / 6);
  assert.equal(e.voicingFalseAlarm, 1 / 2);
  assert.equal(e.rawPitchAccuracy, 3 / 6); // frames 1, 4, 7
  assert.equal(e.rawChromaAccuracy, 5 / 6); // plus octave errors at 2 and 6
  assert.equal(e.octaveErrorRate, 2 / 5);
  assert.equal(e.overallAccuracy, (3 + 1) / 8);
  assert.throws(() => evaluate([1], [1, 2]), RangeError);
});

test('note helpers', () => {
  assert.equal(nearestNote(440).label, 'A4');
  assert.equal(nearestNote(261.6256).label, 'C4');
  assert.ok(Math.abs(nearestNote(445).cents - centsBetween(445, 440)) < 1e-9);
  assert.equal(nearestNote(0), null);
  assert.equal(parseNote('A4'), 69);
  assert.equal(parseNote('Bb2'), 46);
  assert.equal(parseNote('C#-1'), 1);
  assert.ok(Math.abs(midiToHz(hzToMidi(123.4)) - 123.4) < 1e-9);
  assert.throws(() => parseNote('H2'), SyntaxError);
});

test('track: every method returns aligned arrays and honours the RMS gate', () => {
  const tr = S.melodyTrack([{ midi: 60, seconds: 0.3 }, { rest: true, seconds: 0.3 }], 16000);
  const x = S.synthesize(tr, 16000);
  for (const method of METHODS) {
    const r = track(x, 16000, { method, frameSize: 1024, hop: 256, minFreq: 80, maxFreq: 800 });
    assert.equal(r.times.length, r.f0.length);
    assert.equal(r.f0.length, r.voiced.length);
    const last = r.f0.length - 1;
    assert.ok(Number.isNaN(r.f0[last]) && r.voiced[last] === false, `${method} should be silent at the end`);
    assert.ok(Math.abs(centsBetween(r.f0[2], 261.63)) < 10, `${method} first note ${r.f0[2]}`);
  }
  assert.throws(() => track(x, 16000, { method: 'crepe' }), /unknown method/);
});

test('noteEvents transcribes a synthetic melody note for note', async () => {
  const { noteEvents } = await import('../src/transcribe.js');
  const tr = S.melodyTrack([{ midi: 57, seconds: 0.4 }, { midi: 60, seconds: 0.3 }, { rest: true, seconds: 0.2 }, { midi: 64, seconds: 0.5 }], 22050);
  const r = track(S.synthesize(tr, 22050), 22050, { method: 'pyin', frameSize: 1024, hop: 128, minFreq: 60, maxFreq: 900 });
  const ev = noteEvents(r);
  assert.deepEqual(ev.map((e) => e.note), ['A3', 'C4', 'E4']);
  assert.ok(Math.abs(ev[0].duration - 0.4) < 0.06 && Math.abs(ev[2].duration - 0.5) < 0.06);
  for (const e of ev) assert.ok(Math.abs(e.cents) < 3);
});
