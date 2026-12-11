// Prompt 1.10G release controller. Deterministic steps for the unified release, so a developer (human or AI) runs
// commands instead of re-deriving the procedure, and an interrupted release resumes from GitHub's real state.
//
//   npm run release:status [-- --version X.Y.Z] [--json]   where the release stands and the next required action
//   npm run release:preflight [-- --online|--release]      configuration checks before any build
//   npm run release:start [-- --dry-run]                   prepare signed native and verified Docker candidates
//   npm run release:accept -- --native-run <id> --docker-run <id> --prompt <n> --checks <file>
//                                                          record engineering acceptance for the candidate runs
//   npm run release:start -- --publish-image               publish the accepted, verified Docker image
//   npm run release:wait -- --run <id>                     one blocking watch of a run (no repeated polling)
//   npm run release:assemble -- --native-run <id> --docker-run <id> --prompt <n> --out <dir>
//                                                          build the release assets from the runs, checked
//   npm run release:publish -- --dir <dir> --notes-file <md> [--dry-run]
//   npm run release:verify -- --tag vX.Y.Z-rc.N           download every asset without signing in and cross-check
//   npm run release:promote -- --tag vX.Y.Z-rc.N [--dry-run-only]
//                                                          verified channel: workflow dry run, then the real run
//   npm run release:checkpoint [-- --version X.Y.Z]        write release/checkpoints/<version>.json for a handoff
//
// Owner policy (Prompt 1.12, 2026-12-04, amended by owner amendment GOV-2026-12-07): a published release that passed
// every mandatory engineering gate (automated, security, packaged application and applicable integration verification,
// plus the fail-closed Docker gate) and the AI Verified gate is promoted to the existing verified channel automatically.
// The policy gate (scripts/policy/policy-gate.mjs) judges publication and promotion with the last Verified release's own
// checks. The independent approval Prompt 2.4.1A1 required is optional now and applies only when
// release/policy/governance.json requires it (docs/development-program/RELEASE_GOVERNANCE.md). The owner's physical-device testing follows
// publication and is stated as pending in the release notes and the signed manifest until it has happened. Promotion
// runs only through the Promote Verified Update Channel workflow, dry run first. A defective release is never moved or
// replaced: revert the defect and publish a higher, corrective version. Nothing here deploys to a server, moves
// Docker `latest` or changes a published tag or asset.
import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { registryDigest, ROOT } from './preflight.mjs';
import { acceptancePath, recordAcceptance, verifyAcceptance } from './acceptance.mjs';
import { APP_VERSION, RELEASE_TAG, milestoneBatchProblem } from './version-policy.mjs';
import { manifestForSource } from '../policy/baseline.mjs';
import { compareVersions } from '../ci/docker-verification.mjs';
import { ANDROID_CERT_SHA256, manifestFromChannel, parseKeyValue, parseSha256Sums, readChannelInput } from './verified-channel.mjs';

const config = JSON.parse(fs.readFileSync(path.join(ROOT, 'release/release-config.json'), 'utf8'));
const REPO = config.repository;
const IMAGE = config.server.image;
const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const sh = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 32 << 20, cwd: ROOT, ...opts }).trim();
const ghJson = (...args) => JSON.parse(sh('gh', args));
const fail = message => { throw new Error(message); };
const fileName = (pattern, values) => pattern.replace(/\{(\w+)\}/g, (_, k) => values[k] ?? fail(`No value for {${k}}.`));

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) fail(`Unexpected argument ${argv[i]}.`);
    const key = argv[i].slice(2);
    opts[key] = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
  }
  return opts;
}

async function anonymous(url, init) {
  const response = await fetch(url, { redirect: 'follow', ...init });
  if (!response.ok) fail(`${url} answered HTTP ${response.status}.`);
  return response;
}

