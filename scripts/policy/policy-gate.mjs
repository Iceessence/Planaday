#!/usr/bin/env node
// Prompt 2.4.1A1: the release policy gate. It judges a candidate commit with the checks, generator and policy files of
// the last Verified release (the trusted revision), never with the candidate's own copies:
//
//   node scripts/policy/policy-gate.mjs [--candidate <sha>] [--trusted-ref <ref>] [--mode report|release|promote] [--records-ref <ref>] [--json <file>]
//
//   report   (CI on every push) capability comparison with the Verified baseline and the cumulative inventory, the
//            append-only baseline index, protected-path changes. Fails on a removed capability or a changed baseline.
//   release  (before publication) report + CI evidence for the exact candidate, read from GitHub by this gate.
//   promote  (before Verified promotion) release + AI Verified (owner policy GOV-2026-12-07): the governance record,
//            the engineering acceptance of the exact candidate, the release's verification report and its known
//            limitations, read from the records ref (default HEAD). Independent human approval is checked, and blocks
//            (exit 2), only when release/policy/governance.json makes it "required"; it is optional otherwise.
//
// Every mode also fails when the candidate weakens a required check, a protected path or an AI Verified requirement
// without an owner amendment that names the change (scripts/policy/ai-verified.mjs).
//
// The trusted revision is the release the signed Verified channel names (update-channel branch), resolved to its tag.
// Exit codes: 0 pass, 1 policy failure, 2 blocked pending a required independent approval (only when governance requires it).
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { manifestForSource, ROOT } from './baseline.mjs';

const args = process.argv.slice(2);
const option = name => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
const git = (...a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const gitBytes = (...a) => execFileSync('git', a, { cwd: ROOT, maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'pipe'] });
const config = JSON.parse(fs.readFileSync(path.join(ROOT, 'release/release-config.json'), 'utf8'));
const REPO = config.repository;
const CACHE = path.join(ROOT, 'node_modules', '.cache', 'planaday-policy');

/** A file at a revision, or null when the revision does not have it. */
function show(ref, file) {
  try { return gitBytes('show', `${ref}:${file}`); } catch { return null; }
}

function gh(...a) {
  return JSON.parse(execFileSync('gh', a, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'pipe'] }));
}

/** The release the Verified channel names, as a tag. */
export function verifiedTag() {
  try { git('fetch', '--quiet', 'origin', 'update-channel', '--tags'); } catch { /* offline: use the local copies */ }
  const doc = JSON.parse(gitBytes('show', 'origin/update-channel:channels/verified.json').toString('utf8'));
  const manifest = JSON.parse(Buffer.from(doc.manifest.payload, 'base64').toString('utf8'));
  const version = manifest.release?.version ?? manifest.version;
  const tags = git('tag', '-l', `v${version}-rc.*`).split('\n').filter(Boolean)
    .sort((a, b) => Number(a.split('-rc.')[1]) - Number(b.split('-rc.')[1]));
  if (!tags.length) throw new Error(`The Verified channel names ${version}, which has no local tag; fetch tags.`);
  return { version, tag: tags.at(-1) };
}

/** Write a trusted file into the cache (inside node_modules, so its imports resolve) and return its path. */
function cached(ref, file, bytes) {
  const commit = git('rev-parse', `${ref}^{commit}`);
  const target = path.join(CACHE, commit.slice(0, 12), path.basename(file));
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, bytes);
  return target;
}

