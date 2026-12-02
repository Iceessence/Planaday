import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface BlobMeta {
  hash: string;
  mimeType: string;
  name: string;
  size: number;
  createdAt: string;
  verifiedSha256?: boolean;
}

export type BlobErrorCode =
  | 'INVALID_HASH'
  | 'LEGACY_ID_WRITE_FORBIDDEN'
  | 'HASH_MISMATCH'
  | 'BLOB_CONFLICT'
  | 'BLOB_CORRUPTED';

export class BlobStorageError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: BlobErrorCode,
    message: string
  ) {
    super(message);
    this.name = 'BlobStorageError';
  }
}

function isErrnoCode(err: unknown, codes: string[]): boolean {
  return Boolean(err && typeof err === 'object' && 'code' in err && codes.includes(String((err as { code?: unknown }).code)));
}

export class ServerBlobStore {
  private blobsDir: string;

  constructor(dataDir: string) {
    this.blobsDir = path.join(dataDir, 'blobs');
    fs.mkdirSync(this.blobsDir, { recursive: true });
  }

  /** Accepts 64-char SHA-256 hashes and pre-existing 12..128 hex legacy identifiers for read-only compatibility. */
  private safeReadHash(hash: string): string {
    if (typeof hash !== 'string' || !/^[a-f0-9]{12,128}$/i.test(hash)) {
      throw new BlobStorageError(400, 'INVALID_HASH', 'Invalid blob hash format.');
    }
    return hash.toLowerCase();
  }

  /** Strict content-addressed write validation: new writes MUST use a 64-char SHA-256 hex digest. */
  private safeWriteHash(hash: string): string {
    const safe = this.safeReadHash(hash);
    if (safe.length !== 64) {
      const existingLegacyPath = path.join(this.blobsDir, `${safe}.bin`);
      if (fs.existsSync(existingLegacyPath)) {
        throw new BlobStorageError(
          409,
          'LEGACY_ID_WRITE_FORBIDDEN',
          'Existing legacy attachment identifiers are read-only and cannot be overwritten.'
        );
      }
      throw new BlobStorageError(
        400,
        'LEGACY_ID_WRITE_FORBIDDEN',
        'Attachment uploads require a 64-character SHA-256 content hash.'
      );
    }
    return safe;
  }

  private readMetaOrFallback(metaPath: string, safe: string, size: number): BlobMeta {
    if (fs.existsSync(metaPath)) {
      try {
        return JSON.parse(fs.readFileSync(metaPath, 'utf8')) as BlobMeta;
      } catch {
        // Fall through to synthesized metadata if sidecar is unreadable
      }
    }
    return {
      hash: safe,
      mimeType: 'application/octet-stream',
      name: safe,
      size,
      createdAt: new Date().toISOString(),
      verifiedSha256: safe.length === 64,
    };
  }

  private publishExclusiveFile(tmpPath: string, destPath: string, data: Buffer): 'created' | 'existed' {
    try {
      fs.linkSync(tmpPath, destPath);
      return 'created';
    } catch (err) {
      if (isErrnoCode(err, ['EEXIST'])) {
        return 'existed';
      }
      if (isErrnoCode(err, ['EXDEV', 'EPERM', 'ENOTSUP', 'ENOSYS', 'EACCES'])) {
        try {
          fs.writeFileSync(destPath, data, { flag: 'wx' });
          return 'created';
        } catch (wxErr) {
          if (isErrnoCode(wxErr, ['EEXIST'])) {
            return 'existed';
          }
          throw wxErr;
        }
      }
      throw err;
    }
  }

