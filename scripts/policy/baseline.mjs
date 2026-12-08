#!/usr/bin/env node
// Prompt 2.4.1A1 (Checkpoint G): records and verifies the historical capability baselines.
//
//   node scripts/policy/baseline.mjs record --tag vX.Y.Z-rc.N     record a published release's capability manifest
//   node scripts/policy/baseline.mjs verify [--regenerate]         check every recorded baseline (and rebuild it from its tag)
//
// A baseline is the capability manifest (scripts/policy/capability-manifest.ts) of a published release's exact tagged
// source, bound in release/baselines/index.json to the tag, its source commit, the SHA-256 of the manifest bytes and the
// SHA-256 of the release's published SHA256SUMS.txt (downloaded without signing in). Entries are append-only: the policy
// gate (scripts/policy/policy-gate.mjs) compares the index with the copy in the last Verified release and rejects a
// candidate that edits or removes an earlier entry, or records a baseline for its own version. The one exception is the
// records commit after a release (Prompt 2.4.1A2): while it still carries the version the Verified channel names, it
// may record that version's baseline, and only with the manifest generated from the Verified tag's exact source.
//
// The tagged source is extracted with `git archive` into a temporary folder (no worktree or second checkout) and the
// generator runs against it; node_modules is linked from this checkout so the registries can be imported.
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const INDEX = 'release/baselines/index.json';
const GENERATOR = 'scripts/policy/capability-manifest.ts';
const config = JSON.parse(fs.readFileSync(path.join(ROOT, 'release/release-config.json'), 'utf8'));
const REPO = config.repository;
const TAG = /^v(\d+\.\d+\.\d+)-rc\.\d+$/;

const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 << 20 }).trim();
const fail = message => { throw new Error(message); };

/** Generate the capability manifest of a tag's source; returns the exact bytes. */
export function manifestForTag(tag) {
  if (!TAG.test(tag)) fail(`Not a release tag: ${tag}`);
  return manifestForSource({ commit: git('rev-list', '-n', '1', tag), tag });
}

/**
 * Generate the capability manifest of one commit's exact source (not the working tree). `generator` is the generator
 * file to run (default: this checkout's); the policy gate passes the copy from the trusted revision.
 */
export function manifestForSource({ commit, tag = null, generator = path.join(ROOT, GENERATOR) }) {
  if (!/^[a-f0-9]{40}$/.test(commit)) fail(`Not a full commit: ${commit}`);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planaday-baseline-'));
  try {
    const archive = path.join(dir, 'source.tar');
    // No line-ending conversion: the same bytes on Windows and Linux.
    execFileSync('git', ['-c', 'core.autocrlf=false', 'archive', '--format=tar', '-o', archive, commit], { cwd: ROOT });
    const source = path.join(dir, 'source');
    fs.mkdirSync(source);
    // Relative paths: GNU tar reads a drive letter as a remote host.
    execFileSync('tar', ['-xf', 'source.tar', '-C', 'source'], { cwd: dir });
    fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(source, 'node_modules'), 'junction');
    const out = path.join(dir, 'manifest.json');
    execFileSync(process.execPath, [path.join(ROOT, 'node_modules/tsx/dist/cli.mjs'), generator,
      '--root', source, '--commit', commit, ...(tag ? ['--tag', tag] : []), '--out', out], { cwd: ROOT, stdio: ['ignore', 'ignore', 'inherit'] });
    return { commit, bytes: fs.readFileSync(out) };
  } finally {
    // The junction is removed first so the recursive removal never reaches the linked node_modules.
    const link = path.join(dir, 'source', 'node_modules');
    if (fs.existsSync(link)) fs.unlinkSync(link);
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

export function readIndex(text = fs.existsSync(path.join(ROOT, INDEX)) ? fs.readFileSync(path.join(ROOT, INDEX), 'utf8') : null) {
  return text ? JSON.parse(text) : { format: 'planaday-capability-baselines', formatVersion: 1, baselines: [] };
}

async function record(tag) {
  const match = TAG.exec(tag) ?? fail('Pass --tag vX.Y.Z-rc.N.');
  const version = match[1];
  const index = readIndex();
  if (index.baselines.some(entry => entry.version === version)) fail(`${version} already has a baseline. Baselines are never replaced.`);
  const sumsUrl = `https://github.com/${REPO}/releases/download/${tag}/SHA256SUMS.txt`;
  const response = await fetch(sumsUrl, { redirect: 'follow' });
  if (!response.ok) fail(`${tag} has no published SHA256SUMS.txt (${response.status}); only published releases get a baseline.`);
  const sums = Buffer.from(await response.arrayBuffer());
  const assets = Object.fromEntries(sums.toString('utf8').trim().split('\n').map(line => line.trim().split(/\s+/)).map(([hash, name]) => [name, hash]));
  const { commit, bytes } = manifestForTag(tag);
  const manifest = JSON.parse(bytes.toString('utf8'));
  if (manifest.release.version !== version) fail(`The source of ${tag} says version ${manifest.release.version}.`);
  const file = `release/baselines/manifests/${version}.json`;
  fs.mkdirSync(path.join(ROOT, path.dirname(file)), { recursive: true });
  fs.writeFileSync(path.join(ROOT, file), bytes);
  index.baselines.push({
    version,
    tag,
    sourceCommit: commit,
    manifest: file,
    manifestSha256: sha256(bytes),
    release: { sha256SumsUrl: sumsUrl, sha256SumsSha256: sha256(sums), assets },
    generator: { file: GENERATOR, sha256: sha256(fs.readFileSync(path.join(ROOT, GENERATOR), 'utf8').replace(/\r\n/g, '\n')) },
  });
  index.baselines.sort((a, b) => compareVersions(a.version, b.version));
  fs.writeFileSync(path.join(ROOT, INDEX), `${JSON.stringify(index, null, 1)}\n`);
  console.log(`Recorded ${version} from ${tag} (${commit.slice(0, 12)}): ${file}, sha256 ${sha256(bytes)}.`);
}

export function compareVersions(a, b) {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i += 1) if (pa[i] !== pb[i]) return pa[i] - pb[i];
  return 0;
}

