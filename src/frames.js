// Framing helpers shared by every tracker. Frame t covers samples
// [t*hop, t*hop + frameSize) and is timestamped at its centre.

export function frameCount(length, frameSize, hop) {
  if (!(frameSize > 0) || !(hop > 0)) throw new RangeError('frameSize and hop must be positive');
  return length < frameSize ? 0 : Math.floor((length - frameSize) / hop) + 1;
}

export function frameAt(signal, t, frameSize, hop) {
  const start = t * hop;
  return signal.subarray ? signal.subarray(start, start + frameSize) : Float64Array.from(signal.slice(start, start + frameSize));
}

export function frameTime(t, frameSize, hop, sampleRate) {
  return (t * hop + frameSize / 2) / sampleRate;
}

export function rms(frame) {
  let s = 0;
  for (let i = 0; i < frame.length; i++) s += frame[i] * frame[i];
  return Math.sqrt(s / Math.max(1, frame.length));
}
