/**
 * Planaday release-channel metadata verification (Prompt 1.10C).
 *
 * A channel document carries two DSSE v1 envelopes (https://github.com/secure-systems-lab/dsse):
 * - `keyset`, signed by an offline root key that is built into the client, lists the online release keys, the channels
 *   each may sign for, their validity and any revoked key IDs. Its `version` only moves forward.
 * - `manifest`, signed by a release key from that key set, describes one verified release for one channel. Its `sequence`
 *   only moves forward, and `expires` bounds how long a frozen copy can be replayed.
 *
 * Signatures are Ed25519 (RFC 8032, strict verification) over the DSSE pre-authentication encoding of the exact payload
 * bytes, so no JSON canonicalization is involved. Unknown fields are ignored; unknown major schema versions are refused.
 * This module only verifies metadata. Artifact bytes are checked against the verified SHA-256 by the platform code, and
 * Android additionally checks the package name and signing certificate.
 */
import { verifyAsync } from '@noble/ed25519';

export const CHANNEL_DOCUMENT_FORMAT = 'planaday-update-channel';
export const SUPPORTED_CHANNEL_FORMAT_VERSION = 1;
export const KEYSET_PAYLOAD_TYPE = 'application/vnd.planaday.update-keys.v1+json';
export const MANIFEST_PAYLOAD_TYPE = 'application/vnd.planaday.release-channel.v1+json';
export const SUPPORTED_KEYSET_SCHEMA = 1;
export const SUPPORTED_MANIFEST_SCHEMA = 1;
/** Tolerated difference between the publisher's clock and this device. */
export const MAX_CLOCK_SKEW_MS = 10 * 60 * 1000;
/** Largest artifact any channel may describe. */
export const MAX_ARTIFACT_BYTES = 600 * 1024 * 1024;
export const RELEASE_REPOSITORY = 'Iceessence/Planaday';
export const RELEASE_DOWNLOAD_PREFIX = `https://github.com/${RELEASE_REPOSITORY}/releases/download/`;
export const DOCKER_REPOSITORY = 'ghcr.io/iceessence/planaday';

/** Channels known to the architecture. Only `verified` is offered today. */
export type UpdateChannelId = 'verified' | 'beta' | 'experimental' | 'stable';
export const SUPPORTED_UPDATE_CHANNELS: readonly UpdateChannelId[] = ['verified'];

export interface DsseSignature { keyid: string; sig: string }
export interface DsseEnvelope { payloadType: string; payload: string; signatures: DsseSignature[] }
export interface TrustedKey { keyid: string; publicKey: string }

export type UpdateVerificationCode =
  | 'invalid_metadata'
  | 'unsupported_schema'
  | 'signature_invalid'
  | 'unknown_key'
  | 'key_revoked'
  | 'key_expired'
  | 'unauthorized_channel'
  | 'wrong_channel'
  | 'expired'
  | 'not_yet_valid'
  | 'keyset_rollback'
  | 'rollback'
  | 'replay_conflict'
  | 'invalid_artifact';

export class UpdateVerificationError extends Error {
  readonly code: UpdateVerificationCode;
  constructor(code: UpdateVerificationCode, message: string) {
    super(message);
    this.name = 'UpdateVerificationError';
    this.code = code;
  }
}

export interface ReleaseKeyEntry {
  keyid: string;
  role: 'release';
  algorithm: 'ed25519';
  publicKey: string;
  channels: UpdateChannelId[];
  notBefore: string | null;
  notAfter: string;
}

export interface UpdateKeyset {
  schema: number;
  version: number;
  issued: string;
  expires: string;
  keys: ReleaseKeyEntry[];
  revokedKeyIds: string[];
}

export interface AndroidArtifact {
  packageId: string;
  versionCode: number;
  minSdk: number;
  abis: string[];
  certificateSha256: string;
  url: string;
  size: number;
  sha256: string;
  fileName: string;
}

export interface WindowsArtifact {
  arch: 'x64';
  format: 'portable';
  url: string;
  size: number;
  sha256: string;
  fileName: string;
  authenticodeSigned: boolean;
}

export interface DockerArtifact {
  repository: string;
  versionTag: string;
  digest: string;
  platform: string;
  channelTag: string | null;
}

