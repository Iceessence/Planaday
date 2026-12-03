// Content-Verified Artwork Validation, Dimension/Decompression-Bomb Guards & Metadata Stripping
// Supports JPEG, PNG, and WebP via actual magic-byte & structural parsing (never trusts filename extension).
// Safely strips unnecessary sensitive metadata (EXIF, XMP, IPTC, GPS, PNG text/exif chunks) across
// Node/Vitest, Android WebView, Electron Desktop, and browsers without external dependencies.

import { blobToArrayBuffer, sha256Hex } from './db';

export type SupportedArtworkMimeType = 'image/jpeg' | 'image/png' | 'image/webp';

export const ARTWORK_VALIDATION_LIMITS = Object.freeze({
  maxRawBytes: 10 * 1024 * 1024, // 10 MiB hard ceiling
  maxDimensionPx: 6000,
  maxTotalPixels: 25_000_000, // 25 megapixels (prevents memory exhaustion / decompression bombs)
  minBytes: 24,
  manualMaxEdgePx: 1600,
  thumbMaxEdgePx: 300,
});

export interface ArtworkValidationResult {
  ok: boolean;
  mimeType?: SupportedArtworkMimeType;
  ext?: 'jpg' | 'png' | 'webp';
  width?: number;
  height?: number;
  sizeBytes?: number;
  sanitizedBytes?: Uint8Array;
  sha256?: string;
  metadataStripped?: boolean;
  error?: string;
  code?:
    | 'EMPTY_FILE'
    | 'TOO_LARGE'
    | 'UNSUPPORTED_FORMAT'
    | 'CORRUPT_OR_TRUNCATED'
    | 'DIMENSIONS_OUT_OF_RANGE'
    | 'DECODE_FAILED';
}

function readU16BE(b: Uint8Array, o: number): number {
  return (b[o] << 8) | b[o + 1];
}

function readU32BE(b: Uint8Array, o: number): number {
  return ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
}

function readU16LE(b: Uint8Array, o: number): number {
  return b[o] | (b[o + 1] << 8);
}

function readU32LE(b: Uint8Array, o: number): number {
  return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
}

function readAscii(b: Uint8Array, o: number, len: number): string {
  let s = '';
  for (let i = 0; i < len && o + i < b.length; i++) {
    s += String.fromCharCode(b[o + i]);
  }
  return s;
}

export function detectArtworkMimeFromBytes(bytes: Uint8Array): SupportedArtworkMimeType | null {
  if (bytes.length < 12) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  // WebP: RIFF .... WEBP
  if (readAscii(bytes, 0, 4) === 'RIFF' && readAscii(bytes, 8, 4) === 'WEBP') {
    return 'image/webp';
  }
  return null;
}

export function mimeToArtworkExt(mime: SupportedArtworkMimeType): 'jpg' | 'png' | 'webp' {
  if (mime === 'image/png') return 'png';
  if (mime === 'image/webp') return 'webp';
  return 'jpg';
}

interface ParsedImageStructure {
  width: number;
  height: number;
  sanitizedBytes: Uint8Array;
  metadataStripped: boolean;
}

/**
 * Validates PNG chunk structure (IHDR, bounded chunks, IDAT present, IEND present)
 * and strips ancillary metadata chunks (eXIf, tEXt, zTXt, iTXt, tIME) while keeping rendering chunks intact.
 */
