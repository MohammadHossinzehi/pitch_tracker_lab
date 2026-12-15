#!/usr/bin/env node
// Command line pitch tracker.
//
//   pitch track take.wav --method pyin --format csv
//   pitch synth melody.wav --notes "A3:0.4,C4:0.3,rest:0.2,E4:0.5" --timbre saw --snr 15
//   pitch notes take.wav            (frames grouped into note events)

import { readFileSync, writeFileSync } from 'node:fs';
import { decodeWav, encodeWav } from '../src/wav.js';
import { track, METHODS, TRACK_DEFAULTS } from '../src/tracker.js';
import { nearestNote, parseNote } from '../src/notes.js';
import { noteEvents } from '../src/transcribe.js';
import * as S from '../src/signals.js';

const USAGE = `usage:
  pitch track <file.wav> [--method ${METHODS.join('|')}] [--min Hz] [--max Hz]
                         [--frame N] [--hop N] [--format csv|json]
  pitch notes <file.wav> [same options] [--min-dur seconds]
  pitch synth <out.wav>  --notes "A3:0.4,rest:0.2,C#4:0.3" [--timbre ${Object.keys(S.TIMBRES).join('|')}]
                         [--sr 22050] [--snr dB] [--vibrato cents]`;

function parseArgs(argv) {
  const pos = [], opt = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) opt[key] = true;
      else { opt[key] = next; i++; }
    } else pos.push(a);
  }
  return { pos, opt };
}

function trackerOptions(opt) {
  const num = (k, d) => (opt[k] === undefined ? d : Number(opt[k]));
  return {
    method: opt.method ?? TRACK_DEFAULTS.method,
    minFreq: num('min', TRACK_DEFAULTS.minFreq),
    maxFreq: num('max', TRACK_DEFAULTS.maxFreq),
    frameSize: num('frame', TRACK_DEFAULTS.frameSize),
    hop: num('hop', TRACK_DEFAULTS.hop),
  };
}

const load = (path) => decodeWav(readFileSync(path));

function main(argv) {
  const { pos, opt } = parseArgs(argv);
  const [cmd, file] = pos;
  if (!cmd || opt.help || !file) { console.log(USAGE); return cmd ? 1 : 0; }

  if (cmd === 'synth') {
    if (!opt.notes) throw new Error('synth needs --notes');
    const sr = Number(opt.sr ?? 22050);
    const notes = String(opt.notes).split(',').map((tok) => {
      const [name, secs] = tok.trim().split(':');
      const seconds = Number(secs ?? 0.4);
      return name.toLowerCase() === 'rest' ? { rest: true, seconds } : { midi: parseNote(name), seconds };
    });
    let f0 = S.melodyTrack(notes, sr);
    if (opt.vibrato) {
      const depth = Number(opt.vibrato);
      f0 = f0.map((f, i) => f * 2 ** ((depth / 1200) * Math.sin((2 * Math.PI * 5.5 * i) / sr)));
    }
    const timbre = S.TIMBRES[opt.timbre ?? 'saw'];
    if (!timbre) throw new Error(`unknown timbre ${opt.timbre}`);
    let x = S.synthesize(f0, sr, { harmonics: timbre });
    if (opt.snr !== undefined) x = S.addNoise(x, Number(opt.snr), S.rng(1));
    writeFileSync(file, encodeWav(x, sr));
    console.error(`wrote ${file}: ${(x.length / sr).toFixed(2)} s at ${sr} Hz`);
    return 0;
  }

  if (cmd === 'track' || cmd === 'notes') {
    const w = load(file);
    const o = trackerOptions(opt);
    const t0 = performance.now();
    const r = track(w.samples, w.sampleRate, o);
    const ms = performance.now() - t0;
    console.error(`${file}: ${w.samples.length / w.sampleRate} s, ${w.sampleRate} Hz, ${r.times.length} frames, ${o.method} in ${ms.toFixed(0)} ms`);
    if (cmd === 'notes') {
      const ev = noteEvents(r, Number(opt['min-dur'] ?? 0.06));
      console.log('start_s,duration_s,note,midi,cents');
      for (const e of ev) console.log(`${e.start.toFixed(3)},${e.duration.toFixed(3)},${e.note},${e.midi},${e.cents.toFixed(1)}`);
      return 0;
    }
    if (opt.format === 'json') {
      console.log(JSON.stringify({
        sampleRate: w.sampleRate, method: o.method,
        frames: Array.from(r.times, (time, i) => ({ time: +time.toFixed(5), f0: r.voiced[i] ? +r.f0[i].toFixed(3) : null, confidence: +r.confidence[i].toFixed(4) })),
      }));
    } else {
      console.log('time_s,f0_hz,voiced,confidence,note,cents');
      for (let i = 0; i < r.times.length; i++) {
        const n = r.voiced[i] ? nearestNote(r.f0[i]) : null;
        console.log(`${r.times[i].toFixed(4)},${r.voiced[i] ? r.f0[i].toFixed(3) : ''},${r.voiced[i] ? 1 : 0},${r.confidence[i].toFixed(4)},${n ? n.label : ''},${n ? n.cents.toFixed(1) : ''}`);
      }
    }
    return 0;
  }
  console.log(USAGE);
  return 1;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (e) {
  console.error(`error: ${e.message}`);
  process.exitCode = 1;
}
