// @vitest-environment node
// Prompt 1.10C: the verified-channel promotion tool (scripts/release/verified-channel.mjs). It cross-checks a published
// release before anything is signed, builds the manifest clients verify, and re-issues it for freshness.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as security from '../src/core/updateSecurity';
import { KEYSET_PAYLOAD_TYPE, signEnvelope } from '../scripts/release/update-signing.mjs';
import {
  ANDROID_CERT_SHA256, CHANNEL_ASSET, PHYSICAL_TESTING_PENDING, RELEASE_PREFIX, buildManifest, collectReleaseFacts, manifestBytes, manifestFromChannel, parseBadging,
  parseKeyValue, parseSha256Sums, parseSignerCertificates, refreshManifest, sha256, verifyChannel,
} from '../scripts/release/verified-channel.mjs';
import { DAY, FIXED_NOW, iso, keysetPayload, testKey, type TestKey } from './fixtures/updateChannelFixture';

const VERSION = '5.0.23';
const TAG = 'v5.0.23-rc.1';
const CODE = 5105;
const COMMIT = '0123456789abcdef0123456789abcdef01234567';
const DIGEST = `sha256:${'e'.repeat(64)}`;
const APK = `Planaday-${VERSION}-Android-${CODE}.apk`;
const EXE = `Planaday-${VERSION}-Windows-x64-Portable.exe`;
const NATIVE_RUN = 'https://github.com/Iceessence/Planaday/actions/runs/47300000001';
const DOCKER_RUN = 'https://github.com/Iceessence/Planaday/actions/runs/47300000002';

const BADGING = `package: name='com.dayplana.planner' versionCode='${CODE}' versionName='${VERSION}' platformBuildVersionName='16'\nsdkVersion:'23'\ntargetSdkVersion:'36'\napplication-label:'Planaday'\n`;
const CERTS = `Signer #1 certificate DN: CN=Planaday\nSigner #1 certificate SHA-256 digest: ${ANDROID_CERT_SHA256}\nSigner #1 certificate SHA-1 digest: ${'1'.repeat(40)}\n`;

const INPUT = {
  version: VERSION,
  summary: ['Software Updates in Settings.', 'Verified Docker channel for one-click Dockge updates.'],
  compatibility: {
    minServerVersion: '5.0.16', minClientVersion: '5.0.16', updateServerFirst: true, syncProtocolVersion: 2,
    verifiedUpgradeFrom: { android: ['5.0.22'], windows: ['5.0.22'], docker: ['5.0.16', '5.0.19', '5.0.20', '5.0.22'] },
    notes: ['Update the server first, then the apps.'],
  },
  migration: { schemaChanges: false, notes: [] },
  backup: { recommended: true, notes: ['Create a Full ZIP backup first.'] },
  limitations: ['Android asks you to confirm every installation.'],
};