function parseAndStripPng(bytes: Uint8Array): ParsedImageStructure | null {
  if (bytes.length < 33) return null;
  const STRIP_CHUNKS = new Set(['tEXt', 'zTXt', 'iTXt', 'eXIf', 'tIME']);
  let offset = 8;
  let width = 0;
  let height = 0;
  let sawIhdr = false;
  let sawIdat = false;
  let sawIend = false;
  let metadataStripped = false;
  const keptSlices: Uint8Array[] = [bytes.subarray(0, 8)];

  while (offset + 12 <= bytes.length) {
    const length = readU32BE(bytes, offset);
    const type = readAscii(bytes, offset + 4, 4);
    const chunkEnd = offset + 12 + length;
    if (chunkEnd > bytes.length || length > 0x7fffffff) {
      return null; // Truncated or malformed chunk length
    }
    if (type === 'IHDR') {
      if (sawIhdr || length !== 13) return null;
      width = readU32BE(bytes, offset + 8);
      height = readU32BE(bytes, offset + 12);
      sawIhdr = true;
      keptSlices.push(bytes.subarray(offset, chunkEnd));
    } else if (type === 'IEND') {
      if (length !== 0) return null;
      sawIend = true;
      keptSlices.push(bytes.subarray(offset, chunkEnd));
      offset = chunkEnd;
      break;
    } else {
      if (type === 'IDAT') sawIdat = true;
      if (STRIP_CHUNKS.has(type)) {
        metadataStripped = true;
      } else {
        keptSlices.push(bytes.subarray(offset, chunkEnd));
      }
    }
    offset = chunkEnd;
  }

  if (!sawIhdr || !sawIdat || !sawIend || width <= 0 || height <= 0) return null;

  if (!metadataStripped && offset === bytes.length) {
    return { width, height, sanitizedBytes: bytes, metadataStripped: false };
  }
  const totalLen = keptSlices.reduce((s, part) => s + part.byteLength, 0);
  const out = new Uint8Array(totalLen);
  let cursor = 0;
  for (const part of keptSlices) {
    out.set(part, cursor);
    cursor += part.byteLength;
  }
  return { width, height, sanitizedBytes: out, metadataStripped };
}

/**
 * Validates JPEG SOF dimensions + SOS + EOI completeness and strips sensitive metadata segments
 * (APP1 EXIF/XMP, APP12/APP13 IPTC/Photoshop, COM comments). Keeps JFIF APP0 and ICC APP2 if present.
 */
