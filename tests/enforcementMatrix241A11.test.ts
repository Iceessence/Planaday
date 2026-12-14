// Prompt 2.4.1A11, Checkpoint AB: the protection system proves, with safe synthetic fixtures, that each of the 37
// required cases passes or fails as it should. Most cases were built in 2.4.1A1–2.4.1A10. ENFORCEMENT lists the test
// that demonstrates each one, and the first test checks that each named test is still declared (it or it.each), so the
// matrix cannot go stale. The cases that had no explicit demonstration are added below: a removed setting, a removed
// widget, and acceptance of a candidate whose CI failed. ENFORCEMENT_MATRIX.md mirrors this list.
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// The acceptance tool asks GitHub through the gh command line. The test answers for it, so nothing is fetched.
const execFileSync = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', () => ({ execFileSync, default: { execFileSync } }));

// @ts-expect-error plain ESM module without types
const gate = await import('../scripts/policy/capability-gate.mjs');

const ROOT = path.resolve(__dirname, '..');
const THIS = 'tests/enforcementMatrix241A11.test.ts';

/** Checkpoint AB: each required case and the test that demonstrates it (file and the start of the test's title). */
const ENFORCEMENT: ReadonlyArray<{ n: number; demonstrates: string; file: string; test: string }> = [
  { n: 1, demonstrates: 'A new feature with complete integration passes', file: 'tests/integrationReview241A5.test.ts', test: 'accepts a complete review' },
  { n: 2, demonstrates: 'A feature missing a required presentation fails', file: 'tests/featureArchitecture241A2.test.ts', test: 'rejects a feature without an integration plan for a presentation' },
  { n: 3, demonstrates: 'Removing a historical feature fails', file: 'tests/policyGate241A1.test.ts', test: 'compares features once a baseline has them' },
  { n: 4, demonstrates: 'Removing a required action fails', file: 'tests/policyGate241A1.test.ts', test: 'fails a candidate that removed a capability' },
  { n: 5, demonstrates: 'Keeping a feature ID while breaking its behavior fails', file: 'tests/behaviorGate241A3.test.ts', test: 'a feature that loses an individual preference' },
  { n: 6, demonstrates: 'Making a feature inaccessible fails reachability', file: 'tests/behaviorGate241A3.test.ts', test: 'a feature that becomes unreachable in a presentation' },
  { n: 7, demonstrates: 'Removing a setting fails', file: THIS, test: 'removing a setting or a widget fails' },
  { n: 8, demonstrates: 'Removing a widget fails', file: THIS, test: 'removing a setting or a widget fails' },
  { n: 9, demonstrates: 'Renaming with a valid migration passes', file: 'tests/layoutPreservation241A4.test.ts', test: 'a stored layout under a renamed ID reads under the new ID' },
  { n: 10, demonstrates: 'A behavior-preserving replacement passes', file: 'tests/behaviorGate241A3.test.ts', test: 'an authorized equivalent replacement passes' },
  { n: 11, demonstrates: 'Unauthorized removal fails', file: 'tests/policyGate241A1.test.ts', test: 'fails a candidate that removed a capability, and accepts one only with an authorized retirement' },
  { n: 12, demonstrates: 'An authorized synthetic retirement is handled correctly', file: 'tests/behaviorGate241A3.test.ts', test: 'an authorized feature retirement also retires its keyed statements' },
  { n: 13, demonstrates: 'Rewriting a historical baseline is detected', file: 'tests/policyGate241A1.test.ts', test: 'rejects a baseline manifest edited to drop a capability' },
  { n: 14, demonstrates: 'Removing required behavioral verification is detected', file: 'tests/behaviorGate241A3.test.ts', test: 'a removed tagged test fails' },
  { n: 15, demonstrates: 'Replacing tests with equivalent verification is supported', file: 'tests/behaviorGate241A3.test.ts', test: 'a removed tagged test fails, and passes only with a recorded replacement' },
  { n: 16, demonstrates: 'Skipping required verification fails', file: 'tests/behaviorGate241A3.test.ts', test: 'newly skipped, todo, conditional or focused tests' },
  { n: 17, demonstrates: 'A changed candidate cannot reuse invalid acceptance evidence', file: 'tests/policyGate241A1.test.ts', test: 'fails stale evidence: another commit' },
  { n: 18, demonstrates: 'Native verification cannot be silently omitted', file: 'tests/policyGate241A1.test.ts', test: 'fails when a required gate job is missing or did not succeed' },
  { n: 19, demonstrates: 'New features are discoverable by older custom layouts', file: 'tests/layoutReconciliation241A4.test.ts', test: 'new components follow the policy: discovery by default' },
  { n: 20, demonstrates: 'Existing layout positions stay unchanged', file: 'tests/layoutReconciliation241A4.test.ts', test: 'saving a customized screen writes every outcome' },
  { n: 21, demonstrates: 'Renamed component references migrate', file: 'tests/layoutReconciliation241A4.test.ts', test: 'renames keep the node and its place' },
  { n: 22, demonstrates: 'Removed components are handled safely', file: 'tests/layoutReconciliation241A4.test.ts', test: 'retired, unknown and unauthorized parts render a fallback' },
  { n: 23, demonstrates: 'Malformed layouts recover', file: 'tests/layoutPreservation241A4.test.ts', test: 'a malformed stored layout is quarantined at the first change' },
  { n: 24, demonstrates: 'Independent layouts stay independent', file: 'tests/layoutPreservation241A4.test.ts', test: '5.1.11: changing one override keeps unknown fields, unknown modules, unknown entries' },
  { n: 25, demonstrates: 'Future presentation references do not corrupt preferences', file: 'tests/layoutPreferences24.test.ts', test: 'skips a planned or unknown mode with a reason, and keeps it stored for later' },
  { n: 26, demonstrates: 'An undocumented new feature fails', file: 'tests/helpCoverage241A10.test.ts', test: 'links every delivered registered feature from an authored article' },
  { n: 27, demonstrates: 'Missing module documentation fails', file: 'tests/helpCoverage241A10.test.ts', test: 'gives every layout module its own substantial overview' },
  { n: 28, demonstrates: 'Broken documentation references fail', file: 'tests/helpCenter241A9.test.tsx', test: 'rejects malformed, stale, executable, unavailable and dangling references' },
  { n: 29, demonstrates: 'Incorrect presentation availability metadata fails', file: 'tests/featureArchitecture241A2.test.ts', test: 'requires a justification for unavailable' },
  { n: 30, demonstrates: 'Incomplete documentation placeholders fail', file: 'tests/featureArchitecture241A2.test.ts', test: 'a generated entry validates while planned and is refused' },
  { n: 31, demonstrates: 'Offline documentation search works', file: 'tests/helpCenter241A9.test.tsx', test: 'resolves all live registry identities and every release without a network' },
  { n: 32, demonstrates: 'Valid documentation links work', file: 'tests/helpDocumentation241A10.test.ts', test: 'uses live locations for every view and registered Settings category' },
  { n: 33, demonstrates: 'Current presentation instructions resolve', file: 'tests/helpCenter241A9.test.tsx', test: 'keeps a Simple module override reachable' },
  { n: 34, demonstrates: 'Unauthorized navigation stays blocked', file: 'tests/helpCenter241A9.test.tsx', test: 'cannot use a different module layout to bypass a hidden Simple shell route' },
  { n: 35, demonstrates: 'A mandatory failure prevents candidate acceptance', file: THIS, test: 'acceptance refuses a candidate whose CI failed or names another commit' },
  { n: 36, demonstrates: 'A mandatory failure prevents release preflight', file: 'tests/releaseEngineering110g.test.ts', test: 'a Linux job without the features check' },
  { n: 37, demonstrates: 'A mandatory failure prevents Verified promotion', file: 'tests/aiVerifiedGovernance.test.ts', test: 'fails a release whose CI failed, whose CI evidence is missing' },
];