function releaseFiles(edit: (files: Record<string, string | Buffer>) => void = () => {}) {
  const apk = Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), Buffer.alloc(5000, 1)]);
  const exe = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(8000, 2)]);
  const files: Record<string, string | Buffer> = {
    [APK]: apk,
    [EXE]: exe,
    'android-build-info.txt': `ApplicationId=com.dayplana.planner\nVersionName=${VERSION}\nVersionCode=${CODE}\nCertificateSHA256=${ANDROID_CERT_SHA256}\nReleaseSigned=true\nSourceCommit=${COMMIT}\nBuild=47300000001.1\n`,
    'docker-image.txt': `PLANADAY_IMAGE=ghcr.io/iceessence/planaday@${DIGEST}\nVersionTag=ghcr.io/iceessence/planaday:${VERSION}\nCommitTag=ghcr.io/iceessence/planaday:sha-0123456\nSourceCommit=${COMMIT}\nPlatform=linux/amd64\nIsolatedChecks=10/10\nAnonymousPull=verified\nLatestModified=false\nWorkflowRun=${DOCKER_RUN}\n`,
    'provenance.json': `﻿${JSON.stringify({
      version: VERSION, tag: TAG, prerelease: true, prompt: '1.10C', sourceCommit: COMMIT, branch: 'main',
      android: { file: APK, applicationId: 'com.dayplana.planner', versionName: VERSION, versionCode: CODE, certificateSha256: ANDROID_CERT_SHA256, sha256: sha256(apk), workflowRun: NATIVE_RUN },
      windows: { file: EXE, version: VERSION, sha256: sha256(exe), workflowRun: NATIVE_RUN },
      docker: { image: `ghcr.io/iceessence/planaday@${DIGEST}`, digest: DIGEST, platform: 'linux/amd64', workflowRun: DOCKER_RUN },
    }, null, 4)}`,
  };
  edit(files);
  const map = new Map<string, Buffer>(Object.entries(files).map(([k, v]) => [k, Buffer.isBuffer(v) ? v : Buffer.from(v, 'utf8')]));
  if (!map.has('SHA256SUMS.txt')) {
    map.set('SHA256SUMS.txt', Buffer.from([...map].map(([name, bytes]) => `${sha256(bytes)}  ${name}`).join('\n') + '\n'));
  }
  return map;
}

const facts = (files = releaseFiles(), badging = BADGING, certificates = CERTS) => collectReleaseFacts({ tag: TAG, files, badging, certificates });

let root: TestKey;
let release: TestKey;
let verifier: Record<string, unknown>;
const keysetBytes = (k: TestKey) => Buffer.from(`${JSON.stringify(keysetPayload(k), null, 2)}\n`);

function channel(manifest: Record<string, unknown>, signer = release) {
  return {
    format: 'planaday-update-channel',
    formatVersion: 1,
    keyset: signEnvelope(KEYSET_PAYLOAD_TYPE, keysetBytes(release), root.privateKey),
    manifest: signEnvelope('application/vnd.planaday.release-channel.v1+json', manifestBytes(manifest), signer.privateKey),
  };
}

beforeAll(() => {
  root = testKey();
  release = testKey();
  verifier = {
    ...security,
    UPDATE_TRUST: { rootKeys: [{ keyid: root.keyid, publicKey: root.publicKey }], minKeysetVersion: 1, releaseDownloadPrefix: RELEASE_PREFIX, testTrust: true },
  };
});