export interface ReleaseManifest {
  schema: number;
  channel: UpdateChannelId;
  sequence: number;
  issued: string;
  expires: string;
  release: {
    version: string;
    tag: string;
    prerelease: boolean;
    publishedAt: string;
    sourceCommit: string;
    notesUrl: string;
    summary: string[];
  };
  android: AndroidArtifact | null;
  windows: WindowsArtifact | null;
  docker: DockerArtifact | null;
  compatibility: {
    minServerVersion: string | null;
    minClientVersion: string | null;
    updateServerFirst: boolean;
    syncProtocolVersion: number | null;
    verifiedUpgradeFrom: { android: string[]; windows: string[]; docker: string[] };
    notes: string[];
  };
  migration: { schemaChanges: boolean; notes: string[] };
  backup: { recommended: boolean; notes: string[] };
  limitations: string[];
  provenance: { nativeRun: string | null; dockerRun: string | null; checksumsUrl: string | null; provenanceUrl: string | null };
}

export interface VerifyChannelOptions {
  channel: UpdateChannelId;
  rootKeys: readonly TrustedKey[];
  /** Milliseconds since the epoch; defaults to Date.now(). */
  now?: number;
  /** Highest key-set version this device has accepted (rollback floor). */
  minKeysetVersion?: number;
  /** Highest manifest sequence this device has accepted, with the SHA-256 of that payload. */
  lastSequence?: number;
  lastPayloadSha256?: string | null;
  /** Where release assets must live. Production: GitHub release downloads of this repository. */
  releaseDownloadPrefix?: string;
}

export interface VerifiedChannel {
  keyset: UpdateKeyset;
  manifest: ReleaseManifest;
  keysetVersion: number;
  sequence: number;
  manifestSha256: string;
  manifestKeyId: string;
}

// ---------------------------------------------------------------------------------------------------------------------
// Encoding helpers (no Node-only APIs, so the same code runs in Android WebView, Windows and the browser).

const B64 = /^[A-Za-z0-9+/]*={0,2}$/;

export function base64ToBytes(value: string): Uint8Array {
  if (typeof value !== 'string' || value.length % 4 !== 0 || !B64.test(value)) {
    throw new UpdateVerificationError('invalid_metadata', 'Invalid base64 value.');
  }
  const binary = atob(value);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

const utf8 = new TextEncoder();

/** DSSE pre-authentication encoding. */
export function preAuthEncoding(payloadType: string, body: Uint8Array): Uint8Array {
  const type = utf8.encode(payloadType);
  const head = utf8.encode(`DSSEv1 ${type.length} `);
  const mid = utf8.encode(` ${body.length} `);
  const out = new Uint8Array(head.length + type.length + mid.length + body.length);
  out.set(head, 0);
  out.set(type, head.length);
  out.set(mid, head.length + type.length);
  out.set(body, head.length + type.length + mid.length);
  return out;
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as unknown as ArrayBuffer));
  return [...digest].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Key ID: first 16 bytes of SHA-256 over the raw 32-byte public key, hex. Matches scripts/release/update-signing.mjs. */
export async function keyIdForPublicKey(publicKey: string): Promise<string> {
  return (await sha256Hex(base64ToBytes(publicKey))).slice(0, 32);
}

// ---------------------------------------------------------------------------------------------------------------------
// Shape validation

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const fail = (message: string): never => { throw new UpdateVerificationError('invalid_metadata', message); };

function str(o: Json, key: string, max = 300, pattern?: RegExp): string {
  const v = o[key];
  if (typeof v !== 'string' || !v || v.length > max || (pattern && !pattern.test(v))) fail(`Invalid ${key}.`);
  return v as string;
}
function optStr(o: Json, key: string, max = 300, pattern?: RegExp): string | null {
  return o[key] === undefined || o[key] === null ? null : str(o, key, max, pattern);
}
function int(o: Json, key: string, min: number, max: number): number {
  const v = o[key];
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) fail(`Invalid ${key}.`);
  return v as number;
}
function bool(o: Json, key: string, fallback: boolean): boolean {
  return typeof o[key] === 'boolean' ? (o[key] as boolean) : fallback;
}
function textList(v: unknown, maxItems = 20, maxLength = 400): string[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.length > maxItems) fail('Invalid text list.');
  return (v as unknown[]).map((item) => {
    if (typeof item !== 'string' || item.length > maxLength) fail('Invalid text entry.');
    // Plain text only: strip control characters. Rendering code never interprets markup.
    return (item as string).replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, '').trim();
  }).filter(Boolean);
}
function versionList(v: unknown): string[] {
  return textList(v, 60, 20).filter((x) => VERSION.test(x));
}

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
const HEX64 = /^[a-f0-9]{64}$/;
const COMMIT = /^[a-f0-9]{40}$/;
const KEYID = /^[a-f0-9]{32}$/;
const DIGEST = /^sha256:[a-f0-9]{64}$/;
const TAG = /^v\d{1,4}\.\d{1,4}\.\d{1,4}(?:-rc\.\d{1,4})?$/;

