import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error The trusted policy gate is a standalone JavaScript module.
import { digest, POLICY, REQUIRED_CASES, RINGING_CONFIGURATIONS, SUITES, verifyRingingReports, verifyRuntimeReport, verifyRuntimeRevisions } from '../scripts/policy/runtime-gate.mjs';

const sha = '1'.repeat(40);
const budget = readFileSync(POLICY);
const testHashes = Object.fromEntries((SUITES as string[]).map(path => [path, digest(Buffer.from(path))]));
const context = { candidate: sha, runId: 12, runAttempt: 2, budget, testHashes };
const report = () => ({
  format: 1, candidate: sha, runId: 12, runAttempt: 2, budgetStamp: digest(budget),
  bundle: { javascriptBytes: 5_862_000, cssBytes: 150_000, eagerBytes: 4_000_000 },
  suites: Object.fromEntries((SUITES as string[]).map(path => {
    const { minimum, names } = REQUIRED_CASES[path] as { minimum: number; names: string[] };
    return [path, { sha256: testHashes[path], passed: [...names, ...Array.from({ length: minimum - names.length }, (_, index) => `Control ${index}`)] }];
  })),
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
    evidence.suites[SUITES[2]].passed.push(evidence.suites[SUITES[2]].passed[0]);
    expect(verifyRuntimeReport(evidence, context)).toHaveLength(3);
  });

  it('refuses missing or fabricated deliberate ringing results', () => {
    const configs = (RINGING_CONFIGURATIONS as string[]).map(label => ({ label, results: [{
      view: '@alarm-ring', findings: [], ring: { seen: { rang: true }, back: { stillRinging: true }, dismiss: { clicked: true, stillOpen: false },
        expiry: { open: false, elapsedMs: 60_000, retainedSeries: true, missed: [{ reason: 'duration_expired', atMs: 1797000000000 }] } },
    }] }));
    const exact = { candidate: sha, runId: 12, runAttempt: 2, totals: { findings: 0 } };
    const shards = [{ ...exact, configs: configs.slice(0, 2) }, { ...exact, configs: configs.slice(2, 4) }, { ...exact, configs: configs.slice(4) }];
    expect(verifyRingingReports(shards, context)).toEqual([]);
    expect(verifyRingingReports(shards.slice(0, 2), context)).toHaveLength(2);
    configs[0].results[0].ring.expiry.elapsedMs = 0;
    configs[0].results[0].ring.expiry.missed[0].reason = 'dismissed';
    expect(verifyRingingReports(shards, context)).toHaveLength(1);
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