describe('release file parsing', () => {
  it('reads build info, checksums, badging and signer certificates', () => {
    expect(parseKeyValue('A=1\r\nB = x\nVersionCode=5105\n# no')).toMatchObject({ A: '1', VersionCode: '5105' });
    expect([...parseSha256Sums(`${'a'.repeat(64)}  x.apk\n${'b'.repeat(64)} *y.exe\n`)]).toEqual([['x.apk', 'a'.repeat(64)], ['y.exe', 'b'.repeat(64)]]);
    expect(() => parseSha256Sums(`${'a'.repeat(64)}  x\n${'a'.repeat(64)}  x\n`)).toThrow(/twice/);
    expect(() => parseSha256Sums('nonsense\n')).toThrow(/unreadable/);
    expect(parseBadging(BADGING)).toEqual({ packageId: 'com.dayplana.planner', versionCode: CODE, versionName: VERSION, minSdk: 23, abis: ['universal'] });
    expect(parseBadging(`${BADGING}native-code: 'arm64-v8a' 'x86_64'\n`).abis).toEqual(['arm64-v8a', 'x86_64']);
    expect(parseSignerCertificates(CERTS)).toEqual([ANDROID_CERT_SHA256]);
  });

  it('reads the per-scheme signer listing of apksigner 37 strictly', () => {
    // Exact listing apksigner 37.0.0 printed for v5.0.23-rc.1 in the first promotion dry run (47253704936).
    const v37 = `V2 Signer: certificate DN: CN=Planaday Sideload Release\nV2 Signer: certificate SHA-256 digest: ${ANDROID_CERT_SHA256}\n`
      + 'V2 Signer: certificate SHA-1 digest: bc217e2dc3e6fb4216a94f747e2805ec835f2480\nV2 Signer: certificate MD5 digest: 53a5f86912d8338e47264558d40d65e9\n';
    expect(parseSignerCertificates(v37)).toEqual([ANDROID_CERT_SHA256]);
    expect(parseSignerCertificates(v37.replace(/\n/g, '\r\n'))).toEqual([ANDROID_CERT_SHA256]);
    expect(facts(undefined, BADGING, v37).android.certificateSha256).toBe(ANDROID_CERT_SHA256);
    const other = 'c'.repeat(64);
    const line = (label: string, digest: string) => `${label} certificate SHA-256 digest: ${digest}\n`;
    // Several schemes naming the same signer are one signer; schemes that disagree are refused.
    expect(parseSignerCertificates(line('V1 Signer:', ANDROID_CERT_SHA256) + line('V2 Signer:', ANDROID_CERT_SHA256))).toEqual([ANDROID_CERT_SHA256]);
    expect(() => parseSignerCertificates(line('V1 Signer:', ANDROID_CERT_SHA256) + line('V2 Signer:', other))).toThrow(/different signers/);
    expect(() => parseSignerCertificates(line('Signer #1', ANDROID_CERT_SHA256) + line('V2 Signer:', other))).toThrow(/different signers/);
    // A second signer, in either format, still fails the exactly-one-permanent-signer rule.
    expect(() => facts(undefined, BADGING, line('V2 Signer #1:', ANDROID_CERT_SHA256) + line('V2 Signer #2:', ANDROID_CERT_SHA256))).toThrow(/exactly the permanent/);
    expect(() => facts(undefined, BADGING, line('V2 Signer #1:', ANDROID_CERT_SHA256) + line('V2 Signer #2:', other))).toThrow(/exactly the permanent/);
    // Digest lines in any other form are refused instead of skipped.
    expect(() => parseSignerCertificates(v37 + line('Source Stamp Signer:', other))).toThrow(/Unrecognized APK signer line/);
    expect(() => parseSignerCertificates(line('Signer (minSdkVersion=28, maxSdkVersion=2147483647)', other))).toThrow(/Unrecognized/);
    expect(() => parseSignerCertificates(line('Signer #1', ANDROID_CERT_SHA256) + line('Signer #1', other))).toThrow(/repeats/);
    expect(() => parseSignerCertificates(line('Signer #2', ANDROID_CERT_SHA256))).toThrow(/skips/);
    expect(() => facts(undefined, BADGING, 'Verified using v2 scheme (APK Signature Scheme v2): true\n')).toThrow(/exactly the permanent/);
  });
});