function time(o: Json, key: string): string {
  const v = str(o, key, 40, ISO);
  if (!Number.isFinite(Date.parse(v))) fail(`Invalid ${key}.`);
  return v;
}

function parseEnvelope(value: unknown, payloadType: string): { envelope: DsseEnvelope; payload: Uint8Array } {
  if (!isObject(value)) fail('Missing signed envelope.');
  const o = value as Json;
  if (o.payloadType !== payloadType) fail('Unexpected payload type.');
  const payloadText = str(o, 'payload', 200_000);
  const payload = base64ToBytes(payloadText);
  if (!Array.isArray(o.signatures) || !o.signatures.length || o.signatures.length > 8) fail('Missing signatures.');
  const signatures = (o.signatures as unknown[]).map((s) => {
    if (!isObject(s)) fail('Invalid signature entry.');
    const entry = s as Json;
    return { keyid: str(entry, 'keyid', 64, KEYID), sig: str(entry, 'sig', 200) };
  });
  return { envelope: { payloadType, payload: payloadText, signatures }, payload };
}

function parseJsonPayload(payload: Uint8Array): Json {
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(payload));
  } catch {
    fail('Signed payload is not JSON.');
  }
  if (!isObject(parsed)) fail('Signed payload is not an object.');
  return parsed as Json;
}

async function verifyOneOf(
  envelope: DsseEnvelope, payload: Uint8Array, keys: ReadonlyMap<string, Uint8Array>,
): Promise<string> {
  const message = preAuthEncoding(envelope.payloadType, payload);
  let sawKnownKey = false;
  for (const signature of envelope.signatures) {
    const key = keys.get(signature.keyid);
    if (!key) continue;
    sawKnownKey = true;
    let sig: Uint8Array;
    try {
      sig = base64ToBytes(signature.sig);
    } catch {
      continue;
    }
    if (sig.length !== 64) continue;
    try {
      if (await verifyAsync(sig, message, key, { zip215: false })) return signature.keyid;
    } catch {
      // Malformed point or signature: treat as invalid and keep looking.
    }
  }
  throw sawKnownKey
    ? new UpdateVerificationError('signature_invalid', 'The release information signature is not valid.')
    : new UpdateVerificationError('unknown_key', 'The release information is not signed by a trusted key.');
}

function rawKey(publicKey: string): Uint8Array {
  const raw = base64ToBytes(publicKey);
  if (raw.length !== 32) fail('Invalid public key.');
  return raw;
}

function parseKeyset(o: Json): UpdateKeyset {
  if (o.type !== 'planaday-update-keys') fail('Not a Planaday key set.');
  const schema = int(o, 'schema', 1, 1000);
  if (schema !== SUPPORTED_KEYSET_SCHEMA) {
    throw new UpdateVerificationError('unsupported_schema', 'This key set needs a newer version of Planaday.');
  }
  if (!Array.isArray(o.keys) || o.keys.length > 16) fail('Invalid key list.');
  const keys: ReleaseKeyEntry[] = [];
  for (const k of o.keys as unknown[]) {
    if (!isObject(k)) fail('Invalid key entry.');
    const entry = k as Json;
    // Unknown roles or algorithms are ignored so later key sets can add them.
    if (entry.role !== 'release' || entry.algorithm !== 'ed25519') continue;
    const channels = Array.isArray(entry.channels)
      ? (entry.channels as unknown[]).filter((c): c is UpdateChannelId => c === 'verified' || c === 'beta' || c === 'experimental' || c === 'stable')
      : [];
    const publicKey = str(entry, 'publicKey', 60);
    rawKey(publicKey);
    keys.push({
      keyid: str(entry, 'keyid', 64, KEYID), role: 'release', algorithm: 'ed25519', publicKey, channels,
      notBefore: entry.notBefore === undefined || entry.notBefore === null ? null : time(entry, 'notBefore'),
      notAfter: time(entry, 'notAfter'),
    });
  }
  const revoked = Array.isArray(o.revokedKeyIds)
    ? (o.revokedKeyIds as unknown[]).filter((x): x is string => typeof x === 'string' && KEYID.test(x))
    : [];
  return { schema, version: int(o, 'version', 1, 1_000_000), issued: time(o, 'issued'), expires: time(o, 'expires'), keys, revokedKeyIds: revoked };
}