export async function runGate({ candidate = 'HEAD', trustedRef, mode = 'report', recordsRef = 'HEAD', packageHashes } = {}) {
  const report = { mode, candidate: null, trusted: null, bootstrap: false, failures: [], blockers: [], ownerActions: [], notes: [] };
  const sha = git('rev-parse', `${candidate}^{commit}`);
  report.candidate = sha;
  const trusted = trustedRef ? { tag: trustedRef, version: null } : verifiedTag();
  const trustedSha = git('rev-parse', `${trusted.tag}^{commit}`);
  report.trusted = { ref: trusted.tag, version: trusted.version, commit: trustedSha };

  // Trusted code and policy: from the Verified release; the candidate's own copies only while none exists (bootstrap).
  const fromTrusted = file => show(trustedSha, file);
  const pick = file => {
    const t = fromTrusted(file);
    if (t) return { bytes: t, ref: trustedSha, trusted: true };
    return { bytes: show(sha, file), ref: sha, trusted: false };
  };
  const gateFile = pick('scripts/policy/capability-gate.mjs');
  const generatorFile = pick('scripts/policy/capability-manifest.ts');
  const protectedFile = pick('release/policy/protected-paths.json');
  const checksFile = pick('release/policy/required-checks.json');
  for (const [name, f] of [['gate', gateFile], ['generator', generatorFile], ['protected paths', protectedFile], ['required checks', checksFile]]) {
    if (!f.bytes) { report.failures.push(`Neither the trusted revision nor the candidate has the ${name}`); return report; }
    if (!f.trusted) report.bootstrap = true;
  }
  if (report.bootstrap) {
    report.notes.push(`Bootstrap: ${trusted.tag} predates the policy gate, so the candidate's own gate, generator and policy were used. Their introduction is recorded for audit; under GOV-2026-12-07 no human review is required (docs/development-program/RELEASE_GOVERNANCE.md).`);
  }
  const gate = await import(pathToFileURL(cached(gateFile.ref, 'capability-gate.mjs', gateFile.bytes)).href);
  const protectedPolicy = JSON.parse(protectedFile.bytes.toString('utf8'));
  const checks = JSON.parse(checksFile.bytes.toString('utf8'));

  // GOV-2026-12-07: the AI Verified checks. Trusted copy first, then the candidate's, then the records ref (the
  // amendment's first release has neither: 5.1.7 predates it and 5.1.8's source was accepted before it).
  const chain = file => {
    for (const [ref, label] of [[trustedSha, 'trusted'], [sha, 'candidate'], [recordsRef, 'records']]) {
      const bytes = show(ref, file);
      if (bytes) return { bytes, ref: git('rev-parse', `${ref}^{commit}`), label };
    }
    return null;
  };
  const aiFile = chain('scripts/policy/ai-verified.mjs');
  const ai = aiFile ? await import(pathToFileURL(cached(aiFile.ref, 'ai-verified.mjs', aiFile.bytes)).href) : null;
  if (!ai) { report.failures.push('Neither the trusted revision, the candidate nor the records have the AI Verified checks'); return report; }
  if (aiFile.label !== 'trusted') report.notes.push(`AI Verified checks loaded from the ${aiFile.label} revision ${aiFile.ref.slice(0, 12)} (the trusted revision has none yet).`);
  const parseAt = (ref, file) => { const bytes = show(ref, file); try { return bytes ? JSON.parse(bytes.toString('utf8')) : null; } catch { return null; } };
  const policyAt = ref => ({ checks: parseAt(ref, 'release/policy/required-checks.json'), protectedPaths: parseAt(ref, 'release/policy/protected-paths.json'), governance: parseAt(ref, 'release/policy/governance.json') });
  const weakened = ai.verifyPolicyNotWeakened({ trusted: policyAt(trustedSha), candidate: policyAt(sha) });
  report.failures.push(...weakened.problems);
  for (const item of weakened.amended) report.notes.push(`Policy change authorized by an owner amendment: ${item}`);

  // Candidate manifest, generated from the exact candidate commit with the trusted generator.
  // .mts: inside node_modules a .ts file would load as CommonJS.
  const generator = cached(generatorFile.ref, 'capability-manifest.mts', generatorFile.bytes);
  const { bytes: manifestBytes } = manifestForSource({ commit: sha, generator });
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  report.manifest = { sha256: crypto.createHash('sha256').update(manifestBytes).digest('hex'), version: manifest.release.version };

  // Baseline index: append-only against the trusted copy.
  const parse = bytes => (bytes ? JSON.parse(bytes.toString('utf8')) : null);
  const trustedIndex = parse(fromTrusted('release/baselines/index.json'));
  const candidateIndex = parse(show(sha, 'release/baselines/index.json'));
  // Prompt 2.4.1A2: a commit that still carries the Verified release's version is that release's records commit. It
  // must record the Verified baseline (checked below), and may do so only with the manifest the trusted generator
  // produces from the Verified tag's exact source. A gate from before 2.4.1A2 ignores `published`.
  let published = null;
  if (trusted.version && trusted.version === manifest.release.version) {
    const { bytes } = manifestForSource({ commit: trustedSha, tag: trusted.tag, generator });
    published = { version: trusted.version, tag: trusted.tag, sourceCommit: trustedSha, manifestSha256: crypto.createHash('sha256').update(bytes).digest('hex') };
    report.notes.push(`Records of the Verified release: the candidate keeps version ${trusted.version}, so its own baseline is accepted only as the manifest generated from ${trusted.tag} (${published.manifestSha256.slice(0, 12)}).`);
  }
  report.failures.push(...gate.verifyBaselineIndex({ trusted: trustedIndex, candidate: candidateIndex, candidateVersion: manifest.release.version, manifestBytes: file => show(sha, file), published }));
  if (!candidateIndex) return report;

  // Retirements: the trusted ones, plus new ones that carry a verified approval.
  const trustedRetirements = parse(fromTrusted('release/baselines/retirements.json'))?.retirements ?? [];
  const candidateRetirements = parse(show(sha, 'release/baselines/retirements.json'))?.retirements ?? [];
  const retired = new Set(trustedRetirements.map(r => `${r.category}:${r.id}`));
  for (const entry of candidateRetirements) {
    const key = `${entry.category}:${entry.id}`;
    if (retired.has(key)) continue;
    const problems = gate.verifyException(entry, { candidateSha: sha, environment: checks.promotion.environment, trustedApprovers: checks.promotion.trustedApprovers, implementers: [], maxAgeDays: 3650 });
    if (problems.length) report.failures.push(...problems.map(p => `Retirement ${key}: ${p}`));
    else retired.add(key);
  }
  // Prompt 2.4.1A3 (Checkpoint I): a feature retired as an equivalent replacement is checked against its replacement.
  const replacements = [...trustedRetirements, ...candidateRetirements]
    .filter(r => r.category === 'features' && r.classification === 'replacement' && retired.has(`features:${r.id}`))
    .map(r => ({ feature: String(r.id), replacedBy: String(r.replacedBy ?? '') }));
  for (const entry of trustedRetirements) {
    if (!candidateRetirements.some(r => r.category === entry.category && r.id === entry.id)) report.failures.push(`The retirement record ${entry.category}:${entry.id} was removed`);
  }

  // Multiple baselines: the Verified release, then every recorded baseline together.
  const manifests = candidateIndex.baselines.map(entry => ({ entry, manifest: parse(show(sha, entry.manifest)) })).filter(m => m.manifest);
  const verified = manifests.find(m => m.entry.tag === trusted.tag || m.entry.version === trusted.version);
  if (!verified) report.failures.push(`No recorded baseline for the Verified release ${trusted.tag}`);
  else {
    const result = gate.compareCapabilities(verified.manifest, manifest, { retired, replacements, label: `against ${verified.entry.version}` });
    report.failures.push(...result.failures);
    report.comparison = { baseline: verified.entry.version, removed: result.removed, changed: result.changed, added: result.added };
  }
  const cumulative = gate.compareCapabilities(gate.cumulativeInventory(manifests.map(m => m.manifest)), manifest, { retired, label: 'against the cumulative inventory' });
  // Report only what the Verified comparison did not already report (a capability lost in an earlier release).
  const already = new Set((report.comparison?.removed ?? []).map(r => `${r.category}:${r.id}`));
  for (const r of cumulative.removed) if (!already.has(`${r.category}:${r.id}`)) report.failures.push(`against the cumulative inventory: ${r.category} ${r.id} was removed without an authorized retirement`);
  report.failures.push(...cumulative.failures.filter(f => !/was removed without an authorized retirement$/.test(f)));
  report.cumulative = { baselines: manifests.map(m => m.entry.version), removed: cumulative.removed };

  // Protected paths changed since the Verified release.
  const changed = git('diff', '--name-only', trustedSha, sha).split('\n').filter(Boolean);
  report.protectedChanges = gate.protectedChanges(changed, protectedPolicy);

  // Prompt 2.4.1A5 (Checkpoint AH, rule visual.baseline-integrity): visual references, tolerances, change records and
  // known discrepancies, judged by the Verified release's copy of the visual gate (the candidate's own only while the
  // Verified release has none). Publication and promotion require references; a push may precede their capture.
  const visualFile = chain('scripts/design/visual-gate.mjs');
  if (!visualFile) report.notes.push('No revision has the visual integrity gate yet.');
  else {
    const visual = await import(pathToFileURL(cached(visualFile.ref, 'visual-gate.mjs', visualFile.bytes)).href);
    if (visualFile.label !== 'trusted') report.notes.push(`Visual integrity gate loaded from the ${visualFile.label} revision ${visualFile.ref.slice(0, 12)} (the trusted revision has none yet).`);
    const listAt = (ref, dir) => { try { return git('ls-tree', '--name-only', `${ref}:${dir}`).split('\n').filter(Boolean); } catch { return []; } };
    const result = visual.verifyRevisions({ read: (ref, file) => show(ref, file)?.toString('utf8') ?? null, list: listAt, trustedRef: trustedSha, candidateRef: sha, requireReferences: mode !== 'report' });
    // The first published visual gate mistakes its retained bootstrap record for a new one on a
    // same-version report. Confirm the entire visual evidence tree, routed views and renderer config
    // are byte-identical to the signed offer's source before reconciling this single diagnostic.
    const historicalBootstrap = mode === 'report' && published && visualFile.label === 'trusted'
      && result.problems.length === 1
      && result.problems[0] === 'initial-baseline is not allowed: the Verified release already has visual references'
      && !git('diff', '--name-only', trustedSha, sha, '--', 'release/visual', 'src/core/phoneModeMatrix.ts', 'release/release-config.json');
    const problems = historicalBootstrap ? [] : result.problems;
    if (historicalBootstrap) report.notes.push('Visual integrity: the published bootstrap record and its evidence are byte-identical to the Verified release. The historical record grants no new change.');
    report.failures.push(...problems.map(problem => `visual integrity: ${problem}`));
    report.notes.push(...result.notes.map(note => `visual integrity: ${note}`));
    report.visual = { gate: `${visualFile.label} ${visualFile.ref.slice(0, 12)}`, views: result.views.length, problems: problems.length, material: (result.material ?? []).map(item => item.id) };
    // A material visual change is published only with an approval comment that a trusted approver wrote and that names it.
    for (const item of result.material ?? []) {
      if (mode === 'report') { report.notes.push(`visual integrity: ${item.id} is material; publication checks the owner's approval (${item.reference ?? 'none'})`); continue; }
      const id = visual.APPROVAL_COMMENT?.exec(String(item.reference ?? ''))?.[1];
      let comment = null;
      try { comment = id ? gh('api', `repos/${REPO}/issues/comments/${id}`) : null; } catch { comment = null; }
      const approvers = (checks.promotion?.trustedApprovers ?? []).map(name => name.toLowerCase());
      if (!comment) report.failures.push(`visual integrity: the owner approval of ${item.id} cannot be read (${item.reference ?? 'none'})`);
      else if (!approvers.includes(String(comment.user?.login ?? '').toLowerCase()) || !String(comment.body ?? '').includes(item.id)) report.failures.push(`visual integrity: ${item.reference} is not an approval of ${item.id} by a trusted approver`);
    }
  }

  const qualityFile = chain('scripts/policy/quality-gate.mjs');
  let quality = null;
  let qualitySpec = null;
  let qualityEnvironment = null;
  if (qualityFile) {
    quality = await import(pathToFileURL(cached(qualityFile.ref, 'quality-gate.mjs', qualityFile.bytes)).href);
    const result = quality.verifyQualityRevisions({ read: show, trustedRef: trustedSha, candidateRef: sha, changed, manifest, verifiedManifest: verified?.manifest });
    qualitySpec = result.spec;
    qualityEnvironment = result.environment;
    report.failures.push(...result.problems.map(problem => `workflow quality: ${problem}`));
    report.quality = { gate: `${qualityFile.label} ${qualityFile.ref.slice(0, 12)}`, workflows: qualitySpec?.workflows?.length ?? 0, report: null };
  }

  const integrityFile = chain('scripts/policy/integrity-gate.mjs');
  const integrity = integrityFile && await import(pathToFileURL(cached(integrityFile.ref, 'integrity-gate.mjs', integrityFile.bytes)).href);
  if (integrity) {
    report.integrity = { gate: `${integrityFile.label} ${integrityFile.ref.slice(0, 12)}`, report: null };
    report.failures.push(...integrity.verifyIntegrityRevisions({ read: show, trustedRef: trustedSha, candidateRef: sha }));
  }

  const runtimeFile = chain('scripts/policy/runtime-gate.mjs');
  const runtime = runtimeFile && await import(pathToFileURL(cached(runtimeFile.ref, 'runtime-gate.mjs', runtimeFile.bytes)).href);
  if (runtime) {
    report.runtime = { gate: `${runtimeFile.label} ${runtimeFile.ref.slice(0, 12)}`, report: null };
    report.failures.push(...runtime.verifyRuntimeRevisions({ read: show, trustedRef: trustedSha, candidateRef: sha }));
  }

  const evidence = { collectedBy: 'policy-gate', candidateSha: sha, runs: [] };
  if (mode === 'release' || mode === 'promote') {
    const runs = gh('api', `repos/${REPO}/actions/runs?head_sha=${sha}&per_page=100`).workflow_runs ?? [];
    for (const want of checks.workflows) {
      for (const run of runs.filter(r => r.path === want.path)) {
        const jobs = gh('api', `repos/${REPO}/actions/runs/${run.id}/jobs?per_page=100`).jobs ?? [];
        evidence.runs.push({ id: run.id, attempt: run.run_attempt, path: run.path, headSha: run.head_sha, status: run.status, conclusion: run.conclusion, updatedAt: run.updated_at,
          jobs: jobs.map(j => ({ name: j.name, status: j.status, conclusion: j.conclusion })) });
      }
    }
    const commitTime = Date.parse(git('show', '-s', '--format=%cI', sha));
    report.failures.push(...gate.verifyEvidence(evidence, { candidateSha: sha, required: checks.workflows, trustedWorkflows: checks.workflows.map(w => w.path), commitTime, maxAgeDays: checks.maxEvidenceAgeDays }));
    report.evidence = evidence.runs.map(r => ({ id: r.id, path: r.path, conclusion: r.conclusion }));
    if (runtime) {
      const acceptance = parseAt(recordsRef, `release/acceptance/${manifest.release.version}.json`);
      const run = evidence.runs.find(r => r.id === acceptance?.native?.run && r.attempt === acceptance.native.attempt
        && r.path === '.github/workflows/build-apps.yml' && r.headSha === sha && r.conclusion === 'success'
        && r.jobs.some(job => job.name === runtime.JOB && job.conclusion === 'success'));
      if (!run) report.failures.push('Runtime evidence must come from the successful exact accepted native run and attempt.');
      else {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planaday-runtime-evidence-'));
        try {
          execFileSync('gh', ['run', 'download', String(run.id), '--repo', REPO, '--name', runtime.ARTIFACT, '--dir', dir], { cwd: ROOT, stdio: 'pipe' });
          const result = JSON.parse(fs.readFileSync(path.join(dir, 'runtime-report.json'), 'utf8'));
          const problems = runtime.verifyRuntimeReport(result, {
            candidate: sha, runId: run.id, runAttempt: run.attempt, budget: show(sha, runtime.POLICY),
            testHashes: Object.fromEntries(runtime.SUITES.map(file => [file, runtime.digest(show(sha, file))])),
          });
          const interaction = [1, 2, 3].map(shard => {
            const target = path.join(dir, `shard-${shard}`);
            execFileSync('gh', ['run', 'download', String(run.id), '--repo', REPO, '--name', `Planaday-Interaction-Audit-Report-${shard}`, '--dir', target], { cwd: ROOT, stdio: 'pipe' });
            return JSON.parse(fs.readFileSync(path.join(target, 'interaction-audit-report.json'), 'utf8'));
          });
          problems.push(...runtime.verifyRingingReports(interaction, { candidate: sha, runId: run.id, runAttempt: run.attempt }));
          report.failures.push(...problems);
          report.runtime.report = { run: run.id, attempt: run.attempt, passed: problems.length === 0 };
        } catch {
          report.failures.push(`Runtime evidence could not be verified from native run ${run.id}.`);
        } finally { fs.rmSync(dir, { recursive: true, force: true }); }
      }
    }
    if (integrity) {
      const acceptance = parseAt(recordsRef, `release/acceptance/${manifest.release.version}.json`);
      const run = evidence.runs.find(r => r.id === acceptance?.native?.run && r.attempt === acceptance.native.attempt
        && r.path === '.github/workflows/build-apps.yml' && r.headSha === sha && r.conclusion === 'success'
        && r.jobs.some(job => job.name === integrity.JOB && job.conclusion === 'success'));
      if (!run) report.failures.push('Integrity evidence must come from the successful exact accepted native run and attempt.');
      else {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planaday-integrity-evidence-'));
        try {
          execFileSync('gh', ['run', 'download', String(run.id), '--repo', REPO, '--name', integrity.REPORT_ARTIFACT, '--dir', dir], { cwd: ROOT, stdio: 'pipe' });
          const read = file => JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
          const result = read('integrity-report.json');
          const problems = integrity.verifyIntegrityReport(result, {
            candidate: sha, runId: run.id, runAttempt: run.attempt,
            testHashes: Object.fromEntries(Object.keys(integrity.SUITES).map(file => [file, integrity.digest(show(sha, file))])),
            locks: Object.fromEntries(integrity.LOCKS.map(file => [file, show(sha, file)])),
            sboms: { 'package-lock.json': read('root-sbom.json'), 'desktop/package-lock.json': read('desktop-sbom.json') },
          });
          report.failures.push(...problems);
          report.integrity.report = { run: run.id, attempt: run.attempt, passed: problems.length === 0 };
        } catch {
          report.failures.push(`Integrity evidence could not be verified from native run ${run.id}.`);
        } finally { fs.rmSync(dir, { recursive: true, force: true }); }
      }
    }
    if (quality && qualitySpec) {
      const version = manifest.release.version;
      const acceptance = parseAt(recordsRef, `release/acceptance/${version}.json`);
      const run = evidence.runs.find(r => r.id === acceptance?.native?.run && r.attempt === acceptance.native.attempt
        && r.path === '.github/workflows/build-apps.yml' && r.headSha === sha && r.conclusion === 'success'
        && r.jobs.some(job => job.name === quality.BROWSER_JOB && job.conclusion === 'success'));
      if (!run) report.failures.push('workflow quality: the exact accepted native run and attempt did not provide successful workflow evidence');
      else {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planaday-quality-evidence-'));
        try {
          execFileSync('gh', ['run', 'download', String(run.id), '--repo', REPO, '--name', quality.REPORT_ARTIFACT, '--dir', dir], { cwd: ROOT, stdio: 'pipe' });
          const reportBytes = fs.readFileSync(path.join(dir, 'quality-report.json'));
          const result = JSON.parse(reportBytes);
          const problems = quality.verifyQualityReport(result, qualitySpec, {
            candidate: sha, runId: run.id, runAttempt: run.attempt, environment: qualityEnvironment,
          });
          report.failures.push(...problems.map(problem => `workflow quality: ${problem}`));
          report.quality.report = { run: run.id, observations: result.rows?.length ?? 0, controls: result.controls?.length ?? 0, passed: problems.length === 0 };
          const qualityAcceptance = parseAt(recordsRef, `release/quality/acceptance/${version}.json`);
          const nativeArtifacts = Object.fromEntries(Object.entries(acceptance?.native?.artifacts ?? {}).map(([name, item]) => [name, item.digest]));
          if (mode === 'promote' && !packageHashes) {
            const tags = git('tag', '--points-at', sha).split('\n')
              .filter(tag => tag.startsWith(`v${version}-rc.`) && /^v\d+\.\d+\.\d+-rc\.\d+$/.test(tag));
            if (tags.length !== 1) throw Error('The candidate must have exactly one published prerelease tag.');
            const [tag] = tags;
            const release = gh('api', `repos/${REPO}/releases/tags/${tag}`);
            const asset = release.assets.find(item => item.name === 'provenance.json');
            const expectedUrl = `https://github.com/${REPO}/releases/download/${tag}/provenance.json`;
            if (release.draft || asset?.browser_download_url !== expectedUrl) throw Error('Published package provenance is missing.');
            const response = await fetch(expectedUrl);
            if (!response.ok) throw Error('Published package provenance is unavailable.');
            const provenance = await response.json();
            if (provenance.sourceCommit !== sha || provenance.version !== version || provenance.tag !== tag) throw Error('Published package provenance differs from the candidate.');
            packageHashes = { android: provenance.android.sha256, windows: provenance.windows.sha256 };
          }
          report.failures.push(...quality.verifyQualityAcceptance(qualityAcceptance, {
            candidate: sha, version, nativeRun: run.id, nativeAttempt: run.attempt,
            workflowReportSha256: crypto.createHash('sha256').update(reportBytes).digest('hex'),
            nativeArtifacts, packageHashes,
          }).map(problem => `workflow quality: ${problem}`));
        } catch {
          report.failures.push(`workflow quality: CI evidence could not be read from run ${run.id}`);
        } finally { fs.rmSync(dir, { recursive: true, force: true }); }
      }
    }
  }

  if (mode === 'promote') {
    const governanceFile = chain('release/policy/governance.json');
    const { governance, problems: governanceProblems } = ai.readGovernance(governanceFile ? JSON.parse(governanceFile.bytes.toString('utf8')) : null);
    report.governance = governance ? { source: `${governanceFile.label} ${governanceFile.ref.slice(0, 12)}`, independentApproval: governance.independentApproval,
      amendments: governance.amendments.map(a => a.id), requires: governance.aiVerified.requires } : null;
    const version = manifest.release.version;
    const records = git('rev-parse', `${recordsRef}^{commit}`);
    const input = parseAt(records, `release/channel/inputs/${version}.json`);
    const aiProblems = [
      ...governanceProblems,
      ...ai.verifyAcceptanceRecord(parseAt(records, `release/acceptance/${version}.json`), { version, candidateSha: sha, evidence }),
      ...ai.verifyVerificationReport(input?.verification, { version, sourceCommit: sha }),
      ...ai.verifyKnownLimitations(input),
    ];
    // Optional advanced configuration: an independent approval on a protected environment, only when governance requires it.
    let protectionProblems = [];
    if (governance?.independentApproval === 'required') {
      const env = checks.promotion?.environment ?? governance.optionalIndependentApproval?.environment ?? 'verified-promotion';
      const approvers = checks.promotion?.trustedApprovers ?? [];
      const settings = { credentialIsAdmin: null, developerLogin: null, environment: { exists: false } };
      try {
        settings.developerLogin = gh('api', 'user').login;
        settings.credentialIsAdmin = gh('api', `repos/${REPO}`).permissions?.admin === true;
      } catch { protectionProblems.push('The developer credential could not be read'); }
      try {
        const e = gh('api', `repos/${REPO}/environments/${env}`);
        const rule = (e.protection_rules ?? []).find(r => r.type === 'required_reviewers');
        settings.environment = { exists: true, reviewers: (rule?.reviewers ?? []).map(r => r.reviewer?.login).filter(Boolean),
          preventSelfReview: rule?.prevent_self_review === true, canAdminsBypass: e.can_admins_bypass !== false };
      } catch { settings.environment = { exists: false }; }
      report.repository = settings;
      protectionProblems = [...protectionProblems, ...gate.verifyRepositoryProtection(settings, { environment: env, trustedApprovers: approvers })];
      if (protectionProblems.length) report.ownerActions.push(...OWNER_ACTIONS(env, approvers));
    }
    const decision = ai.decidePromotion({ failures: report.failures, aiProblems, governance, protectionProblems });
    report.failures.push(...aiProblems);
    report.blockers.push(...decision.blockers);
    report.aiVerified = { result: decision.result, records, independentApproval: governance?.independentApproval ?? null };
    // Recorded for the audit trail of the promotion run. Under GOV-2026-12-07 the automated checks above cover them.
    report.recorded = [
      ...(report.bootstrap ? ['the policy gate, generator and policy files were introduced after the trusted revision (bootstrap)'] : []),
      ...(report.protectedChanges.length ? [`${report.protectedChanges.length} protected file(s) changed since ${trusted.tag}`] : []),
    ];
  }
  return report;
}

