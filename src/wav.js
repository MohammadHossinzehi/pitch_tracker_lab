// Minimal but strict RIFF/WAVE reader and writer: integer PCM at 8/16/24/32 bits,
// IEEE float at 32/64 bits, and WAVE_FORMAT_EXTENSIBLE wrapping either.
// Works on Uint8Array or ArrayBuffer, so the same code runs in Node and the browser.

const PCM = 1, FLOAT = 3, EXTENSIBLE = 0xfffe;

function bytesOf(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  throw new TypeError('expected Uint8Array or ArrayBuffer');
}

const tag = (b, o) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);

export function decodeWav(input) {
  const b = bytesOf(input);
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length < 12 || tag(b, 0) !== 'RIFF' || tag(b, 8) !== 'WAVE') throw new SyntaxError('not a RIFF/WAVE file');
  let fmt = null, data = null;
  let o = 12;
  while (o + 8 <= b.length) {
    const id = tag(b, o);
    const size = v.getUint32(o + 4, true);
    const body = o + 8;
    if (id === 'fmt ') {
      let format = v.getUint16(body, true);
      const bits = v.getUint16(body + 14, true);
      if (format === EXTENSIBLE && size >= 40) format = v.getUint16(body + 24, true);
      fmt = { format, channels: v.getUint16(body + 2, true), sampleRate: v.getUint32(body + 4, true), bits, blockAlign: v.getUint16(body + 12, true) };
    } else if (id === 'data') {
      data = { offset: body, size: Math.min(size, b.length - body) };
    }
    o = body + size + (size & 1); // chunks are word aligned
  }
  if (!fmt) throw new SyntaxError('missing fmt chunk');
  if (!data) throw new SyntaxError('missing data chunk');
  const { format, channels, bits, blockAlign } = fmt;
  if (format !== PCM && format !== FLOAT) throw new SyntaxError(`unsupported WAVE format tag ${format}`);
  if (format === FLOAT && bits !== 32 && bits !== 64) throw new SyntaxError(`unsupported float depth ${bits}`);
  if (format === PCM && ![8, 16, 24, 32].includes(bits)) throw new SyntaxError(`unsupported PCM depth ${bits}`);
  const frames = Math.floor(data.size / blockAlign);
  const bytes = bits / 8;
  const channelData = Array.from({ length: channels }, () => new Float64Array(frames));
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < channels; c++) {
      const p = data.offset + i * blockAlign + c * bytes;
      let s;
      if (format === FLOAT) s = bits === 32 ? v.getFloat32(p, true) : v.getFloat64(p, true);
      else if (bits === 8) s = (b[p] - 128) / 128;
      else if (bits === 16) s = v.getInt16(p, true) / 32768;
      else if (bits === 24) s = (((b[p] | (b[p + 1] << 8) | (b[p + 2] << 16)) << 8) >> 8) / 8388608;
      else s = v.getInt32(p, true) / 2147483648;
      channelData[c][i] = s;
    }
  }
  const samples = new Float64Array(frames);
  for (const ch of channelData) for (let i = 0; i < frames; i++) samples[i] += ch[i] / channels;
  return { sampleRate: fmt.sampleRate, channels, bitDepth: bits, float: format === FLOAT, samples, channelData };
}

/** Encode a mono signal. Integer formats clip to [-1, 1). */
export function encodeWav(samples, sampleRate, { bitDepth = 16, float = false } = {}) {
  if (float ? ![32, 64].includes(bitDepth) : ![8, 16, 24, 32].includes(bitDepth)) throw new RangeError(`bad bit depth ${bitDepth}`);
  const bytes = bitDepth / 8;
  const dataSize = samples.length * bytes;
  const buf = new Uint8Array(44 + dataSize + (dataSize & 1));
  const v = new DataView(buf.buffer);
  const put = (o, s) => { for (let i = 0; i < 4; i++) buf[o + i] = s.charCodeAt(i); };
  put(0, 'RIFF'); v.setUint32(4, buf.length - 8, true); put(8, 'WAVE');
  put(12, 'fmt '); v.setUint32(16, 16, true);
  v.setUint16(20, float ? FLOAT : PCM, true); v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * bytes, true);
  v.setUint16(32, bytes, true); v.setUint16(34, bitDepth, true);
  put(36, 'data'); v.setUint32(40, dataSize, true);
  for (let i = 0; i < samples.length; i++) {
    const p = 44 + i * bytes;
    const x = samples[i];
    if (float) { if (bitDepth === 32) v.setFloat32(p, x, true); else v.setFloat64(p, x, true); continue; }
    const c = Math.max(-1, Math.min(1, x));
    if (bitDepth === 8) buf[p] = Math.max(0, Math.min(255, Math.round(c * 128 + 128)));
    else if (bitDepth === 16) v.setInt16(p, Math.max(-32768, Math.min(32767, Math.round(c * 32768))), true);
    else if (bitDepth === 24) {
      const q = Math.max(-8388608, Math.min(8388607, Math.round(c * 8388608)));
      buf[p] = q & 0xff; buf[p + 1] = (q >> 8) & 0xff; buf[p + 2] = (q >> 16) & 0xff;
    } else v.setInt32(p, Math.max(-2147483648, Math.min(2147483647, Math.round(c * 2147483648))), true);
  }
  return buf;
}
