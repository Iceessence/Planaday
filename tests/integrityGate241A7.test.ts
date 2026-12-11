import { describe, expect, it } from 'vitest';
// @ts-expect-error Node ESM policy module
import { digest, LOCKS, SUITES, verifyDependencyInventory, verifyIntegrityReport, verifyIntegrityRevisions } from '../scripts/policy/integrity-gate.mjs';

const cleanAudit = { info: 0, low: 0, moderate: 0, high: 0, critical: 0, total: 0 };
const lock = {
  packages: {
    '': { name: 'fixture-app', version: '1.0.0' },
    'node_modules/example': {
      version: '1.2.3', resolved: 'https://registry.npmjs.org/example/-/example-1.2.3.tgz',
      integrity: `sha512-${'A'.repeat(86)}==`,
    },
  },
};
const sbom = {
  bomFormat: 'CycloneDX', metadata: { component: { ...lock.packages[''], purl: 'pkg:npm/fixture-app@1.0.0' } },
  components: [{ name: 'example', version: '1.2.3' }],
};

describe('A7 trusted integrity evidence', () => {
  it('rejects missing package integrity, a mismatched inventory and a high advisory', () => {
    expect(verifyDependencyInventory(lock, sbom, cleanAudit)).toEqual([]);
    expect(verifyDependencyInventory(lock, { ...sbom, components: [] }, cleanAudit)).toEqual(['The SBOM component identities differ from the locked dependency tree.']);
    const broken = structuredClone(lock);
    broken.packages['node_modules/example'].integrity = '';
    expect(verifyDependencyInventory(broken, sbom, cleanAudit)).toEqual(['example@1.2.3 lacks a pinned registry reference and SHA-512 integrity.']);
    expect(verifyDependencyInventory(lock, sbom, { ...cleanAudit, high: 1, total: 1 })).toEqual(['Dependency audit is missing, inconsistent or reports a high or critical advisory.']);
  });

  it('requires exact source, run attempt, lockfiles and executed evidence from each protected suite', () => {
    const candidate = 'a'.repeat(40);
    const run = { candidate, runId: 20, runAttempt: 1 };
    const files = Object.keys(SUITES);
    const bytes = Buffer.from(JSON.stringify(lock));
    const context = {
      ...run,
      locks: Object.fromEntries(LOCKS.map((file: string) => [file, bytes])),
      sboms: Object.fromEntries(LOCKS.map((file: string) => [file, sbom])),
      testHashes: Object.fromEntries(files.map(file => [file, digest(file)])),
    };
    const report = {
      format: 1, ...run,
      dependencies: Object.fromEntries(LOCKS.map((file: string) => [file, { sha256: digest(bytes), audit: cleanAudit }])),
      suites: Object.fromEntries(files.map(file => [file, {
        sha256: digest(file), passed: Array.from({ length: SUITES[file] }, (_, count) => `fixture assertion ${count}`),
      }])),
    };
    expect(verifyIntegrityReport(report, context)).toEqual([]);
    expect(verifyIntegrityReport({ ...report, runAttempt: 2 }, context)).toEqual(['Missing, stale or mismatched integrity evidence.']);
    expect(verifyIntegrityReport({ ...report, candidate: 'b'.repeat(40) }, context)).toEqual(['Missing, stale or mismatched integrity evidence.']);
    for (const file of files) {
      const missing = { ...report, suites: { ...report.suites } };
      delete missing.suites[file];
      expect(verifyIntegrityReport(missing, context)).toEqual([`${file} lacks the required executed assertions for this source.`]);
      expect(verifyIntegrityReport({ ...report, suites: { ...report.suites, [file]: { ...report.suites[file], sha256: 'other' } } }, context)).toHaveLength(1);
    }
    const otherLock = { ...context, locks: { ...context.locks, 'package-lock.json': Buffer.from('{}') } };
    expect(verifyIntegrityReport(report, otherLock)).toEqual(['package-lock.json does not match the accepted source.']);
  });

  it('rejects changes to a trusted suite and removal of a required workflow', () => {
    const workflow = '.github/workflows/build-apps.yml';
    const checks = 'release/policy/required-checks.json';
    const suite = 'tests/syncBatchIsolation20.test.ts';
    const content = (file: string) => Buffer.from(file === workflow
      ? '\n  integrity:\n    node scripts/ci/integrity-evidence.mjs\n    name: Planaday-Integrity\n'
      : file === checks ? JSON.stringify({ workflows: [{ path: workflow, jobs: ['integrity'] }] }) : file);
    const check = (change: (file: string) => Buffer | null) => verifyIntegrityRevisions({
      trustedRef: 'trusted', candidateRef: 'candidate', read: (ref: string, file: string) => ref === 'trusted' ? content(file) : change(file),
    });
    expect(check(content)).toEqual([]);
    expect(check(file => file === suite ? Buffer.from('weaker assertions') : content(file))).toEqual([`Protected integrity evidence changed or is absent: ${suite}`]);
    expect(check(file => file === workflow ? null : content(file))).toEqual(['The required integrity job was removed or changed.']);
    expect(check(file => file === checks ? Buffer.from('{}') : content(file))).toEqual(['Integrity is missing from the required native jobs.']);
  });
});
