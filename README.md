# pitch_tracker_lab

Monophonic pitch estimation from first principles in zero dependency JavaScript. Five estimators (YIN, probabilistic YIN with HMM Viterbi decoding, the McLeod Pitch Method, the real cepstrum and the harmonic product spectrum) share one FFT, one framing layer and one evaluation harness, so you can see exactly where each one wins and where each one breaks.

It ships as a library, a CLI that turns WAV files into pitch tracks or note events, a reproducible benchmark, and a browser page with a live microphone tuner and a side by side comparison plot.

```
$ node bin/pitch.js synth take.wav --notes "A3:0.4,C4:0.3,rest:0.2,E4:0.5,A2:0.4" --snr 15
$ node bin/pitch.js notes take.wav --min 60 --max 900
start_s,duration_s,note,midi,cents
0.046,0.360,A3,57,0.5
0.406,0.337,C4,60,0.8
0.882,0.499,E4,64,-0.3
1.416,0.348,A2,45,-0.2
```

## Why this exists

Pitch detection looks like a solved problem until you try it. Autocorrelation peaks at every multiple of the period, so the naive answer is an octave too low. Spectral peak picking finds the loudest harmonic, so the naive answer is an octave too high. Noise drags every periodicity score down until a fixed threshold stops firing. Each classic algorithm is one specific answer to those failure modes, and the differences only become clear when they run side by side on signals with known ground truth.

This repository is that side by side. Nothing is borrowed from the Web Audio API (no `AnalyserNode` frequency data, no `BiquadFilterNode`); the browser only supplies raw samples.

## What is implemented

| module | what it does |
| --- | --- |
| `src/fft.js` | Iterative radix 2 FFT with cached twiddles and bit reversal, linear cross correlation by zero padded FFT, Hann window. |
| `src/difference.js` | The YIN difference function two ways: the literal O(W·τ) sum and an O(N log N) version built from prefix sum energies plus one FFT cross correlation. Cumulative mean normalisation, parabolic vertex refinement. |
| `src/yin.js` | YIN steps 1 to 5: difference, normalisation, absolute threshold, follow the dip to its bottom, sub sample interpolation. Reports aperiodicity as confidence. |
| `src/pyin.js` | pYIN (Mauch and Dixon 2014): the threshold step runs under a discretised Beta prior (mean 0.1, 0.15 or 0.2), giving a probability distribution over period candidates per frame. A 2M state HMM (pitch bins at 10 cent resolution, each voiced and unvoiced) with a banded triangular transition and voicing switch probability is decoded by Viterbi in log space. |
| `src/mpm.js` | McLeod Pitch Method: normalised square difference function via FFT with an incremental energy term, key maxima per positive lobe, first key maximum within k of the tallest, clarity as confidence. |
| `src/spectral.js` | Real cepstrum with a peak prominence voicing score, and log domain harmonic product spectrum with an octave check, harmonic weighted frequency refinement and a harmonicity voicing score. |
| `src/tracker.js` | One `track()` call for every method: framing, RMS gate, aligned `times / f0 / voiced / confidence` arrays. |
| `src/metrics.js` | MIREX style melody metrics: raw pitch and chroma accuracy, voicing recall and false alarm, octave error rate, overall accuracy, cents error. |
| `src/wav.js` | Strict RIFF/WAVE reader and writer: PCM 8/16/24/32, float 32/64, `WAVE_FORMAT_EXTENSIBLE`, padded chunks, downmix. |
| `src/signals.js` | Deterministic test signals with exact truth: phase integrated additive synthesis, timbres chosen to provoke specific failures, vibrato, glides, melodies, seeded noise at a given SNR. |
| `src/transcribe.js` | Groups frames into note events with median cents deviation. |

## Running it

Requires Node 18 or newer. There are no dependencies to install.

```bash
npm test             # 41 tests, about 2 seconds
npm run bench        # the comparison table below
npm run demo         # http://localhost:8080/demo/  (live tuner + comparison plot)
```

CLI:

```bash
node bin/pitch.js track take.wav --method pyin --format csv     # time_s,f0_hz,voiced,confidence,note,cents
node bin/pitch.js track take.wav --method mpm --format json
node bin/pitch.js notes take.wav --min 60 --max 900 --min-dur 0.08
node bin/pitch.js synth test.wav --notes "E2:0.5,B2:0.5" --timbre weakOdd --snr 20 --vibrato 40
```

