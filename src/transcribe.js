// Turn a frame wise pitch track into note events (a tiny monophonic transcriber).

import { nearestNote } from './notes.js';

/**
 * Group consecutive voiced frames that round to the same MIDI note. Each event reports
 * the median deviation in cents, which is what a tuner or intonation report wants.
 */
export function noteEvents(result, minDuration = 0.06) {
  const events = [];
  let cur = null;
  const step = result.times.length > 1 ? result.times[1] - result.times[0] : 0;
  const close = () => {
    if (!cur) return;
    const cents = cur.cents.sort((a, b) => a - b)[cur.cents.length >> 1];
    const dur = cur.end - cur.start + step;
    if (dur >= minDuration) events.push({ start: cur.start, duration: dur, note: cur.label, midi: cur.midi, cents });
    cur = null;
  };
  for (let t = 0; t < result.times.length; t++) {
    const n = result.voiced[t] ? nearestNote(result.f0[t]) : null;
    if (!n) { close(); continue; }
    if (cur && cur.midi === n.midi) { cur.end = result.times[t]; cur.cents.push(n.cents); continue; }
    close();
    cur = { midi: n.midi, label: n.label, start: result.times[t], end: result.times[t], cents: [n.cents] };
  }
  close();
  return events;
}