function parseAndStripJpeg(bytes: Uint8Array): ParsedImageStructure | null {
  if (bytes.length < 24 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let offset = 2;
  let width = 0;
  let height = 0;
  let sawSos = false;
  let sawEoi = false;
  let metadataStripped = false;
  const keptSlices: Uint8Array[] = [bytes.subarray(0, 2)];

  const isSofMarker = (m: number) =>
    (m >= 0xc0 && m <= 0xc3) ||
    (m >= 0xc5 && m <= 0xc7) ||
    (m >= 0xc9 && m <= 0xcb) ||
    (m >= 0xcd && m <= 0xcf);

  while (offset + 1 < bytes.length) {
    if (bytes[offset] !== 0xff) return null;
    while (offset < bytes.length && bytes[offset] === 0xff) offset++;
    if (offset >= bytes.length) return null;
    const marker = bytes[offset++];

    if (marker === 0xd9) {
      // EOI
      sawEoi = true;
      keptSlices.push(new Uint8Array([0xff, 0xd9]));
      break;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      keptSlices.push(new Uint8Array([0xff, marker]));
      continue;
    }
    if (offset + 2 > bytes.length) return null;
    const segLen = readU16BE(bytes, offset);
    if (segLen < 2 || offset + segLen > bytes.length) return null;
    const segStart = offset - 2;
    const segEnd = offset + segLen;

    if (isSofMarker(marker)) {
      if (segLen < 7) return null;
      height = readU16BE(bytes, offset + 3);
      width = readU16BE(bytes, offset + 5);
    }

    if (marker === 0xda) {
      // Start of Scan: entropy-coded image data continues until EOI (FF D9)
      sawSos = true;
      // Verify EOI exists at or near tail
      let eoiPos = -1;
      for (let i = bytes.length - 2; i >= segEnd; i--) {
        if (bytes[i] === 0xff && bytes[i + 1] === 0xd9) {
          eoiPos = i + 2;
          break;
        }
      }
      if (eoiPos < 0) return null; // Truncated JPEG missing EOI
      sawEoi = true;
      keptSlices.push(bytes.subarray(segStart, eoiPos));
      break;
    }

    // Strip APP1 (EXIF/XMP), APP3..APP15 (IPTC/Photoshop/vendor private metadata), and COM (0xFE)
    const shouldStrip =
      marker === 0xe1 ||
      (marker >= 0xe3 && marker <= 0xef) ||
      marker === 0xfe;

    if (shouldStrip) {
      metadataStripped = true;
    } else {
      keptSlices.push(bytes.subarray(segStart, segEnd));
    }

    offset = segEnd;
  }

  if (!sawSos || !sawEoi || width <= 0 || height <= 0) return null;

  if (!metadataStripped) {
    return { width, height, sanitizedBytes: bytes, metadataStripped: false };
  }
  const totalLen = keptSlices.reduce((s, part) => s + part.byteLength, 0);
  const out = new Uint8Array(totalLen);
  let cursor = 0;
  for (const part of keptSlices) {
    out.set(part, cursor);
    cursor += part.byteLength;
  }
  return { width, height, sanitizedBytes: out, metadataStripped: true };
}

/**
 * Validates WebP RIFF container (VP8 / VP8L / VP8X) and strips EXIF & XMP chunks cleanly.
 */
function parseAndStripWebp(bytes: Uint8Array): ParsedImageStructure | null {
  if (bytes.length < 20) return null;
  if (readAscii(bytes, 0, 4) !== 'RIFF' || readAscii(bytes, 8, 4) !== 'WEBP') return null;
  const riffSize = readU32LE(bytes, 4);
  if (riffSize + 8 > bytes.length || riffSize < 12) return null; // Truncated WebP

  const limit = riffSize + 8;
  let offset = 12;
  let width = 0;
  let height = 0;
  let metadataStripped = false;
  const keptChunks: Array<{ fourcc: string; chunk: Uint8Array }> = [];

  while (offset + 8 <= limit) {
    const fourcc = readAscii(bytes, offset, 4);
    const chunkSize = readU32LE(bytes, offset + 4);
    const paddedSize = chunkSize + (chunkSize % 2);
    const chunkEnd = offset + 8 + paddedSize;
    if (offset + 8 + chunkSize > limit) return null; // Truncated chunk

    if (fourcc === 'VP8 ' && chunkSize >= 10) {
      // Lossy VP8 bitstream: frame tag (3) + start code 9D 01 2A (3) + w/h (4)
      const p = offset + 8;
      if (bytes[p + 3] === 0x9d && bytes[p + 4] === 0x01 && bytes[p + 5] === 0x2a) {
        width = readU16LE(bytes, p + 6) & 0x3fff;
        height = readU16LE(bytes, p + 8) & 0x3fff;
      }
    } else if (fourcc === 'VP8L' && chunkSize >= 5) {
      const p = offset + 8;
      if (bytes[p] === 0x2f) {
        const b0 = bytes[p + 1];
        const b1 = bytes[p + 2];
        const b2 = bytes[p + 3];
        const b3 = bytes[p + 4];
        width = 1 + (b0 | ((b1 & 0x3f) << 8));
        height = 1 + (((b1 & 0xc0) >> 6) | (b2 << 2) | ((b3 & 0x0f) << 10));
      }
    } else if (fourcc === 'VP8X' && chunkSize >= 10) {
      const p = offset + 8;
      width = 1 + (bytes[p + 4] | (bytes[p + 5] << 8) | (bytes[p + 6] << 16));
      height = 1 + (bytes[p + 7] | (bytes[p + 8] << 8) | (bytes[p + 9] << 16));
    }

    if (fourcc === 'EXIF' || fourcc === 'XMP ') {
      metadataStripped = true;
    } else {
      keptChunks.push({ fourcc, chunk: bytes.subarray(offset, Math.min(chunkEnd, limit)) });
    }
    offset = chunkEnd;
  }

  if (width <= 0 || height <= 0 || !keptChunks.length) return null;

  if (!metadataStripped) {
    return { width, height, sanitizedBytes: bytes.subarray(0, limit), metadataStripped: false };
  }

  // Rebuild RIFF WebP cleanly, clearing EXIF (bit 3) and XMP (bit 2) flags in VP8X if present
  const payloadLen = 4 + keptChunks.reduce((s, c) => s + c.chunk.byteLength, 0);
  const out = new Uint8Array(8 + payloadLen);
  out.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  out[4] = payloadLen & 0xff;
  out[5] = (payloadLen >>> 8) & 0xff;
  out[6] = (payloadLen >>> 16) & 0xff;
  out[7] = (payloadLen >>> 24) & 0xff;
  out.set([0x57, 0x45, 0x42, 0x50], 8); // WEBP
  let cursor = 12;
  for (const item of keptChunks) {
    const copy = new Uint8Array(item.chunk);
    if (item.fourcc === 'VP8X' && copy.length >= 12) {
      // Clear EXIF (0x08) and XMP (0x04) flag bits in VP8X header byte
      copy[8] = copy[8] & ~(0x08 | 0x04);
    }
    out.set(copy, cursor);
    cursor += copy.byteLength;
  }
  return { width, height, sanitizedBytes: out, metadataStripped: true };
}

/**
 * Optional browser decode verification via createImageBitmap when available (verifies actual
 * renderer decodeability and catches subtle corruption inside compressed pixel streams).
 */
async function verifyBrowserImageDecode(
  bytes: Uint8Array,
  mimeType: SupportedArtworkMimeType
): Promise<{ ok: boolean; width?: number; height?: number }> {
  if (typeof createImageBitmap !== 'function' || typeof Blob === 'undefined') {
    return { ok: true };
  }
  try {
    const blob = new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], {
      type: mimeType,
    });
    const bmp = await createImageBitmap(blob);
    try {
      const w = bmp.width;
      const h = bmp.height;
      if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
        return { ok: false };
      }
      return { ok: true, width: w, height: h };
    } finally {
      bmp.close();
    }
  } catch {
    return { ok: false };
  }
}

