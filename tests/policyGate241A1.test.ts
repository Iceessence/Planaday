// Prompt 2.4.1A1 (safeguards 3, 5 and 7, Checkpoint G): the trusted policy checks fail closed. Each negative control
// below must fail for the right reason: a tampered baseline, a missing gate, stale evidence, a forged approval and an
// unauthorized policy change. The checks are the pure functions the policy gate loads from the last Verified release.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain ESM module without types
import * as gate from '../scripts/policy/capability-gate.mjs';

const read = (file: string) => fs.readFileSync(file);
const sha256 = (bytes: Buffer | string) => crypto.createHash('sha256').update(bytes).digest('hex');
const baselineBytes = read('release/baselines/manifests/5.1.7.json');
const baseline = JSON.parse(baselineBytes.toString('utf8'));
const index = JSON.parse(read('release/baselines/index.json').toString('utf8'));
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));
// The candidate the recorded index is judged for: one patch after the newest recorded baseline.
const newest = index.baselines.map((e: { version: string }) => e.version.split('.').map(Number)).sort((a: number[], b: number[]) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]).pop() as number[];
const nextCandidate = `${newest[0]}.${newest[1]}.${newest[2] + 1}`;
const candidateFrom = (edit: (m: typeof baseline) => void = () => {}) => { const m = clone(baseline); m.release = { ...m.release, version: '5.1.8' }; edit(m); return m; };

describe('the recorded 5.1.7 baseline', () => {
  it('is bound to the published release, its tag commit and its manifest hash', () => {
    const entry = index.baselines.find((e: { version: string }) => e.version === '5.1.7');
    expect(entry.tag).toBe('v5.1.7-rc.1');
    expect(entry.sourceCommit).toBe('3b1353c51513deed86168100913abe6017a2a6b5');
    expect(sha256(baselineBytes)).toBe(entry.manifestSha256);
    expect(entry.release.assets['Planaday-5.1.7-Android-5242.apk']).toBe('adb5ec99bca3e8504fd0b9781f520bcf4c28255dcab1b9f954ae5cc4ead96f95');
    expect(baseline.release).toEqual({ version: '5.1.7', tag: 'v5.1.7-rc.1', sourceCommit: entry.sourceCommit });
    expect(baseline.modules.length).toBeGreaterThan(50);
    expect(baseline.settings.length).toBeGreaterThan(100);
  });

  it('passes the index check unchanged', () => {
    expect(gate.verifyBaselineIndex({ trusted: index, candidate: index, candidateVersion: nextCandidate, manifestBytes: read })).toEqual([]);
  });
});

