import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { APP_VERSION, milestoneBatchProblem } from './version-policy.mjs';
import { ROOT } from './preflight.mjs';

const config = JSON.parse(fs.readFileSync(path.join(ROOT, 'release/release-config.json'), 'utf8'));
const repo = config.repository;
const runId = /^[1-9]\d{0,14}$/;
const commit = /^[0-9a-f]{40}$/;
const digest = /^sha256:[0-9a-f]{64}$/;
const requireCheck = (ok, message) => { if (!ok) throw new Error(message); };
const gh = endpoint => JSON.parse(execFileSync('gh', ['api', endpoint], { encoding: 'utf8' }));

export const acceptancePath = version => `release/acceptance/${version}.json`;

export function validateAcceptance(record, { version, source, native, docker }) {
  requireCheck(APP_VERSION.test(version) && commit.test(source) && runId.test(native) && runId.test(docker), 'Invalid candidate identity.');
  requireCheck(record?.schema === 1 && record.version === version && record.sourceCommit === source &&
    String(record.native?.run) === String(native) && String(record.docker?.run) === String(docker),
  'Acceptance must name the exact source, version and workflow runs being published.');
  const promptProblem = milestoneBatchProblem(config.versioning, version, record.prompt);
  // A prompt ID: 1.10G, 2.4-F1, a protection assignment such as 2.4.1A1 to 2.4.1A11 (Prompt 2.4.1A1), or a maintenance
  // assignment of one, such as 2.4.1A1-M1 (owner policy amendment GOV-2026-12-07).
  requireCheck(typeof record.prompt === 'string' && /^\d{1,2}(?:\.\d{1,2})*(?:[A-Z]\d{0,2})?(?:-[A-Z]\d{1,2})?$/.test(record.prompt) && !promptProblem,
    promptProblem ?? 'Acceptance must name the authorized prompt.');
  for (const platform of ['android', 'windows', 'integrations']) {
    const check = record.checks?.[platform];
    const allowed = platform === 'integrations' ? ['passed', 'not-applicable'] : ['passed'];
    requireCheck(allowed.includes(check?.status) && typeof check.evidence === 'string' && check.evidence.trim().length > 0,
      `Acceptance needs a ${platform} disposition with engineering evidence.`);
  }
}

function workflowEvidence(id, source, workflow, names) {
  const run = gh(`repos/${repo}/actions/runs/${id}`);
  requireCheck(run.path === workflow && run.head_branch === 'main' && run.head_sha === source &&
    run.status === 'completed' && run.conclusion === 'success',
  `Run ${id} must be a successful ${workflow} run from main for ${source}.`);
  const artifacts = gh(`repos/${repo}/actions/runs/${id}/artifacts?per_page=100`).artifacts;
  return { run: Number(id), attempt: run.run_attempt, artifacts: Object.fromEntries(names.map(name => {
    const matches = artifacts.filter(a => a.name === name && !a.expired);
    requireCheck(matches.length === 1 && digest.test(matches[0]?.digest), `Run ${id} lacks one available, checksummed ${name} artifact.`);
    const [{ id: artifactId, digest: archiveDigest }] = matches;
    return [name, { id: artifactId, digest: archiveDigest }];
  })) };
}

function currentEvidence(source, native, docker) {
  return {
    native: workflowEvidence(native, source, '.github/workflows/build-apps.yml', [config.android.signedArtifact, config.windows.artifact]),
    docker: workflowEvidence(docker, source, '.github/workflows/docker-publish.yml', ['docker-candidate', 'docker-verification-summary']),
  };
}

export function verifyAcceptance(record, identity) {
  validateAcceptance(record, identity);
  const actual = currentEvidence(identity.source, identity.native, identity.docker);
  for (const type of ['native', 'docker']) {
    const recorded = record[type];
    requireCheck(recorded.attempt === actual[type].attempt, `The accepted ${type} workflow was rerun.`);
    for (const [name, artifact] of Object.entries(actual[type].artifacts)) {
      const accepted = recorded.artifacts?.[name];
      requireCheck(accepted?.id === artifact.id && accepted.digest === artifact.digest,
        `${name} no longer matches the accepted artifact.`);
    }
  }
}

export function recordAcceptance({ version, source, native, docker, prompt, checks }) {
  const record = { schema: 1, version, sourceCommit: source, prompt, checks, native: { run: native }, docker: { run: docker } };
  validateAcceptance(record, { version, source, native, docker });
  return { ...record, ...currentEvidence(source, native, docker) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  try {
    const [version, source, native, docker] = process.argv.slice(2);
    requireCheck(APP_VERSION.test(version), 'Invalid candidate version.');
    const record = JSON.parse(fs.readFileSync(path.join(ROOT, acceptancePath(version)), 'utf8'));
    verifyAcceptance(record, { version, source, native, docker });
    console.log(`Packaged and applicable integration acceptance matches both candidate runs for ${version}.`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
