// @vitest-environment node
// Owner policy amendment GOV-2026-12-07: AI Verified promotion replaces the mandatory independent human approval.
// These tests prove that removing the approval relaxed nothing else: a passing release is promoted without any human
// step, while a failed test, missing CI, a wrong artifact identity, an unamended policy weakening, an overstated report
// or an invalid signature still stops it. They also prove that clients from before the amendment accept the extended
// manifest, and that the weekly refresh keeps it.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import * as security from '../src/core/updateSecurity';
// @ts-expect-error plain ESM module without types
import * as ai from '../scripts/policy/ai-verified.mjs';
// @ts-expect-error plain ESM module without types
import * as gate from '../scripts/policy/capability-gate.mjs';
import { KEYSET_PAYLOAD_TYPE, signEnvelope } from '../scripts/release/update-signing.mjs';
import { RELEASE_PREFIX, buildManifest, manifestBytes, manifestFromChannel, refreshManifest, verificationForManifest } from '../scripts/release/verified-channel.mjs';
import { DAY, iso, keysetPayload, testKey, type TestKey } from './fixtures/updateChannelFixture';

const ROOT = path.resolve(__dirname, '..');
const read = (file: string) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const json = (file: string) => JSON.parse(read(file));
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));

const governance = json('release/policy/governance.json');
const input518 = json('release/channel/inputs/5.1.8.json');
const acceptance518 = json('release/acceptance/5.1.8.json');
const SOURCE = '47213b6d29ae8e17d6f637a473ba98d6bbaf837a';
const RUN = (id: string) => `https://github.com/Iceessence/Planaday/actions/runs/${id}`;

/** The 5.1.8 release facts as the promotion workflow collects them from the published files. */
const facts518 = () => ({
  tag: 'v5.1.8-rc.1', version: '5.1.8', sourceCommit: SOURCE,
  android: { file: 'Planaday-5.1.8-Android-5255.apk', versionCode: 5255, minSdk: 23, abis: ['universal'],
    certificateSha256: 'b380fd469c79a81e352df0da09117257435851bfb1f9195f5127fac83d2228c9', size: 6319141,
    sha256: 'ae64e3bf4b3ebc5681ddc02ff0dd6984f00e159938b77ab026a6d6ddaaaf7166' },
  windows: { file: 'Planaday-5.1.8-Windows-x64-Portable.exe', size: 113071428, sha256: '0f19374544101d01d23e6ce365384c6a466cefdc8494987ffab8900d617b3718' },
  docker: { digest: 'sha256:0c6b3f4f8876093e47d0388f08a0470a9f93541e109520cdb6e3685851e523f9', versionTag: '5.1.8', platform: 'linux/amd64',
    isolatedChecks: { passed: 3200, total: 3200 } },
  provenance: { nativeRun: RUN('47916666723'), dockerRun: RUN('47919629835') },
});

/** Evidence as the policy gate collects it from GitHub for the candidate. */
const evidence = (over: Record<string, unknown> = {}) => ({
  collectedBy: 'policy-gate', candidateSha: SOURCE,
  runs: [
    { id: 47916666723, path: '.github/workflows/build-apps.yml', headSha: SOURCE, status: 'completed', conclusion: 'success', ...over },
    { id: 47916666968, path: '.github/workflows/docker-publish.yml', headSha: SOURCE, status: 'completed', conclusion: 'success' },
  ],
});

/** Every AI Verified problem the gate's promote mode computes from its inputs. */
const aiProblems = ({ record = acceptance518, input = input518, ev = evidence(), gov = governance } = {}) => [
  ...ai.readGovernance(gov).problems,
  ...ai.verifyAcceptanceRecord(record, { version: '5.1.8', candidateSha: SOURCE, evidence: ev }),
  ...ai.verifyVerificationReport(input?.verification, { version: '5.1.8', sourceCommit: SOURCE }),
  ...ai.verifyKnownLimitations(input),
];