describe('negative control: tampered baseline', () => {
  it('rejects a baseline manifest edited to drop a capability (hash mismatch)', () => {
    const edited = Buffer.from(JSON.stringify({ ...baseline, actions: baseline.actions.slice(1) }));
    const problems = gate.verifyBaselineIndex({ trusted: index, candidate: index, candidateVersion: nextCandidate, manifestBytes: (f: string) => (f.endsWith('5.1.7.json') ? edited : read(f)) });
    expect(problems.join('\n')).toMatch(/does not match its recorded SHA-256/);
  });

  it('rejects an index entry rewritten to a new hash, a removed entry and a self-recorded baseline', () => {
    const rewritten = clone(index);
    rewritten.baselines[0].manifestSha256 = '0'.repeat(64);
    expect(gate.verifyBaselineIndex({ trusted: index, candidate: rewritten, candidateVersion: nextCandidate, manifestBytes: read }).join('\n')).toMatch(/The baseline of 5\.1\.7 was changed/);
    const removed = { ...index, baselines: [] };
    expect(gate.verifyBaselineIndex({ trusted: index, candidate: removed, candidateVersion: nextCandidate, manifestBytes: read }).join('\n')).toMatch(/was removed/);
    const own = clone(index);
    own.baselines.push({ ...own.baselines[0], version: nextCandidate, tag: `v${nextCandidate}-rc.1` });
    expect(gate.verifyBaselineIndex({ trusted: index, candidate: own, candidateVersion: nextCandidate, manifestBytes: read }).join('\n')).toMatch(/never records its own baseline/);
  });

  // Prompt 2.4.1A2: the records commit after 5.1.9 kept version 5.1.9 and recorded the 5.1.9 baseline, which the
  // 5.1.9 gate rejected ("never records its own baseline") while also requiring a baseline for the Verified release.
  describe('post-release records commit (2.4.1A2)', () => {
    const entry919 = index.baselines.find((e: { version: string }) => e.version === '5.1.9');
    const trusted919 = { ...index, baselines: index.baselines.filter((e: { version: string }) => gate.compareVersions(e.version, '5.1.9') < 0) };
    const records919 = { ...index, baselines: index.baselines.filter((e: { version: string }) => gate.compareVersions(e.version, '5.1.9') <= 0) };
    const published = { version: '5.1.9', tag: 'v5.1.9-rc.1', sourceCommit: '7f4f2cf22b9b17ca7ac0bbe86d55579d40f20fc6', manifestSha256: sha256(read('release/baselines/manifests/5.1.9.json')) };
    const check = (over: Record<string, unknown> = {}, candidate = records919, candidateVersion = '5.1.9') =>
      gate.verifyBaselineIndex({ trusted: trusted919, candidate, candidateVersion, manifestBytes: read, published: { ...published, ...over } }).join('\n');

    it('accepts the Verified release recording its own baseline from its exact tagged source', () => {
      expect(entry919).toMatchObject({ tag: published.tag, sourceCommit: published.sourceCommit, manifestSha256: published.manifestSha256 });
      expect(check()).toBe('');
    });

    it('still rejects the same index without the published release, or for another version, tag, commit or manifest', () => {
      expect(gate.verifyBaselineIndex({ trusted: trusted919, candidate: records919, candidateVersion: '5.1.9', manifestBytes: read }).join('\n')).toMatch(/never records its own baseline/);
      expect(check({ version: '5.1.8' })).toMatch(/never records its own baseline/);
      expect(check({ tag: 'v5.1.9-rc.2' })).toMatch(/never records its own baseline/);
      expect(check({ sourceCommit: 'a'.repeat(40) })).toMatch(/never records its own baseline/);
      expect(check({ manifestSha256: 'b'.repeat(64) })).toMatch(/never records its own baseline/);
      expect(check({ manifestSha256: undefined })).toMatch(/never records its own baseline/);
    });

    it('never lets a published release record a later version, and keeps the hash and append-only checks', () => {
      const later = clone(records919);
      later.baselines.push({ ...entry919, version: '5.1.10', tag: 'v5.1.10-rc.1' });
      expect(check({}, later)).toMatch(/records a baseline for 5\.1\.10; a release never records its own baseline/);
      const edited = clone(records919);
      edited.baselines.at(-1).manifestSha256 = published.manifestSha256.replace(/^./, c => (c === '0' ? '1' : '0'));
      expect(check({ manifestSha256: edited.baselines.at(-1).manifestSha256 }, edited)).toMatch(/does not match its recorded SHA-256/);
      const dropped = { ...records919, baselines: records919.baselines.filter((e: { version: string }) => e.version !== '5.1.8') };
      expect(check({}, dropped)).toMatch(/The baseline of 5\.1\.8 was removed/);
    });
  });

  it('fails a candidate that removed a capability, and accepts one only with an authorized retirement', () => {
    const removedId = baseline.actions[0].id;
    const candidate = candidateFrom(m => { m.actions = m.actions.slice(1); });
    const result = gate.compareCapabilities(baseline, candidate, { label: 'against 5.1.7' });
    expect(result.failures).toEqual([`against 5.1.7: actions ${removedId} was removed without an authorized retirement`]);
    expect(gate.compareCapabilities(baseline, candidate, { retired: new Set([`actions:${removedId}`]) }).failures).toEqual([]);
  });

  it('fails a candidate that changed the application ID, the storage origin, a permission or a delivered presentation', () => {
    const candidate = candidateFrom(m => {
      m.platforms.android.applicationId = 'com.example.other';
      m.platforms.windows.storageOrigin = 'http://127.0.0.1:1';
      m.platforms.android.permissions = m.platforms.android.permissions.filter((p: string) => p !== 'android.permission.POST_NOTIFICATIONS');
      m.presentations = m.presentations.map((p: { id: string; status: string }) => (p.id === 'phone' ? { ...p, status: 'planned' } : p));
    });
    const text = gate.compareCapabilities(baseline, candidate).failures.join('\n');
    expect(text).toMatch(/Android application ID changed/);
    expect(text).toMatch(/Windows storage origin changed/);
    expect(text).toMatch(/permissions android\.permission\.POST_NOTIFICATIONS was removed/);
    expect(text).toMatch(/presentations phone \(no longer delivered\)/);
  });

  it('compares positional nested pieces by count, so renumbering passes and a lost dialog fails', () => {
    const positional = baseline.nested.find((n: { id: string }) => gate.ordinalNestedKey(n.id));
    expect(positional).toBeTruthy();
    const renumbered = candidateFrom(m => { m.nested = m.nested.map((n: { id: string; kind: string }) => n); });
    expect(gate.compareCapabilities(baseline, renumbered).failures).toEqual([]);
    const lost = candidateFrom(m => { m.nested = m.nested.filter((n: { id: string }) => n.id !== positional.id); });
    expect(gate.compareCapabilities(baseline, lost).failures.join('\n')).toMatch(/nested .* \(\d+ → \d+\)/);
  });

  it('keeps every capability any baseline had (cumulative inventory)', () => {
    const older = clone(baseline);
    older.release.version = '5.1.6';
    older.widgets = [...older.widgets, { id: 'legacy.widget', module: 'today', revision: 'x' }];
    const cumulative = gate.cumulativeInventory([older, baseline]);
    expect(gate.compareCapabilities(cumulative, candidateFrom()).failures.join('\n')).toMatch(/widgets legacy\.widget was removed/);
  });

  // Prompt 2.4.1A2: features are compared from the first baseline that has them; a candidate cannot drop them.
  it('compares features once a baseline has them, and fails a candidate without its feature registry', () => {
    const feature = { id: 'alarms.dstSkippedTime', owner: 'alarms', status: 'implemented_verified', revision: 'r1' };
    expect(baseline.features).toBeUndefined();
    expect(gate.compareCapabilities(baseline, candidateFrom()).failures).toEqual([]);
    const first = gate.compareCapabilities(baseline, candidateFrom(m => { m.features = [feature]; }));
    expect(first.failures).toEqual([]);
    expect(first.added).toContainEqual({ category: 'features', id: feature.id });
    const withFeatures = candidateFrom(m => { m.features = [feature]; });
    expect(gate.compareCapabilities(withFeatures, candidateFrom(), { label: 'against 5.1.7' }).failures).toEqual(['against 5.1.7: the candidate manifest has no features']);
    expect(gate.compareCapabilities(withFeatures, candidateFrom(m => { m.features = []; }), { label: 'against 5.1.7' }).failures)
      .toEqual([`against 5.1.7: features ${feature.id} was removed without an authorized retirement`]);
    expect(gate.compareCapabilities(gate.cumulativeInventory([withFeatures, baseline]), candidateFrom(m => { m.features = []; })).failures.join('\n'))
      .toMatch(/features alarms\.dstSkippedTime was removed/);
  });
});

