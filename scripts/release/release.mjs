// Prompt 1.10G release controller. Deterministic steps for the unified release, so a developer (human or AI) runs
// commands instead of re-deriving the procedure, and an interrupted release resumes from GitHub's real state.
//
//   npm run release:status [-- --version X.Y.Z] [--json]   where the release stands and the next required action
//   npm run release:preflight [-- --online|--release]      configuration checks before any build
//   npm run release:start [-- --dry-run]                   dispatch the signed native run and the Docker publish run
//   npm run release:wait -- --run <id>                     one blocking watch of a run (no repeated polling)
//   npm run release:assemble -- --native-run <id> --docker-run <id> --prompt <n> --out <dir>
//                                                          build the six release assets from the runs, checked
//   npm run release:publish -- --dir <dir> --notes-file <md> [--dry-run]
//   npm run release:verify -- --tag vX.Y.Z-rc.N           download every asset without signing in and cross-check
//   npm run release:promote -- --tag vX.Y.Z-rc.N [--dry-run-only]
//                                                          verified channel: workflow dry run, then the real run
//   npm run release:checkpoint [-- --version X.Y.Z]        write release/checkpoints/<version>.json for a handoff
//
// Owner policy (Prompt 1.12, 2026-12-04): a published release that passed every mandatory engineering gate (automated,
// security, packaged application and applicable integration verification, plus the fail-closed Docker gate) is promoted
// to the existing verified channel without a separate owner approval. The owner's physical-device testing follows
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
import { ANDROID_CERT_SHA256, manifestFromChannel, parseKeyValue, parseSha256Sums, readChannelInput } from './verified-channel.mjs';

const config = JSON.parse(fs.readFileSync(path.join(ROOT, 'release/release-config.json'), 'utf8'));
const REPO = config.repository;
const IMAGE = config.server.image;
const CHANNEL_URL = `https://raw.githubusercontent.com/${REPO}/update-channel/channels/verified.json`;
const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const sh = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], cwd: ROOT, ...opts }).trim();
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
    const doc = await (await anonymous(CHANNEL_URL, { cache: 'no-store' })).json();
    const manifest = manifestFromChannel(doc);
    return { version: manifest.release?.version ?? manifest.version ?? null, sequence: manifest.sequence ?? null, expires: manifest.expires ?? manifest.expiresAt ?? null };
  } catch (error) {
    return { error: error.message };
  }
}

