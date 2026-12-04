import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  compareReleaseVersions, keyIdForPublicKey, preAuthEncoding, UpdateVerificationError, verifyChannelDocument,
  type VerifyChannelOptions,
} from '../src/core/updateSecurity';
import { PRODUCTION_UPDATE_TRUST } from '../src/core/updateTrust';
import { pae } from '../scripts/release/update-signing.mjs';
import {
  channelDocument, DAY, FIXED_NOW, iso, keysetPayload, manifestPayload, testKey,
} from './fixtures/updateChannelFixture';

const root = testKey();
const release = testKey();
const options = (extra: Partial<VerifyChannelOptions> = {}): VerifyChannelOptions => ({
  channel: 'verified', rootKeys: [{ keyid: root.keyid, publicKey: root.publicKey }], now: FIXED_NOW, ...extra,
});
async function code(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    return 'accepted';
  } catch (error) {
    return error instanceof UpdateVerificationError ? error.code : `unexpected:${String(error)}`;
  }
}
const tamper = (doc: ReturnType<typeof channelDocument>, part: 'keyset' | 'manifest', edit: (text: string) => string) => {
  const text = Buffer.from(doc[part].payload, 'base64').toString('utf8');
  return { ...doc, [part]: { ...doc[part], payload: Buffer.from(edit(text), 'utf8').toString('base64') } };
};