describe('negative control: missing gate and stale evidence', () => {
  const sha = 'a'.repeat(40);
  const required = [{ path: '.github/workflows/build-apps.yml', jobs: ['linux-tests', 'capability-gate', 'interaction-audit'] }];
  const job = (name: string) => ({ name, status: 'completed', conclusion: 'success' });
  const now = Date.parse('2026-12-07T12:00:00Z');
  const run = (over: Record<string, unknown> = {}) => ({ id: 1, path: '.github/workflows/build-apps.yml', headSha: sha, status: 'completed', conclusion: 'success',
    updatedAt: '2026-12-07T11:00:00Z', jobs: [job('linux-tests'), job('capability-gate'), job('interaction-audit (1)'), job('interaction-audit (2)')], ...over });
  const context = { candidateSha: sha, required, trustedWorkflows: ['.github/workflows/build-apps.yml'], commitTime: Date.parse('2026-12-07T10:00:00Z'), now, maxAgeDays: 14 };
  const evidence = (runs: unknown[], extra: Record<string, unknown> = {}) => ({ collectedBy: 'policy-gate', candidateSha: sha, runs, ...extra });

  it('passes complete, current evidence for the exact candidate', () => {
    expect(gate.verifyEvidence(evidence([run()]), context)).toEqual([]);
  });

  it('fails when a required gate job is missing or did not succeed', () => {
    expect(gate.verifyEvidence(evidence([run({ jobs: [job('linux-tests'), job('interaction-audit (1)')] })]), context).join('\n')).toMatch(/no "capability-gate" job \(missing gate\)/);
    expect(gate.verifyEvidence(evidence([run({ jobs: [job('linux-tests'), job('capability-gate'), { name: 'interaction-audit (2)', status: 'completed', conclusion: 'failure' }] })]), context).join('\n')).toMatch(/interaction-audit \(2\)" finished as failure/);
    expect(gate.verifyEvidence(evidence([]), context).join('\n')).toMatch(/No .*build-apps\.yml run for the candidate/);
  });

  it('fails stale evidence: another commit, finished before the candidate, or too old', () => {
    expect(gate.verifyEvidence(evidence([run({ headSha: 'b'.repeat(40) })]), context).join('\n')).toMatch(/stale evidence/);
    expect(gate.verifyEvidence(evidence([run({ updatedAt: '2026-12-07T09:00:00Z' })]), context).join('\n')).toMatch(/before the candidate commit/);
    expect(gate.verifyEvidence(evidence([run({ updatedAt: '2026-11-01T09:00:00Z' })]), { ...context, commitTime: 0 }).join('\n')).toMatch(/older than 14 days/);
  });

  it('fails evidence the candidate supplied instead of the gate, success flags included', () => {
    expect(gate.verifyEvidence({ runs: [run()], candidateSha: sha }, context)).toEqual(['The evidence was not collected by the policy gate from GitHub']);
    expect(gate.verifyEvidence(evidence([run()], { passed: true }), context).join('\n')).toMatch(/"passed" flag/);
    expect(gate.verifyEvidence(evidence([run({ path: '.github/workflows/fake.yml' })]), { ...context, required: [{ path: '.github/workflows/fake.yml', jobs: [] }] }).join('\n')).toMatch(/not a trusted workflow/);
  });
});

describe('negative control: forged approval', () => {
  const sha = 'c'.repeat(40);
  const now = Date.parse('2026-12-07T12:00:00Z');
  const context = { candidateSha: sha, environment: 'verified-promotion', trustedApprovers: ['Iceessence'], implementers: ['planaday-ai-developer'], now, maxAgeDays: 7 };
  const review = { source: 'github-environment-review', runId: 123, environment: 'verified-promotion', state: 'approved', reviewer: 'Iceessence', headSha: sha, submittedAt: '2026-12-07T11:00:00Z' };

  it('accepts only a current GitHub environment review of the exact candidate by a trusted approver', () => {
    expect(gate.verifyApproval(review, context)).toEqual([]);
  });

  it('rejects an approval string or file written by the implementing developer', () => {
    expect(gate.verifyApproval({ approvedBy: 'owner', note: 'Approved' }, context)).toEqual(['The approval is not a review recorded by GitHub on a protected environment']);
    expect(gate.verifyApproval({ ...review, source: 'chat' }, context)).toHaveLength(1);
    expect(gate.verifyApproval({ ...review, runId: 'abc' }, context)).toHaveLength(1);
  });

  it('rejects self-approval, an untrusted reviewer, another candidate, another environment and an expired review', () => {
    expect(gate.verifyApproval({ ...review, reviewer: 'planaday-ai-developer' }, { ...context, trustedApprovers: ['Iceessence', 'planaday-ai-developer'] }).join('\n')).toMatch(/self-approval/);
    expect(gate.verifyApproval({ ...review, reviewer: 'someone' }, context).join('\n')).toMatch(/not a trusted approver/);
    expect(gate.verifyApproval({ ...review, headSha: 'd'.repeat(40) }, context).join('\n')).toMatch(/changed candidate needs a new approval/);
    expect(gate.verifyApproval({ ...review, environment: 'other' }, context).join('\n')).toMatch(/not verified-promotion/);
    expect(gate.verifyApproval({ ...review, submittedAt: '2026-11-01T00:00:00Z' }, context).join('\n')).toMatch(/expired/);
    expect(gate.verifyApproval({ ...review, state: 'rejected' }, context).join('\n')).toMatch(/not approved/);
  });

  it('never accepts an exception for the unwaivable categories, and needs every field and a real approval', () => {
    // Prompt 2.4.1A3 (Checkpoint I) added the classified removal record fields; this fixture carries them, so the
    // complete record below still passes and the missing ones are tested in tests/behaviorGate241A3.test.ts.
    const removalRecord = {
      classification: 'removal', features: ['fixture.feature'], reason: 'r', modules: ['m'], consequences: 'c', alternatives: 'a', migration: 'm',
      compatibility: 'c', documentation: 'd', verification: 'v', authorization: 'FIXTURE-AUTH', implementedBy: ['planaday-ai-developer'],
    };
    const exception = { category: 'data-loss', requirements: ['A1-S5'], rationale: 'r', scope: 's', compensatingControls: 'c', expires: '2027-01-01T00:00:00Z', approval: review, ...removalRecord };
    expect(gate.verifyException(exception, context).join('\n')).toMatch(/data-loss can never be waived/);
    expect(gate.verifyException({ ...exception, category: 'capability', requirements: [], approval: { note: 'ok' } }, context).join('\n')).toMatch(/no requirement IDs[\s\S]*not a review recorded by GitHub/);
    expect(gate.verifyException({ ...exception, category: 'capability' }, context)).toEqual([]);
  });
});

describe('negative control: unauthorized policy change', () => {
  const policy = JSON.parse(read('release/policy/protected-paths.json').toString('utf8'));

  it('lists every change to workflows, release tools, policy, baselines, identity, data and tests', () => {
    const changes = gate.protectedChanges([
      '.github/workflows/promote-verified.yml', 'scripts/policy/capability-gate.mjs', 'release/baselines/index.json', 'release/policy/required-checks.json',
      'scripts/release/release.mjs', 'src/core/db.ts', 'tests/alarmPins241A1.test.tsx', 'package-lock.json', 'android-native/PlanadayAlarmLedger.java',
      'src/modules/plan/ChoresView.tsx', 'docs/development-program/INTERACTION_COVERAGE.md',
    ], policy).map((c: { file: string }) => c.file);
    expect(changes).toContain('.github/workflows/promote-verified.yml');
    expect(changes).toContain('scripts/policy/capability-gate.mjs');
    expect(changes).toContain('release/baselines/index.json');
    expect(changes).toContain('release/policy/required-checks.json');
    expect(changes).toContain('tests/alarmPins241A1.test.tsx');
    expect(changes).toContain('package-lock.json');
    expect(changes).not.toContain('src/modules/plan/ChoresView.tsx');
    expect(changes).not.toContain('docs/development-program/INTERACTION_COVERAGE.md');
  });

  it('blocks promotion while the developer credential is an administrator or the approval environment is missing or weak', () => {
    const options = { environment: 'verified-promotion', trustedApprovers: ['Iceessence'] };
    // The repository as inspected for 5.1.8: one administrator credential, no environments.
    const current = gate.verifyRepositoryProtection({ credentialIsAdmin: true, developerLogin: 'Iceessence', environment: { exists: false } }, options).join('\n');
    expect(current).toMatch(/administrator rights/);
    expect(current).toMatch(/environment does not exist/);
    expect(current).toMatch(/self-approvals/);
    const weak = gate.verifyRepositoryProtection({ credentialIsAdmin: false, developerLogin: 'planaday-ai', environment: { exists: true, reviewers: ['Iceessence'], preventSelfReview: false, canAdminsBypass: true } }, options).join('\n');
    expect(weak).toMatch(/does not prevent self-review/);
    expect(weak).toMatch(/Administrators can bypass/);
    expect(gate.verifyRepositoryProtection({ credentialIsAdmin: false, developerLogin: 'planaday-ai', environment: { exists: true, reviewers: ['Iceessence'], preventSelfReview: true, canAdminsBypass: false } }, options)).toEqual([]);
    expect(gate.verifyRepositoryProtection(null, options)).toEqual(['The repository settings could not be read']);
  });

  it('keeps the gate dependency-free so it can be loaded from the trusted revision', () => {
    const source = read('scripts/policy/capability-gate.mjs').toString('utf8');
    const imports = [...source.matchAll(/^import .* from '([^']+)';$/gm)].map(m => m[1]);
    expect(imports.every(name => name.startsWith('node:'))).toBe(true);
  });
});

describe('critical workflow inventory', () => {
  it('names existing tests for every protected critical workflow', () => {
    const inventory = JSON.parse(read('release/policy/critical-workflows.json').toString('utf8'));
    const ids = inventory.workflows.map((w: { id: string }) => w.id);
    for (const id of ['install-update', 'auth-storage-identity', 'offline-records-outbox', 'sync', 'deletion-revocation', 'native-alarms-timers', 'media-playback', 'integrations', 'permissions', 'backup-restore', 'custom-preferences']) {
      expect(ids).toContain(id);
    }
    for (const workflow of inventory.workflows) {
      expect(workflow.tests.length).toBeGreaterThan(0);
      for (const test of workflow.tests) expect(fs.existsSync(test), test).toBe(true);
    }
  });
});