Library:

```js
import { track, yin, mpm, decodeWav, nearestNote } from './src/index.js';

const { samples, sampleRate } = decodeWav(bytes);
const result = track(samples, sampleRate, { method: 'pyin', frameSize: 2048, hop: 256, minFreq: 60, maxFreq: 1000 });

// or one frame at a time, e.g. inside an audio callback
const { frequency, voiced, confidence } = mpm(frame, sampleRate);
if (voiced) console.log(nearestNote(frequency)); // { label: 'A3', cents: -1.8, ... }
```

## Benchmark

`npm run bench` synthesises a seeded 24 note melody with rests spanning E2 to D#5 and scores every estimator under each condition. Frames that straddle a note change are excluded because they have no single correct answer. 22050 Hz, 1024 sample frames, 128 sample hop. Speed column is times faster than realtime on one core and will vary by machine.

```
7 conditions, 22050 Hz, frame 1024, hop 128; RPA = raw pitch accuracy (50 cent tolerance)
condition            method     RPA   RCA   VxR   VxFA  Octv  OA    med c  x realtime
saw, clean           yin       100.0 100.0 100.0   0.0   0.0 100.0   0.37     33
saw, clean           mpm       100.0 100.0 100.0   0.0   0.0 100.0   0.33     37
saw, clean           cepstrum  100.0 100.0 100.0   0.0   0.0 100.0   0.76     57
saw, clean           hps        91.4  91.4 100.0   0.0   0.0  92.1   0.01     19
saw, clean           pyin       98.8  98.9 100.0   0.0   0.1  98.9   0.35     15
saw, 10 dB           yin        85.7  92.0  95.3   0.0   6.6  86.9   1.09     32
saw, 10 dB           mpm       100.0 100.0 100.0   0.0   0.0 100.0   0.89     32
saw, 10 dB           cepstrum   79.5  86.8  88.2   0.0   8.2  81.3   2.40     53
saw, 10 dB           hps        56.4  91.4 100.0   0.0  35.0  60.1   0.95     17
saw, 10 dB           pyin       98.9  98.9  98.9   0.0   0.0  99.0   1.08     15
saw, 0 dB            yin         0.0   0.0   0.0   0.0     -   8.5      -     31
saw, 0 dB            mpm         0.0   0.0   0.0   0.0     -   8.5      -     33
saw, 0 dB            cepstrum    2.1   2.5   2.5   0.0  14.3  10.4   2.37     53
saw, 0 dB            hps        32.4  92.6  99.6   0.0  60.4  38.1   5.22     17
saw, 0 dB            pyin       32.5  35.4  35.6   0.0   8.1  38.2   6.75     15
sine, clean          yin       100.0 100.0 100.0   0.0   0.0 100.0   0.08     35
sine, clean          mpm       100.0 100.0 100.0   0.0   0.0 100.0   0.01     35
sine, clean          cepstrum    0.0   0.5  21.1   0.0   2.5   8.5      -     58
sine, clean          hps         0.0  34.4 100.0   0.0  34.4   8.5      -     17
sine, clean          pyin       98.9  99.0 100.0   0.0   0.1  99.0   0.08     17
missing f0, clean    yin       100.0 100.0 100.0   0.0   0.0 100.0   0.05     34
missing f0, clean    mpm       100.0 100.0 100.0   0.0   0.0 100.0   0.06     35
missing f0, clean    cepstrum   59.0  59.0  59.0   0.0   0.0  62.5   1.26     53
missing f0, clean    hps        57.2  57.2  57.2   0.0   0.0  60.8   0.31     17
missing f0, clean    pyin       86.9  91.6  99.9   0.0   4.7  88.0   0.05     16
weak odd harmonics   yin       100.0 100.0 100.0   0.0   0.0 100.0   0.05     34
weak odd harmonics   mpm       100.0 100.0 100.0   0.0   0.0 100.0   0.10     35
weak odd harmonics   cepstrum   70.2  70.2  70.2   0.0   0.0  72.8   0.93     57
weak odd harmonics   hps       100.0 100.0 100.0   0.0   0.0 100.0   0.01     17
weak odd harmonics   pyin       72.7 100.0 100.0   0.0  27.3  75.0   0.25     17
saw + vibrato 80c    yin       100.0 100.0 100.0   0.0   0.0 100.0   9.33     34
saw + vibrato 80c    mpm       100.0 100.0 100.0   0.0   0.0 100.0   3.33     35
saw + vibrato 80c    cepstrum   98.8  98.8  99.5   0.0   0.0  98.9   2.15     58
saw + vibrato 80c    hps        95.1  95.1 100.0   0.0   0.0  95.5   1.81     17
saw + vibrato 80c    pyin       98.9  98.9  98.9   0.0   0.0  99.0   9.22     17
```

