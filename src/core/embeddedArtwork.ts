// Read-Only Embedded Audio Artwork Extractor (Zero external dependencies, NEVER modifies audio bytes!)
// Extracts front-cover (or first valid) embedded image from:
// - MP3 / ID3v2.2 (PIC), ID3v2.3 (APIC), ID3v2.4 (APIC)
// - FLAC (METADATA_BLOCK_PICTURE type 6)
// - MP4 / M4A (moov -> udta -> meta -> ilst -> covr -> data)
// - Ogg / Opus (METADATA_BLOCK_PICTURE base64 in comment header)
// Extracted bytes are always validated afterwards via `validateAndSanitizeArtwork`.

export interface ExtractedEmbeddedArtwork {
  bytes: Uint8Array;
  declaredMime?: string;
  container: 'id3v2' | 'flac' | 'mp4' | 'ogg';
}

const MAX_SCAN_BYTES = 12 * 1024 * 1024; // Never read unbounded buffers

function readU32BE(b: Uint8Array, o: number): number {
  return ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
}

function readU32LE(b: Uint8Array, o: number): number {
  return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
}

function readU24BE(b: Uint8Array, o: number): number {
  return (b[o] << 16) | (b[o + 1] << 8) | b[o + 2];
}

function readSynchsafe32(b: Uint8Array, o: number): number {
  return ((b[o] & 0x7f) << 21) | ((b[o + 1] & 0x7f) << 14) | ((b[o + 2] & 0x7f) << 7) | (b[o + 3] & 0x7f);
}

function readAscii(b: Uint8Array, o: number, len: number): string {
  let out = '';
  for (let i = 0; i < len && o + i < b.length; i++) {
    out += String.fromCharCode(b[o + i]);
  }
  return out;
}

function findNullTerminator(b: Uint8Array, start: number, end: number, utf16: boolean): number {
  if (!utf16) {
    for (let i = start; i < end; i++) {
      if (b[i] === 0) return i + 1;
    }
    return end;
  }
  for (let i = start; i + 1 < end; i += 2) {
    if (b[i] === 0 && b[i + 1] === 0) return i + 2;
  }
  return end;
}

function removeId3Unsync(slice: Uint8Array): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < slice.length; i++) {
    out.push(slice[i]);
    if (slice[i] === 0xff && i + 1 < slice.length && slice[i + 1] === 0x00) {
      i++; // skip inserted 0x00
    }
  }
  return new Uint8Array(out);
}

function extractFromId3v2(bytes: Uint8Array): ExtractedEmbeddedArtwork | null {
  if (bytes.length < 16 || readAscii(bytes, 0, 3) !== 'ID3') return null;
  const majorVer = bytes[3];
  if (majorVer < 2 || majorVer > 4) return null;
  const flags = bytes[5];
  const tagSize = readSynchsafe32(bytes, 6);
  const tagEnd = Math.min(bytes.length, 10 + tagSize);
  let pos = 10;

  // Skip extended header if present (v2.3 / v2.4)
  if (majorVer >= 3 && (flags & 0x40) !== 0 && pos + 4 <= tagEnd) {
    const extSize = majorVer === 4 ? readSynchsafe32(bytes, pos) : readU32BE(bytes, pos);
    pos += majorVer === 4 ? extSize : 4 + extSize;
  }

  const tagUnsync = (flags & 0x80) !== 0;
  let fallback: ExtractedEmbeddedArtwork | null = null;

  while (pos < tagEnd) {
    if (bytes[pos] === 0) break; // Padding
    let frameId = '';
    let frameSize = 0;
    let frameHeaderSize = 0;
    let frameUnsync = false;
    let hasDataLenIndicator = false;

    if (majorVer === 2) {
      if (pos + 6 > tagEnd) break;
      frameId = readAscii(bytes, pos, 3);
      frameSize = readU24BE(bytes, pos + 3);
      frameHeaderSize = 6;
    } else {
      if (pos + 10 > tagEnd) break;
      frameId = readAscii(bytes, pos, 4);
      frameSize = majorVer === 4 ? readSynchsafe32(bytes, pos + 4) : readU32BE(bytes, pos + 4);
      const formatFlags = bytes[pos + 9];
      if (majorVer === 4) {
        frameUnsync = (formatFlags & 0x02) !== 0;
        hasDataLenIndicator = (formatFlags & 0x01) !== 0;
      }
      frameHeaderSize = 10;
    }

    if (frameSize <= 0 || pos + frameHeaderSize + frameSize > tagEnd) break;
    let frameData = bytes.subarray(pos + frameHeaderSize, pos + frameHeaderSize + frameSize);
    pos += frameHeaderSize + frameSize;

    if (frameId !== 'APIC' && frameId !== 'PIC') continue;
    if (hasDataLenIndicator && frameData.length > 4) {
      frameData = frameData.subarray(4);
    }
    if (tagUnsync || frameUnsync) {
      frameData = removeId3Unsync(frameData);
    }
    if (frameData.length < 8) continue;

    const textEncoding = frameData[0];
    const utf16 = textEncoding === 1 || textEncoding === 2;
    let cursor = 1;
    let declaredMime = '';

    if (frameId === 'PIC') {
      declaredMime = readAscii(frameData, cursor, 3).toLowerCase();
      cursor += 3;
      if (declaredMime === 'jpg') declaredMime = 'image/jpeg';
      else if (declaredMime === 'png') declaredMime = 'image/png';
    } else {
      const mimeEnd = findNullTerminator(frameData, cursor, frameData.length, false);
      declaredMime = readAscii(frameData, cursor, Math.max(0, mimeEnd - cursor - 1)).trim().toLowerCase();
      cursor = mimeEnd;
    }
    if (cursor >= frameData.length) continue;
    const pictureType = frameData[cursor++];
    cursor = findNullTerminator(frameData, cursor, frameData.length, utf16);
    if (cursor >= frameData.length) continue;

    const imgBytes = frameData.slice(cursor);
    if (imgBytes.byteLength < 24) continue;
    const candidate: ExtractedEmbeddedArtwork = {
      bytes: imgBytes,
      declaredMime: declaredMime || undefined,
      container: 'id3v2',
    };
    if (pictureType === 0x03) {
      return candidate; // Front cover
    }
    if (!fallback) fallback = candidate;
  }

  return fallback;
}