describe('collecting release facts', () => {
  it('accepts a consistent release and reports what it verified', () => {
    const f = facts();
    expect(f).toMatchObject({
      tag: TAG, version: VERSION, sourceCommit: COMMIT,
      android: { file: APK, versionCode: CODE, minSdk: 23, abis: ['universal'], certificateSha256: ANDROID_CERT_SHA256, size: 5004 },
      windows: { file: EXE, size: 8002 },
      docker: { digest: DIGEST, versionTag: VERSION, platform: 'linux/amd64' },
      provenance: { nativeRun: NATIVE_RUN, dockerRun: DOCKER_RUN },
    });
  });

  it.each([
    ['a file that does not match SHA256SUMS.txt', () => { const files = releaseFiles(); files.set(EXE, Buffer.concat([Buffer.from('MZ'), Buffer.alloc(8000, 3)])); return facts(files); }, /does not match SHA256SUMS/],
    ['an asset missing from SHA256SUMS.txt', () => { const files = releaseFiles(); files.set('extra.txt', Buffer.from('x')); return facts(files); }, /does not list extra\.txt/],
    ['a checksum for a missing asset', () => { const files = releaseFiles(); files.delete(EXE); return facts(files); }, /does not contain|missing/],
    ['a different source commit for the image', () => facts(releaseFiles((f) => { f['docker-image.txt'] = String(f['docker-image.txt']).replace(`SourceCommit=${COMMIT}`, `SourceCommit=${'f'.repeat(40)}`); })), /different source commit/],
    ['a debug-signed build', () => facts(releaseFiles((f) => { f['android-build-info.txt'] = String(f['android-build-info.txt']).replace('ReleaseSigned=true', 'ReleaseSigned=false'); })), /not release-signed/],
    ['a moved latest tag', () => facts(releaseFiles((f) => { f['docker-image.txt'] = String(f['docker-image.txt']).replace('LatestModified=false', 'LatestModified=true'); })), /latest/],
    ['an image that was never pulled anonymously', () => facts(releaseFiles((f) => { f['docker-image.txt'] = String(f['docker-image.txt']).replace('AnonymousPull=verified', 'AnonymousPull=skipped'); })), /anonymous pull/],
    ['a mutable image reference', () => facts(releaseFiles((f) => { f['docker-image.txt'] = String(f['docker-image.txt']).replace(`@${DIGEST}`, ':5.0.23'); })), /immutable image digest/],
    ['an APK with a different version code', () => facts(undefined, BADGING.replace(`versionCode='${CODE}'`, "versionCode='5000'")), /does not match its build info/],
    ['an APK with another signer', () => facts(undefined, BADGING, CERTS.replace(ANDROID_CERT_SHA256, 'c'.repeat(64))), /permanent Planaday certificate/],
    ['an APK with two signers', () => facts(undefined, BADGING, `${CERTS}Signer #2 certificate SHA-256 digest: ${ANDROID_CERT_SHA256}\n`), /exactly the permanent/],
    ['a Windows file that is not a program', () => facts(releaseFiles((f) => { f[EXE] = Buffer.alloc(100, 65); f['provenance.json'] = String(f['provenance.json']); })), /not a Windows program/],
    ['Android and Windows from different runs', () => facts(releaseFiles((f) => { f['provenance.json'] = String(f['provenance.json']).replace(`"workflowRun": "${NATIVE_RUN}"\n    }`, '"workflowRun": "https://github.com/Iceessence/Planaday/actions/runs/1"\n    }'); })), /different runs|does not describe/],
    ['a run outside this repository', () => facts(releaseFiles((f) => { f['docker-image.txt'] = String(f['docker-image.txt']).replace(DOCKER_RUN, 'https://github.com/someone/else/actions/runs/5'); })), /not a Planaday Actions run/],
  ])('refuses %s', (_what, run, message) => {
    expect(run).toThrow(message);
  });

  it('refuses tags that are not Planaday release tags', () => {
    expect(() => collectReleaseFacts({ tag: 'latest', files: releaseFiles(), badging: BADGING, certificates: CERTS })).toThrow(/Unexpected release tag/);
  });

  it('ignores signed channel documents that an earlier promotion attached, and nothing else', () => {
    expect(CHANNEL_ASSET.test('planaday-verified-channel-00000003.json')).toBe(true);
    for (const name of ['planaday-verified-channel-3.json', 'planaday-verified-channel-00000003.json.exe', 'x-planaday-verified-channel-00000003.json', 'verified.json']) {
      expect(CHANNEL_ASSET.test(name)).toBe(false);
    }
    const files = releaseFiles();
    files.set('planaday-verified-channel-00000003.json', Buffer.from('{"signed":"elsewhere"}'));
    expect(collectReleaseFacts({ tag: TAG, files, badging: BADGING, certificates: CERTS })).toEqual(facts());
    // A look-alike name is still an unlisted asset.
    files.set('planaday-verified-channel-3.json', Buffer.from('{}'));
    expect(() => collectReleaseFacts({ tag: TAG, files, badging: BADGING, certificates: CERTS })).toThrow(/does not list planaday-verified-channel-3\.json/);
  });
});