// The repository as it is: the developer credential is an administrator and no approval environment exists.
const protectionProblems = gate.verifyRepositoryProtection(
  { credentialIsAdmin: true, developerLogin: 'Iceessence', environment: { exists: false } },
  { environment: 'verified-promotion', trustedApprovers: ['Iceessence'] },
);

describe('the governance record (release/policy/governance.json)', () => {
  it('is valid, makes promotion AI Verified, keeps independent approval optional and lists every requirement', () => {
    const { governance: g, problems } = ai.readGovernance(governance);
    expect(problems).toEqual([]);
    expect(g.promotion).toBe('ai-verified');
    expect(g.independentApproval).toBe('optional');
    expect(g.aiVerified.requires).toEqual(expect.arrayContaining(ai.AI_VERIFIED_REQUIREMENTS));
  });

  it('records the owner amendment with what it superseded, and keeps retirements and destructive work separately governed', () => {
    const amendment = governance.amendments.find((a: { id: string }) => a.id === 'GOV-2026-12-07');
    expect(amendment).toMatchObject({ date: '2026-12-07', authorizedBy: 'owner', changes: ['independent-approval:required'] });
    expect(amendment.supersedes).toMatch(/2\.4\.1A1/);
    expect(JSON.stringify(governance.separateGovernance)).toMatch(/retire/i);
    expect(JSON.stringify(governance.separateGovernance)).toMatch(/destructive/i);
  });

  it('refuses a record that drops a requirement, invents an approval mode or has an amendment not authorized by the owner', () => {
    const dropped = clone(governance);
    dropped.aiVerified.requires = dropped.aiVerified.requires.filter((r: string) => r !== 'ci-evidence');
    expect(ai.readGovernance(dropped).problems.join('\n')).toMatch(/ci-evidence/);
    expect(ai.readGovernance({ ...governance, independentApproval: 'never' }).problems.length).toBeGreaterThan(0);
    const forged = clone(governance);
    forged.amendments[0].authorizedBy = 'ai-developer';
    expect(ai.readGovernance(forged).problems.length).toBeGreaterThan(0);
    expect(ai.readGovernance(null).problems).toEqual(['There is no governance record']);
  });
});

