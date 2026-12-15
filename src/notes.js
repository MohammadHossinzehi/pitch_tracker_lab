// Frequency to musical note conversion for the tuner UI and CLI output.

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export const hzToMidi = (hz, a4 = 440) => 69 + 12 * Math.log2(hz / a4);
export const midiToHz = (midi, a4 = 440) => a4 * 2 ** ((midi - 69) / 12);

/** Nearest equal tempered note with the signed deviation in cents. */
export function nearestNote(hz, a4 = 440) {
  if (!(hz > 0) || !Number.isFinite(hz)) return null;
  const m = hzToMidi(hz, a4);
  const midi = Math.round(m);
  const pc = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  return { midi, name: NAMES[pc], octave, label: `${NAMES[pc]}${octave}`, cents: 100 * (m - midi), hz: midiToHz(midi, a4) };
}

/** Parse "A4", "C#3", "Bb2" into a MIDI number. */
export function parseNote(label) {
  const m = /^([A-Ga-g])([#b]?)(-?\d+)$/.exec(String(label).trim());
  if (!m) throw new SyntaxError(`not a note: ${label}`);
  const base = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[m[1].toUpperCase()];
  const acc = m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0;
  return (Number(m[3]) + 1) * 12 + base + acc;
}