export const OWNER_ACTIONS = (env, approvers) => [
  'Give AI developers their own GitHub identity (a separate account or GitHub App) with the Write role, never Admin or Maintain, and sign the AI tools in with it; keep the owner account for approvals.',
  `Create the environment "${env}" (Settings → Environments): required reviewers ${approvers.join(', ')}; enable "Prevent self-review"; disable "Allow administrators to bypass configured protection rules"; deployment branches and tags: main only.`,
  `Move the secret PLANADAY_UPDATE_SIGNING_KEY from the repository secrets to the "${env}" environment secrets (the weekly refresh then needs the same approval, or keep a copy for refresh only after reviewing docs/development-program/TRUST_BOUNDARY.md).`,
  'Review the protected changes and the bootstrap of the policy gate for this candidate, then approve the promotion run when GitHub asks.',
];
// Since GOV-2026-12-07 these actions apply only when release/policy/governance.json makes independent approval "required".

function print(report) {
  console.log(`Policy gate (${report.mode}) for ${report.candidate.slice(0, 12)} against ${report.trusted.ref} (${report.trusted.commit.slice(0, 12)})${report.bootstrap ? ' — bootstrap' : ''}`);
  if (report.comparison) {
    const c = report.comparison;
    console.log(`  Capabilities against ${c.baseline}: ${c.removed.length} removed, ${c.changed.length} changed, ${c.added.length} added; cumulative over ${report.cumulative.baselines.join(', ')}: ${report.cumulative.removed.length} removed.`);
  }
  if (report.protectedChanges) console.log(`  Protected files changed since ${report.trusted.ref}: ${report.protectedChanges.length}`);
  if (report.evidence) console.log(`  CI evidence: ${report.evidence.map(e => `${path.basename(e.path)} ${e.id} ${e.conclusion}`).join(', ') || 'none'}`);
  for (const note of report.notes) console.log(`  Note: ${note}`);
  for (const failure of report.failures) console.log(`  FAIL: ${failure}`);
  for (const blocker of report.blockers) console.log(`  BLOCKED: ${blocker}`);
  if (report.governance) console.log(`  Governance (${report.governance.source}): AI Verified promotion; independent approval ${report.governance.independentApproval}; amendments ${report.governance.amendments.join(', ')}`);
  for (const item of report.recorded ?? []) console.log(`  Recorded for audit: ${item}`);
  if (report.aiVerified) console.log(`  AI Verified: ${report.aiVerified.result === 'promote' ? 'yes' : report.aiVerified.result} (records ${report.aiVerified.records.slice(0, 12)})`);
  if (report.ownerActions.length) { console.log('  Owner actions:'); for (const a of report.ownerActions) console.log(`   - ${a}`); }
  console.log(report.failures.length ? 'Result: FAIL' : report.blockers.length ? 'Result: BLOCKED (the governance record requires an independent approval)' : 'Result: PASS');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const mode = option('mode') ?? 'report';
  if (!['report', 'release', 'promote'].includes(mode)) { console.error('--mode must be report, release or promote'); process.exit(2); }
  runGate({ candidate: option('candidate') ?? 'HEAD', trustedRef: option('trusted-ref'), mode, recordsRef: option('records-ref') ?? 'HEAD' }).then(report => {
    if (option('json')) fs.writeFileSync(option('json'), `${JSON.stringify(report, null, 1)}\n`);
    print(report);
    process.exit(report.failures.length ? 1 : report.blockers.length ? 2 : 0);
  }).catch(error => { console.error(`policy-gate: ${error.message}`); process.exit(1); });
}