function parseFlacPictureBlock(block: Uint8Array, container: 'flac' | 'ogg'): { picType: number; art: ExtractedEmbeddedArtwork } | null {
  if (block.length < 32) return null;
  let o = 0;
  const picType = readU32BE(block, o);
  o += 4;
  const mimeLen = readU32BE(block, o);
  o += 4;
  if (mimeLen > 256 || o + mimeLen + 4 > block.length) return null;
  const declaredMime = readAscii(block, o, mimeLen).trim().toLowerCase();
  o += mimeLen;
  const descLen = readU32BE(block, o);
  o += 4;
  if (o + descLen + 20 > block.length) return null;
  o += descLen;
  // width (4), height (4), colorDepth (4), colorCount (4)
  o += 16;
  const dataLen = readU32BE(block, o);
  o += 4;
  if (dataLen < 24 || o + dataLen > block.length) return null;
  return {
    picType,
    art: {
      bytes: block.slice(o, o + dataLen),
      declaredMime: declaredMime || undefined,
      container,
    },
  };
}

function extractFromFlac(bytes: Uint8Array): ExtractedEmbeddedArtwork | null {
  if (bytes.length < 16 || readAscii(bytes, 0, 4) !== 'fLaC') return null;
  let pos = 4;
  let fallback: ExtractedEmbeddedArtwork | null = null;
  while (pos + 4 <= bytes.length) {
    const header = bytes[pos];
    const isLast = (header & 0x80) !== 0;
    const blockType = header & 0x7f;
    const blockLen = readU24BE(bytes, pos + 1);
    pos += 4;
    if (pos + blockLen > bytes.length) break;
    if (blockType === 6) {
      const parsed = parseFlacPictureBlock(bytes.subarray(pos, pos + blockLen), 'flac');
      if (parsed) {
        if (parsed.picType === 3) return parsed.art;
        if (!fallback) fallback = parsed.art;
      }
    }
    pos += blockLen;
    if (isLast) break;
  }
  return fallback;
}

function findMp4Box(bytes: Uint8Array, start: number, end: number, targetType: string): { dataStart: number; boxEnd: number } | null {
  let pos = start;
  while (pos + 8 <= end) {
    let size = readU32BE(bytes, pos);
    const type = readAscii(bytes, pos + 4, 4);
    let headerLen = 8;
    if (size === 1 && pos + 16 <= end) {
      const hi = readU32BE(bytes, pos + 8);
      const lo = readU32BE(bytes, pos + 12);
      if (hi > 0) return null;
      size = lo;
      headerLen = 16;
    } else if (size === 0) {
      size = end - pos;
    }
    if (size < headerLen || pos + size > end) break;
    if (type === targetType) {
      return { dataStart: pos + headerLen, boxEnd: pos + size };
    }
    pos += size;
  }
  return null;
}