async function registryLabels(tagOrDigest) {
  const repository = IMAGE.replace(/^ghcr\.io\//, '');
  const token = (await (await anonymous(`https://ghcr.io/token?scope=repository:${repository}:pull`)).json()).token;
  const headers = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json, application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.v2+json' };
  let manifest = await (await anonymous(`https://ghcr.io/v2/${repository}/manifests/${tagOrDigest}`, { headers })).json();
  if (Array.isArray(manifest.manifests)) {
    // An index: the image for the release platform (attestation manifests are platform unknown/unknown).
    const [os, arch] = config.server.platform.split('/');
    const entry = manifest.manifests.find(m => m.platform?.os === os && m.platform?.architecture === arch) ?? fail(`${IMAGE}:${tagOrDigest} has no ${config.server.platform} image.`);
    manifest = await (await anonymous(`https://ghcr.io/v2/${repository}/manifests/${entry.digest}`, { headers })).json();
  }
  if (!manifest.config?.digest) fail(`${IMAGE}:${tagOrDigest} has no image configuration.`);
  const configBlob = await (await anonymous(`https://ghcr.io/v2/${repository}/blobs/${manifest.config.digest}`, { headers: { Authorization: `Bearer ${token}` } })).json();
  return { labels: configBlob.config?.Labels ?? {}, platform: `${configBlob.os}/${configBlob.architecture}`, configDigest: manifest.config.digest };
}

const runInfo = id => ghJson('api', `repos/${REPO}/actions/runs/${id}`);
const runArtifacts = id => ghJson('api', `repos/${REPO}/actions/runs/${id}/artifacts?per_page=100`).artifacts.filter(a => !a.expired).map(a => a.name);
function runsFor(sha) {
  const runs = ghJson('api', `repos/${REPO}/actions/runs?head_sha=${sha}&per_page=100`).workflow_runs;
  return runs.map(r => ({ id: r.id, name: r.name, event: r.event, status: r.status, conclusion: r.conclusion, attempt: r.run_attempt, created: r.created_at, url: r.html_url }));
}

async function channelState() {
  try {
    // The public branch URL may briefly serve its previous value after promotion.
    const commit = ghJson('api', `repos/${REPO}/git/ref/heads/update-channel`).object?.sha;
    if (!/^[a-f0-9]{40}$/.test(commit ?? '')) fail('The Verified channel branch has no valid commit.');
    const url = `https://raw.githubusercontent.com/${REPO}/${commit}/channels/verified.json`;
    const doc = await (await anonymous(url, { cache: 'no-store' })).json();
    const manifest = manifestFromChannel(doc);
    return { version: manifest.release?.version ?? manifest.version ?? null, sequence: manifest.sequence ?? null, expires: manifest.expires ?? manifest.expiresAt ?? null };
  } catch (error) {
    return { error: error.message };
  }
}

/** Reconstruct where a release stands from Git, GitHub and the registry. Never trusts a local record. */
export async function releaseStatus({ version: wanted } = {}) {
  const version = wanted ?? JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
  if (!APP_VERSION.test(version)) fail('Pass a canonical X.Y.Z version.');
  const head = sh('git', ['rev-parse', 'HEAD']);
  sh('git', ['fetch', '--quiet', 'origin', 'main']);
  const remote = sh('git', ['rev-parse', 'origin/main']);
  const dirty = sh('git', ['status', '--porcelain', '--untracked-files=no']) !== '';
  const releases = ghJson('api', '--paginate', '--slurp', `repos/${REPO}/releases?per_page=100`).flat()
    .filter(r => !r.draft && RELEASE_TAG.exec(r.tag_name)?.[1] === version)
    .map(r => ({ tagName: r.tag_name }));
  const acceptanceTracked = sh('git', ['ls-tree', 'origin/main', '--', acceptancePath(version)]);
  const acceptance = acceptanceTracked ? JSON.parse(sh('git', ['show', `origin/main:${acceptancePath(version)}`])) : null;
  let source = acceptance?.sourceCommit ?? head;
  if (releases.length) source = ghJson('api', `repos/${REPO}/commits/${releases[0].tagName}`).sha;
  const acceptanceCommit = acceptance ? sh('git', ['log', '-1', '--format=%H', 'origin/main', '--', acceptancePath(version)]) : '';
  const runs = [...new Map([source, acceptanceCommit, head].filter(Boolean)
    .flatMap((sha, i) => (i === 0 ? runsFor(sha) : runsFor(sha).filter(r => r.event === 'workflow_dispatch' && r.name === config.release.dockerWorkflow)))
    .map(run => [run.id, run])).values()];
  const native = runs.filter(r => r.name === config.release.nativeWorkflow);
  const docker = runs.filter(r => r.name === config.release.dockerWorkflow);
  for (const r of [...native, ...docker]) if (r.conclusion === 'success') r.artifacts = runArtifacts(r.id);
  const signedNative = native.find(r => (!acceptance || r.id === acceptance.native.run) &&
    r.conclusion === 'success' && r.artifacts?.includes(config.android.signedArtifact) && r.artifacts?.includes(config.windows.artifact));
  const dockerPublish = docker.find(r => r.conclusion === 'success' && r.artifacts?.includes('docker-release-facts'));
  const dockerVerified = docker.find(r => (!acceptance || r.id === acceptance.docker.run) &&
    r.conclusion === 'success' && r.artifacts?.includes('docker-verification-summary') && r.artifacts?.includes('docker-candidate'));
  const versionTag = await registryDigest(IMAGE, version);
  const commitTag = await registryDigest(IMAGE, `sha-${source.slice(0, 7)}`);
  const channel = await channelState();
  const channelInput = fs.existsSync(path.join(ROOT, `release/channel/inputs/${version}.json`));
  const pending = [...native, ...docker].filter(r => r.status !== 'completed');
  let next;
  if (dirty && !releases.length) next = 'Commit or set aside local changes first.';
  else if (!releases.length && head !== remote) next = 'Push main so the release source is on GitHub.';
  else if (pending.length) next = `Wait for ${pending.map(r => `${r.name} run ${r.id}`).join(', ')}: npm run release:wait -- --run ${pending[0].id}`;
  else if (!versionTag && (!signedNative || !dockerVerified)) next = acceptance
    ? 'The accepted runs are unavailable. Verify replacement candidates and refresh the acceptance record.'
    : 'Prepare the release candidates: npm run release:start.';
  else if (!versionTag && !acceptance) next = `Test native run ${signedNative.id} and applicable integrations, then record acceptance with npm run release:accept -- --native-run ${signedNative.id} --docker-run ${dockerVerified.id} --prompt <n> --checks <file>. Push that record.`;
  else if (!versionTag) next = 'Publish the accepted Docker candidate: npm run release:start -- --publish-image.';
  else if (!releases.length) next = `Assemble and publish the prerelease: npm run release:assemble -- --native-run ${signedNative?.id ?? '<id>'} --docker-run ${dockerPublish?.id ?? '<id>'} --prompt <n> --out <dir>, then release:publish.`;
  else if (!channelInput) next = `Write release/channel/inputs/${version}.json (tested upgrade paths only, physicalDeviceTesting status, known limitations and the verification report), push it, then npm run release:promote -- --tag ${releases[0].tagName}.`;
  else if (channel.error) next = 'Confirm the current Verified channel before continuing promotion.';
  else if (APP_VERSION.test(channel.version) && compareVersions(channel.version, version) > 0) {
    next = `Historical release. The Verified channel has advanced to ${channel.version}.`;
  } else if (channel.version !== version) next = `Promote to the verified channel: npm run release:promote -- --tag ${releases[0].tagName} (AI Verified gate, workflow dry run, then the real run; automatic under owner policy GOV-2026-12-07, no human approval unless release/policy/governance.json requires it).`;
  else next = 'Complete: the verified channel names this release. Record the checkpoint: npm run release:checkpoint.';
  return {
    schema: 1, generatedAt: new Date().toISOString(), version, head, originMain: remote, dirty, source, acceptance,
    releases: releases.map(r => r.tagName),
    native: native.map(({ id, event, status, conclusion, attempt, url, artifacts }) => ({ id, event, status, conclusion, attempt, url, signed: Boolean(artifacts?.includes(config.android.signedArtifact)) })),
    // These flags describe the evidence artifacts a run kept (Prompt 1.10G and later). A successful run from before 1.10G
    // kept none, so it is marked legacy: its publication shows in the registry tags, not here.
    docker: docker.map(({ id, event, status, conclusion, attempt, url, artifacts }) => ({ id, event, status, conclusion, attempt, url,
      verificationSummary: Boolean(artifacts?.includes('docker-verification-summary')), releaseFacts: Boolean(artifacts?.includes('docker-release-facts')),
      legacyEvidence: conclusion === 'success' && !artifacts?.includes('docker-verification-summary') && !artifacts?.includes('docker-release-facts') })),
    // A successful run of this commit that kept its verification summary and candidate archive. The Docker workflow
    // still checks the workflow file, verifier policy, image ID and archive checksum before it reuses the evidence.
    reusableDockerRun: dockerVerified?.id ?? null,
    registry: { versionTag, commitTag, sameImage: Boolean(versionTag && versionTag === commitTag) },
    channel, channelInput, next,
    ownerAuthorizationRequired: ['Docker latest or stable promotion', 'any production deployment', 'moving or replacing a published tag, release or asset'],
  };
}

function printStatus(s) {
  const run = r => `${r.id} ${r.event} ${r.conclusion ?? r.status}${r.signed ? ' signed' : ''}${r.verificationSummary ? ' verification-summary' : ''}${r.releaseFacts ? ' release-facts' : ''}${r.legacyEvidence ? ' (pre-1.10G run, no evidence artifacts)' : ''}`;
  console.log([
    `Release ${s.version}  source ${s.source.slice(0, 12)}  main ${s.head === s.originMain ? 'in sync' : `local ${s.head.slice(0, 7)} / GitHub ${s.originMain.slice(0, 7)}`}${s.dirty ? '  (uncommitted changes)' : ''}`,
    `Native runs:  ${s.native.map(run).join('; ') || 'none'}`,
    `Docker runs:  ${s.docker.map(run).join('; ') || 'none'}`,
    `Image tags:   ${s.version} ${s.registry.versionTag ?? 'unpublished'}; sha-${s.source.slice(0, 7)} ${s.registry.commitTag ?? 'unpublished'}`,
    `Release:      ${s.releases.join(', ') || 'not published'}`,
    `Channel:      ${s.channel.error ? `unreadable (${s.channel.error})` : `${s.channel.version} sequence ${s.channel.sequence}`}; input for ${s.version}: ${s.channelInput ? 'present' : 'missing'}`,
    `Next:         ${s.next}`,
  ].join('\n'));
}

function download(runId, name, dir) {
  fs.mkdirSync(dir, { recursive: true });
  sh('gh', ['run', 'download', String(runId), '--repo', REPO, '-n', name, '-D', dir]);
  const files = [];
  const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else files.push(p); } };
  walk(dir);
  return files;
}

