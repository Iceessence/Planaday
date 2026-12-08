// Builds, refreshes and verifies the signed "verified" update channel (Prompt 1.10C).
//
// The promotion workflow (.github/workflows/promote-verified.yml) downloads a published release's assets without
// signing in, then uses this tool to cross-check them and build the release manifest that the release key signs.
// Nothing here touches the network or a private key. Every command only reads its inputs and writes its --out file.
//
// Commands
//   collect  --tag T --dir D --badging B --certs C --out facts.json
//            Check SHA256SUMS.txt, android-build-info.txt, docker-image.txt and provenance.json against each other and
//            against the APK's aapt2 badging (B) and apksigner certificates (C). Writes the verified release facts.
//   build    --facts F --input I --sequence N --now ISO --published-at ISO --prerelease true|false --out manifest.json
//            Build the release manifest from verified facts and the reviewed channel input (release/channel/inputs).
//   refresh  --channel current.json --now ISO --out manifest.json
//            Re-issue the current manifest unchanged except for sequence + 1 and new issued/expires times.
//   verify   --verifier V --channel C [--now ISO] [--last-sequence N] [--last-sha S] [--allow-expired] [--prefix P]
//            Verify a channel document with the bundled production verifier (scripts/build-desktop-updater.mjs) and
//            print a summary. --allow-expired authenticates an expired document only to read its sequence and version.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { verifyVerificationReport } from '../policy/ai-verified.mjs';

export const REPOSITORY = 'Iceessence/Planaday';
export const RELEASE_PREFIX = `https://github.com/${REPOSITORY}/releases/download/`;
export const DOCKER_REPOSITORY = 'ghcr.io/iceessence/planaday';
export const ANDROID_PACKAGE = 'com.dayplana.planner';
/** The permanent Android signing certificate (public; printed in every release note). */
export const ANDROID_CERT_SHA256 = 'b380fd469c79a81e352df0da09117257435851bfb1f9195f5127fac83d2228c9';
/** How long a signed manifest stays valid. The weekly refresh re-signs it long before then. */
export const CHANNEL_VALIDITY_DAYS = 30;
export const MANIFEST_PAYLOAD_TYPE = 'application/vnd.planaday.release-channel.v1+json';
/** Name of the signed channel document a promotion attaches to its release: planaday-verified-channel-<sequence, 8 digits>.json */
export const CHANNEL_ASSET = /^planaday-verified-channel-\d{8}\.json$/;

const VERSION = /^\d+\.\d+\.\d+$/;
const TAG = /^v(\d+\.\d+\.\d+)(-rc\.\d+)?$/;
const COMMIT = /^[0-9a-f]{40}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const RUN = /^https:\/\/github\.com\/Iceessence\/Planaday\/actions\/runs\/(\d+)$/;

class ChannelToolError extends Error {}
const fail = (message) => { throw new ChannelToolError(message); };

export function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

/** KEY=value lines, as in android-build-info.txt and docker-image.txt. */
export function parseKeyValue(text) {
  const out = {};
  for (const line of String(text).split(/\r?\n/)) {
    const m = /^([A-Za-z][A-Za-z0-9_]*)=(.*)$/.exec(line.trim());
    if (m) out[m[1]] = m[2].trim();
  }
  return out;
}

/** `<sha256>  <file>` lines. */
export function parseSha256Sums(text) {
  const sums = new Map();
  for (const line of String(text).split(/\r?\n/)) {
    if (!line.trim()) continue;
    const m = /^([0-9a-f]{64}) [ *]?([A-Za-z0-9._-]+)$/.exec(line.trim());
    if (!m) fail(`SHA256SUMS.txt has an unreadable line: ${line.slice(0, 80)}`);
    if (sums.has(m[2])) fail(`SHA256SUMS.txt lists ${m[2]} twice.`);
    sums.set(m[2], m[1]);
  }
  return sums;
}