function extractFromMp4(bytes: Uint8Array): ExtractedEmbeddedArtwork | null {
  if (bytes.length < 24 || readAscii(bytes, 4, 4) !== 'ftyp') return null;
  const limit = Math.min(bytes.length, MAX_SCAN_BYTES);
  const moov = findMp4Box(bytes, 0, limit, 'moov');
  if (!moov) return null;
  const udta = findMp4Box(bytes, moov.dataStart, moov.boxEnd, 'udta');
  if (!udta) return null;
  const meta = findMp4Box(bytes, udta.dataStart, udta.boxEnd, 'meta');
  if (!meta || meta.dataStart + 4 > meta.boxEnd) return null;
  // `meta` is a FullBox with 4-byte version+flags prefix
  const ilst = findMp4Box(bytes, meta.dataStart + 4, meta.boxEnd, 'ilst');
  if (!ilst) return null;
  const covr = findMp4Box(bytes, ilst.dataStart, ilst.boxEnd, 'covr');
  if (!covr) return null;
  const dataBox = findMp4Box(bytes, covr.dataStart, covr.boxEnd, 'data');
  if (!dataBox || dataBox.dataStart + 8 >= dataBox.boxEnd) return null;
  const dataType = readU32BE(bytes, dataBox.dataStart);
  const imgBytes = bytes.slice(dataBox.dataStart + 8, dataBox.boxEnd);
  if (imgBytes.byteLength < 24) return null;
  const declaredMime = dataType === 13 ? 'image/jpeg' : dataType === 14 ? 'image/png' : undefined;
  return { bytes: imgBytes, declaredMime, container: 'mp4' };
}

function decodeBase64ToBytes(b64: string): Uint8Array | null {
  try {
    if (typeof Buffer !== 'undefined') {
      return new Uint8Array(Buffer.from(b64, 'base64'));
    }
    if (typeof atob === 'function') {
      const bin = atob(b64);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }
    return null;
  } catch {
    return null;
  }
}

function extractFromOgg(bytes: Uint8Array): ExtractedEmbeddedArtwork | null {
  if (bytes.length < 32 || readAscii(bytes, 0, 4) !== 'OggS') return null;
  const scanLimit = Math.min(bytes.length, 512 * 1024);
  const needle = 'METADATA_BLOCK_PICTURE=';
  // Reassemble page payloads from first few Ogg pages so split comments decode cleanly
  const payloads: Uint8Array[] = [];
  let pos = 0;
  let pages = 0;
  while (pos + 27 <= scanLimit && pages < 16) {
    if (readAscii(bytes, pos, 4) !== 'OggS') break;
    const segCount = bytes[pos + 26];
    if (pos + 27 + segCount > scanLimit) break;
    let bodyLen = 0;
    for (let i = 0; i < segCount; i++) bodyLen += bytes[pos + 27 + i];
    const bodyStart = pos + 27 + segCount;
    if (bodyStart + bodyLen > scanLimit) break;
    payloads.push(bytes.subarray(bodyStart, bodyStart + bodyLen));
    pos = bodyStart + bodyLen;
    pages++;
  }
  const combinedLen = payloads.reduce((s, p) => s + p.byteLength, 0);
  const stream = new Uint8Array(combinedLen);
  let cur = 0;
  for (const p of payloads) {
    stream.set(p, cur);
    cur += p.byteLength;
  }

  // Locate Vorbis/Opus comment block prefix
  const text = new TextDecoder('latin1').decode(stream);
  const idx = text.toUpperCase().indexOf(needle);
  if (idx < 4) return null;
  const commentLen = readU32LE(stream, idx - 4);
  if (commentLen <= needle.length || idx + commentLen > stream.length) return null;
  const b64 = text.slice(idx + needle.length, idx + commentLen).trim();
  const block = decodeBase64ToBytes(b64);
  if (!block) return null;
  const parsed = parseFlacPictureBlock(block, 'ogg');
  return parsed?.art ?? null;
}

/**
 * Extracts embedded artwork bytes from a local audio file buffer without modifying the audio.
 * Always passes bounded slices and returns null safely when no embedded image exists.
 */
export function extractEmbeddedArtworkFromAudioBytes(
  input: ArrayBuffer | Uint8Array
): ExtractedEmbeddedArtwork | null {
  const full = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (full.byteLength < 16) return null;
  const bytes = full.byteLength > MAX_SCAN_BYTES ? full.subarray(0, MAX_SCAN_BYTES) : full;

  if (readAscii(bytes, 0, 3) === 'ID3') {
    return extractFromId3v2(bytes);
  }
  if (readAscii(bytes, 0, 4) === 'fLaC') {
    return extractFromFlac(bytes);
  }
  if (bytes.length >= 12 && readAscii(bytes, 4, 4) === 'ftyp') {
    return extractFromMp4(bytes);
  }
  if (readAscii(bytes, 0, 4) === 'OggS') {
    return extractFromOgg(bytes);
  }
  return null;
}