  /**
   * AUDIT-004 + PD-015: Immutable, content-addressed blob storage.
   * - Requires strict 64-character SHA-256 hashes for all writes (legacy short IDs remain read-only).
   * - Independently verifies SHA-256 over uploaded bytes before touching storage.
   * - Never overwrites an existing blob or its verified metadata sidecar; identical re-uploads are idempotent,
   *   while any conflicting existing bytes fail with 409 Conflict.
   * - Handles concurrent simultaneous uploads atomically via exclusive hard-link / wx publication.
   */
  public putBlob(hash: string, data: Buffer, mimeType: string, name: string): BlobMeta {
    const safe = this.safeWriteHash(hash);
    const computedSha256 = crypto.createHash('sha256').update(data).digest('hex');
    if (computedSha256 !== safe) {
      throw new BlobStorageError(
        400,
        'HASH_MISMATCH',
        `Blob integrity mismatch: advertised ${safe.slice(0, 12)}… != computed ${computedSha256.slice(0, 12)}…`
      );
    }

    const dataPath = path.join(this.blobsDir, `${safe}.bin`);
    const metaPath = path.join(this.blobsDir, `${safe}.json`);

    const verifyExistingOrThrow = (): BlobMeta => {
      const existingData = fs.readFileSync(dataPath);
      const existingSha = crypto.createHash('sha256').update(existingData).digest('hex');
      if (existingSha !== safe || !existingData.equals(data)) {
        throw new BlobStorageError(
          409,
          'BLOB_CONFLICT',
          'Existing stored attachment differs from uploaded bytes and cannot be overwritten.'
        );
      }
      return this.readMetaOrFallback(metaPath, safe, existingData.byteLength);
    };

    // Fast path: blob already exists — verify immutability without rewriting .bin or .json
    if (fs.existsSync(dataPath)) {
      return verifyExistingOrThrow();
    }

    const nonce = crypto.randomBytes(8).toString('hex');
    const tmpDataPath = path.join(this.blobsDir, `.${safe}.${nonce}.bin.tmp`);
    const tmpMetaPath = path.join(this.blobsDir, `.${safe}.${nonce}.json.tmp`);

    const meta: BlobMeta = {
      hash: safe,
      mimeType: (mimeType || 'application/octet-stream').split(';')[0].trim().toLowerCase(),
      name: (name || 'attachment').replace(/[\r\n]/g, '').slice(0, 200),
      size: data.byteLength,
      createdAt: new Date().toISOString(),
      verifiedSha256: true,
    };
    const metaBytes = Buffer.from(JSON.stringify(meta), 'utf8');

    try {
      fs.writeFileSync(tmpDataPath, data);
      const dataOutcome = this.publishExclusiveFile(tmpDataPath, dataPath, data);
      if (dataOutcome === 'existed') {
        return verifyExistingOrThrow();
      }
      fs.writeFileSync(tmpMetaPath, metaBytes);
      const metaOutcome = this.publishExclusiveFile(tmpMetaPath, metaPath, metaBytes);
      if (metaOutcome === 'existed') {
        return this.readMetaOrFallback(metaPath, safe, data.byteLength);
      }
      return meta;
    } finally {
      try { if (fs.existsSync(tmpDataPath)) fs.unlinkSync(tmpDataPath); } catch { /* ignore */ }
      try { if (fs.existsSync(tmpMetaPath)) fs.unlinkSync(tmpMetaPath); } catch { /* ignore */ }
    }
  }

  public getBlob(hash: string): { data: Buffer; meta: BlobMeta } | null {
    const safe = this.safeReadHash(hash);
    const dataPath = path.join(this.blobsDir, `${safe}.bin`);
    const metaPath = path.join(this.blobsDir, `${safe}.json`);
    if (!fs.existsSync(dataPath)) return null;
    const data = fs.readFileSync(dataPath);
    // Verify stored bytes match SHA-256 on read for 64-char SHA-256 blobs
    if (safe.length === 64) {
      const actual = crypto.createHash('sha256').update(data).digest('hex');
      if (actual !== safe) {
        throw new BlobStorageError(500, 'BLOB_CORRUPTED', `Stored blob integrity failure for ${safe.slice(0, 12)}…`);
      }
    }
    const meta = this.readMetaOrFallback(metaPath, safe, data.byteLength);
    return { data, meta };
  }

  public listBlobChecksums(): Array<{ hash: string; size: number; mimeType: string; name: string }> {
    const out: Array<{ hash: string; size: number; mimeType: string; name: string }> = [];
    if (!fs.existsSync(this.blobsDir)) return out;
    for (const f of fs.readdirSync(this.blobsDir)) {
      if (!f.endsWith('.bin') || f.startsWith('.')) continue;
      const hash = f.slice(0, -4);
      const dataPath = path.join(this.blobsDir, f);
      const metaPath = path.join(this.blobsDir, `${hash}.json`);
      try {
        const st = fs.statSync(dataPath);
        const meta = fs.existsSync(metaPath) ? (JSON.parse(fs.readFileSync(metaPath, 'utf8')) as BlobMeta) : null;
        out.push({
          hash,
          size: st.size,
          mimeType: meta?.mimeType || 'application/octet-stream',
          name: meta?.name || hash,
        });
      } catch {
        // skip unreadable entry
      }
    }
    return out;
  }
}