describe('Prompt 1.10C signed release metadata', () => {
  it('matches the DSSE pre-authentication encoding produced by the release signer', () => {
    const body = Buffer.from('{"a":1}\n');
    expect(Buffer.from(preAuthEncoding('application/x', body)).equals(pae('application/x', body))).toBe(true);
    expect(Buffer.from(preAuthEncoding('application/x', body)).toString()).toBe('DSSEv1 13 application/x 8 {"a":1}\n');
  });

  it('accepts a valid document signed by Node/OpenSSL and verified by the client library, ignoring unknown fields', async () => {
    const verified = await verifyChannelDocument(channelDocument({ root, release }), options());
    expect(verified.manifest.release.version).toBe('5.0.23');
    expect(verified.manifest.android?.versionCode).toBe(5105);
    expect(verified.manifest.android?.fileName).toBe('Planaday-5.0.23-Android-5105.apk');
    expect(verified.manifest.windows?.authenticodeSigned).toBe(false);
    expect(verified.manifest.docker?.digest).toBe(`sha256:${'e'.repeat(64)}`);
    expect(verified.manifest.release.summary[1]).toBe('<script>alert(1)</script> stays text');
    expect(verified.manifestKeyId).toBe(release.keyid);
    expect(verified.keysetVersion).toBe(1);
    expect(verified.manifestSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(await keyIdForPublicKey(release.publicKey)).toBe(release.keyid);
  });

  it('rejects tampering, wrong keys and invalid signatures', async () => {
    const doc = channelDocument({ root, release });
    expect(await code(verifyChannelDocument(tamper(doc, 'manifest', (t) => t.replace('"5.0.23"', '"5.0.99"')), options()))).toBe('signature_invalid');
    expect(await code(verifyChannelDocument(tamper(doc, 'manifest', (t) => t.replace('c'.repeat(64), 'f'.repeat(64))), options()))).toBe('signature_invalid');
    expect(await code(verifyChannelDocument(tamper(doc, 'keyset', (t) => t.replace('"version": 1', '"version": 2')), options()))).toBe('signature_invalid');
    // Key set signed by an attacker key rather than the built-in root.
    expect(await code(verifyChannelDocument(channelDocument({ root, release, keysetSigner: testKey() }), options()))).toBe('unknown_key');
    // Manifest signed by a key the key set does not list.
    expect(await code(verifyChannelDocument(channelDocument({ root, release, manifestSigner: testKey() }), options()))).toBe('unknown_key');
    // A release key cannot sign a key set.
    expect(await code(verifyChannelDocument(channelDocument({ root, release, keysetSigner: release }), options()))).toBe('unknown_key');
    // Corrupted signature bytes.
    const badSig = { ...doc, manifest: { ...doc.manifest, signatures: [{ keyid: release.keyid, sig: Buffer.alloc(64, 7).toString('base64') }] } };
    expect(await code(verifyChannelDocument(badSig, options()))).toBe('signature_invalid');
    const truncated = { ...doc, manifest: { ...doc.manifest, signatures: [{ keyid: release.keyid, sig: 'AAAA' }] } };
    expect(await code(verifyChannelDocument(truncated, options()))).toBe('signature_invalid');
  });

  it('rejects malformed, incomplete and unsupported metadata', async () => {
    expect(await code(verifyChannelDocument(null, options()))).toBe('invalid_metadata');
    expect(await code(verifyChannelDocument({ format: 'planaday-update-channel' }, options()))).toBe('invalid_metadata');
    expect(await code(verifyChannelDocument({ ...channelDocument({ root, release }), formatVersion: 2 }, options()))).toBe('unsupported_schema');
    expect(await code(verifyChannelDocument(channelDocument({ root, release, manifest: manifestPayload({ schema: 2 }) }), options()))).toBe('unsupported_schema');
    expect(await code(verifyChannelDocument(channelDocument({ root, release, keyset: keysetPayload(release, { schema: 2 }) }), options()))).toBe('unsupported_schema');
    const missing = manifestPayload();
    delete (missing as Record<string, unknown>).release;
    expect(await code(verifyChannelDocument(channelDocument({ root, release, manifest: missing }), options()))).toBe('invalid_metadata');
    expect(await code(verifyChannelDocument(channelDocument({ root, release, manifest: manifestPayload({ sequence: 'x' }) }), options()))).toBe('invalid_metadata');
    const notJson = channelDocument({ root, release });
    expect(await code(verifyChannelDocument({ ...notJson, manifest: { ...notJson.manifest, payload: 'bm90IGpzb24=' } }, options()))).toBe('signature_invalid');
    const wrongType = channelDocument({ root, release });
    expect(await code(verifyChannelDocument({ ...wrongType, manifest: { ...wrongType.manifest, payloadType: 'text/plain' } }, options()))).toBe('invalid_metadata');
  });

  it('enforces freshness, sequence order and key-set rollback protection', async () => {
    const expired = manifestPayload({ issued: iso(FIXED_NOW - 40 * DAY), expires: iso(FIXED_NOW - DAY) });
    expect(await code(verifyChannelDocument(channelDocument({ root, release, manifest: expired }), options()))).toBe('expired');
    const future = manifestPayload({ issued: iso(FIXED_NOW + DAY) });
    expect(await code(verifyChannelDocument(channelDocument({ root, release, manifest: future }), options()))).toBe('not_yet_valid');
    const doc = channelDocument({ root, release });
    const first = await verifyChannelDocument(doc, options());
    // Replaying an older sequence is refused.
    expect(await code(verifyChannelDocument(doc, options({ lastSequence: 4 })))).toBe('rollback');
    // The same document again is fine; a different document with the same sequence is not.
    expect(await code(verifyChannelDocument(doc, options({ lastSequence: 3, lastPayloadSha256: first.manifestSha256 })))).toBe('accepted');
    const conflicting = channelDocument({ root, release, manifest: manifestPayload({ version: '5.0.24' }) });
    expect(await code(verifyChannelDocument(conflicting, options({ lastSequence: 3, lastPayloadSha256: first.manifestSha256 })))).toBe('replay_conflict');
    expect(await code(verifyChannelDocument(doc, options({ minKeysetVersion: 2 })))).toBe('keyset_rollback');
    const oldKeys = keysetPayload(release, { expires: iso(FIXED_NOW - DAY) });
    expect(await code(verifyChannelDocument(channelDocument({ root, release, keyset: oldKeys }), options()))).toBe('expired');
  });

  it('applies key revocation, key validity and channel authorization', async () => {
    const revoked = keysetPayload(release, { version: 2, revokedKeyIds: [release.keyid] });
    expect(await code(verifyChannelDocument(channelDocument({ root, release, keyset: revoked }), options()))).toBe('key_revoked');
    const betaOnly = keysetPayload(release);
    (betaOnly.keys[0] as { channels: string[] }).channels = ['beta'];
    expect(await code(verifyChannelDocument(channelDocument({ root, release, keyset: betaOnly }), options()))).toBe('unauthorized_channel');
    const lapsed = keysetPayload(release);
    (lapsed.keys[0] as { notAfter: string }).notAfter = iso(FIXED_NOW - DAY);
    expect(await code(verifyChannelDocument(channelDocument({ root, release, keyset: lapsed }), options()))).toBe('key_expired');
    const betaManifest = manifestPayload({ channel: 'beta' });
    expect(await code(verifyChannelDocument(channelDocument({ root, release, manifest: betaManifest }), options()))).toBe('wrong_channel');
    // Rotation: a new key set lists the old key as revoked and a new key; the new key's manifests verify.
    const next = testKey();
    const rotated = keysetPayload([next], { version: 2, revokedKeyIds: [release.keyid] });
    expect(await code(verifyChannelDocument(channelDocument({ root, release, keyset: rotated, manifestSigner: next }), options({ minKeysetVersion: 1 })))).toBe('accepted');
  });

  it('only accepts release assets of this repository and tag over HTTPS', async () => {
    const tag = 'v5.0.23-rc.1';
    const elsewhere = manifestPayload();
    (elsewhere.android as { url: string }).url = 'https://example.com/Planaday.apk';
    expect(await code(verifyChannelDocument(channelDocument({ root, release, manifest: elsewhere }), options()))).toBe('invalid_artifact');
    const otherTag = manifestPayload();
    (otherTag.windows as { url: string }).url = `https://github.com/Iceessence/Planaday/releases/download/v5.0.1-rc.1/Planaday.exe`;
    expect(await code(verifyChannelDocument(channelDocument({ root, release, manifest: otherTag }), options()))).toBe('invalid_artifact');
    const query = manifestPayload();
    (query.windows as { url: string }).url = `https://github.com/Iceessence/Planaday/releases/download/${tag}/Planaday.exe?x=1`;
    expect(await code(verifyChannelDocument(channelDocument({ root, release, manifest: query }), options()))).toBe('invalid_artifact');
    const plain = manifestPayload();
    (plain.android as { url: string }).url = `http://github.com/Iceessence/Planaday/releases/download/${tag}/a.apk`;
    expect(await code(verifyChannelDocument(channelDocument({ root, release, manifest: plain }), options()))).toBe('invalid_artifact');
    const traversal = manifestPayload();
    (traversal.android as { url: string }).url = `https://github.com/Iceessence/Planaday/releases/download/${tag}/../x/a.apk`;
    expect(await code(verifyChannelDocument(channelDocument({ root, release, manifest: traversal }), options()))).toBe('invalid_artifact');
    const huge = manifestPayload();
    (huge.windows as { size: number }).size = 10_000_000_000;
    expect(await code(verifyChannelDocument(channelDocument({ root, release, manifest: huge }), options()))).toBe('invalid_artifact');
    const arm = manifestPayload();
    (arm.windows as { arch: string }).arch = 'arm64';
    expect(await code(verifyChannelDocument(channelDocument({ root, release, manifest: arm }), options()))).toBe('invalid_artifact');
    // A loopback test prefix is accepted only when the trust configuration names it.
    const local = 'http://127.0.0.1:4610/releases/download/';
    const test = channelDocument({ root, release, manifest: manifestPayload({}, local) });
    expect(await code(verifyChannelDocument(test, options()))).toBe('invalid_artifact');
    expect(await code(verifyChannelDocument(test, options({ releaseDownloadPrefix: local })))).toBe('accepted');
  });

  it('ships a production key set that the built-in root key verifies', async () => {
    const keyset = JSON.parse(readFileSync('release/update-keys/keyset-v1.dsse.json', 'utf8'));
    const payload = JSON.parse(Buffer.from(keyset.payload, 'base64').toString('utf8'));
    expect(payload.keys.map((k: { keyid: string }) => k.keyid)).toEqual(['e15dc94535de067540b0a934fe52e43f']);
    expect(PRODUCTION_UPDATE_TRUST.rootKeys.map((k) => k.keyid)).toEqual(['3ba077728a1859f83faa33ebc80fefde']);
    expect(await keyIdForPublicKey(PRODUCTION_UPDATE_TRUST.rootKeys[0].publicKey)).toBe('3ba077728a1859f83faa33ebc80fefde');
    // The production key set must verify with the production root; a manifest it does not sign must still fail.
    const doc = { format: 'planaday-update-channel', formatVersion: 1, keyset, manifest: channelDocument({ root, release }).manifest };
    expect(await code(verifyChannelDocument(doc, { channel: 'verified', rootKeys: PRODUCTION_UPDATE_TRUST.rootKeys, now: FIXED_NOW }))).toBe('unknown_key');
    expect(await code(verifyChannelDocument(doc, { channel: 'verified', rootKeys: [{ keyid: root.keyid, publicKey: root.publicKey }], now: FIXED_NOW }))).toBe('unknown_key');
  });

  it('orders release versions numerically', () => {
    expect(compareReleaseVersions('5.0.23', '5.0.22')).toBe(1);
    expect(compareReleaseVersions('5.0.9', '5.0.10')).toBe(-1);
    expect(compareReleaseVersions('5.1.0', '5.0.99')).toBe(1);
    expect(compareReleaseVersions('5.0.22', '5.0.22')).toBe(0);
    expect(compareReleaseVersions('junk', '5.0.1')).toBe(-1);
  });
});