/**
 * Build the release assets from a signed native run and a Docker publish run, checking every identity. Since
 * Prompt 2.4.1A1 the assets include capability-manifest.json, the capability manifest of the exact source commit
 * (Checkpoint G); it is listed in SHA256SUMS.txt and described in provenance.json.
 */
export async function assemble({ nativeRun, dockerRun, prompt, out, tag: wantedTag }) {
  if (!nativeRun || !dockerRun || !prompt || !out) fail('Pass --native-run, --docker-run, --prompt and --out.');
  const native = runInfo(nativeRun);
  const docker = runInfo(dockerRun);
  if (native.name !== config.release.nativeWorkflow || native.path !== '.github/workflows/build-apps.yml') fail(`Run ${nativeRun} is not the native workflow.`);
  if (docker.name !== config.release.dockerWorkflow || docker.path !== '.github/workflows/docker-publish.yml') fail(`Run ${dockerRun} is not the Docker workflow.`);
  for (const r of [native, docker]) if (r.status !== 'completed' || r.conclusion !== 'success') fail(`Run ${r.id} finished as ${r.conclusion ?? r.status}.`);
  const source = native.head_sha;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'planaday-release-'));
  try {
    const apkFiles = download(nativeRun, config.android.signedArtifact, path.join(tmp, 'apk'));
    const apk = apkFiles.find(f => f.endsWith('.apk')) ?? fail('The native run has no APK.');
    const infoFile = apkFiles.find(f => path.basename(f) === 'build-info.txt') ?? fail('The native run has no build-info.txt.');
    const info = parseKeyValue(fs.readFileSync(infoFile, 'utf8'));
    const sums = apkFiles.find(f => path.basename(f) === 'SHA256SUMS');
    const apkBytes = fs.readFileSync(apk);
    const version = info.VersionName;
    if (!APP_VERSION.test(version)) fail('The APK build info has an invalid release version.');
    const promptProblem = milestoneBatchProblem(config.versioning, version, prompt);
    if (promptProblem) fail(promptProblem);
    const acceptance = JSON.parse(sh('git', ['show', `origin/main:${acceptancePath(version)}`]));
    if (String(prompt) !== acceptance.prompt) fail('The assembly prompt must match the reviewed acceptance record.');
    verifyAcceptance(acceptance, { version, source, native: nativeRun, docker: acceptance.docker.run });
    if (info.ApplicationId !== config.android.applicationId) fail('build-info names another application.');
    if (info.ReleaseSigned !== 'true') fail('The native run built an unsigned APK; a release needs the permanent signer.');
    if (info.CertificateSHA256 !== ANDROID_CERT_SHA256) fail('The APK signer is not the permanent Planaday certificate.');
    if (info.SourceCommit !== source) fail(`build-info names ${info.SourceCommit}, but the run built ${source}.`);
    if (info.Build !== `${native.id}.${native.run_attempt}`) fail(`build-info names build ${info.Build}, not ${native.id}.${native.run_attempt}.`);
    if (sums && !fs.readFileSync(sums, 'utf8').includes(sha256(apkBytes))) fail('The APK does not match the run\'s own checksum.');
    const exeFiles = download(nativeRun, config.windows.artifact, path.join(tmp, 'win')).filter(f => f.endsWith('.exe'));
    if (exeFiles.length !== 1) fail(`Expected one Windows program, found ${exeFiles.length}.`);
    const exeBytes = fs.readFileSync(exeFiles[0]);

    const short = source.slice(0, 7);
    const versionDigest = await registryDigest(IMAGE, version);
    const commitDigest = await registryDigest(IMAGE, `sha-${short}`);
    if (!versionDigest || versionDigest !== commitDigest) fail(`${IMAGE}:${version} and :sha-${short} must both name the same published image.`);
    const { labels, platform } = await registryLabels(versionDigest);
    if (labels['org.opencontainers.image.revision'] !== source || labels['org.opencontainers.image.version'] !== version) fail('The published image labels name another commit or version.');
    if (platform !== config.server.platform) fail(`The published image is ${platform}.`);
    if ((await registryDigest(IMAGE, 'latest')) === versionDigest) fail('Docker latest names this image; releases never move latest.');
    let checks;
    if (runArtifacts(dockerRun).includes('docker-release-facts')) {
      const facts = JSON.parse(fs.readFileSync(download(dockerRun, 'docker-release-facts', path.join(tmp, 'facts')).find(f => f.endsWith('.json')), 'utf8'));
      if (facts.digest !== versionDigest || facts.sourceCommit !== source) fail('The Docker publish facts disagree with the registry.');
      const verifiedRun = facts.verifiedRun;
      if (String(verifiedRun) !== String(acceptance.docker.run)) fail('The published image used a different Docker candidate run.');
      const summaryFile = download(verifiedRun, 'docker-verification-summary', path.join(tmp, 'summary')).find(f => path.basename(f) === 'summary.json');
      const summary = JSON.parse(fs.readFileSync(summaryFile, 'utf8'));
      if (!summary.ok || summary.candidate.sourceCommit !== source || summary.candidate.imageId !== facts.imageId) fail('The verification summary does not cover the published image.');
      checks = `${summary.passed}/${summary.executed}`;
    } else fail('The Docker publish run has no release facts for the accepted candidate.');

    const tag = wantedTag ?? `v${version}-rc.1`;
    const apkName = fileName(config.android.releaseFile, { version, versionCode: info.VersionCode });
    const exeName = fileName(config.windows.releaseFile, { version });
    const dockerRunUrl = `https://github.com/${REPO}/actions/runs/${dockerRun}`;
    const nativeRunUrl = `https://github.com/${REPO}/actions/runs/${nativeRun}`;
    const files = new Map();
    files.set(apkName, apkBytes);
    files.set(exeName, exeBytes);
    files.set('android-build-info.txt', fs.readFileSync(infoFile));
    files.set('docker-image.txt', Buffer.from([
      `PLANADAY_IMAGE=${IMAGE}@${versionDigest}`, `VersionTag=${IMAGE}:${version}`, `CommitTag=${IMAGE}:sha-${short}`, `SourceCommit=${source}`,
      `Platform=${platform}`, `IsolatedChecks=${checks}`, 'AnonymousPull=verified', 'LatestModified=false', `WorkflowRun=${dockerRunUrl}`, ''].join('\n')));
    const provenance = {
      version, tag, prerelease: true, prompt: String(prompt), sourceCommit: source, branch: 'main',
      android: { file: apkName, applicationId: info.ApplicationId, versionName: version, versionCode: Number(info.VersionCode), certificateSha256: info.CertificateSHA256, sha256: sha256(apkBytes), workflowRun: nativeRunUrl },
      windows: { file: exeName, version, sha256: sha256(exeBytes), workflowRun: nativeRunUrl },
      docker: { image: `${IMAGE}@${versionDigest}`, versionTag: `${IMAGE}:${version}`, commitTag: `${IMAGE}:sha-${short}`, digest: versionDigest, platform,
        isolatedChecks: checks, anonymousPullVerified: true, latestModified: false, workflowRun: dockerRunUrl },
    };
    const { bytes: capabilities } = manifestForSource({ commit: source, tag });
    const capabilityManifest = JSON.parse(capabilities.toString('utf8'));
    if (capabilityManifest.release.version !== version) fail(`The source of ${source} has the capability manifest of ${capabilityManifest.release.version}.`);
    files.set('capability-manifest.json', capabilities);
    provenance.capabilityManifest = { file: 'capability-manifest.json', sha256: sha256(capabilities), format: capabilityManifest.format, formatVersion: capabilityManifest.formatVersion };
    files.set('provenance.json', Buffer.from(`${JSON.stringify(provenance, null, 2)}\n`));
    files.set('SHA256SUMS.txt', Buffer.from([...files].map(([name, bytes]) => `${sha256(bytes)}  ${name}\n`).join('')));
    fs.mkdirSync(out, { recursive: true });
    for (const [name, bytes] of files) fs.writeFileSync(path.join(out, name), bytes);
    return { tag, version, source, files: [...files.keys()], digest: versionDigest, checks };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/** Download a published release without signing in and cross-check every file. */
export async function verifyPublication({ tag }) {
  const base = `https://github.com/${REPO}/releases/download/${tag}/`;
  const sums = parseSha256Sums((await (await anonymous(`${base}SHA256SUMS.txt`)).text()));
  const files = new Map();
  for (const name of sums.keys()) {
    const bytes = Buffer.from(await (await anonymous(base + encodeURIComponent(name))).arrayBuffer());
    if (sha256(bytes) !== sums.get(name)) fail(`${name} does not match SHA256SUMS.txt.`);
    files.set(name, bytes);
  }
  const text = name => files.get(name)?.toString('utf8') ?? fail(`The release has no ${name}.`);
  const info = parseKeyValue(text('android-build-info.txt'));
  const image = parseKeyValue(text('docker-image.txt'));
  const provenance = JSON.parse(text('provenance.json'));
  const version = provenance.version;
  if (provenance.tag !== tag || info.VersionName !== version) fail('The release files name another version or tag.');
  const tagCommit = ghJson('api', `repos/${REPO}/commits/${tag}`).sha;
  for (const [what, value] of [['android-build-info.txt', info.SourceCommit], ['docker-image.txt', image.SourceCommit], ['provenance.json', provenance.sourceCommit]]) {
    if (value !== tagCommit) fail(`${what} names ${value}; the tag points to ${tagCommit}.`);
  }
  if (info.CertificateSHA256 !== ANDROID_CERT_SHA256 || info.ReleaseSigned !== 'true') fail('The APK build info does not show the permanent signer.');
  const apkName = fileName(config.android.releaseFile, { version, versionCode: info.VersionCode });
  if (sha256(files.get(apkName) ?? fail(`The release has no ${apkName}.`)) !== provenance.android.sha256) fail('provenance.json does not describe the APK.');
  const exeName = fileName(config.windows.releaseFile, { version });
  if (sha256(files.get(exeName) ?? fail(`The release has no ${exeName}.`)) !== provenance.windows.sha256) fail('provenance.json does not describe the Windows program.');
  if (provenance.capabilityManifest) {
    const manifest = files.get(provenance.capabilityManifest.file) ?? fail('The release has no capability manifest.');
    if (sha256(manifest) !== provenance.capabilityManifest.sha256) fail('provenance.json does not describe the capability manifest.');
    const parsed = JSON.parse(manifest.toString('utf8'));
    if (parsed.release?.sourceCommit !== tagCommit || parsed.release?.version !== version) fail('The capability manifest names another commit or version.');
  }
  const digest = image.PLANADAY_IMAGE?.split('@')[1];
  if (digest !== provenance.docker.digest) fail('docker-image.txt and provenance.json name different images.');
  const versionDigest = await registryDigest(IMAGE, version);
  if (versionDigest !== digest) fail(`${IMAGE}:${version} is ${versionDigest}, not the released ${digest}.`);
  const { labels } = await registryLabels(digest);
  if (labels['org.opencontainers.image.revision'] !== tagCommit) fail('The image revision label differs from the release commit.');
  return { tag, version, source: tagCommit, files: [...files.keys()], digest, checks: image.IsolatedChecks,
    packageHashes: { android: provenance.android.sha256, windows: provenance.windows.sha256 } };
}

async function start({ dryRun, publishImage }) {
  const s = await releaseStatus({});
  if (s.dirty || s.head !== s.originMain) fail('Release from a clean, pushed main.');
  if (s.releases.length) fail(`Version ${s.version} is already released (${s.releases.join(', ')}). Use the next unused version.`);
  if (s.registry.versionTag && s.registry.sameImage) { console.log(s.next); return; }
  const pre = spawnSync(process.execPath, [path.join(ROOT, 'scripts/release/preflight.mjs'), '--release'], { encoding: 'utf8', cwd: ROOT });
  process.stdout.write(pre.stdout);
  if (pre.status !== 0) fail('Preflight failed; nothing was dispatched.');
  const actions = [];
  if (publishImage) {
    if (!s.acceptance) fail('Record and push candidate acceptance before publication.');
    const { native, docker } = s.acceptance;
    verifyAcceptance(s.acceptance, { version: s.version, source: s.source, native: native.run, docker: docker.run });
    actions.push(['gh', ['workflow', 'run', 'docker-publish.yml', '--repo', REPO, '--ref', 'main', '-f', 'publish=true', '-f', `source_ref=${s.source}`,
      '-f', `native_run=${native.run}`, '-f', `reuse_run=${docker.run}`]]);
  } else if (!s.acceptance) {
    if (!s.native.some(r => r.signed || r.status !== 'completed')) {
      actions.push(['gh', ['workflow', 'run', 'build-apps.yml', '--repo', REPO, '--ref', 'main', '-f', 'require_signed_apk=true']]);
    }
    if (!s.reusableDockerRun && !s.docker.some(r => r.status !== 'completed')) {
      actions.push(['gh', ['workflow', 'run', 'docker-publish.yml', '--repo', REPO, '--ref', 'main', '-f', 'publish=false', '-f', `source_ref=${s.source}`]]);
    }
  }
  if (!actions.length) { console.log(`Nothing to dispatch. ${s.next}`); return; }
  for (const [cmd, args] of actions) {
    console.log(`${dryRun ? 'Would run' : 'Running'}: ${cmd} ${args.join(' ')}`);
    if (!dryRun) sh(cmd, args);
  }
  console.log('Then run npm run release:status.');
}

const PROMOTE_WORKFLOW = 'promote-verified.yml';
const TAG_PATTERN = /^v(\d+\.\d+\.\d+)-rc\.\d+$/;

/** The run a workflow_dispatch just created (dispatch returns no id). Waits up to a minute for it to be listed. */
async function dispatchedRun(after) {
  for (let i = 0; i < 20; i++) {
    const runs = ghJson('run', 'list', '--repo', REPO, '--workflow', PROMOTE_WORKFLOW, '--event', 'workflow_dispatch', '--limit', '5', '--json', 'databaseId,createdAt');
    const mine = runs.filter(r => Date.parse(r.createdAt) >= after - 5000).sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
    if (mine.length) return mine[0].databaseId;
    await new Promise(resolve => setTimeout(resolve, 3000));
  }
  return fail('The promotion run did not appear. Check the Actions tab before dispatching again.');
}

/**
 * Promote a published, verified release to the verified channel (owner policy of Prompt 1.12, amended by GOV-2026-12-07):
 * the release files must verify anonymously, the reviewed channel input must be on GitHub main and state the
 * physical-device testing status, the AI Verified gate must pass on the records of GitHub main, then the workflow runs as
 * a dry run and, only if that succeeds, for real. The workflow runs the same gate again. Each run is watched once.
 */
export async function promote({ tag, dryRunOnly = false }) {
  const version = TAG_PATTERN.exec(tag ?? '')?.[1] ?? fail('Pass --tag vX.Y.Z-rc.N of a published release.');
  const release = ghJson('release', 'view', tag, '--repo', REPO, '--json', 'isDraft,tagName');
  if (release.isDraft || release.tagName !== tag) fail(`${tag} is not a published release.`);
  const published = await verifyPublication({ tag });
  console.log(`Release ${tag}: ${published.files.length} files verified anonymously; image ${published.digest}.`);
  sh('git', ['fetch', '--quiet', 'origin', 'main']);
  const inputPath = `release/channel/inputs/${version}.json`;
  let input;
  try { input = JSON.parse(sh('git', ['show', `origin/main:${inputPath}`])); } catch { fail(`${inputPath} is not on GitHub main. Commit and push the reviewed channel input first.`); }
  const reviewed = readChannelInput(input, version);
  if (!reviewed.physicalDeviceTesting) fail(`${inputPath} must state physicalDeviceTesting.status ("pending" until the owner has tested on devices).`);
  const before = await channelState();
  if (before.version === version) { console.log(`The verified channel already names ${version} (sequence ${before.sequence}). Nothing to do.`); return; }
  // GOV-2026-12-07: AI Verified, judged on the records GitHub main holds, before anything is dispatched.
  await policyGate(published.source, 'promote', 'origin/main', published.packageHashes);
  for (const dry of dryRunOnly ? [true] : [true, false]) {
    const at = Date.now();
    sh('gh', ['workflow', 'run', PROMOTE_WORKFLOW, '--repo', REPO, '--ref', 'main', '-f', `tag=${tag}`, '-f', `dry_run=${dry}`]);
    const id = await dispatchedRun(at);
    console.log(`${dry ? 'Dry run' : 'Promotion'}: https://github.com/${REPO}/actions/runs/${id}`);
    const watched = spawnSync('gh', ['run', 'watch', String(id), '--repo', REPO, '--exit-status', '--interval', '30', '--compact'], { stdio: 'inherit' });
    if (watched.status !== 0) fail(`Run ${id} did not succeed; nothing further was dispatched. Read its summary, fix the cause, then run release:promote again.`);
  }
  if (dryRunOnly) { console.log('Dry run succeeded. Nothing was published.'); return; }
  console.log(`Promoted ${tag}. The workflow verified the published channel and :verified anonymously. Next: npm run release:checkpoint.`);
}

/** Run the trusted policy gate; stop with its failures, blockers and the owner actions they need. */
async function policyGate(candidate, mode, recordsRef = 'HEAD', packageHashes) {
  const { runGate } = await import('../policy/policy-gate.mjs');
  const report = await runGate({ candidate, mode, recordsRef, packageHashes });
  for (const item of report.recorded ?? []) console.log(`Recorded for the promotion audit: ${item}`);
  if (report.aiVerified) console.log(`AI Verified: ${report.aiVerified.result === 'promote' ? 'yes' : report.aiVerified.result}; independent approval ${report.aiVerified.independentApproval ?? 'unknown'}.`);
  const problems = [...report.failures, ...report.blockers];
  if (problems.length) {
    const actions = report.ownerActions.length ? `\nOwner actions:\n - ${report.ownerActions.join('\n - ')}` : '';
    fail(`The policy gate (${mode}) stopped here:\n - ${problems.join('\n - ')}${actions}`);
  }
  console.log(`Policy gate (${mode}) passed for ${candidate.slice(0, 12)} against ${report.trusted.ref}.`);
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  const opts = parseArgs(rest);
  if (command === 'status') {
    const s = await releaseStatus({ version: opts.version });
    if (opts.json) console.log(JSON.stringify(s, null, 1)); else printStatus(s);
  } else if (command === 'checkpoint') {
    const s = await releaseStatus({ version: opts.version });
    const file = path.join(ROOT, `release/checkpoints/${s.version}.json`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify(s, null, 1)}\n`);
    printStatus(s);
    console.log(`Wrote ${path.relative(ROOT, file)} (no secrets; commit it with the records).`);
  } else if (command === 'start') {
    await start({ dryRun: Boolean(opts['dry-run']), publishImage: Boolean(opts['publish-image']) });
  } else if (command === 'accept') {
    const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
    if (!opts.checks || !opts.prompt || !opts['native-run'] || !opts['docker-run']) {
      fail('Pass --native-run, --docker-run, --prompt and --checks <json file>.');
    }
    const native = opts['native-run'];
    if (!/^[1-9]\d{0,14}$/.test(native)) fail('Pass the native workflow run ID.');
    const source = runInfo(native).head_sha;
    const record = recordAcceptance({ version, source, native, docker: opts['docker-run'], prompt: opts.prompt,
      checks: JSON.parse(fs.readFileSync(opts.checks, 'utf8')) });
    const file = path.join(ROOT, acceptancePath(version));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`);
    console.log(`Wrote ${acceptancePath(version)}. Review and push the engineering evidence, then run release:start -- --publish-image.`);
  } else if (command === 'wait') {
    if (!/^\d+$/.test(String(opts.run))) fail('Pass --run <id>.');
    const r = spawnSync('gh', ['run', 'watch', String(opts.run), '--repo', REPO, '--exit-status', '--interval', '60', '--compact'], { stdio: 'inherit' });
    process.exit(r.status ?? 1);
  } else if (command === 'assemble') {
    const r = await assemble({ nativeRun: opts['native-run'], dockerRun: opts['docker-run'], prompt: opts.prompt, out: opts.out, tag: opts.tag });
    console.log(`Assembled ${r.tag} from ${r.source.slice(0, 12)}: ${r.files.join(', ')}. Image ${r.digest}, ${r.checks} isolated checks.`);
  } else if (command === 'publish') {
    const dir = opts.dir ?? fail('Pass --dir.');
    const provenance = JSON.parse(fs.readFileSync(path.join(dir, 'provenance.json'), 'utf8'));
    const notes = opts['notes-file'] ?? fail('Pass --notes-file (reviewed release notes).');
    // Owner policy (Prompt 1.12): every release note says where the owner's physical-device testing stands.
    if (!/physical[- ]device testing/i.test(fs.readFileSync(notes, 'utf8'))) fail('The release notes must state the physical-device testing status (pending until the owner has tested).');
    if (TAG_PATTERN.exec(provenance.tag)?.[1] !== provenance.version) fail('The release tag must match the application version.');
    const tags = ghJson('api', '--paginate', '--slurp', `repos/${REPO}/tags?per_page=100`).flat().map(t => t.name);
    if (tags.some(tag => RELEASE_TAG.exec(tag)?.[1] === provenance.version)) fail(`Version ${provenance.version} already has a Git tag. Versions are never reused.`);
    // Prompt 2.4.1A1: the trusted policy gate, with CI evidence read from GitHub for the exact source commit.
    const packageHashes = {};
    for (const platform of ['android', 'windows']) {
      const file = provenance[platform].file;
      if (path.basename(file) !== file) fail(`Invalid ${platform} package name in the assembled release.`);
      packageHashes[platform] = sha256(fs.readFileSync(path.join(dir, file)));
      if (packageHashes[platform] !== provenance[platform].sha256) fail(`The assembled ${platform} package differs from its provenance.`);
    }
    await policyGate(provenance.sourceCommit, 'release', 'HEAD', packageHashes);
    const assets = fs.readFileSync(path.join(dir, 'SHA256SUMS.txt'), 'utf8').trim().split('\n').map(l => l.split(/\s+/)[1]);
    const args = ['release', 'create', provenance.tag, '--repo', REPO, '--target', provenance.sourceCommit, '--prerelease', '--title', opts.title ?? `Planaday ${provenance.version}`,
      '--notes-file', notes, ...assets.map(a => path.join(dir, a)), path.join(dir, 'SHA256SUMS.txt')];
    console.log(`${opts['dry-run'] ? 'Would run' : 'Running'}: gh ${args.map(a => (a.includes(' ') ? `"${a}"` : a)).join(' ')}`);
    if (!opts['dry-run']) { sh('gh', args); console.log('Published. Next: npm run release:verify -- --tag', provenance.tag); }
  } else if (command === 'promote') {
    await promote({ tag: opts.tag, dryRunOnly: Boolean(opts['dry-run-only']) });
  } else if (command === 'verify') {
    const r = await verifyPublication({ tag: opts.tag ?? fail('Pass --tag.') });
    console.log(`Verified ${r.tag} without signing in: ${r.files.length} files match SHA256SUMS.txt and each other; source ${r.source.slice(0, 12)}; image ${r.digest} (${r.checks}).`);
  } else {
    console.error('Usage: release.mjs status|checkpoint|start|accept|wait|assemble|publish|verify|promote [options]');
    process.exit(2);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  main().catch(error => { console.error(`release: ${error.message}`); process.exit(1); });
}