How to read it:

* **YIN and MPM are the precision workhorses.** On clean or moderately noisy harmonic signals they sit well under one cent median error, including pure sines and signals with the fundamental removed entirely. MPM's level independent NSDF keeps it perfect at 10 dB where YIN's fixed 0.1 threshold starts missing frames.
* **pYIN trades a little peak accuracy for robustness.** It matches MPM at 10 dB with zero octave errors, still tracks the melody at 5 dB where fixed threshold YIN reports almost everything unvoiced (asserted in `test/pyin.test.js`), and it is the only estimator with a principled answer when a frame is ambiguous. Its HMM caps pitch speed at about 36 octaves per second, so a two octave leap costs a few frames of "travel"; that is the model working as designed.
* **pYIN's prior can hurt on pathological timbres.** With odd harmonics at a quarter of the even ones, the signal almost repeats at half the period. Thresholds above that near repeat vote for the octave above, and pYIN reports it 27% of the time while plain YIN at threshold 0.1 never does. This is a real property of the method, not a bug, and it is why the suite includes that timbre.
* **The cepstrum needs a dense harmonic series.** A pure sine has no spectral ripple to find, so it fails completely there, and it needs several periods per frame at low pitch.
* **HPS loves octave errors and hates noise.** The log domain product turns one noisy harmonic into a veto. The octave check (prefer f0/2 when its geometric mean amplitude is within a factor of 0.2) is what makes the weak odd harmonic case go from 2f0 to perfect; a test proves the check is responsible.
* **At 0 dB everything struggles.** That row is there to keep the table honest.

## Design notes

**Fast difference function, tested against the definition.** `d(τ) = Σ (x[j] − x[j+τ])²` expands to `e(0) + e(τ) − 2c(τ)`. The energies come from one prefix sum and the cross correlation from one zero padded FFT, which turns the dominant cost from O(W·τmax) into O(N log N). Rounding can make the expanded form slightly negative, so it is clamped at zero; the tests compare it to the literal double loop to `1e-9` relative error on random input.

**Viterbi checked by brute force.** The decoder uses a banded transition (only bins within `maxJump` are reachable) to stay O(T·M·band). The test enumerates every state path on 30 random small models and asserts the decoder's path scores exactly as well as the exhaustive optimum, using an independently written scoring function.

**Ground truth that is actually true.** Every synthetic signal is built from a per sample f0 trajectory with integrated phase, so vibrato and glides have a well defined instantaneous frequency to score against, and harmonics are dropped per sample once they would alias. Noise is seeded, so every number in this README is reproducible.

**Failure modes are tests too.** The cepstrum on a pure sine, HPS with the first two harmonics missing, and HPS without its octave check are asserted to fail. If a refactor accidentally "fixes" one of them, something about the method changed and the test says so.

**Voicing is part of the answer.** Each estimator reports its own calibrated score (YIN aperiodicity, MPM clarity, cepstral peak prominence z score, HPS harmonicity, pYIN voicing probability) and the tests check that white noise is called unvoiced by every method.

## Project layout

```
src/        library (ES modules, no dependencies)
bin/        pitch CLI
bench/      reproducible comparison
demo/       live tuner and comparison page (served by scripts/serve.js)
test/       node:test suites
```

## References

* A. de Cheveigné and H. Kawahara, "YIN, a fundamental frequency estimator for speech and music", JASA 2002.
* M. Mauch and S. Dixon, "pYIN: A fundamental frequency estimator using probabilistic threshold distributions", ICASSP 2014.
* P. McLeod and G. Wyvill, "A smarter way to find pitch", ICMC 2005.
* A. M. Noll, "Cepstrum pitch determination", JASA 1967; M. R. Schroeder, "Period histogram and product spectrum", JASA 1968.
* J. Salamon et al., "Melody extraction from polyphonic music signals", IEEE Signal Processing Magazine 2014 (metric definitions).

## License

MIT