describe('AI Verified promotion decision', () => {
  it('promotes a passing release without any human approval, even with an administrator credential and no environment', () => {
    expect(protectionProblems.length).toBeGreaterThan(0);
    expect(aiProblems()).toEqual([]);
    const decision = ai.decidePromotion({ failures: [], aiProblems: aiProblems(), governance, protectionProblems });
    expect(decision).toEqual({ result: 'promote', failures: [], blockers: [] });
  });

  it('still blocks on the optional independent approval when the governance record requires it', () => {
    const required = { ...governance, independentApproval: 'required' };
    expect(ai.decidePromotion({ failures: [], aiProblems: [], governance: required, protectionProblems }).result).toBe('blocked');
    expect(ai.decidePromotion({ failures: [], aiProblems: [], governance: required, protectionProblems: [] }).result).toBe('promote');
  });

  it('fails a release whose CI failed, whose CI evidence is missing, or whose acceptance names another commit', () => {
    const required = [{ path: '.github/workflows/build-apps.yml', jobs: ['linux-tests', 'capability-gate'] }];
    const context = { candidateSha: SOURCE, required, trustedWorkflows: ['.github/workflows/build-apps.yml'], commitTime: Date.parse('2026-12-07T20:53:53Z'), now: Date.parse('2026-12-07T22:00:00Z'), maxAgeDays: 14 };
    const failedJob = gate.verifyEvidence({ collectedBy: 'policy-gate', candidateSha: SOURCE, runs: [{ id: 1, path: '.github/workflows/build-apps.yml', headSha: SOURCE, status: 'completed', conclusion: 'failure', updatedAt: '2026-12-07T21:00:00Z',
      jobs: [{ name: 'linux-tests', status: 'completed', conclusion: 'failure' }, { name: 'capability-gate', status: 'completed', conclusion: 'success' }] }] }, context);
    expect(failedJob.length).toBeGreaterThan(0);
    expect(ai.decidePromotion({ failures: failedJob, aiProblems: [], governance, protectionProblems: [] }).result).toBe('fail');
    const missing = gate.verifyEvidence({ collectedBy: 'policy-gate', candidateSha: SOURCE, runs: [] }, context);
    expect(missing.join('\n')).toMatch(/No .*build-apps\.yml run/);
    expect(ai.decidePromotion({ failures: missing, aiProblems: [], governance, protectionProblems: [] }).result).toBe('fail');
    // A failed accepted run, or no run at all, fails the acceptance check too.
    expect(aiProblems({ ev: evidence({ conclusion: 'failure' }) }).join('\n')).toMatch(/did not succeed/);
    expect(aiProblems({ ev: { collectedBy: 'policy-gate', candidateSha: SOURCE, runs: [] } }).join('\n')).toMatch(/is not a .*build-apps\.yml run/);
    expect(aiProblems({ ev: { ...evidence(), collectedBy: 'developer' } }).join('\n')).toMatch(/not a .* run the gate read/);
    expect(aiProblems({ record: { ...acceptance518, sourceCommit: 'f'.repeat(40) } }).join('\n')).toMatch(/accepted f{40}, not the candidate/);
    expect(aiProblems({ record: null as never }).join('\n')).toMatch(/no engineering acceptance record/);
    const failedAndroid = clone(acceptance518);
    failedAndroid.checks.android.status = 'failed';
    expect(aiProblems({ record: failedAndroid }).join('\n')).toMatch(/android acceptance is failed/);
  });

  it('fails a release without a verification report or known limitations', () => {
    const { verification, ...withoutReport } = input518;
    expect(verification).toBeTruthy();
    expect(aiProblems({ input: withoutReport }).join('\n')).toMatch(/no verification report/);
    expect(aiProblems({ input: { ...input518, limitations: [] } }).join('\n')).toMatch(/no known limitations/);
    expect(aiProblems({ input: { ...input518, physicalDeviceTesting: undefined } }).join('\n')).toMatch(/physical-device testing status/);
  });
});