describe('manifest', () => {
  const build = (sequence = 7, input: unknown = INPUT) => buildManifest({ facts: facts(), input, sequence, now: FIXED_NOW, publishedAt: iso(FIXED_NOW - DAY), prerelease: true });

  it('is accepted by the application verifier, points only at this release, and expires in 30 days', async () => {
    const m = build();
    expect(m.android.url).toBe(`${RELEASE_PREFIX}${TAG}/${APK}`);
    expect(m.windows).toMatchObject({ url: `${RELEASE_PREFIX}${TAG}/${EXE}`, authenticodeSigned: false, format: 'portable', arch: 'x64' });
    expect(m.docker).toEqual({ repository: 'ghcr.io/iceessence/planaday', versionTag: VERSION, digest: DIGEST, platform: 'linux/amd64', channelTag: 'verified' });
    expect(Date.parse(m.expires) - Date.parse(m.issued)).toBe(30 * DAY);
    const summary = await verifyChannel({ verifier, document: channel(m), now: FIXED_NOW });
    expect(summary).toMatchObject({ version: VERSION, tag: TAG, sequence: 7, sourceCommit: COMMIT, dockerDigest: DIGEST, expired: false });
    const verified = await security.verifyChannelDocument(channel(m), { channel: 'verified', rootKeys: [{ keyid: root.keyid, publicKey: root.publicKey }], now: FIXED_NOW });
    expect(verified.manifest.compatibility.verifiedUpgradeFrom.docker).toEqual(['5.0.16', '5.0.19', '5.0.20', '5.0.22']);
    expect(verified.manifest.migration.schemaChanges).toBe(false);
  });

  it('needs reviewed input for the same version and an explicit data-upgrade answer', () => {
    expect(() => build(7, { ...INPUT, version: '5.0.22' })).toThrow(/for 5\.0\.22, not 5\.0\.23/);
    expect(() => build(7, { ...INPUT, migration: {} })).toThrow(/schemaChanges/);
    expect(() => build(7, { ...INPUT, summary: ['x'.repeat(500)] })).toThrow(/summary/);
    expect(() => build(7, { ...INPUT, summary: ['Fixed <b>sync</b>'] })).toThrow(/plain text/);
    expect(() => build(7, { ...INPUT, limitations: ['<img src=x onerror=alert(1)>'] })).toThrow(/plain text/);
    expect(() => build(7, { ...INPUT, summary: ['Line\u0007bell'] })).toThrow(/plain text/);
    expect(build(7, { ...INPUT, summary: ['Faster sync (< 2 s) and 5 > 4 checks'] }).release.summary).toEqual(['Faster sync (< 2 s) and 5 > 4 checks']);
    expect(() => build(0)).toThrow(/sequence/);
  });

  // Owner policy of Prompt 1.12: releases reach the verified channel after every engineering gate; the owner's
  // physical-device testing follows, and clients are told it is pending instead of being told it passed.
  it('states pending physical-device testing first in the signed limitations and never claims it passed', async () => {
    const pending = build(7, { ...INPUT, physicalDeviceTesting: { status: 'pending', notes: ['Android 17 phone in-place upgrade.'] } });
    expect(pending.limitations[0]).toBe(`${PHYSICAL_TESTING_PENDING} Still to test: Android 17 phone in-place upgrade.`);
    expect(pending.limitations.slice(1)).toEqual(INPUT.limitations ?? []);
    const verified = await security.verifyChannelDocument(channel(pending), { channel: 'verified', rootKeys: [{ keyid: root.keyid, publicKey: root.publicKey }], now: FIXED_NOW });
    expect(verified.manifest.limitations[0]).toMatch(/physical-device testing of this release is pending/);
    const passed = build(7, { ...INPUT, physicalDeviceTesting: { status: 'passed', notes: [] } });
    expect(passed.limitations.join(' ')).not.toMatch(/pending/);
    expect(() => build(7, { ...INPUT, physicalDeviceTesting: { status: 'accepted' } })).toThrow(/"pending" or "passed"/);
    expect(() => build(7, { ...INPUT, physicalDeviceTesting: { status: 'pending', notes: ['<b>x</b>'] } })).toThrow(/plain text/);
    const twenty = Array.from({ length: 20 }, (_, i) => `Limitation ${i}.`);
    expect(() => build(7, { ...INPUT, limitations: twenty, physicalDeviceTesting: { status: 'pending' } })).toThrow(/at most 19/);
  });

  it('refresh re-issues the same release with the next sequence, and clients accept it after the original', async () => {
    const first = build(7);
    const firstDoc = channel(first);
    const seen = await verifyChannel({ verifier, document: firstDoc, now: FIXED_NOW });
    const later = FIXED_NOW + 7 * DAY;
    const refreshed = refreshManifest(manifestFromChannel(firstDoc), later);
    expect(refreshed).toEqual({ ...first, sequence: 8, issued: iso(later), expires: iso(later + 30 * DAY) });
    const summary = await verifyChannel({ verifier, document: channel(refreshed), now: later, lastSequence: seen.sequence, lastSha: seen.manifestSha256 });
    expect(summary).toMatchObject({ version: VERSION, sequence: 8 });
    // The original is now older information and is refused.
    await expect(verifyChannel({ verifier, document: firstDoc, now: later, lastSequence: 8, lastSha: summary.manifestSha256 })).rejects.toMatchObject({ code: 'rollback' });
  });

  it('reads an expired channel only when asked, and still refuses forged ones', async () => {
    const doc = channel(build(7));
    const after = FIXED_NOW + 31 * DAY;
    await expect(verifyChannel({ verifier, document: doc, now: after })).rejects.toMatchObject({ code: 'expired' });
    expect(await verifyChannel({ verifier, document: doc, now: after, allowExpired: true })).toMatchObject({ sequence: 7, expired: true });
    const forged = channel(build(7), testKey());
    await expect(verifyChannel({ verifier, document: forged, now: after, allowExpired: true })).rejects.toBeTruthy();
  });
});

