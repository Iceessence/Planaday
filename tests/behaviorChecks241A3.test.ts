// Prompt 2.4.1A3 (Checkpoints J and K): negative controls for the preservation checks themselves. Each fixture breaks
// one rule (a placeholder feature, a contract whose test cannot fail, a mocked implementation, a skipped test, a stale
// mutant) and the check must name it; the real registries must pass.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { adoptionPlan, contractProblems, integrityProblems, statementProblems } from '../scripts/features/behavior-tools';
import { scanTestSource } from '../scripts/policy/capability-manifest';
import { BEHAVIOR_CONTRACTS, type BehaviorContract } from '../src/core/registry/behaviorContracts';
import { FEATURE_REGISTRY, type FeatureDefinition } from '../src/core/registry/featureRegistry';

const ROOT = process.cwd();
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const feature = (id: string) => clone(FEATURE_REGISTRY.find(f => f.id === id)!) as FeatureDefinition;
const contract = (id: string) => clone(BEHAVIOR_CONTRACTS.find(c => c.id === id)!) as BehaviorContract;
const testFile = (file: string, text: string) => scanTestSource(file, text);

/** A test file in which every listed test of the contract carries its tag and asserts something real. */
const goodFile = (id: string, file = 'tests/fixture.test.ts', categories = 'persistence,presentation,sync') =>
  testFile(file, `describe('fixture [contract:${id}:${categories}]', () => { it('works', () => { expect(run()).toBe(2); }); });`);

describe('the test scanner (Checkpoint K)', () => {
  it('reads titles, inherited tags, statuses, assertions, literal-only assertions and mocks', () => {
    const scanned = testFile('tests/x.test.ts', `
      vi.mock('../src/core/recurrence');
      describe('suite [contract:a.b:sync]', () => {
        it('runs', () => { expect(f()).toBe(1); expect.soft(g()).toEqual([1]); });
        it.skip('skipped', () => { expect(f()).toBe(1); });
        it.only('focused', () => { expect(f()).toBe(1); });
        it.todo('later');
        it.skipIf(!jdk)('conditional', () => { assert.equal(f(), 1); });
        it.each([1, 2])('each %s', n => { expect(f(n)).toBe(n); });
        it('cannot fail', () => { expect(true).toBe(true); });
        it('asserts nothing', () => { f(); });
      });
      describe.skip('off', () => { it('inside', () => { expect(f()).toBe(1); }); });
    `);
    const by = (title: string) => scanned.tests.find(t => t.title.endsWith(title))!;
    expect(scanned.mocks).toEqual(['src/core/recurrence']);
    expect(by('runs')).toMatchObject({ status: 'run', assertions: 2, literalAssertions: 0, tags: [{ contract: 'a.b', categories: ['sync'] }] });
    expect(by('skipped').status).toBe('skip');
    expect(by('focused').status).toBe('only');
    expect(by('later').status).toBe('todo');
    expect(by('conditional')).toMatchObject({ status: 'conditional', assertions: 1 });
    expect(by('each %s').status).toBe('run');
    expect(by('cannot fail')).toMatchObject({ assertions: 1, literalAssertions: 1 });
    expect(by('asserts nothing').assertions).toBe(0);
    expect(by('inside').status).toBe('skip');
  });
});