describe('the verification report never overstates a release', () => {
  const report = () => clone(input518.verification);
  const check = (r: unknown) => ai.verifyVerificationReport(r, { version: '5.1.8', sourceCommit: SOURCE }).join('\n');

  it('accepts the committed 5.1.8 report, which is built from recorded evidence', () => {
    expect(check(report())).toBe('');
    const r = report();
    expect(r.metrics).toMatchObject({ testsPassed: 1494, testsFailed: 0, ciJobs: 10, ciJobsPassed: 10, interactionFindings: 0, capabilitiesRemoved: 0, dockerAssertionsPassed: 3200, dockerAssertionsTotal: 3200, dockerBaselines: 39 });
    expect(r.runs).toEqual({ native: String(acceptance518.native.run), dockerCandidate: String(acceptance518.docker.run), dockerPublication: '47919629835' });
    // The levels say how each part was verified: the emulator is not a phone and the owner's device test is pending.
    const level = (id: string) => r.sections.find((s: { id: string }) => s.id === id);
    expect(level('android')).toMatchObject({ level: 'emulator', result: 'passed' });
    expect(level('windows')).toMatchObject({ level: 'packaged', result: 'passed' });
    expect(level('physical')).toMatchObject({ level: 'physical', result: 'pending' });
  });

  it('rejects a failed or missing section, a claimed physical pass, failed tests, findings, removals and partial Docker or CI passes', () => {
    const edit = (fn: (r: ReturnType<typeof report>) => void) => { const r = report(); fn(r); return check(r); };
    expect(edit(r => { r.sections.find((s: { id: string }) => s.id === 'tests').result = 'failed'; })).toMatch(/section tests failed/);
    expect(edit(r => { r.sections = r.sections.filter((s: { id: string }) => s.id !== 'docker'); })).toMatch(/no docker section/);
    expect(edit(r => { r.sections.find((s: { id: string }) => s.id === 'physical').result = 'passed'; })).toMatch(/never records the owner's physical-device result/);
    expect(edit(r => { r.sections.find((s: { id: string }) => s.id === 'android').level = 'physical'; })).toMatch(/claims physical-device testing/);
    expect(edit(r => { r.sections.find((s: { id: string }) => s.id === 'upgrade').result = 'pending'; })).toMatch(/upgrade is pending, not passed/);
    expect(edit(r => { r.metrics.testsFailed = 1; })).toMatch(/testsFailed is 1/);
    expect(edit(r => { r.metrics.interactionFindings = 2; })).toMatch(/interactionFindings is 2/);
    expect(edit(r => { r.metrics.capabilitiesRemoved = 1; })).toMatch(/capabilitiesRemoved is 1/);
    expect(edit(r => { r.metrics.dockerAssertionsPassed = 3199; })).toMatch(/Not every Docker assertion passed/);
    expect(edit(r => { r.metrics.ciJobsPassed = 9; })).toMatch(/Not every CI job passed/);
    expect(edit(r => { r.sourceCommit = 'a'.repeat(40); })).toMatch(/not the release source/);
    expect(edit(r => { r.status = 'personally-verified'; })).toMatch(/does not state AI Verified/);
    expect(edit(r => { r.sections[0].facts = ['<script>x</script>']; })).toMatch(/plain-text facts/);
    expect(edit(r => { delete r.runs.dockerCandidate; })).toMatch(/no dockerCandidate run/);
  });

  it('must agree with the release files: runs and the isolated Docker assertion count', () => {
    expect(verificationForManifest(report(), facts518()).status).toBe('ai-verified');
    const wrongRun = { ...facts518(), provenance: { ...facts518().provenance, nativeRun: RUN('1') } };
    expect(() => verificationForManifest(report(), wrongRun)).toThrow(/different native build run/);
    const wrongDocker = { ...facts518(), provenance: { ...facts518().provenance, dockerRun: RUN('2') } };
    expect(() => verificationForManifest(report(), wrongDocker)).toThrow(/different Docker publication run/);
    const fewer = { ...facts518(), docker: { ...facts518().docker, isolatedChecks: { passed: 3100, total: 3100 } } };
    expect(() => verificationForManifest(report(), fewer)).toThrow(/different Docker assertions/);
    const unrecorded = { ...facts518(), docker: { ...facts518().docker, isolatedChecks: null } };
    expect(() => verificationForManifest(report(), unrecorded)).toThrow(/does not record its isolated Docker checks/);
    const otherVersion = { ...facts518(), version: '5.1.9' };
    expect(() => verificationForManifest(report(), otherVersion)).toThrow(/describes 5\.1\.8, not 5\.1\.9/);
  });
});

describe('policy monotonicity: no silent weakening', () => {
  const checks = json('release/policy/required-checks.json');
  const protectedPaths = json('release/policy/protected-paths.json');
  const trusted = { checks, protectedPaths, governance };

  it('passes an unchanged policy and reports nothing', () => {
    expect(ai.verifyPolicyNotWeakened({ trusted, candidate: clone(trusted) })).toEqual({ problems: [], amended: [] });
  });

  it('fails a dropped required job, a longer evidence age, an unprotected path, a dropped requirement or a shortened history', () => {
    const weaker = clone(trusted);
    weaker.checks.workflows[0].jobs = weaker.checks.workflows[0].jobs.slice(1);
    weaker.checks.maxEvidenceAgeDays = checks.maxEvidenceAgeDays + 30;
    weaker.protectedPaths.paths = weaker.protectedPaths.paths.slice(1);
    weaker.governance.aiVerified.requires = weaker.governance.aiVerified.requires.filter((r: string) => r !== 'capability-preservation');
    weaker.governance.amendments = [];
    const text = ai.verifyPolicyNotWeakened({ trusted, candidate: weaker }).problems.join('\n');
    expect(text).toMatch(new RegExp(`required-checks:${checks.workflows[0].path.replace(/\./g, '\\.')}:${checks.workflows[0].jobs[0]}`));
    expect(text).toMatch(/required-checks:maxEvidenceAgeDays/);
    expect(text).toMatch(new RegExp(`protected-paths:${protectedPaths.paths[0].pattern.replace(/[.*]/g, '\\$&')}`));
    expect(text).toMatch(/ai-verified:capability-preservation/);
    expect(text).toMatch(/amendment-history:GOV-2026-12-07/);
  });

  it('accepts a weakening only when an owner amendment names that exact change, and never a shortened history', () => {
    const required = { ...trusted, governance: { ...governance, independentApproval: 'required' } };
    // Making approval optional again needs an amendment that names it; the committed record has exactly that.
    expect(ai.verifyPolicyNotWeakened({ trusted: required, candidate: trusted })).toEqual({ problems: [], amended: ['independent-approval:required (owner amendment GOV-2026-12-07)'] });
    const unnamed = clone(trusted);
    unnamed.governance.amendments[0].changes = ['ai-verified:ci-evidence'];
    expect(ai.verifyPolicyNotWeakened({ trusted: required, candidate: unnamed }).problems.join('\n')).toMatch(/independent-approval:required without an owner amendment/);
    const selfAuthorized = clone(trusted);
    selfAuthorized.governance.amendments[0].authorizedBy = 'ai-developer';
    expect(ai.verifyPolicyNotWeakened({ trusted: required, candidate: selfAuthorized }).problems.length).toBe(1);
    const erased = clone(trusted);
    erased.governance.amendments = [{ ...governance.amendments[0], id: 'GOV-OTHER', changes: ['amendment-history:GOV-2026-12-07'] }];
    expect(ai.verifyPolicyNotWeakened({ trusted, candidate: erased }).problems.join('\n')).toMatch(/amendment-history:GOV-2026-12-07/);
  });

  it('keeps feature retirement under separate governance: a retirement still needs an approval GitHub recorded', () => {
    const context = { candidateSha: SOURCE, environment: 'verified-promotion', trustedApprovers: ['Iceessence'], implementers: [], now: Date.parse('2026-12-07T22:00:00Z'), maxAgeDays: 3650 };
    const retirement = { category: 'capability', id: 'x', requirements: ['A1-S5'], rationale: 'r', scope: 's', compensatingControls: 'c', expires: '2027-06-01T00:00:00Z', approval: { note: 'AI Verified' } };
    expect(gate.verifyException(retirement, context).join('\n')).toMatch(/not a review recorded by GitHub/);
    expect(gate.verifyException({ ...retirement, category: 'data-loss' }, context).join('\n')).toMatch(/can never be waived/);
  });
});

describe('signed manifest with the AI Verified extension', () => {
  let root: TestKey;
  let release: TestKey;
  beforeAll(() => { root = testKey(); release = testKey(); });
  const keysetBytes = (k: TestKey) => Buffer.from(`${JSON.stringify(keysetPayload(k), null, 2)}\n`);
  const channel = (manifest: Record<string, unknown>) => ({
    format: 'planaday-update-channel', formatVersion: 1,
    keyset: signEnvelope(KEYSET_PAYLOAD_TYPE, keysetBytes(release), root.privateKey),
    manifest: signEnvelope('application/vnd.planaday.release-channel.v1+json', manifestBytes(manifest), release.privateKey),
  });
  const now = Date.parse('2026-12-08T12:00:00Z');
  const build = (input: Record<string, unknown> = input518) => buildManifest({ facts: facts518(), input, sequence: 15, now, publishedAt: '2026-12-07T21:15:43Z', prerelease: true });
  const verify = (doc: unknown, at = now) => security.verifyChannelDocument(doc, { channel: 'verified', rootKeys: [{ keyid: root.keyid, publicKey: root.publicKey }], now: at, releaseDownloadPrefix: RELEASE_PREFIX });

  it('carries the report and grouped notes, and stays far below the client size limits', () => {
    const m = build() as Record<string, any>;
    expect(m.verification.status).toBe('ai-verified');
    expect(m.verification.sections).toHaveLength(11);
    expect(Object.keys(m.releaseNotes)).toEqual(['added', 'improved', 'fixed', 'knownIssues']);
    expect(Buffer.from(manifestBytes(m)).toString('base64').length).toBeLessThan(60_000);
    // Without the extension in the input, the manifest is exactly what earlier releases signed.
    const { verification, releaseNotes, ...plain } = input518;
    expect(verification && releaseNotes).toBeTruthy();
    const old = build(plain) as Record<string, unknown>;
    expect('verification' in old || 'releaseNotes' in old).toBe(false);
  });

  // Every client from Prompt 1.10C (5.0.2x) through 5.1.8 uses this parser unchanged; it reads only the fields it knows.
  it('is accepted by clients from before the amendment, which see the same release fields', async () => {
    const extended = build();
    const { verification, releaseNotes, ...plain } = input518;
    expect(verification && releaseNotes).toBeTruthy();
    const withExtension = await verify(channel(extended));
    const without = await verify(channel(build(plain)));
    expect(withExtension.manifest).toEqual(without.manifest);
    expect(withExtension.manifest.release.version).toBe('5.1.8');
    expect(withExtension.manifest.android?.versionCode).toBe(5255);
    expect(withExtension.manifest.channel).toBe('verified');
  });

  it('refuses a document whose signed payload was altered (an invalid signature blocks the update)', async () => {
    const doc = channel(build());
    const payload = JSON.parse(Buffer.from(doc.manifest.payload, 'base64').toString('utf8'));
    payload.verification.metrics.testsFailed = 0;
    payload.verification.sections[10].result = 'passed';
    const forged = { ...doc, manifest: { ...doc.manifest, payload: Buffer.from(JSON.stringify(payload)).toString('base64') } };
    await expect(verify(forged)).rejects.toMatchObject({ code: 'signature_invalid' });
  });

  it('keeps the report and notes through the weekly refresh, which clients accept as newer', async () => {
    const first = build();
    const firstDoc = channel(first);
    const seen = await verify(firstDoc);
    const later = now + 7 * DAY;
    const refreshed = refreshManifest(manifestFromChannel(firstDoc), later) as Record<string, unknown>;
    expect(refreshed).toEqual({ ...first, sequence: 16, issued: iso(later), expires: iso(later + 30 * DAY) });
    const next = await security.verifyChannelDocument(channel(refreshed), { channel: 'verified', rootKeys: [{ keyid: root.keyid, publicKey: root.publicKey }], now: later, lastSequence: seen.sequence, releaseDownloadPrefix: RELEASE_PREFIX });
    expect(next.sequence).toBe(16);
  });
});

describe('promotion workflow and controller', () => {
  const workflow = read('.github/workflows/promote-verified.yml');
  const job = (name: string) => {
    const start = workflow.indexOf(`\n  ${name}:\n`) >= 0 ? workflow.indexOf(`\n  ${name}:\n`) : workflow.indexOf(`\n  ${name}:\r\n`);
    expect(start).toBeGreaterThan(0);
    const rest = workflow.slice(start + 3);
    const end = rest.search(/\r?\n {2}[a-z-]+:\r?\n/);
    return end < 0 ? rest : rest.slice(0, end);
  };

  it('runs the AI Verified gate for every tag promotion before anything is signed', () => {
    const gateJob = job('ai-verified');
    expect(gateJob).toMatch(/if: github\.event_name == 'workflow_dispatch' && inputs\.tag != ''/);
    expect(gateJob).toMatch(/policy-gate\.mjs --candidate "\$commit" --mode promote --records-ref HEAD/);
    expect(gateJob).toMatch(/fetch-depth: 0/);
    expect(gateJob).toMatch(/refs\/heads\/main/);
    expect(gateJob).not.toMatch(/secrets\./);
    expect(gateJob).not.toMatch(/environment:/);
  });

  it('needs no human approval unless governance requires it, and the refresh needs neither', () => {
    expect(job('approval-policy')).toMatch(/needs\.ai-verified\.outputs\.independent_approval == 'required'/);
    expect(job('independent-approval')).toMatch(/needs\.ai-verified\.outputs\.independent_approval == 'required'/);
    expect(job('independent-approval')).toMatch(/environment: verified-promotion/);
    const promote = job('promote');
    expect(promote).toMatch(/needs: \[ai-verified, approval-policy, independent-approval\]/);
    expect(promote).toMatch(/needs\.ai-verified\.result == 'success'/);
    expect(promote).toMatch(/needs\.ai-verified\.result == 'skipped' && needs\.approval-policy\.result == 'skipped' && needs\.independent-approval\.result == 'skipped'/);
    expect(promote).toMatch(/AI_VERIFIED: \$\{\{ needs\.ai-verified\.result \}\}/);
    expect(promote).toMatch(/The AI Verified gate did not pass/);
    expect(promote).toMatch(/build --require-verification/);
    expect(workflow).toMatch(/cron: "23 7 \* \* 1"/);
  });

  it('keeps the signing key in the signing step only and never moves latest', () => {
    const uses = workflow.split(/\r?\n/).filter(l => l.includes('secrets.PLANADAY_UPDATE_SIGNING_KEY'));
    expect(uses).toHaveLength(1);
    expect(workflow).toMatch(/unset PLANADAY_UPDATE_SIGNING_KEY/);
    expect(workflow).not.toMatch(/planaday:latest|:latest"/);
  });

  it('builds no manifest without the report (command line, as the workflow runs it)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planaday-ai-verified-'));
    try {
      const factsFile = path.join(dir, 'facts.json');
      const inputFile = path.join(dir, 'input.json');
      fs.writeFileSync(factsFile, JSON.stringify(facts518()));
      const { verification, ...plain } = input518;
      expect(verification).toBeTruthy();
      fs.writeFileSync(inputFile, JSON.stringify(plain));
      const run = (file: string) => spawnSync(process.execPath, ['scripts/release/verified-channel.mjs', 'build', '--require-verification', '--facts', factsFile, '--input', file,
        '--sequence', '15', '--now', '2026-12-08T12:00:00Z', '--published-at', '2026-12-07T21:15:43Z', '--prerelease', 'true', '--out', path.join(dir, 'm.json')], { cwd: ROOT, encoding: 'utf8' });
      const refused = run(inputFile);
      expect(refused.status).toBe(1);
      expect(refused.stderr).toMatch(/no AI Verified verification report/);
      const built = run(path.join(ROOT, 'release/channel/inputs/5.1.8.json'));
      expect(built.stderr).toBe('');
      expect(built.status).toBe(0);
      expect(JSON.parse(fs.readFileSync(path.join(dir, 'm.json'), 'utf8')).verification.version).toBe('5.1.8');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('runs the AI Verified gate before the dry run and never asks for a human approval itself', () => {
    const controller = read('scripts/release/release.mjs');
    const body = controller.slice(controller.indexOf('export async function promote('), controller.indexOf('async function main()'));
    expect(body.indexOf("policyGate(published.source, 'promote', 'origin/main')")).toBeGreaterThan(0);
    expect(body.indexOf("policyGate(published.source, 'promote', 'origin/main')")).toBeLessThan(body.indexOf('for (const dry of dryRunOnly'));
    expect(body).not.toMatch(/approve|--yes/i);
  });
});