/** Declared as a running test: it('…' or a row of it.each([['…'. A skipped, todo or focused form does not match. */
const declares = (source: string, test: string) => {
  const title = test.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/'/g, "(?:'|\\\\')");
  return new RegExp(`(?<![\\w.])it\\(\\s*['"\`]${title}|^\\s*\\[\\s*['"\`]${title}`, 'm').test(source);
};

describe('Checkpoint AB enforcement matrix', () => {
  it('recognizes a declared test and refuses skipped, todo and focused forms', () => {
    expect(declares("  it('keeps the value', () => {})", 'keeps the value')).toBe(true);
    expect(declares("  it.each([\n    ['keeps the value', 1],\n  ])", 'keeps the value')).toBe(true);
    for (const form of ["it.skip('keeps the value'", "it.todo('keeps the value'", "it.only('keeps the value'", "// keeps the value"])
      expect(declares(form, 'keeps the value'), form).toBe(false);
  });

  it('names a test that exists for each of the 37 cases, and the public record lists every case', () => {
    expect(ENFORCEMENT.map(e => e.n)).toEqual(Array.from({ length: 37 }, (_, i) => i + 1));
    for (const entry of ENFORCEMENT) {
      const source = fs.readFileSync(path.join(ROOT, entry.file), 'utf8');
      expect(declares(source, entry.test), `${entry.n}: ${entry.file} › ${entry.test}`).toBe(true);
    }
    const record = fs.readFileSync(path.join(ROOT, 'docs/development-program/ENFORCEMENT_MATRIX.md'), 'utf8');
    for (const entry of ENFORCEMENT) expect(record, `case ${entry.n}`).toMatch(new RegExp(`^\\| ${entry.n} \\| ${entry.demonstrates} \\|`, 'm'));
  });
});

