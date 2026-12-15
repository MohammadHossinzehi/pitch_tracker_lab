// Benchmark every estimator on a deterministic synthetic suite with exact ground truth.
//   node bench/bench.js            full table
//   node bench/bench.js --quick    fewer conditions
// Frames that straddle a note change are excluded: they have no single right answer.

import { track, METHODS } from '../src/tracker.js';
import { evaluate } from '../src/metrics.js';
import * as S from '../src/signals.js';

const SR = 22050, FS = 1024, HOP = 128;
const OPTS = { frameSize: FS, hop: HOP, minFreq: 60, maxFreq: 900 };
const quick = process.argv.includes('--quick');

const melody = (seed) => {
  const r = S.rng(seed);
  const notes = [{ rest: true, seconds: 0.2 }];
  for (let i = 0; i < (quick ? 8 : 24); i++) {
    if (r() < 0.15) notes.push({ rest: true, seconds: 0.1 + 0.2 * r() });
    notes.push({ midi: 40 + Math.floor(r() * 36), seconds: 0.15 + 0.35 * r() });
  }
  notes.push({ rest: true, seconds: 0.2 });
  return S.melodyTrack(notes, SR);
};

const CONDITIONS = [
  { name: 'saw, clean', timbre: 'saw' },
  { name: 'saw, 10 dB', timbre: 'saw', snr: 10 },
  { name: 'saw, 0 dB', timbre: 'saw', snr: 0 },
  { name: 'sine, clean', timbre: 'sine' },
  { name: 'missing f0, clean', timbre: 'missingFundamental' },
  { name: 'weak odd harmonics', timbre: 'weakOdd' },
  { name: 'saw + vibrato 80c', timbre: 'saw', vibrato: 80 },
];
const shown = quick ? CONDITIONS.slice(0, 3) : CONDITIONS;

const pct = (v) => (Number.isFinite(v) ? (100 * v).toFixed(1).padStart(5) : '    -');
const rows = [];
for (const c of shown) {
  let f0 = melody(17);
  const ignore = S.transitionFrames(f0, FS, HOP);
  if (c.vibrato) f0 = f0.map((f, i) => f * 2 ** ((c.vibrato / 1200) * Math.sin((2 * Math.PI * 5.5 * i) / SR)));
  let x = S.synthesize(f0, SR, { harmonics: S.TIMBRES[c.timbre] });
  if (c.snr !== undefined) x = S.addNoise(x, c.snr, S.rng(5));
  const ref = S.truthAtFrames(f0, FS, HOP);
  for (const method of METHODS) {
    const t0 = performance.now();
    const r = track(x, SR, { method, ...OPTS });
    const ms = performance.now() - t0;
    const e = evaluate(ref, r.f0, { ignore });
    rows.push({ cond: c.name, method, e, rt: (x.length / SR) / (ms / 1000) });
  }
}

console.log(`${shown.length} conditions, ${SR} Hz, frame ${FS}, hop ${HOP}; RPA = raw pitch accuracy (50 cent tolerance)`);
console.log('condition            method     RPA   RCA   VxR   VxFA  Octv  OA    med c  x realtime');
for (const { cond, method, e, rt } of rows) {
  console.log(
    `${cond.padEnd(20)} ${method.padEnd(9)} ${pct(e.rawPitchAccuracy)} ${pct(e.rawChromaAccuracy)} ${pct(e.voicingRecall)} ${pct(e.voicingFalseAlarm)} ${pct(e.octaveErrorRate)} ${pct(e.overallAccuracy)} ${(Number.isFinite(e.medianCentsError) ? e.medianCentsError.toFixed(2) : '-').padStart(6)} ${rt.toFixed(0).padStart(6)}`,
  );
}