describe('command line, as the promotion workflow runs it', () => {
  let tmp: string;
  beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'planaday-channel-')); });
  afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

  const node = (script: string, cliArgs: string[], env: Record<string, string> = {}) => execFileSync(process.execPath, [path.resolve(script), ...cliArgs], {
    encoding: 'utf8', env: { ...process.env, PLANADAY_UPDATE_SIGNING_KEY: '', PLANADAY_UPDATE_ROOT_KEY_FILE: '', ...env },
  });

  it('collects, builds, signs, assembles and verifies a channel document', () => {
    const assets = path.join(tmp, 'assets');
    fs.mkdirSync(assets);
    for (const [name, bytes] of releaseFiles()) fs.writeFileSync(path.join(assets, name), bytes);
    fs.writeFileSync(path.join(tmp, 'badging.txt'), BADGING);
    fs.writeFileSync(path.join(tmp, 'certs.txt'), CERTS);
    fs.writeFileSync(path.join(tmp, 'input.json'), JSON.stringify(INPUT));
    const p = (n: string) => path.join(tmp, n);
    node('scripts/release/verified-channel.mjs', ['collect', '--tag', TAG, '--dir', assets, '--badging', p('badging.txt'), '--certs', p('certs.txt'), '--out', p('facts.json')]);
    node('scripts/release/verified-channel.mjs', ['build', '--facts', p('facts.json'), '--input', p('input.json'), '--sequence', '1', '--now', iso(FIXED_NOW), '--published-at', iso(FIXED_NOW - DAY), '--prerelease', 'true', '--out', p('manifest.json')]);
    const pem = release.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
    node('scripts/release/update-signing.mjs', ['sign-manifest', p('manifest.json'), p('manifest.dsse.json')], { PLANADAY_UPDATE_SIGNING_KEY: pem });
    fs.writeFileSync(p('keyset.dsse.json'), JSON.stringify(signEnvelope(KEYSET_PAYLOAD_TYPE, keysetBytes(release), root.privateKey)));
    node('scripts/release/update-signing.mjs', ['assemble', p('keyset.dsse.json'), p('manifest.dsse.json'), p('verified.json')]);
    const trust = { rootKeys: [{ keyid: root.keyid, publicKey: root.publicKey }], channelUrls: { verified: 'https://example.invalid/verified.json' } };
    node('scripts/build-desktop-updater.mjs', [p('verifier.cjs')], { VITE_PLANADAY_UPDATE_TEST_TRUST: JSON.stringify(trust), PLANADAY_ALLOW_TEST_UPDATE_TRUST: '1' });
    const summary = JSON.parse(node('scripts/release/verified-channel.mjs', ['verify', '--verifier', p('verifier.cjs'), '--channel', p('verified.json'), '--now', iso(FIXED_NOW + DAY)]));
    expect(summary).toMatchObject({ version: VERSION, tag: TAG, sequence: 1, dockerDigest: DIGEST, testTrust: true, expired: false });
    // Refresh, sign again, and confirm the next sequence verifies after the first.
    node('scripts/release/verified-channel.mjs', ['refresh', '--channel', p('verified.json'), '--now', iso(FIXED_NOW + 7 * DAY), '--out', p('manifest2.json')]);
    node('scripts/release/update-signing.mjs', ['sign-manifest', p('manifest2.json'), p('manifest2.dsse.json')], { PLANADAY_UPDATE_SIGNING_KEY: pem });
    node('scripts/release/update-signing.mjs', ['assemble', p('keyset.dsse.json'), p('manifest2.dsse.json'), p('verified2.json')]);
    const next = JSON.parse(node('scripts/release/verified-channel.mjs', ['verify', '--verifier', p('verifier.cjs'), '--channel', p('verified2.json'), '--now', iso(FIXED_NOW + 8 * DAY), '--last-sequence', String(summary.sequence), '--last-sha', summary.manifestSha256]));
    expect(next).toMatchObject({ sequence: 2, version: VERSION });
    // The production verifier refuses this test-signed channel.
    node('scripts/build-desktop-updater.mjs', [p('prod.cjs')], { VITE_PLANADAY_UPDATE_TEST_TRUST: '', PLANADAY_ALLOW_TEST_UPDATE_TRUST: '' });
    const refused = spawnSync(process.execPath, [path.resolve('scripts/release/verified-channel.mjs'), 'verify', '--verifier', p('prod.cjs'), '--channel', p('verified.json'), '--now', iso(FIXED_NOW + DAY)], { encoding: 'utf8' });
    expect(refused.status).toBe(1);
    expect(createRequire(import.meta.url)(p('prod.cjs')).UPDATE_TRUST.testTrust).toBe(false);
  });

  it('fails a collect run whose files do not agree', () => {
    const assets = path.join(tmp, 'assets');
    fs.mkdirSync(assets);
    for (const [name, bytes] of releaseFiles()) fs.writeFileSync(path.join(assets, name), bytes);
    fs.appendFileSync(path.join(assets, EXE), 'tampered');
    fs.writeFileSync(path.join(tmp, 'b.txt'), BADGING);
    fs.writeFileSync(path.join(tmp, 'c.txt'), CERTS);
    const r = spawnSync(process.execPath, [path.resolve('scripts/release/verified-channel.mjs'), 'collect', '--tag', TAG, '--dir', assets, '--badging', path.join(tmp, 'b.txt'), '--certs', path.join(tmp, 'c.txt'), '--out', path.join(tmp, 'f.json')], { encoding: 'utf8' });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/does not match SHA256SUMS/);
    expect(fs.existsSync(path.join(tmp, 'f.json'))).toBe(false);
  });
});