describe('Checkpoint AB cases demonstrated here', () => {
  const baseline = JSON.parse(fs.readFileSync(path.join(ROOT, 'release/baselines/manifests/5.1.19.json'), 'utf8'));
  const candidateFrom = (edit: (m: typeof baseline) => void) => {
    const m = structuredClone(baseline);
    m.release = { ...m.release, version: '5.1.20' };
    edit(m);
    return m;
  };

  it('removing a setting or a widget fails, unless an authorized retirement names it', () => {
    const setting = baseline.settings[0].id;
    const widget = baseline.widgets[0].id;
    const withoutSetting = candidateFrom(m => { m.settings = m.settings.slice(1); });
    const withoutWidget = candidateFrom(m => { m.widgets = m.widgets.slice(1); });
    expect(gate.compareCapabilities(baseline, withoutSetting, { label: 'against 5.1.19' }).failures)
      .toContain(`against 5.1.19: settings ${setting} was removed without an authorized retirement`);
    expect(gate.compareCapabilities(baseline, withoutWidget, { label: 'against 5.1.19' }).failures)
      .toContain(`against 5.1.19: widgets ${widget} was removed without an authorized retirement`);
    expect(gate.compareCapabilities(baseline, withoutSetting, { retired: new Set([`settings:${setting}`]) }).failures).toEqual([]);
    // The unchanged candidate passes.
    expect(gate.compareCapabilities(baseline, candidateFrom(() => {}), { label: 'against 5.1.19' }).failures).toEqual([]);
  });

  describe('candidate acceptance', () => {
    const record = JSON.parse(fs.readFileSync(path.join(ROOT, 'release/acceptance/5.1.19.json'), 'utf8'));
    const identity = { version: record.version, source: record.sourceCommit, native: String(record.native.run), docker: String(record.docker.run) };
    const runAnswer = (overrides: Record<string, unknown>) => (_cmd: string, args: string[]) => {
      const endpoint = args[1];
      if (endpoint.endsWith('/artifacts?per_page=100')) return JSON.stringify({ artifacts: [] });
      return JSON.stringify({ path: '.github/workflows/build-apps.yml', head_branch: 'main', head_sha: record.sourceCommit, status: 'completed', conclusion: 'success', run_attempt: 1, ...overrides });
    };
    let acceptance: { verifyAcceptance: (r: unknown, i: unknown) => void; validateAcceptance: (r: unknown, i: unknown) => void };
    // Loaded inside the suite so that it receives the answering command line above.
    // @ts-expect-error plain ESM module without types
    beforeAll(async () => { acceptance = await import('../scripts/release/acceptance.mjs'); });
    beforeEach(() => { execFileSync.mockReset(); });

    it('acceptance refuses a candidate whose CI failed or names another commit', () => {
      execFileSync.mockImplementation(runAnswer({ conclusion: 'failure' }));
      expect(() => acceptance.verifyAcceptance(record, identity)).toThrow(/must be a successful/);
      execFileSync.mockImplementation(runAnswer({ head_sha: '0'.repeat(40) }));
      expect(() => acceptance.verifyAcceptance(record, identity)).toThrow(/must be a successful/);
      // A record that does not name the exact source is refused before anything is fetched.
      execFileSync.mockClear();
      expect(() => acceptance.verifyAcceptance({ ...record, sourceCommit: '1'.repeat(40) }, identity)).toThrow(/exact source/);
      expect(execFileSync).not.toHaveBeenCalled();
      // A failed platform check is refused too.
      expect(() => acceptance.validateAcceptance({ ...record, checks: { ...record.checks, android: { status: 'failed', evidence: 'x' } } }, identity))
        .toThrow(/android disposition/);
    });
  });
});