/** Reconstruct where a release stands from Git, GitHub and the registry. Never trusts a local record. */
export async function releaseStatus({ version: wanted } = {}) {
  const version = wanted ?? JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
  const head = sh('git', ['rev-parse', 'HEAD']);
  sh('git', ['fetch', '--quiet', 'origin', 'main']);
  const remote = sh('git', ['rev-parse', 'origin/main']);
  const dirty = sh('git', ['status', '--porcelain', '--untracked-files=no']) !== '';
  const releases = ghJson('release', 'list', '--repo', REPO, '--limit', '200', '--json', 'tagName,isPrerelease,publishedAt').filter(r => r.tagName.startsWith(`v${version}-rc.`));
  let source = head;
  if (releases.length) source = ghJson('api', `repos/${REPO}/commits/${releases[0].tagName}`).sha;
  const runs = runsFor(source);
  const native = runs.filter(r => r.name === config.release.nativeWorkflow);
  const docker = runs.filter(r => r.name === config.release.dockerWorkflow);
  for (const r of [...native, ...docker]) if (r.conclusion === 'success') r.artifacts = runArtifacts(r.id);
  const signedNative = native.find(r => r.conclusion === 'success' && r.artifacts?.includes(config.android.signedArtifact) && r.artifacts?.includes(config.windows.artifact));
  const dockerPublish = docker.find(r => r.conclusion === 'success' && r.artifacts?.includes('docker-release-facts'));
  const dockerVerified = docker.find(r => r.conclusion === 'success' && r.artifacts?.includes('docker-verification-summary') && r.artifacts?.includes('docker-candidate'));
  const versionTag = await registryDigest(IMAGE, version);
  const commitTag = await registryDigest(IMAGE, `sha-${source.slice(0, 7)}`);
  const channel = await channelState();
  const channelInput = fs.existsSync(path.join(ROOT, `release/channel/inputs/${version}.json`));
  const pending = runs.filter(r => r.status !== 'completed');
  let next;
  if (dirty && !releases.length) next = 'Commit or set aside local changes first.';
  else if (!releases.length && head !== remote) next = 'Push main so the release source is on GitHub.';
  else if (pending.length) next = `Wait for ${pending.map(r => `${r.name} run ${r.id}`).join(', ')}: npm run release:wait -- --run ${pending[0].id}`;
  else if (!signedNative && !versionTag) next = 'Start the release: npm run release:start (dispatches the signed native build).';
  else if (!versionTag) next = `Publish the server image: npm run release:start (native run ${signedNative.id}${dockerVerified ? `, reusing verified Docker run ${dockerVerified.id}` : ''}).`;
  else if (!releases.length) next = `Assemble and publish the prerelease: npm run release:assemble -- --native-run ${signedNative?.id ?? '<id>'} --docker-run ${dockerPublish?.id ?? '<id>'} --prompt <n> --out <dir>, then release:publish.`;
  else if (!channelInput) next = `Write release/channel/inputs/${version}.json (tested upgrade paths only, physicalDeviceTesting status), push it, then npm run release:promote -- --tag ${releases[0].tagName}.`;
  else if (channel.version !== version) next = `Promote to the verified channel: npm run release:promote -- --tag ${releases[0].tagName} (workflow dry run, then the real run; no separate owner approval under the Prompt 1.12 policy).`;
  else next = 'Complete: the verified channel names this release. Record the checkpoint: npm run release:checkpoint.';
  return {
    schema: 1, generatedAt: new Date().toISOString(), version, head, originMain: remote, dirty, source,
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

/** Build the six release assets from a signed native run and a Docker publish run, checking every identity. */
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
    const dockerArtifacts = runArtifacts(dockerRun);
    if (dockerArtifacts.includes('docker-release-facts')) {
      const facts = JSON.parse(fs.readFileSync(download(dockerRun, 'docker-release-facts', path.join(tmp, 'facts')).find(f => f.endsWith('.json')), 'utf8'));
      if (facts.digest !== versionDigest || facts.sourceCommit !== source) fail('The Docker publish facts disagree with the registry.');
      const verifiedRun = facts.verifiedRun;
      const summaryFile = download(verifiedRun, 'docker-verification-summary', path.join(tmp, 'summary')).find(f => path.basename(f) === 'summary.json');
      const summary = JSON.parse(fs.readFileSync(summaryFile, 'utf8'));
      if (!summary.ok || summary.candidate.sourceCommit !== source || summary.candidate.imageId !== facts.imageId) fail('The verification summary does not cover the published image.');
      checks = `${summary.passed}/${summary.executed}`;
    } else {
      // Runs before Prompt 1.10G: the verifier's last line is the only record of the count.
      const log = sh('gh', ['run', 'view', String(dockerRun), '--repo', REPO, '--log'], { maxBuffer: 256 << 20 });
      const m = [...log.matchAll(/RESULT (\d+)\/(\d+)/g)].at(-1) ?? fail('The Docker run log has no RESULT line.');
      if (m[1] !== m[2]) fail(`The Docker run passed ${m[1]} of ${m[2]} checks.`);
      checks = `${m[1]}/${m[2]}`;
    }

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
  const digest = image.PLANADAY_IMAGE?.split('@')[1];
  if (digest !== provenance.docker.digest) fail('docker-image.txt and provenance.json name different images.');
  const versionDigest = await registryDigest(IMAGE, version);
  if (versionDigest !== digest) fail(`${IMAGE}:${version} is ${versionDigest}, not the released ${digest}.`);
  const { labels } = await registryLabels(digest);
  if (labels['org.opencontainers.image.revision'] !== tagCommit) fail('The image revision label differs from the release commit.');
  return { tag, version, source: tagCommit, files: [...files.keys()], digest, checks: image.IsolatedChecks };
}

async function start({ dryRun }) {
  const s = await releaseStatus({});
  if (s.dirty || s.head !== s.originMain) fail('Release from a clean, pushed main.');
  if (s.releases.length) fail(`Version ${s.version} is already released (${s.releases.join(', ')}). Use the next unused version.`);
  const pre = spawnSync(process.execPath, [path.join(ROOT, 'scripts/release/preflight.mjs'), '--release'], { encoding: 'utf8', cwd: ROOT });
  process.stdout.write(pre.stdout);
  if (pre.status !== 0) fail('Preflight failed; nothing was dispatched.');
  const native = s.native.find(r => r.conclusion === 'success' && r.signed);
  const inFlight = s.native.find(r => r.status !== 'completed');
  const actions = [];
  if (!native && !inFlight) actions.push(['gh', ['workflow', 'run', 'build-apps.yml', '--repo', REPO, '--ref', 'main', '-f', 'require_signed_apk=true']]);
  const nativeId = native?.id ?? inFlight?.id;
  const reuse = s.reusableDockerRun;
  if (!s.registry.versionTag && nativeId) {
    actions.push(['gh', ['workflow', 'run', 'docker-publish.yml', '--repo', REPO, '--ref', 'main', '-f', 'publish=true', '-f', `source_ref=${s.source}`,
      '-f', `native_run=${nativeId}`, ...(reuse ? ['-f', `reuse_run=${reuse}`] : [])]]);
  }
  if (!actions.length) { console.log(`Nothing to dispatch. ${s.next}`); return; }
  for (const [cmd, args] of actions) {
    console.log(`${dryRun ? 'Would run' : 'Running'}: ${cmd} ${args.join(' ')}`);
    if (!dryRun) sh(cmd, args);
  }
  if (!nativeId) console.log('The Docker publish run is dispatched once the native run exists: run release:start again after it starts.');
  console.log('Then: npm run release:status (one call; the publish run waits for the native run itself).');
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
 * Promote a published, verified release to the verified channel (owner policy of Prompt 1.12): the release files must
 * verify anonymously, the reviewed channel input must be on GitHub main and state the physical-device testing status,
 * then the workflow runs as a dry run and, only if that succeeds, for real. Each run is watched once.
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
    await start({ dryRun: Boolean(opts['dry-run']) });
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
    const tags = ghJson('release', 'list', '--repo', REPO, '--limit', '200', '--json', 'tagName').map(r => r.tagName);
    if (tags.includes(provenance.tag)) fail(`${provenance.tag} already exists. Releases are never replaced.`);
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
    console.error('Usage: release.mjs status|checkpoint|start|wait|assemble|publish|verify|promote [options]');
    process.exit(2);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  main().catch(error => { console.error(`release: ${error.message}`); process.exit(1); });
}
