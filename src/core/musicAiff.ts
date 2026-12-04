const MAX_PCM_BYTES = 96 * 1024 * 1024;
const FOUR_CC = (data: DataView, offset: number) => String.fromCharCode(...new Uint8Array(data.buffer, data.byteOffset + offset, 4));

export function aiffToWave(input: ArrayBuffer): Blob {
  const data = new DataView(input);
  if (input.byteLength < 12 || input.byteLength > MAX_PCM_BYTES || FOUR_CC(data, 0) !== 'FORM') throw new Error('Invalid AIFF header');
  const kind = FOUR_CC(data, 8);
  const end = data.getUint32(4) + 8;
  if ((kind !== 'AIFF' && kind !== 'AIFC') || end > data.byteLength) throw new Error('Incomplete AIFF file');
  let channels = 0, bits = 0, frames = 0, rate = 0, offset = 0, limit = 0;
  let encoding = 'NONE';
  for (let cursor = 12; cursor + 8 <= end;) {
    const chunk = FOUR_CC(data, cursor);
    const size = data.getUint32(cursor + 4);
    const start = cursor + 8;
    if (start + size > end) throw new Error('Invalid AIFF chunk');
    if (chunk === 'COMM' && channels === 0) {
      if (size < (kind === 'AIFC' ? 22 : 18)) throw new Error('Invalid AIFF format');
      channels = data.getUint16(start);
      frames = data.getUint32(start + 2);
      bits = data.getUint16(start + 6);
      const exponent = data.getUint16(start + 8) - 16383;
      rate = data.getUint32(start + 10) * 2 ** (exponent - 31) + data.getUint32(start + 14) * 2 ** (exponent - 63);
      if (kind === 'AIFC') encoding = FOUR_CC(data, start + 18);
    }
    if (chunk === 'SSND' && !offset && size >= 8) {
      offset = start + 8 + data.getUint32(start);
      limit = start + size;
    }
    cursor = start + size + (size & 1);
  }
  const floating = encoding.toLowerCase() === 'fl32';
  if (!['NONE', 'twos', 'sowt'].includes(encoding) && !floating) throw new Error('Unsupported AIFF-C compression');
  if (channels < 1 || channels > 32 || ![8, 16, 24, 32].includes(bits) || (floating && bits !== 32) ||
      !Number.isInteger(rate) || rate < 1 || rate > 768000) throw new Error('Unsupported AIFF format');
  const bytesPerSample = bits / 8;
  const stride = channels * bytesPerSample;
  const length = frames * stride;
  if (!offset || !length || offset + length > limit) throw new Error('Incomplete AIFF audio');
  const pcm = new Uint8Array(input, offset, length);
  if (bits === 8) {
    for (let i = 0; i < pcm.length; i++) pcm[i] ^= 0x80;
  } else if (encoding !== 'sowt') {
    for (let i = 0; i < pcm.length; i += bytesPerSample) {
      for (let a = i, b = i + bytesPerSample - 1; a < b; a++, b--) [pcm[a], pcm[b]] = [pcm[b], pcm[a]];
    }
  }
  const header = new ArrayBuffer(44);
  const fields = new DataView(header);
  fields.setUint32(0, 0x52494646); // RIFF
  fields.setUint32(4, 36 + length + (length & 1), true);
  fields.setUint32(8, 0x57415645); // WAVE
  fields.setUint32(12, 0x666d7420); // fmt
  fields.setUint32(16, 16, true);
  fields.setUint16(20, floating ? 3 : 1, true);
  fields.setUint16(22, channels, true);
  fields.setUint32(24, rate, true);
  fields.setUint32(28, rate * stride, true);
  fields.setUint16(32, stride, true);
  fields.setUint16(34, bits, true);
  fields.setUint32(36, 0x64617461); // data
  fields.setUint32(40, length, true);
  return new Blob([header, pcm, new Uint8Array(length & 1)], { type: 'audio/wav' });
}

export async function resolveAiffPcm(uri: string, signal?: AbortSignal): Promise<string> {
  const response = await fetch(uri, { signal, redirect: 'error', cache: 'no-store' });
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > MAX_PCM_BYTES) throw new Error('Unable to read the AIFF file');
  let total = 0;
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  const reader = response.body.getReader();
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_PCM_BYTES) throw new Error('AIFF stream exceeds the local conversion limit');
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => undefined); }
  const first = new Uint8Array(total);
  let position = 0;
  for (const chunk of chunks) { first.set(chunk, position); position += chunk.byteLength; }
  return URL.createObjectURL(aiffToWave(first.buffer));
}