/** Fields from `aapt2 dump badging`. */
export function parseBadging(text) {
  const pkg = /^package: name='([^']+)' versionCode='(\d+)' versionName='([^']+)'/m.exec(text);
  if (!pkg) fail('The APK badging has no package line.');
  const minSdk = /^(?:minSdkVersion|sdkVersion):'(\d+)'/m.exec(text);
  if (!minSdk) fail('The APK badging has no minimum SDK.');
  const native = /^native-code:(.*)$/m.exec(text);
  const abis = native ? [...native[1].matchAll(/'([^']+)'/g)].map((m) => m[1]) : [];
  return { packageId: pkg[1], versionCode: Number(pkg[2]), versionName: pkg[3], minSdk: Number(minSdk[1]), abis: abis.length ? abis : ['universal'] };
}

/**
 * Signer certificate digests from `apksigner verify --print-certs`, in signer order.
 * build-tools 36 prints `Signer #1 certificate SHA-256 digest: …`; build-tools 37 prints one block per signature
 * scheme, `V2 Signer: certificate SHA-256 digest: …` (or `V2 Signer #1: …` for several signers). Every listing must
 * name the same signers, and a digest line in any other form (a source stamp, a rotation lineage, a new format) is
 * refused rather than skipped, so an extra signer can never go unnoticed.
 */
export function parseSignerCertificates(text) {
  const lists = new Map();
  for (const raw of String(text).split('\n')) {
    const line = raw.replace(/\r$/, '');
    if (!/certificate SHA-256 digest/.test(line)) continue;
    const m = /^(?:Signer #(\d+) |(V\d+(?:\.\d+)?) Signer(?: #(\d+))?: )certificate SHA-256 digest: ([0-9a-f]{64})$/.exec(line);
    if (!m) fail(`Unrecognized APK signer line: ${line.slice(0, 120)}`);
    const scheme = m[2] ?? 'all';
    const index = Number(m[1] ?? m[3] ?? 1);
    const list = lists.get(scheme) ?? [];
    if (list[index - 1] !== undefined || index < 1) fail('The APK signer listing repeats a signer number.');
    list[index - 1] = m[4];
    lists.set(scheme, list);
  }
  const all = [...lists.values()];
  if (!all.length) return [];
  const first = all[0];
  // Plain loops: array callbacks skip the holes that a missing signer number leaves.
  for (let i = 0; i < first.length; i++) if (first[i] === undefined) fail('The APK signer listing skips a signer number.');
  for (const list of all) {
    if (list.length !== first.length) fail('The APK signature schemes name different signers.');
    for (let i = 0; i < first.length; i++) if (list[i] !== first[i]) fail('The APK signature schemes name different signers.');
  }
  return [...first];
}

function runUrl(value, what) {
  const m = RUN.exec(String(value || '').replace(/\/attempts\/\d+$/, ''));
  if (!m) fail(`${what} is not a Planaday Actions run.`);
  return `https://github.com/${REPOSITORY}/actions/runs/${m[1]}`;
}

/**
 * Cross-check the downloaded release files. `files` maps file name to bytes for every asset in the release.
 * Returns facts that are safe to sign: every value was checked against at least one independent source.
 */
export function collectReleaseFacts({ tag, files, badging, certificates }) {
  const tagMatch = TAG.exec(tag || '');
  if (!tagMatch) fail(`Unexpected release tag ${tag}.`);
  const version = tagMatch[1];
  const get = (name) => files.get(name) ?? fail(`The release is missing ${name}.`);
  const sums = parseSha256Sums(get('SHA256SUMS.txt').toString('utf8'));
  // Signed channel documents attached by an earlier promotion are outputs of this tool, not release inputs, and are
  // not listed in SHA256SUMS.txt (they are signed instead).
  const names = [...files.keys()].filter((n) => n !== 'SHA256SUMS.txt' && !CHANNEL_ASSET.test(n)).sort();
  for (const name of names) {
    if (!sums.has(name)) fail(`SHA256SUMS.txt does not list ${name}.`);
    if (sha256(files.get(name)) !== sums.get(name)) fail(`${name} does not match SHA256SUMS.txt.`);
  }
  for (const name of sums.keys()) if (!files.has(name)) fail(`SHA256SUMS.txt lists ${name}, which the release does not contain.`);

  const info = parseKeyValue(get('android-build-info.txt').toString('utf8'));
  const image = parseKeyValue(get('docker-image.txt').toString('utf8'));
  let provenance;
  try { provenance = JSON.parse(get('provenance.json').toString('utf8').replace(/^\uFEFF/, '')); } catch { fail('provenance.json is not valid JSON.'); }

  const sourceCommit = info.SourceCommit;
  if (!COMMIT.test(sourceCommit || '')) fail('android-build-info.txt has no full source commit.');
  for (const [what, value] of [['docker-image.txt', image.SourceCommit], ['provenance.json', provenance.sourceCommit]]) {
    if (value !== sourceCommit) fail(`${what} names a different source commit than the Android build.`);
  }
  if (provenance.version !== version || provenance.tag !== tag) fail('provenance.json names a different version or tag.');
  if (info.VersionName !== version) fail('The Android build info names a different version.');
  if (info.ApplicationId !== ANDROID_PACKAGE) fail('The Android build info names a different package.');
  if (info.ReleaseSigned !== 'true') fail('The Android build is not release-signed.');
  if (info.CertificateSHA256 !== ANDROID_CERT_SHA256) fail('The Android build info names a different signing certificate.');
  const versionCode = Number(info.VersionCode);
  if (!Number.isInteger(versionCode) || versionCode < 1) fail('The Android build info has no version code.');

  const apkName = `Planaday-${version}-Android-${versionCode}.apk`;
  const exeName = `Planaday-${version}-Windows-x64-Portable.exe`;
  const apk = get(apkName);
  const exe = get(exeName);
  if (apk.subarray(0, 2).toString('latin1') !== 'PK') fail(`${apkName} is not an APK archive.`);
  if (exe.subarray(0, 2).toString('latin1') !== 'MZ') fail(`${exeName} is not a Windows program.`);
  if (provenance.android?.file !== apkName || provenance.android?.sha256 !== sha256(apk) || provenance.android?.versionCode !== versionCode) {
    fail('provenance.json does not describe the published APK.');
  }
  if (provenance.windows?.file !== exeName || provenance.windows?.sha256 !== sha256(exe)) fail('provenance.json does not describe the published Windows program.');

  const apkFacts = parseBadging(badging);
  if (apkFacts.packageId !== ANDROID_PACKAGE || apkFacts.versionCode !== versionCode || apkFacts.versionName !== version) {
    fail('The APK itself does not match its build info (package, version code or version).');
  }
  const signers = parseSignerCertificates(certificates);
  if (signers.length !== 1 || signers[0] !== ANDROID_CERT_SHA256) fail('The APK is not signed by exactly the permanent Planaday certificate.');

  const digest = /^ghcr\.io\/iceessence\/planaday@(sha256:[0-9a-f]{64})$/.exec(image.PLANADAY_IMAGE || '')?.[1];
  if (!digest) fail('docker-image.txt has no immutable image digest.');
  if (image.VersionTag !== `${DOCKER_REPOSITORY}:${version}`) fail('docker-image.txt names a different version tag.');
  if (image.AnonymousPull !== 'verified') fail('docker-image.txt does not record a verified anonymous pull.');
  if (image.LatestModified !== 'false') fail('docker-image.txt does not confirm that latest was left alone.');
  const platform = image.Platform || 'linux/amd64';
  if (!/^linux\/(amd64|arm64)$/.test(platform)) fail('docker-image.txt names an unsupported platform.');
  if (provenance.docker?.digest !== digest) fail('provenance.json names a different image digest.');
  // The publication run records how many isolated Docker assertions passed. A release never carries a partial pass.
  let isolatedChecks = null;
  if (image.IsolatedChecks !== undefined) {
    const m = /^(\d+)\/(\d+)$/.exec(image.IsolatedChecks);
    if (!m || Number(m[2]) < 1 || m[1] !== m[2]) fail('docker-image.txt does not record that every isolated Docker check passed.');
    isolatedChecks = { passed: Number(m[1]), total: Number(m[2]) };
  }

  const nativeRun = runUrl(provenance.android?.workflowRun, 'The Android build run');
  if (runUrl(provenance.windows?.workflowRun, 'The Windows build run') !== nativeRun) fail('Android and Windows come from different runs.');
  const buildId = String(info.Build || '').split('.')[0];
  if (nativeRun !== `https://github.com/${REPOSITORY}/actions/runs/${buildId}`) fail('The Android build info names a different run.');
  const dockerRun = runUrl(image.WorkflowRun, 'The Docker publish run');
  if (runUrl(provenance.docker?.workflowRun, 'The Docker publish run') !== dockerRun) fail('provenance.json names a different Docker run.');

  return {
    tag, version, sourceCommit,
    android: { file: apkName, versionCode, minSdk: apkFacts.minSdk, abis: apkFacts.abis, certificateSha256: ANDROID_CERT_SHA256, size: apk.length, sha256: sha256(apk) },
    windows: { file: exeName, size: exe.length, sha256: sha256(exe) },
    docker: { digest, versionTag: version, platform, isolatedChecks },
    provenance: { nativeRun, dockerRun },
  };
}

const textList = (value, max, what) => {
  if (!Array.isArray(value) || value.some((v) => typeof v !== 'string' || !v.trim() || v.length > 400) || value.length > max) {
    fail(`The channel input's ${what} must be a list of at most ${max} short texts.`);
  }
  // Clients show these lines as plain text. Refuse markup so nobody writes HTML expecting it to render.
  if (value.some((v) => /<\/?[a-z!?]/i.test(v) || /[\u0000-\u0008\u000b-\u001f\u007f]/.test(v))) {
    fail(`The channel input's ${what} must be plain text without HTML or control characters.`);
  }
  return value;
};
const versions = (value, what) => {
  if (!Array.isArray(value) || value.some((v) => !VERSION.test(v))) fail(`The channel input's ${what} must list versions.`);
  return value;
};

/** Validate the reviewed, committed channel input for one release (release/channel/inputs/<version>.json). */
export function readChannelInput(input, version) {
  if (!input || input.version !== version) fail(`The channel input is for ${input?.version}, not ${version}.`);
  const c = input.compatibility || {};
  const from = c.verifiedUpgradeFrom || {};
  for (const key of ['minServerVersion', 'minClientVersion']) if (!VERSION.test(c[key] || '')) fail(`The channel input needs compatibility.${key}.`);
  if (typeof c.updateServerFirst !== 'boolean') fail('The channel input needs compatibility.updateServerFirst.');
  if (!Number.isInteger(c.syncProtocolVersion)) fail('The channel input needs compatibility.syncProtocolVersion.');
  if (typeof input.migration?.schemaChanges !== 'boolean') fail('The channel input must say whether local data is upgraded (migration.schemaChanges).');
  // Owner policy (Prompt 1.12): a release reaches the verified channel once every engineering gate passed. The owner's
  // physical-device testing follows publication, so each input says where it stands and the app shows it while pending.
  let physicalDeviceTesting = null;
  if (input.physicalDeviceTesting !== undefined) {
    const t = input.physicalDeviceTesting;
    if (!t || (t.status !== 'pending' && t.status !== 'passed')) fail('In the channel input, physicalDeviceTesting.status must be "pending" or "passed".');
    physicalDeviceTesting = { status: t.status, notes: textList(t.notes || [], 6, 'physical-device testing notes') };
    if (t.status === 'pending' && (input.limitations || []).length > 19) fail('With physical-device testing pending, the channel input may list at most 19 limitations.');
  }
  return {
    physicalDeviceTesting,
    summary: textList(input.summary, 12, 'summary'),
    compatibility: {
      minServerVersion: c.minServerVersion, minClientVersion: c.minClientVersion, updateServerFirst: c.updateServerFirst,
      syncProtocolVersion: c.syncProtocolVersion,
      verifiedUpgradeFrom: { android: versions(from.android, 'Android upgrade list'), windows: versions(from.windows, 'Windows upgrade list'), docker: versions(from.docker, 'Docker upgrade list') },
      notes: textList(c.notes || [], 12, 'compatibility notes'),
    },
    migration: { schemaChanges: input.migration.schemaChanges, notes: textList(input.migration.notes || [], 12, 'migration notes') },
    backup: { recommended: input.backup?.recommended !== false, notes: textList(input.backup?.notes || [], 8, 'backup notes') },
    limitations: textList(input.limitations || [], 20, 'limitations'),
    releaseNotes: input.releaseNotes === undefined ? null : readReleaseNotes(input.releaseNotes),
    verification: input.verification === undefined ? null : input.verification,
  };
}

/** Optional release notes grouped the way Software Updates shows them. Plain text only, like every other client text. */
function readReleaseNotes(notes) {
  if (!notes || typeof notes !== 'object' || Array.isArray(notes)) fail('The channel input\'s releaseNotes must be an object.');
  const unknown = Object.keys(notes).filter((k) => !['added', 'improved', 'fixed', 'knownIssues'].includes(k));
  if (unknown.length) fail(`The channel input's releaseNotes has unknown groups: ${unknown.join(', ')}.`);
  return {
    added: textList(notes.added || [], 12, 'added notes'),
    improved: textList(notes.improved || [], 12, 'improved notes'),
    fixed: textList(notes.fixed || [], 12, 'fixed notes'),
    knownIssues: textList(notes.knownIssues || [], 12, 'known issue notes'),
  };
}

/**
 * The AI Verified report (owner policy GOV-2026-12-07) as clients receive it. It must pass the same checks the policy
 * gate applies, and the facts the release files prove must agree: the native and Docker publication runs and the
 * isolated Docker assertion count. Old clients ignore this extension; they read only the fields they know.
 */
export function verificationForManifest(report, facts) {
  const problems = verifyVerificationReport(report, { version: facts.version, sourceCommit: facts.sourceCommit });
  const runId = (url) => /\/actions\/runs\/(\d+)$/.exec(url || '')?.[1];
  if (report?.runs?.native !== runId(facts.provenance.nativeRun)) problems.push('The verification report names a different native build run than the release.');
  if (report?.runs?.dockerPublication !== runId(facts.provenance.dockerRun)) problems.push('The verification report names a different Docker publication run than the release.');
  const checks = facts.docker.isolatedChecks;
  if (!checks) problems.push('The release does not record its isolated Docker checks, so the report cannot be cross-checked.');
  else if (report?.metrics?.dockerAssertionsPassed !== checks.passed || report?.metrics?.dockerAssertionsTotal !== checks.total) {
    problems.push(`The verification report counts different Docker assertions than the release (${checks.passed}/${checks.total}).`);
  }
  if (problems.length) fail(`The verification report is not AI Verified: ${problems.join('; ')}.`);
  const { format, status, version, sourceCommit, verifiedAt, sections, metrics, runs } = report;
  return {
    format, status, version, sourceCommit, verifiedAt,
    sections: sections.map(({ id, title, level, result, facts: lines }) => ({ id, title, level, result, facts: lines })),
    metrics: { ...metrics },
    runs: { native: runs.native, dockerCandidate: runs.dockerCandidate, dockerPublication: runs.dockerPublication },
  };
}

const isoSeconds = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');

/** The text clients show while the owner's physical-device testing of a release is still pending. */
export const PHYSICAL_TESTING_PENDING = 'Owner physical-device testing of this release is pending; it follows publication. Automated, security, packaged and integration verification passed.';

/** Limitations as published: a pending physical-device test is always stated first, never claimed as passed. */
export function physicalTestingLimitations(reviewed) {
  const pending = reviewed.physicalDeviceTesting?.status === 'pending';
  const notes = pending && reviewed.physicalDeviceTesting.notes.length ? ` Still to test: ${reviewed.physicalDeviceTesting.notes.join(' ')}` : '';
  return pending ? [`${PHYSICAL_TESTING_PENDING}${notes}`.slice(0, 400), ...reviewed.limitations] : reviewed.limitations;
}

export function buildManifest({ facts, input, sequence, now, publishedAt, prerelease }) {
  if (!Number.isInteger(sequence) || sequence < 1) fail('The sequence must be a positive integer.');
  if (!Number.isFinite(now)) fail('Invalid time.');
  const reviewed = readChannelInput(input, facts.version);
  const base = `${RELEASE_PREFIX}${facts.tag}/`;
  const verification = reviewed.verification === null ? null : verificationForManifest(reviewed.verification, facts);
  const manifest = {
    schema: 1,
    type: 'planaday-release',
    channel: 'verified',
    sequence,
    issued: isoSeconds(now),
    expires: isoSeconds(now + CHANNEL_VALIDITY_DAYS * 86_400_000),
    release: {
      version: facts.version, tag: facts.tag, prerelease: prerelease !== false, publishedAt: isoSeconds(Date.parse(publishedAt)),
      sourceCommit: facts.sourceCommit, notesUrl: `https://github.com/${REPOSITORY}/releases/tag/${facts.tag}`, summary: reviewed.summary,
    },
    android: {
      packageId: ANDROID_PACKAGE, versionCode: facts.android.versionCode, minSdk: facts.android.minSdk, abis: facts.android.abis,
      certificateSha256: facts.android.certificateSha256, url: base + facts.android.file, size: facts.android.size, sha256: facts.android.sha256,
    },
    windows: { arch: 'x64', format: 'portable', url: base + facts.windows.file, size: facts.windows.size, sha256: facts.windows.sha256, authenticodeSigned: false },
    docker: { repository: DOCKER_REPOSITORY, versionTag: facts.docker.versionTag, digest: facts.docker.digest, platform: facts.docker.platform, channelTag: 'verified' },
    compatibility: reviewed.compatibility,
    migration: reviewed.migration,
    backup: reviewed.backup,
    limitations: physicalTestingLimitations(reviewed),
    provenance: {
      nativeRun: facts.provenance.nativeRun, dockerRun: facts.provenance.dockerRun,
      checksumsUrl: `${base}SHA256SUMS.txt`, provenanceUrl: `${base}provenance.json`,
    },
  };
  // Extensions (GOV-2026-12-07). Present only when the reviewed input carries them, so earlier manifests stay identical.
  if (reviewed.releaseNotes) manifest.releaseNotes = reviewed.releaseNotes;
  if (verification) manifest.verification = verification;
  return manifest;
}

/** The same release, re-issued so clients keep accepting it (freshness). Only sequence and times change. */
export function refreshManifest(current, now) {
  if (!current || current.type !== 'planaday-release' || !Number.isInteger(current.sequence)) fail('The current channel has no manifest to refresh.');
  return { ...current, sequence: current.sequence + 1, issued: isoSeconds(now), expires: isoSeconds(now + CHANNEL_VALIDITY_DAYS * 86_400_000) };
}

/** The exact bytes that get signed and published. */
export function manifestBytes(manifest) {
  return Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
}

/** The manifest payload inside a channel document (not verified; verify the document first). */
export function manifestFromChannel(doc) {
  const env = doc?.manifest;
  if (!env || env.payloadType !== MANIFEST_PAYLOAD_TYPE || typeof env.payload !== 'string') fail('The channel document has no manifest envelope.');
  return JSON.parse(Buffer.from(env.payload, 'base64').toString('utf8'));
}

/** Verify a channel document with the bundled verifier and production trust. */
export async function verifyChannel({ verifier, document, now = Date.now(), lastSequence = 0, lastSha = null, allowExpired = false, prefix }) {
  const trust = verifier.UPDATE_TRUST;
  const options = (at) => ({
    channel: 'verified', rootKeys: trust.rootKeys, now: at, minKeysetVersion: trust.minKeysetVersion,
    lastSequence, lastPayloadSha256: lastSha, releaseDownloadPrefix: prefix || trust.releaseDownloadPrefix,
  });
  let result;
  let expired = false;
  try {
    result = await verifier.verifyChannelDocument(document, options(now));
  } catch (error) {
    if (!(allowExpired && error && error.code === 'expired')) throw error;
    // Authenticate the expired document at its own issue time, only to learn what it says.
    const issued = Date.parse(manifestFromChannel(document).issued);
    result = await verifier.verifyChannelDocument(document, options(issued + 1000));
    expired = true;
  }
  const m = result.manifest;
  return {
    version: m.release.version, tag: m.release.tag, sequence: result.sequence, manifestSha256: result.manifestSha256,
    keysetVersion: result.keysetVersion, keyId: result.manifestKeyId, issued: m.issued, expires: m.expires, expired,
    sourceCommit: m.release.sourceCommit, dockerDigest: m.docker?.digest ?? null, androidUrl: m.android?.url ?? null,
    androidVersionCode: m.android?.versionCode ?? null,
    windowsUrl: m.windows?.url ?? null, testTrust: trust.testTrust === true,
  };
}

function args(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    if (!key.startsWith('--')) fail(`Unexpected argument ${key}.`);
    const name = key.slice(2);
    if (name === 'allow-expired' || name === 'require-verification') { out[name] = true; continue; }
    out[name] = argv[i + 1];
    i += 1;
  }
  return out;
}

const need = (a, key) => a[key] ?? fail(`Missing --${key}.`);
const write = (file, text) => writeFileSync(file, text);

async function main([command, ...rest]) {
  const a = args(rest);
  switch (command) {
    case 'collect': {
      const dir = need(a, 'dir');
      const files = new Map(readdirSync(dir).map((name) => [name, readFileSync(path.join(dir, name))]));
      const facts = collectReleaseFacts({
        tag: need(a, 'tag'), files, badging: readFileSync(need(a, 'badging'), 'utf8'), certificates: readFileSync(need(a, 'certs'), 'utf8'),
      });
      write(need(a, 'out'), `${JSON.stringify(facts, null, 2)}\n`);
      console.log(JSON.stringify(facts, null, 2));
      return;
    }
    case 'build': {
      const input = JSON.parse(readFileSync(need(a, 'input'), 'utf8'));
      // GOV-2026-12-07: a promotion always carries its AI Verified report; the workflow passes this flag.
      if (a['require-verification'] === true && input.verification === undefined) fail('The channel input has no AI Verified verification report.');
      const manifest = buildManifest({
        facts: JSON.parse(readFileSync(need(a, 'facts'), 'utf8')),
        input,
        sequence: Number(need(a, 'sequence')),
        now: Date.parse(need(a, 'now')),
        publishedAt: need(a, 'published-at'),
        prerelease: need(a, 'prerelease') !== 'false',
      });
      write(need(a, 'out'), manifestBytes(manifest));
      return;
    }
    case 'refresh': {
      const current = manifestFromChannel(JSON.parse(readFileSync(need(a, 'channel'), 'utf8')));
      write(need(a, 'out'), manifestBytes(refreshManifest(current, Date.parse(need(a, 'now')))));
      return;
    }
    case 'verify': {
      const verifier = createRequire(import.meta.url)(path.resolve(need(a, 'verifier')));
      const summary = await verifyChannel({
        verifier,
        document: JSON.parse(readFileSync(need(a, 'channel'), 'utf8')),
        now: a.now ? Date.parse(a.now) : Date.now(),
        lastSequence: a['last-sequence'] ? Number(a['last-sequence']) : 0,
        lastSha: a['last-sha'] || null,
        allowExpired: a['allow-expired'] === true,
        prefix: a.prefix,
      });
      console.log(JSON.stringify(summary, null, 2));
      return;
    }
    default:
      fail('Unknown command. See the header of scripts/release/verified-channel.mjs.');
  }
}

if (String(process.argv[1] || '').split('\\').join('/').endsWith('scripts/release/verified-channel.mjs')) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof Error ? `${error.name === 'Error' || error instanceof ChannelToolError ? '' : `${error.name}: `}${error.message}` : String(error));
    process.exitCode = 1;
  });
}