/** Plain HTTP is accepted only for loopback or emulator-host test prefixes, never for the production prefix. */
function securePrefix(prefix: string): boolean {
  return prefix.startsWith('https://') ||
    (prefix !== RELEASE_DOWNLOAD_PREFIX && /^http:\/\/(127\.0\.0\.1|localhost|10\.0\.2\.2)(:\d+)?\//.test(prefix));
}

function releaseUrl(o: Json, key: string, tag: string, prefix: string): string {
  const url = str(o, key, 400);
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new UpdateVerificationError('invalid_artifact', 'Invalid download address.');
  }
  const expectedPrefix = `${prefix}${tag}/`;
  if (!securePrefix(prefix) || parsed.username || parsed.password || parsed.search || parsed.hash ||
    !url.startsWith(expectedPrefix) || url.slice(expectedPrefix.length).includes('/')) {
    throw new UpdateVerificationError('invalid_artifact', 'Download address is not a Planaday release asset.');
  }
  return url;
}

function artifactSize(o: Json): number {
  const size = o.size;
  if (typeof size !== 'number' || !Number.isInteger(size) || size <= 0 || size > MAX_ARTIFACT_BYTES) {
    throw new UpdateVerificationError('invalid_artifact', 'Invalid download size.');
  }
  return size;
}

