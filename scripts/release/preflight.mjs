// Prompt 1.10G release preflight. Fast checks that run before any expensive build, so a configuration mismatch (such
// as the 5.0.28 workflow that still expected target SDK 36) stops the release before any platform publishes.
//
//   node scripts/release/preflight.mjs                 offline repository checks
//   node scripts/release/preflight.mjs --online        also GitHub and registry state (needs gh signed in)
//   node scripts/release/preflight.mjs --release       online, and the version must still be unpublished
//   --github-output                                    write the Android and Windows expectations for later steps
//
// It reads names and public values only. Secret values are never read; only the presence of secret names is checked.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { compareVersions, validateInventory, validateManifest, MANIFEST_PATH, INVENTORY_PATH } from '../ci/docker-verification.mjs';
import { readChannelInput, ANDROID_CERT_SHA256 } from './verified-channel.mjs';
import { APP_VERSION, RELEASE_TAG, nextReleaseVersion, versionPolicyProblems } from './version-policy.mjs';

export const ROOT = path.resolve(import.meta.dirname, '../..');
export const CONFIG_PATH = 'release/release-config.json';

/** Offline checks. Returns { problems, config, version }. */
export function checkRepository(root = ROOT) {
  const problems = [];
  const read = p => fs.readFileSync(path.join(root, p), 'utf8');
  const json = p => JSON.parse(read(p));
  const config = json(CONFIG_PATH);
  const a = config.android ?? {};
  if (config.schema !== 1) problems.push('release-config schema must be 1.');
  if (a.applicationId !== 'com.dayplana.planner') problems.push('The Android application ID must stay com.dayplana.planner.');
  for (const key of ['compileSdk', 'targetSdk', 'minSdk']) if (!Number.isInteger(a[key])) problems.push(`android.${key} must be a whole number.`);
  if (a.targetSdk > a.compileSdk) problems.push('android.targetSdk cannot exceed compileSdk.');
  if (!/^\d+\.\d+\.\d+$/.test(a.buildTools ?? '') || Number(a.buildTools.split('.')[0]) < a.compileSdk) problems.push('android.buildTools must be at least the compile SDK.');
  if (a.platform !== `android-${a.compileSdk}.0`) problems.push(`android.platform must be android-${a.compileSdk}.0.`);
  if (!a.requiredPermissions?.includes('android.permission.ACCESS_LOCAL_NETWORK') && a.targetSdk >= 37) problems.push('Target SDK 37 needs ACCESS_LOCAL_NETWORK in requiredPermissions.');
  if (config.windows?.storageOrigin !== 'http://127.0.0.1:41932') problems.push('The Windows storage origin must stay http://127.0.0.1:41932.');
  // Prompt 2.4.1A5: the design audit's renderer is pinned by digest; a tag alone could change the browser and fonts.
  if (!/^[a-z0-9.\/-]+:[\w.-]+@sha256:[0-9a-f]{64}$/.test(config.design?.renderer?.image ?? '')) problems.push('design.renderer.image must name an image tag pinned by its sha256 digest.');
  if (!Number.isInteger(config.design?.auditShards) || config.design.auditShards < 1) problems.push('design.auditShards must be a whole number of at least 1.');
  if (config.windows?.architecture !== 'x64') problems.push('The Windows architecture must be x64.');

  const version = json('package.json').version;
  if (!APP_VERSION.test(version ?? '')) problems.push('package.json version must be canonical X.Y.Z with up to four digits per component.');
  problems.push(...versionPolicyProblems(config.versioning, version));
  const lock = json('package-lock.json');
  const desktop = json('desktop/package.json');
  const desktopLock = json('desktop/package-lock.json');
  const versions = {
    'package-lock.json': lock.version, 'package-lock.json packages[""]': lock.packages?.['']?.version,
    'desktop/package.json': desktop.version, 'desktop/package-lock.json': desktopLock.version,
    'desktop/package-lock.json packages[""]': desktopLock.packages?.['']?.version,
    'src/core/releaseInfo.ts': /version:\s*'([^']+)'/.exec(read('src/core/releaseInfo.ts'))?.[1],
    'src/data/changelog.ts (newest entry)': /version:\s*'([^']+)'/.exec(read('src/data/changelog.ts'))?.[1],
    'CHANGELOG.md (newest entry)': /^## \[(\d+\.\d+\.\d+)\]/m.exec(read('CHANGELOG.md'))?.[1],
  };
  for (const [where, v] of Object.entries(versions)) if (v !== version) problems.push(`${where} has version ${v ?? 'none'}, package.json has ${version}.`);
  const electron = desktop.devDependencies?.electron ?? desktop.dependencies?.electron;
  if (electron !== config.windows?.electron) problems.push(`desktop/package.json pins Electron ${electron}; release-config expects ${config.windows?.electron}.`);

  const configure = read('scripts/configure-android.mjs');
  if (!configure.includes('release/release-config.json') || /const (compileSdk|targetSdk|minSdk)\s*=\s*\d+/.test(configure)) {
    problems.push('scripts/configure-android.mjs must take its SDK levels from release/release-config.json.');
  }
  // Workflows must not carry their own copies of these expectations (the 5.0.28 failure).
  const literal = [/targetSdkVersion:'\d+'/, /compileSdkVersion='\d+'/, /build-tools[/;]\d+\.\d+\.\d+/, /platforms;android-\d+/, /android-\d+\.\d\/android\.jar/,
    /release download v\d+\.\d+\.\d+-rc\.\d+/];
  for (const file of fs.readdirSync(path.join(root, '.github/workflows'))) {
    const text = read(`.github/workflows/${file}`);
    for (const re of literal) if (re.test(text)) problems.push(`.github/workflows/${file} hard-codes ${re.exec(text)[0]}; read it from release/release-config.json.`);
    for (const m of text.matchAll(/uses:\s*([^\s#]+)/g)) {
      const ref = m[1];
      if (ref.startsWith('./')) continue;
      if (!/@[0-9a-f]{40}$/.test(ref)) problems.push(`.github/workflows/${file} uses ${ref}; pin actions to a reviewed full commit.`);
    }
  }
  // Prompt 2.4.1A3: every release candidate must pass the features check and kill every controlled mutant in the
  // required Linux job, so removing either step stops the release here.
  const linuxJob = /^  linux-tests:\n([\s\S]*?)(?=^  [a-z][\w-]*:\n)/m.exec(read('.github/workflows/build-apps.yml').replace(/\r\n/g, '\n'))?.[1] ?? '';
  const runs = linuxJob.split('\n').map(line => line.trim()).filter(line => line.startsWith('run:')).map(line => line.replace(/^run:\s*/, ''));
  for (const step of ['npm run features -- check', 'npm run features -- mutate']) {
    if (!runs.some(run => run.startsWith(step))) problems.push(`The linux-tests job of build-apps.yml must run ${step}.`);
  }
  // Prompt 2.4.1A3 (D-A3-001): both test jobs run the complete suite, directly or through the two-part runner.
  const appsWorkflow = read('.github/workflows/build-apps.yml').replace(/\r\n/g, '\n');
  for (const job of ['linux-tests', 'windows-tests']) {
    const body = new RegExp(`^  ${job}:\\n([\\s\\S]*?)(?=^  [a-z][\\w-]*:\\n)`, 'm').exec(appsWorkflow)?.[1] ?? '';
    const lines = body.split('\n').map(line => line.trim().replace(/^run:\s*/, ''));
    if (!lines.some(line => line === 'node scripts/ci/run-test-suite.mjs' || line === 'npm test')) {
      problems.push(`The ${job} job of build-apps.yml must run the complete suite (node scripts/ci/run-test-suite.mjs or npm test).`);
    }
  }
  const docker = read('.github/workflows/docker-publish.yml');
  for (const label of config.server?.labels ?? []) if (!docker.includes(label)) problems.push(`The Docker workflow does not set the ${label} label.`);
  const dockerfile = read('Dockerfile');
  for (const m of dockerfile.matchAll(/^FROM\s+(\S+)/gm)) if (!/@sha256:[0-9a-f]{64}$/.test(m[1])) problems.push(`Dockerfile base image ${m[1]} is not pinned by digest.`);

  const manifest = json(MANIFEST_PATH);
  for (const p of validateManifest(manifest)) problems.push(`${MANIFEST_PATH}: ${p}`);
  for (const p of validateInventory(json(INVENTORY_PATH))) problems.push(`${INVENTORY_PATH}: ${p}`);
  const newer = (manifest.baselines ?? []).filter(b => APP_VERSION.test(b.version) && APP_VERSION.test(version ?? '') && compareVersions(b.version, version) > 0);
  if (newer.length) problems.push(`Baselines ${newer.map(b => b.version).join(', ')} are newer than the source version ${version}.`);

  const inputs = path.join(root, 'release/channel/inputs');
  for (const file of fs.existsSync(inputs) ? fs.readdirSync(inputs) : []) {
    if (!file.endsWith('.json')) continue;
    try { readChannelInput(JSON.parse(read(`release/channel/inputs/${file}`)), file.replace(/\.json$/, '')); }
    catch (error) { problems.push(`release/channel/inputs/${file}: ${error.message}`); }
  }
  return { problems, config, version };
}

const ACCEPT = 'application/vnd.oci.image.index.v1+json, application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.v2+json, application/vnd.docker.distribution.manifest.list.v2+json';
export async function registryDigest(image, tag, fetchImpl = fetch) {
  const repository = image.replace(/^ghcr\.io\//, '');
  const token = (await (await fetchImpl(`https://ghcr.io/token?scope=repository:${repository}:pull`)).json()).token;
  const response = await fetchImpl(`https://ghcr.io/v2/${repository}/manifests/${tag}`, { method: 'HEAD', headers: { Authorization: `Bearer ${token}`, Accept: ACCEPT } });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Registry answered HTTP ${response.status} for ${tag}.`);
  const digest = response.headers.get('docker-content-digest');
  if (!digest) throw new Error(`Registry did not report a digest for ${tag}.`);
  return digest;
}

const ghJson = args => JSON.parse(execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 32 << 20 }));

/** Online checks: tags, registry, manifest completeness, signer configuration. */
export async function checkOnline({ root = ROOT, config, version, release = false, fetchImpl = fetch, gh = ghJson }) {
  const problems = [];
  const repo = config.repository;
  const releases = gh(['api', '--paginate', '--slurp', `repos/${repo}/releases?per_page=100`]).flat().filter(r => !r.draft);
  const tags = gh(['api', '--paginate', '--slurp', `repos/${repo}/tags?per_page=100`]).flat().map(t => t.name);
  const mine = tags.filter(t => RELEASE_TAG.exec(t)?.[1] === version);
  const versionDigest = await registryDigest(config.server.image, version, fetchImpl);
  const manifest = JSON.parse(fs.readFileSync(path.join(root, MANIFEST_PATH), 'utf8'));
  const published = [...new Set(releases.map(r => RELEASE_TAG.exec(r.tag_name)?.[1]).filter(v => APP_VERSION.test(v ?? '')))];
  if (release) {
    if (mine.length) problems.push(`Version ${version} already has Git tag ${mine.join(', ')}. Use the next unused version.`);
    if (versionDigest) problems.push(`${config.server.image}:${version} is already published (${versionDigest}). Published tags are never moved.`);
    if (!mine.length && !versionDigest) {
      const occupied = [...published, ...manifest.baselines.map(b => b.version),
        ...tags.map(t => RELEASE_TAG.exec(t)?.[1]).filter(v => APP_VERSION.test(v ?? ''))].sort(compareVersions);
      try {
        const next = nextReleaseVersion(config.versioning, occupied.at(-1));
        const nextFromPublic = nextReleaseVersion(config.versioning, published.sort(compareVersions).at(-1));
        if (nextFromPublic.endsWith('.0') && !next.endsWith('.0')) {
          problems.push(`Milestone ${nextFromPublic} needs its original publication completed before a patch release.`);
        }
        if (version !== next) problems.push(`Version ${version} must be ${next} under the milestone policy.`);
      } catch (error) { problems.push(error.message); }
    }
  }
  const known = new Set([...manifest.baselines.map(b => b.digest), ...(manifest.excluded ?? []).map(e => e.digest)]);
  for (const v of published) {
    if (v === version) continue;
    const digest = await registryDigest(config.server.image, v, fetchImpl);
    if (digest && !known.has(digest)) problems.push(`Released server image ${v} (${digest}) is missing from ${MANIFEST_PATH}. Append it as a baseline.`);
  }
  const variables = gh(['variable', 'list', '--repo', repo, '--json', 'name,value']);
  const cert = variables.find(v => v.name === config.android.signerCertificateVariable)?.value?.replace(/:/g, '').toLowerCase();
  if (!cert) problems.push(`Repository variable ${config.android.signerCertificateVariable} is not set.`);
  else if (cert !== ANDROID_CERT_SHA256) problems.push(`${config.android.signerCertificateVariable} does not match the permanent Planaday certificate.`);
  const secrets = new Set(gh(['secret', 'list', '--repo', repo, '--json', 'name']).map(s => s.name));
  for (const name of config.android.signingSecrets) if (!secrets.has(name)) problems.push(`Signing secret ${name} is not configured (only its presence is checked).`);
  return { problems, facts: { releases: mine, versionDigest } };
}

export function githubOutputs(config, version) {
  const a = config.android;
  return {
    version, application_id: a.applicationId, compile_sdk: a.compileSdk, target_sdk: a.targetSdk, min_sdk: a.minSdk,
    build_tools: a.buildTools, android_platform: a.platform, java_version: a.javaVersion, version_code_base: a.versionCodeBase,
    required_permissions: a.requiredPermissions.join(' '), forbidden_permissions: a.forbiddenPermissions.join(' '),
    windows_baseline_tag: config.windows.upgradeBaseline.tag, windows_baseline_version: config.windows.upgradeBaseline.version,
    design_image: config.design.renderer.image, design_browser: config.design.renderer.browser,
  };
}

async function main() {
  const argv = process.argv.slice(2);
  const release = argv.includes('--release');
  const online = release || argv.includes('--online');
  const { problems, config, version } = checkRepository();
  let facts = {};
  if (online && !problems.length) {
    const result = await checkOnline({ config, version, release });
    problems.push(...result.problems);
    facts = result.facts;
  }
  if (argv.includes('--github-output') && process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(process.env.GITHUB_OUTPUT, Object.entries(githubOutputs(config, version)).map(([k, v]) => `${k}=${v}\n`).join(''));
  }
  const status = problems.length ? 'FAILED' : 'passed';
  const lines = [`Release preflight ${status} for ${version} (${online ? 'repository and GitHub' : 'repository'} checks).`, ...problems.map(p => `- ${p}`)];
  if (online && facts.releases) lines.push(`Existing releases for ${version}: ${facts.releases.length ? facts.releases.join(', ') : 'none'}; server tag ${facts.versionDigest ?? 'unpublished'}.`);
  console.log(lines.join('\n'));
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Release preflight ${status}\n\n${problems.map(p => `- ${p}`).join('\n')}\n`);
  if (problems.length) process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  main().catch(error => { console.error(error.message); process.exit(1); });
}
