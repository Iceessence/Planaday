// Disposable signing keys and channel documents for Prompt 1.10C tests. Never used for real releases.
import { generateKeyPairSync, type KeyObject } from 'node:crypto';
import {
  KEYSET_PAYLOAD_TYPE, MANIFEST_PAYLOAD_TYPE, keyIdFor, rawPublicKey, signEnvelope,
} from '../../scripts/release/update-signing.mjs';

export interface TestKey { privateKey: KeyObject; keyid: string; publicKey: string }

export function testKey(): TestKey {
  const { privateKey } = generateKeyPairSync('ed25519');
  const raw = rawPublicKey(privateKey);
  return { privateKey, keyid: keyIdFor(raw), publicKey: raw.toString('base64') };
}

export const DAY = 24 * 60 * 60 * 1000;
export const FIXED_NOW = Date.parse('2026-12-10T12:00:00Z');
export const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');

export function keysetPayload(release: TestKey | TestKey[], overrides: Record<string, unknown> = {}) {
  const keys = (Array.isArray(release) ? release : [release]).map((k) => ({
    keyid: k.keyid, role: 'release', algorithm: 'ed25519', publicKey: k.publicKey, channels: ['verified'],
    notBefore: iso(FIXED_NOW - 30 * DAY), notAfter: iso(FIXED_NOW + 365 * DAY),
  }));
  return {
    schema: 1, type: 'planaday-update-keys', version: 1, issued: iso(FIXED_NOW - 30 * DAY),
    expires: iso(FIXED_NOW + 3 * 365 * DAY), keys, revokedKeyIds: [], ...overrides,
  };
}

export const RELEASE_PREFIX = 'https://github.com/Iceessence/Planaday/releases/download/';

export function manifestPayload(overrides: Record<string, unknown> = {}, prefix = RELEASE_PREFIX) {
  const version = (overrides.version as string) ?? '5.0.23';
  const tag = `v${version}-rc.1`;
  const code = (overrides.versionCode as number) ?? 5105;
  const base = {
    schema: 1,
    type: 'planaday-release',
    channel: 'verified',
    sequence: 3,
    issued: iso(FIXED_NOW - DAY),
    expires: iso(FIXED_NOW + 29 * DAY),
    release: {
      version, tag, prerelease: true, publishedAt: iso(FIXED_NOW - DAY),
      sourceCommit: 'a'.repeat(40), notesUrl: `https://github.com/Iceessence/Planaday/releases/tag/${tag}`,
      summary: ['Software Updates in Settings.', '<script>alert(1)</script> stays text'],
    },
    android: {
      packageId: 'com.dayplana.planner', versionCode: code, minSdk: 23, abis: ['universal'],
      certificateSha256: 'b380fd469c79a81e352df0da09117257435851bfb1f9195f5127fac83d2228c9',
      url: `${prefix}${tag}/Planaday-${version}-Android-${code}.apk`, size: 6_100_000, sha256: 'c'.repeat(64),
    },
    windows: {
      arch: 'x64', format: 'portable', url: `${prefix}${tag}/Planaday-${version}-Windows-x64-Portable.exe`,
      size: 96_000_000, sha256: 'd'.repeat(64), authenticodeSigned: false,
    },
    docker: {
      repository: 'ghcr.io/iceessence/planaday', versionTag: version, digest: `sha256:${'e'.repeat(64)}`,
      platform: 'linux/amd64', channelTag: 'verified',
    },
    compatibility: {
      minServerVersion: '5.0.16', minClientVersion: '5.0.16', updateServerFirst: true, syncProtocolVersion: 2,
      verifiedUpgradeFrom: { android: ['5.0.20', '5.0.22'], windows: ['5.0.22'], docker: ['5.0.16', '5.0.22'] },
      notes: ['Update the server first.'],
    },
    migration: { schemaChanges: false, notes: [] },
    backup: { recommended: true, notes: ['Create a Full ZIP backup first.'] },
    limitations: ['Android asks you to confirm each installation.'],
    provenance: {
      nativeRun: 'https://github.com/Iceessence/Planaday/actions/runs/1', dockerRun: 'https://github.com/Iceessence/Planaday/actions/runs/2',
      checksumsUrl: `${prefix}${tag}/SHA256SUMS.txt`, provenanceUrl: `${prefix}${tag}/provenance.json`,
    },
    futureField: { ignored: true },
  };
  const { version: _v, versionCode: _c, ...rest } = overrides;
  return { ...base, ...rest };
}

const bytes = (value: unknown) => Buffer.from(`${JSON.stringify(value, null, 2)}\n`, 'utf8');

export function channelDocument(opts: {
  root: TestKey; release: TestKey; keyset?: Record<string, unknown>; manifest?: Record<string, unknown>;
  manifestSigner?: TestKey; keysetSigner?: TestKey;
}) {
  const keyset = opts.keyset ?? keysetPayload(opts.release);
  const manifest = opts.manifest ?? manifestPayload();
  return {
    format: 'planaday-update-channel',
    formatVersion: 1,
    keyset: signEnvelope(KEYSET_PAYLOAD_TYPE, bytes(keyset), (opts.keysetSigner ?? opts.root).privateKey),
    manifest: signEnvelope(MANIFEST_PAYLOAD_TYPE, bytes(manifest), (opts.manifestSigner ?? opts.release).privateKey),
  };
}