function parseManifest(o: Json, prefix: string): ReleaseManifest {
  if (o.type !== 'planaday-release') fail('Not a Planaday release manifest.');
  const schema = int(o, 'schema', 1, 1000);
  if (schema !== SUPPORTED_MANIFEST_SCHEMA) {
    throw new UpdateVerificationError('unsupported_schema', 'This release needs a newer version of Planaday to read its details.');
  }
  const channel = str(o, 'channel', 20) as UpdateChannelId;
  if (!isObject(o.release)) fail('Missing release.');
  const r = o.release as Json;
  const tag = str(r, 'tag', 40, TAG);
  const version = str(r, 'version', 20, VERSION);
  if (!tag.startsWith(`v${version}`)) fail('Release tag does not match its version.');
  const release = {
    version, tag,
    prerelease: bool(r, 'prerelease', true),
    publishedAt: time(r, 'publishedAt'),
    sourceCommit: str(r, 'sourceCommit', 40, COMMIT),
    notesUrl: (() => {
      const url = str(r, 'notesUrl', 300);
      if (url !== `https://github.com/${RELEASE_REPOSITORY}/releases/tag/${tag}`) fail('Unexpected release notes address.');
      return url;
    })(),
    summary: textList(r.summary, 12, 300),
  };

  let android: AndroidArtifact | null = null;
  if (o.android !== undefined && o.android !== null) {
    if (!isObject(o.android)) fail('Invalid Android entry.');
    const a = o.android as Json;
    const url = releaseUrl(a, 'url', tag, prefix);
    android = {
      packageId: str(a, 'packageId', 100, /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/),
      versionCode: int(a, 'versionCode', 1, 2_100_000_000),
      minSdk: int(a, 'minSdk', 1, 100),
      abis: textList(a.abis, 8, 20),
      certificateSha256: str(a, 'certificateSha256', 64, HEX64),
      url, size: artifactSize(a), sha256: str(a, 'sha256', 64, HEX64),
      fileName: url.slice(url.lastIndexOf('/') + 1),
    };
    if (!/\.apk$/.test(android.fileName)) throw new UpdateVerificationError('invalid_artifact', 'Android download is not an APK.');
  }

  let windows: WindowsArtifact | null = null;
  if (o.windows !== undefined && o.windows !== null) {
    if (!isObject(o.windows)) fail('Invalid Windows entry.');
    const w = o.windows as Json;
    if (w.arch !== 'x64' || (w.format !== undefined && w.format !== 'portable')) {
      throw new UpdateVerificationError('invalid_artifact', 'Unsupported Windows package.');
    }
    const url = releaseUrl(w, 'url', tag, prefix);
    windows = {
      arch: 'x64', format: 'portable', url, size: artifactSize(w), sha256: str(w, 'sha256', 64, HEX64),
      fileName: url.slice(url.lastIndexOf('/') + 1), authenticodeSigned: bool(w, 'authenticodeSigned', false),
    };
    if (!/\.exe$/.test(windows.fileName)) throw new UpdateVerificationError('invalid_artifact', 'Windows download is not an executable.');
  }

  let docker: DockerArtifact | null = null;
  if (o.docker !== undefined && o.docker !== null) {
    if (!isObject(o.docker)) fail('Invalid Docker entry.');
    const d = o.docker as Json;
    const repository = str(d, 'repository', 100);
    if (repository !== DOCKER_REPOSITORY) throw new UpdateVerificationError('invalid_artifact', 'Unexpected image repository.');
    docker = {
      repository, versionTag: str(d, 'versionTag', 20, VERSION), digest: str(d, 'digest', 80, DIGEST),
      platform: str(d, 'platform', 40, /^linux\/(amd64|arm64)$/),
      channelTag: optStr(d, 'channelTag', 30, /^[a-z][a-z0-9-]{1,29}$/),
    };
  }

  const c = isObject(o.compatibility) ? (o.compatibility as Json) : {};
  const from = isObject(c.verifiedUpgradeFrom) ? (c.verifiedUpgradeFrom as Json) : {};
  const m = isObject(o.migration) ? (o.migration as Json) : {};
  const b = isObject(o.backup) ? (o.backup as Json) : {};
  const p = isObject(o.provenance) ? (o.provenance as Json) : {};
  const runUrl = (key: string) => optStr(p, key, 200, /^https:\/\/github\.com\/Iceessence\/Planaday\/actions\/runs\/\d+$/);
  const assetUrl = (key: string) => optStr(p, key, 300, new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}${tag.replace(/\./g, '\\.')}/[A-Za-z0-9._-]+$`));

  return {
    schema, channel,
    sequence: int(o, 'sequence', 1, 2_000_000_000),
    issued: time(o, 'issued'),
    expires: time(o, 'expires'),
    release, android, windows, docker,
    compatibility: {
      minServerVersion: optStr(c, 'minServerVersion', 20, VERSION),
      minClientVersion: optStr(c, 'minClientVersion', 20, VERSION),
      updateServerFirst: bool(c, 'updateServerFirst', true),
      syncProtocolVersion: typeof c.syncProtocolVersion === 'number' && Number.isInteger(c.syncProtocolVersion) ? c.syncProtocolVersion : null,
      verifiedUpgradeFrom: { android: versionList(from.android), windows: versionList(from.windows), docker: versionList(from.docker) },
      notes: textList(c.notes, 12, 400),
    },
    migration: { schemaChanges: bool(m, 'schemaChanges', false), notes: textList(m.notes, 12, 400) },
    backup: { recommended: bool(b, 'recommended', true), notes: textList(b.notes, 8, 400) },
    limitations: textList(o.limitations, 20, 400),
    provenance: { nativeRun: runUrl('nativeRun'), dockerRun: runUrl('dockerRun'), checksumsUrl: assetUrl('checksumsUrl'), provenanceUrl: assetUrl('provenanceUrl') },
  };
}

/**
 * Verify a channel document. Throws UpdateVerificationError; never returns partially trusted data.
 * Callers persist `keysetVersion`, `sequence` and `manifestSha256` after accepting a result, and pass them back next time.
 */
export async function verifyChannelDocument(document: unknown, options: VerifyChannelOptions): Promise<VerifiedChannel> {
  const now = options.now ?? Date.now();
  if (!isObject(document) || document.format !== CHANNEL_DOCUMENT_FORMAT) fail('Not a Planaday update channel document.');
  const doc = document as Json;
  const formatVersion = doc.formatVersion;
  if (typeof formatVersion !== 'number' || !Number.isInteger(formatVersion)) fail('Missing format version.');
  if (formatVersion !== SUPPORTED_CHANNEL_FORMAT_VERSION) {
    throw new UpdateVerificationError('unsupported_schema', 'The update channel uses a newer format. Download the update manually.');
  }

  // 1. Key set, signed by a built-in root key.
  const rootKeys = new Map<string, Uint8Array>();
  for (const k of options.rootKeys) rootKeys.set(k.keyid, rawKey(k.publicKey));
  const keysetEnvelope = parseEnvelope(doc.keyset, KEYSET_PAYLOAD_TYPE);
  await verifyOneOf(keysetEnvelope.envelope, keysetEnvelope.payload, rootKeys);
  const keyset = parseKeyset(parseJsonPayload(keysetEnvelope.payload));
  if (keyset.version < (options.minKeysetVersion ?? 1)) {
    throw new UpdateVerificationError('keyset_rollback', 'The release keys are older than ones this device already trusts.');
  }
  if (Date.parse(keyset.expires) <= now) {
    throw new UpdateVerificationError('expired', 'The release signing keys have expired. Check the device clock or download manually.');
  }

  // 2. Manifest, signed by a release key that the key set authorizes for this channel right now.
  const manifestEnvelope = parseEnvelope(doc.manifest, MANIFEST_PAYLOAD_TYPE);
  const releaseKeys = new Map<string, Uint8Array>();
  const unusable = new Map<string, UpdateVerificationCode>();
  for (const key of keyset.keys) {
    if (keyset.revokedKeyIds.includes(key.keyid)) unusable.set(key.keyid, 'key_revoked');
    else if (!key.channels.includes(options.channel)) unusable.set(key.keyid, 'unauthorized_channel');
    else if (Date.parse(key.notAfter) <= now || (key.notBefore && Date.parse(key.notBefore) - MAX_CLOCK_SKEW_MS > now)) unusable.set(key.keyid, 'key_expired');
    else releaseKeys.set(key.keyid, rawKey(key.publicKey));
  }
  const usableSigner = manifestEnvelope.envelope.signatures.some((s) => releaseKeys.has(s.keyid));
  if (!usableSigner) {
    const reason = manifestEnvelope.envelope.signatures.map((s) => unusable.get(s.keyid)).find(Boolean);
    if (reason) throw new UpdateVerificationError(reason, reason === 'key_revoked'
      ? 'The release was signed with a revoked key.'
      : reason === 'unauthorized_channel' ? 'The signing key is not authorized for this channel.' : 'The release signing key is not valid now.');
  }
  const manifestKeyId = await verifyOneOf(manifestEnvelope.envelope, manifestEnvelope.payload, releaseKeys);
  const manifest = parseManifest(parseJsonPayload(manifestEnvelope.payload), options.releaseDownloadPrefix ?? RELEASE_DOWNLOAD_PREFIX);
  if (manifest.channel !== options.channel) {
    throw new UpdateVerificationError('wrong_channel', 'The release information is for a different channel.');
  }
  if (Date.parse(manifest.issued) - MAX_CLOCK_SKEW_MS > now) {
    throw new UpdateVerificationError('not_yet_valid', 'The release information is dated in the future. Check the device clock.');
  }
  if (Date.parse(manifest.expires) <= now) {
    throw new UpdateVerificationError('expired', 'The release information has expired. Planaday will try again later.');
  }
  const manifestSha256 = await sha256Hex(manifestEnvelope.payload);
  const lastSequence = options.lastSequence ?? 0;
  if (manifest.sequence < lastSequence) {
    throw new UpdateVerificationError('rollback', 'Older release information was offered after newer information. It was ignored.');
  }
  if (manifest.sequence === lastSequence && options.lastPayloadSha256 && options.lastPayloadSha256 !== manifestSha256) {
    throw new UpdateVerificationError('replay_conflict', 'Two different releases claim the same sequence. It was ignored.');
  }
  return { keyset, manifest, keysetVersion: keyset.version, sequence: manifest.sequence, manifestSha256, manifestKeyId };
}

/** Numeric comparison of X.Y.Z versions; non-matching input sorts lowest. */
export function compareReleaseVersions(a: string | null | undefined, b: string | null | undefined): number {
  const parse = (v: string | null | undefined) => (typeof v === 'string' && VERSION.test(v) ? v.split('.').map(Number) : null);
  const x = parse(a);
  const y = parse(b);
  if (!x || !y) return x ? 1 : y ? -1 : 0;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  return 0;
}