/**
 * Generates a bounded-dimension WebP/JPEG thumbnail in browser/WebView environments when available.
 * Returns null safely in headless Node/jsdom without failing the upload or cache pipeline.
 */
export async function generateArtworkThumbnailBytes(
  bytes: Uint8Array,
  mimeType: SupportedArtworkMimeType,
  maxEdgePx = ARTWORK_VALIDATION_LIMITS.thumbMaxEdgePx
): Promise<{ bytes: Uint8Array; mimeType: SupportedArtworkMimeType } | null> {
  if (typeof document === 'undefined' || typeof createImageBitmap !== 'function' || typeof Blob === 'undefined') {
    return null;
  }
  try {
    const blob = new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], {
      type: mimeType,
    });
    const bmp = await createImageBitmap(blob);
    try {
      const maxDim = Math.max(bmp.width, bmp.height);
      if (maxDim <= maxEdgePx && bytes.byteLength <= 64 * 1024) {
        return { bytes, mimeType };
      }
      const scale = Math.min(1, maxEdgePx / Math.max(1, maxDim));
      const w = Math.max(1, Math.round(bmp.width * scale));
      const h = Math.max(1, Math.round(bmp.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(bmp, 0, 0, w, h);
      const outMime: SupportedArtworkMimeType = 'image/jpeg';
      const encoded = await new Promise<Blob | null>((resolve) => canvas.toBlob((b) => resolve(b), outMime, 0.82));
      if (!encoded) return null;
      const ab = await encoded.arrayBuffer();
      return { bytes: new Uint8Array(ab), mimeType: outMime };
    } finally {
      bmp.close();
    }
  } catch {
    return null;
  }
}

/**
 * Validates raw image bytes using actual magic-byte detection, container structure verification,
 * dimension/pixel-bomb bounds, optional browser decode verification, and sensitive metadata stripping.
 */