/** Problems with the recorded baselines in this tree (hash, binding, order). An empty list means intact. */
export function verifyRecorded({ index = readIndex(), read = file => fs.readFileSync(path.join(ROOT, file)) } = {}) {
  const problems = [];
  let previous = null;
  for (const entry of index.baselines) {
    if (previous && compareVersions(previous, entry.version) >= 0) problems.push(`${entry.version}: baselines are not in increasing version order`);
    previous = entry.version;
    if (TAG.exec(entry.tag ?? '')?.[1] !== entry.version) problems.push(`${entry.version}: the tag ${entry.tag} does not name this version`);
    if (!/^[a-f0-9]{40}$/.test(entry.sourceCommit ?? '')) problems.push(`${entry.version}: no source commit`);
    let bytes = null;
    try { bytes = read(entry.manifest); } catch { problems.push(`${entry.version}: the manifest ${entry.manifest} is missing`); continue; }
    if (sha256(bytes) !== entry.manifestSha256) problems.push(`${entry.version}: the manifest does not match its recorded SHA-256`);
    const manifest = JSON.parse(bytes.toString('utf8'));
    if (manifest.release?.version !== entry.version || manifest.release?.sourceCommit !== entry.sourceCommit || manifest.release?.tag !== entry.tag) {
      problems.push(`${entry.version}: the manifest names a different release (${manifest.release?.version} ${manifest.release?.tag} ${manifest.release?.sourceCommit})`);
    }
  }
  return problems;
}

async function verify({ regenerate }) {
  const index = readIndex();
  const problems = verifyRecorded({ index });
  for (const entry of index.baselines) {
    const tagged = git('rev-list', '-n', '1', entry.tag);
    if (tagged !== entry.sourceCommit) problems.push(`${entry.version}: ${entry.tag} now points to ${tagged}, not ${entry.sourceCommit}`);
    const response = await fetch(entry.release.sha256SumsUrl, { redirect: 'follow' });
    if (!response.ok) problems.push(`${entry.version}: SHA256SUMS.txt is not available without signing in (${response.status})`);
    else if (sha256(Buffer.from(await response.arrayBuffer())) !== entry.release.sha256SumsSha256) problems.push(`${entry.version}: the published SHA256SUMS.txt changed`);
    if (regenerate) {
      const generator = sha256(fs.readFileSync(path.join(ROOT, GENERATOR), 'utf8').replace(/\r\n/g, '\n'));
      const { bytes } = manifestForTag(entry.tag);
      if (sha256(bytes) !== entry.manifestSha256) {
        problems.push(generator === entry.generator.sha256
          ? `${entry.version}: regenerating from ${entry.tag} gives a different manifest`
          : `${entry.version}: the generator changed since this baseline was recorded (regeneration not comparable; review the generator diff)`);
      }
    }
  }
  if (problems.length) { for (const p of problems) console.error(`baseline: ${p}`); process.exit(1); }
  console.log(`${index.baselines.length} baseline(s) intact${regenerate ? ' and reproducible from their tags' : ''}: ${index.baselines.map(e => e.version).join(', ')}.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, ...rest] = process.argv.slice(2);
  const opt = name => { const i = rest.indexOf(`--${name}`); return i >= 0 ? rest[i + 1] : undefined; };
  const run = command === 'record' ? record(opt('tag') ?? fail('Pass --tag.'))
    : command === 'verify' ? verify({ regenerate: rest.includes('--regenerate') })
      : Promise.reject(new Error('Usage: baseline.mjs record --tag vX.Y.Z-rc.N | verify [--regenerate]'));
  run.catch(error => { console.error(`baseline: ${error.message}`); process.exit(1); });
}
