import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error The trusted policy gate is a standalone JavaScript module.
import { digest, POLICY, SUITES, verifyRuntimeReport, verifyRuntimeRevisions } from '../scripts/policy/runtime-gate.mjs';

const sha = '1'.repeat(40);
const budget = readFileSync(POLICY);
const testHashes = Object.fromEntries((SUITES as string[]).map(path => [path, digest(Buffer.from(path))]));
const context = { candidate: sha, runId: 12, runAttempt: 2, budget, testHashes };
const report = () => ({
  format: 1, candidate: sha, runId: 12, runAttempt: 2, budgetStamp: digest(budget),
  bundle: { javascriptBytes: 5_862_000, cssBytes: 150_000, eagerBytes: 4_000_000 },
  suites: Object.fromEntries((SUITES as string[]).map(path => [path, { sha256: testHashes[path], passed: ['observed result'] }])),
});

describe('A8 runtime release protection', () => {
  it('refuses stale or missing evidence and failing resource budgets', () => {
    expect(verifyRuntimeReport(report(), context)).toEqual([]);
    expect(verifyRuntimeReport(null, context)).toHaveLength(1);
    expect(verifyRuntimeReport({ ...report(), runAttempt: 1 }, context)).toHaveLength(1);
    const oversized = report();
    oversized.bundle.javascriptBytes = 7_000_000;
    expect(verifyRuntimeReport(oversized, context)).toContain('Runtime bundle javascriptBytes exceeds its limit or is absent.');
  });

  it('refuses losing a required suite, rewriting its source stamp or counting repeated evidence', () => {
    const evidence = report();
    delete evidence.suites[SUITES[0]];
    evidence.suites[SUITES[1]].sha256 = sha;
    evidence.suites[SUITES[2]].passed.push('observed result');
    expect(verifyRuntimeReport(evidence, context)).toHaveLength(3);
  });

  it('preserves the trusted runtime job, tests and budgets in subsequent candidates', () => {
    const read = (ref: string, file: string) => {
      if (ref === 'next' && (file === POLICY || file === SUITES[0])) return Buffer.from('changed');
      if (ref === 'next' && file === '.github/workflows/build-apps.yml') return Buffer.from('');
      return readFileSync(file);
    };
    const problems = verifyRuntimeRevisions({ read, candidateRef: 'next', trustedRef: 'old' });
    expect(problems).toHaveLength(3);
  });
});