export async function validateAndSanitizeArtwork(
  input: ArrayBuffer | Uint8Array | Blob,
  opts: {
    maxBytes?: number;
    maxDimensionPx?: number;
    maxTotalPixels?: number;
    skipBrowserDecode?: boolean;
  } = {}
): Promise<ArtworkValidationResult> {
  const maxBytes = opts.maxBytes ?? ARTWORK_VALIDATION_LIMITS.maxRawBytes;
  const maxDimensionPx = opts.maxDimensionPx ?? ARTWORK_VALIDATION_LIMITS.maxDimensionPx;
  const maxTotalPixels = opts.maxTotalPixels ?? ARTWORK_VALIDATION_LIMITS.maxTotalPixels;

  let bytes: Uint8Array;
  try {
    if (ArrayBuffer.isView(input)) {
      bytes = new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    } else if (input instanceof ArrayBuffer || Object.prototype.toString.call(input) === '[object ArrayBuffer]') {
      bytes = new Uint8Array(input as ArrayBuffer);
    } else if (typeof Blob !== 'undefined' && (input instanceof Blob || (typeof (input as Blob).size === 'number' && typeof (input as Blob).slice === 'function'))) {
      const blob = input as Blob;
      if (blob.size > maxBytes) {
        return {
          ok: false,
          code: 'TOO_LARGE',
          error: `Image is too large (${(blob.size / (1024 * 1024)).toFixed(1)} MB). Maximum allowed size is ${(maxBytes / (1024 * 1024)).toFixed(0)} MB.`,
        };
      }
      const ab = await blobToArrayBuffer(blob);
      bytes = new Uint8Array(ab);
    } else {
      return { ok: false, code: 'EMPTY_FILE', error: 'No image data provided.' };
    }
  } catch {
    return { ok: false, code: 'CORRUPT_OR_TRUNCATED', error: 'Could not read image data.' };
  }

  if (bytes.byteLength < ARTWORK_VALIDATION_LIMITS.minBytes) {
    return { ok: false, code: 'EMPTY_FILE', error: 'Image file is empty or too small to be valid artwork.' };
  }
  if (bytes.byteLength > maxBytes) {
    return {
      ok: false,
      code: 'TOO_LARGE',
      error: `Image exceeds the ${(maxBytes / (1024 * 1024)).toFixed(0)} MB artwork size limit.`,
    };
  }

  const detectedMime = detectArtworkMimeFromBytes(bytes);
  if (!detectedMime) {
    return {
      ok: false,
      code: 'UNSUPPORTED_FORMAT',
      error: 'Unsupported image format. Choose a valid JPEG, PNG, or WebP image.',
    };
  }

  let parsed: ParsedImageStructure | null = null;
  if (detectedMime === 'image/png') parsed = parseAndStripPng(bytes);
  else if (detectedMime === 'image/jpeg') parsed = parseAndStripJpeg(bytes);
  else if (detectedMime === 'image/webp') parsed = parseAndStripWebp(bytes);

  if (!parsed) {
    return {
      ok: false,
      code: 'CORRUPT_OR_TRUNCATED',
      error: 'Image appears corrupted or truncated and could not be verified.',
    };
  }

  if (
    parsed.width < 1 ||
    parsed.height < 1 ||
    parsed.width > maxDimensionPx ||
    parsed.height > maxDimensionPx ||
    parsed.width * parsed.height > maxTotalPixels
  ) {
    return {
      ok: false,
      code: 'DIMENSIONS_OUT_OF_RANGE',
      error: `Image dimensions (${parsed.width}×${parsed.height}) exceed safe limits (max ${maxDimensionPx}px per side, ${Math.round(maxTotalPixels / 1_000_000)} MP).`,
    };
  }

  if (!opts.skipBrowserDecode) {
    const decoded = await verifyBrowserImageDecode(parsed.sanitizedBytes, detectedMime);
    if (!decoded.ok) {
      return {
        ok: false,
        code: 'DECODE_FAILED',
        error: 'Image failed renderer decoding and was safely rejected.',
      };
    }
    if (decoded.width && decoded.height) {
      if (
        decoded.width > maxDimensionPx ||
        decoded.height > maxDimensionPx ||
        decoded.width * decoded.height > maxTotalPixels
      ) {
        return {
          ok: false,
          code: 'DIMENSIONS_OUT_OF_RANGE',
          error: `Decoded image dimensions (${decoded.width}×${decoded.height}) exceed safe limits.`,
        };
      }
      parsed.width = decoded.width;
      parsed.height = decoded.height;
    }
  }

  const sanitizedAb = parsed.sanitizedBytes.buffer.slice(
    parsed.sanitizedBytes.byteOffset,
    parsed.sanitizedBytes.byteOffset + parsed.sanitizedBytes.byteLength
  ) as ArrayBuffer;
  const sha256 = await sha256Hex(sanitizedAb);

  return {
    ok: true,
    mimeType: detectedMime,
    ext: mimeToArtworkExt(detectedMime),
    width: parsed.width,
    height: parsed.height,
    sizeBytes: parsed.sanitizedBytes.byteLength,
    sanitizedBytes: parsed.sanitizedBytes,
    sha256,
    metadataStripped: parsed.metadataStripped,
  };
}