describe('contract checks (Checkpoints J and K)', () => {
  const id = 'chores.snooze.dueDate';
  const features = [feature('chores.snooze')];
  const only = (c: BehaviorContract) => [c];
  const fixtureContract = () => { const c = contract(id); c.tests = ['tests/fixture.test.ts']; return c; };
  const problems = (c: BehaviorContract, files = [goodFile(id)], f = features) =>
    contractProblems({ root: ROOT, features: f, contracts: only(c), files }).filter(p => !/^chores\.snooze#/.test(p) || /unverified/.test(p)).join('\n');

  it('the real registries pass', () => {
    expect(contractProblems({ root: ROOT })).toEqual([]);
    expect(statementProblems(FEATURE_REGISTRY)).toEqual([]);
    expect(integrityProblems(FEATURE_REGISTRY, ROOT)).toEqual([]);
    expect(adoptionPlan(JSON.parse(fs.readFileSync('scripts/features/unregistered-baseline.json', 'utf8'))).problems).toEqual([]);
  });

  it('a well-formed fixture contract passes apart from its files not being in the feature', () => {
    expect(problems(fixtureContract())).toMatch(/tests\/fixture\.test\.ts does not exist/);
    expect(problems(fixtureContract())).not.toMatch(/asserts|does not run|mocks|no running test/);
  });

  it('a delivered feature without a contract, and a capability nothing verifies, fail (placeholder features)', () => {
    const all = contractProblems({ root: ROOT, features, contracts: [], files: [] }).join('\n');
    expect(all).toMatch(/chores\.snooze: a delivered feature has no behavioral contract/);
    expect(all).toMatch(/chores\.snooze#globalDefault: no contract verifies it/);
    const stale = feature('chores.snooze');
    stale.capabilities = stale.capabilities.map(s => (s.key === 'dueDateAnchor' ? { ...s, unverified: 'Fixture.' } : s));
    expect(contractProblems({ root: ROOT, features: [stale], contracts: [fixtureContract()], files: [goodFile(id)] }).join('\n')).toMatch(/dueDateAnchor: a contract verifies it, so it is no longer unverified/);
  });

  it('tagged tests that are skipped, focused, assert nothing or only literals fail', () => {
    const file = (body: string) => [testFile('tests/fixture.test.ts', `describe('f [contract:${id}:persistence,presentation,sync]', () => { ${body} });`)];
    expect(problems(fixtureContract(), file(`it.skip('a', () => { expect(run()).toBe(2); });`))).toMatch(/is tagged but does not run \(skip\)/);
    expect(problems(fixtureContract(), file(`it.only('a', () => { expect(run()).toBe(2); });`))).toMatch(/is focused \(\.only\)/);
    expect(problems(fixtureContract(), file(`it('a', () => { run(); });`))).toMatch(/asserts nothing/);
    expect(problems(fixtureContract(), file(`it('a', () => { expect(true).toBe(true); });`))).toMatch(/asserts only literals, so it can never fail/);
  });

  it('a test that mocks the implementation the contract verifies fails (mocks bypassing behavior)', () => {
    const mocked = [testFile('tests/fixture.test.ts', `vi.mock('../src/core/choreEngine'); describe('f [contract:${id}:persistence,presentation,sync]', () => { it('a', () => { expect(run()).toBe(2); }); });`)];
    expect(problems(fixtureContract(), mocked)).toMatch(/mocks src\/core\/choreEngine\.ts, the implementation the contract verifies/);
  });

  it('a declared category without a running test, an undeclared category and unknown tags fail', () => {
    expect(problems(fixtureContract(), [goodFile(id, 'tests/fixture.test.ts', 'persistence,sync')])).toMatch(/no running tagged test covers the presentation category/);
    expect(problems(fixtureContract(), [goodFile(id, 'tests/fixture.test.ts', 'persistence,presentation,sync,native')])).toMatch(/claims native, which the contract does not declare/);
    const unknown = [testFile('tests/fixture.test.ts', `it('x [contract:nothing.here] [contract:${id}:teleport]', () => { expect(run()).toBe(1); });`)];
    const all = contractProblems({ root: ROOT, features, contracts: [fixtureContract()], files: unknown }).join('\n');
    expect(all).toMatch(/\[contract:nothing\.here\] names no registered contract/);
    expect(all).toMatch(/unknown contract category teleport/);
  });

  it('a mutant whose source changed, a contract without mutants and an oracle that is the implementation fail', () => {
    const stale = fixtureContract();
    stale.mutants = [{ ...stale.mutants[0], edits: [{ find: 'this text is not in the source', replace: 'x' }] }];
    expect(problems(stale)).toMatch(/occurs 0 times .* \(must be exactly once; the source changed\)/);
    const none = fixtureContract();
    none.mutants = [];
    expect(problems(none)).toMatch(/has no controlled mutant/);
    const selfOracle = fixtureContract();
    selfOracle.oracle = 'Whatever src/core/choreEngine.ts returns.';
    expect(problems(selfOracle)).toMatch(/the oracle names a subject file/);
  });
});

describe('integrity checks (Checkpoint J)', () => {
  it('a delivered feature whose sources show placeholder text, or whose module Layout Explorer does not know, fails', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planaday-a3-'));
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src/Fixture.tsx'), 'export const View = () => <p>Coming soon</p>;\n');
    const placeholder = { ...feature('chores.snooze'), sources: ['src/Fixture.tsx'] };
    expect(integrityProblems([placeholder], dir).join('\n')).toMatch(/src\/Fixture\.tsx shows "Coming soon" to people/);
    const unknownModule = { ...feature('chores.snooze'), owner: 'teleporter' } as unknown as FeatureDefinition;
    expect(integrityProblems([unknownModule]).join('\n')).toMatch(/Layout Explorer has no facts for teleporter/);
    const noMigration = { ...feature('chores.snooze'), migration: [] };
    expect(integrityProblems([noMigration]).join('\n')).toMatch(/stores records but states no migration/);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('one ID names one thing across the registries', () => {
    const clash = { ...feature('chores.snooze'), id: 'music.playPause', actions: [] };
    expect(integrityProblems([...FEATURE_REGISTRY, clash]).join('\n')).toMatch(/music\.playPause is both a (feature and a action|action and a feature)/);
  });
});
