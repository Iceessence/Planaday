// @vitest-environment node
// Prompt 1.10G: sharded Docker verification, the fail-closed aggregation gate, release preflight and APK policy.
// Every negative case here must refuse; none may pass with a weaker or partial result.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error untyped release script
import { aggregateResults, balance, baselineExpectation, planVerification, policyFor, validateManifest, inventoryFromResults } from '../scripts/ci/docker-verification.mjs';
// @ts-expect-error untyped release script
import { checkRepository, registryDigest } from '../scripts/release/preflight.mjs';
// @ts-expect-error untyped release script
import { apkPolicyProblems } from '../scripts/release/apk-policy.mjs';

const ROOT = path.resolve(__dirname, '..');
const read = (p: string) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));
const manifest = read('release/docker-baselines.json');
const [latestMajor, latestMinor, latestPatch] = (manifest.baselines.at(-1).version as string).split('.').map(Number);
const candidateVersion = `${latestMajor}.${latestMinor}.${latestPatch + 1}`;
const inventory = read('release/verification/docker-assertions.json');
const config = read('release/release-config.json');
const policy = policyFor(ROOT);
const IMAGE_ID = `sha256:${'a'.repeat(64)}`;
const SOURCE = 'b'.repeat(40);
const WORKFLOW = 'c'.repeat(40);
const RUN = '4242';
const expected = { imageId: IMAGE_ID, version: candidateVersion, sourceCommit: SOURCE, workflowCommit: WORKFLOW, runId: RUN };

type Check = { scenario: string; baseline: string | null; name: string; ok: boolean; detail: string; skipped?: boolean };
type Result = Record<string, any>;

const plan = (workers = 8, extra = {}) => planVerification({ manifest, inventory, candidateVersion, workers, policy, ...extra });

/** The results a correct verifier run would produce for a plan. */
function perfectResults(p: any): Result[] {
  const info = new Map(p.baselines.map((b: any) => [b.ref, b]));
  return p.shards.map((shard: any) => {
    const checks: Check[] = inventory.candidateChecks.map((name: string) => ({ scenario: 'candidate-identity', baseline: null, name, ok: true, detail: '' }));
    if (shard.runtime) {
      for (const name of inventory.runtime) checks.push({ scenario: name.startsWith('rotation') ? 'credential-rotation' : 'new-install', baseline: null, name, ok: true, detail: '' });
      for (const name of inventory.rotationRollback) checks.push({ scenario: 'rotation-rollback', baseline: p.rollbackBaseline, name, ok: true, detail: '' });
    }
    for (const ref of shard.baselines) {
      const b: any = info.get(ref);
      const names = baselineExpectation(inventory, b);
      const scenarios = ['upgrade', 'rollback', 're-upgrade', 'cold-restore', 'snapshot-restore'];
      names.forEach((name: string, i: number) => checks.push({ scenario: scenarios[Math.min(4, Math.floor((i * 5) / names.length))], baseline: ref, name, ok: true, detail: '' }));
    }
    return {
      schema: 1, shard: shard.id, runtime: shard.runtime, rollbackBaseline: shard.rollbackBaseline, expectedVersion: p.candidateVersion,
      verifierSha256: policy.verifierSha256,
      candidate: { ref: 'planaday-candidate:verify', imageId: IMAGE_ID, version: p.candidateVersion, revision: SOURCE, platform: 'linux/amd64' },
      run: { sourceCommit: SOURCE, workflowCommit: WORKFLOW, runId: RUN, runAttempt: '1' },
      baselines: shard.baselines.map((ref: string) => ({ ref, reportedVersion: (info.get(ref) as any).version, seconds: 12 })),
      checks, completed: true, error: null, seconds: 60,
    };
  });
}
const entries = (results: Result[]) => results.map((json, i) => ({ file: `r${i}.results.json`, json }));
const gate = (p: any, results: Result[], exp = expected) => aggregateResults({ plan: p, inventory, results: entries(results), expected: exp });

describe('Prompt 1.10G Docker verification plan', () => {
  it('keeps every baseline from the manifest, each exactly once, with the newest as the rollback baseline', () => {
    expect(validateManifest(manifest)).toEqual([]);
    for (const workers of [1, 4, 6, 8, 12, 32]) {
      const p = plan(workers);
      const assigned = p.shards.flatMap((s: any) => s.baselines);
      expect(assigned.sort()).toEqual(p.baselines.map((b: any) => b.ref).sort());
      expect(new Set(assigned).size).toBe(manifest.baselines.length);
      expect(p.shards.filter((s: any) => s.runtime)).toHaveLength(1);
      expect(p.rollbackBaseline).toBe(`${manifest.repository}@${manifest.baselines.at(-1).digest}`);
    }
  });

  it('runs everything in manifest order in one shard when workers=1 (the sequential route)', () => {
    const [only] = plan(1).shards;
    expect(only.runtime).toBe(true);
    expect(only.baselines).toEqual(manifest.baselines.map((b: any) => `${manifest.repository}@${b.digest}`));
  });

  it('excludes the candidate itself and keeps the old rollback baseline when re-verifying a published image', () => {
    const newest = manifest.baselines.at(-1);
    const p = planVerification({ manifest, inventory, candidateVersion: newest.version, candidateDigest: newest.digest, workers: 4, policy });
    expect(p.baselines).toHaveLength(manifest.baselines.length - 1);
    expect(p.rollbackBaseline).toBe(`${manifest.repository}@${manifest.baselines.at(-2).digest}`);
  });

  it('balances by measured duration deterministically', () => {
    const items = [{ runtime: true, seconds: 60, order: -1 }, ...Array.from({ length: 9 }, (_, i) => ({ ref: `r${i}`, seconds: i < 3 ? 35 : 15, order: i }))];
    const a = balance(items, 3);
    expect(a).toEqual(balance(items, 3));
    expect(Math.max(...a.map((s: any) => s.estimatedSeconds))).toBeLessThanOrEqual(90); // longest-first stays within 4/3 of the 85 s optimum
  });

  it.each([
    ['a tag instead of a digest', (m: any) => { m.baselines[0].digest = 'sha256:latest'; }, /immutable sha256 digest/],
    ['a duplicated digest', (m: any) => { m.baselines[1].digest = m.baselines[0].digest; }, /listed twice/],
    ['baselines out of version order', (m: any) => { [m.baselines[0], m.baselines[1]] = [m.baselines[1], m.baselines[0]]; }, /version order/],
    ['an unknown classification', (m: any) => { m.baselines[0].classification = 'maybe'; }, /classification/],
    ['a baseline missing a scenario', (m: any) => { m.baselines[0].scenarios = ['upgrade']; }, /scenarios must be/],
    ['an excluded image that is also required', (m: any) => { m.excluded[0].digest = m.baselines[0].digest; }, /also a required baseline/],
  ])('refuses a manifest with %s', (_what, mutate, message) => {
    const m = structuredClone(manifest);
    mutate(m);
    expect(validateManifest(m).join('\n')).toMatch(message);
    expect(() => planVerification({ manifest: m, inventory, candidateVersion, workers: 4, policy })).toThrow(message);
  });

  it('refuses a candidate older than a baseline and an invalid worker count', () => {
    expect(() => planVerification({ manifest, inventory, candidateVersion: '5.0.20', workers: 4, policy })).toThrow(/newer than the candidate/);
    expect(() => plan(0)).toThrow(/Workers/);
    expect(() => plan(65)).toThrow(/Workers/);
  });
});

describe('Prompt 1.10G fail-closed aggregation gate', () => {
  it('passes only a complete, matching result set and counts distinct assertions once', () => {
    const p = plan(8);
    const r = gate(p, perfectResults(p));
    expect(r.problems).toEqual([]);
    expect(r.ok).toBe(true);
    const setup = manifest.baselines.filter((b: any) => b.setupCodeRequired).length;
    const distinct = inventory.runtime.length + inventory.rotationRollback.length + manifest.baselines.length * inventory.baseline.length + setup;
    expect(r.summary.distinctAssertions).toBe(distinct);
    expect(r.summary.candidateIdentityChecks).toBe(3 * p.shards.length);
    expect(r.summary.executed).toBe(distinct + 3 * p.shards.length);
  });

  it('gives the same distinct assertions for one worker and for twelve', () => {
    const one = gate(plan(1), perfectResults(plan(1)));
    const twelve = gate(plan(12), perfectResults(plan(12)));
    expect(one.ok && twelve.ok).toBe(true);
    expect(twelve.summary.distinctAssertions).toBe(one.summary.distinctAssertions);
  });

  const p = plan(6);
  const mutate = (fn: (rs: Result[]) => Result[] | void) => { const rs = perfectResults(p); return fn(rs) ?? rs; };
  const shardWith = (rs: Result[], test: (r: Result) => boolean) => rs.find(test)!;
  it.each([
    ['a failed assertion', () => gate(p, mutate(rs => { rs[1].checks[10].ok = false; })), /FAILED/],
    ['a cancelled worker (no results)', () => gate(p, mutate(rs => rs.slice(1))), /produced no results/],
    ['a worker that never started', () => gate(p, mutate(rs => rs.filter(r => !r.runtime))), /produced no results|No shard runs/],
    ['an incomplete worker', () => gate(p, mutate(rs => { rs[2].completed = false; rs[2].error = 'container did not start'; })), /did not complete/],
    ['a missing historical baseline', () => gate(p, mutate(rs => { const r = shardWith(rs, x => x.baselines.length > 1); const gone = r.baselines.pop().ref; r.checks = r.checks.filter((c: Check) => c.baseline !== gone); })), /verified 0 times|missing/],
    ['an omitted scenario', () => gate(p, mutate(rs => { const r = shardWith(rs, x => x.baselines.length > 0); const ref = r.baselines[0].ref; r.checks = r.checks.filter((c: Check) => !(c.baseline === ref && c.scenario === 'snapshot-restore')); })), /snapshot-restore has no assertions|missing assertion/],
    ['a missing assertion', () => gate(p, mutate(rs => { const r = shardWith(rs, x => x.runtime); r.checks.splice(r.checks.findIndex((c: Check) => c.name === 'rotation: previous credential refused at once'), 1); })), /missing assertion "rotation: previous credential refused at once"/],
    ['an unexpected skip', () => gate(p, mutate(rs => { rs[0].checks[5].skipped = true; })), /unexpected skip/],
    ['a duplicated result file', () => gate(p, mutate(rs => [...rs, structuredClone(rs[0])])), /reported more than once/],
    ['a duplicated assertion', () => gate(p, mutate(rs => { rs[0].checks.push({ ...rs[0].checks[4] }); })), /duplicated assertion/],
    ['a baseline verified twice', () => gate(p, mutate(rs => { const [a, b] = rs.filter(x => x.baselines.length); const moved = structuredClone(a); b.baselines.push(...moved.baselines); b.checks.push(...moved.checks.filter((c: Check) => c.baseline)); })), /verified 2 times|unexpected|was not assigned/],
    ['a different candidate image', () => gate(p, mutate(rs => { rs[3].candidate.imageId = `sha256:${'d'.repeat(64)}`; })), /not the candidate/],
    ['a different source commit', () => gate(p, mutate(rs => { rs[0].run.sourceCommit = 'e'.repeat(40); })), /source commit/],
    ['a different workflow commit', () => gate(p, mutate(rs => { rs[0].run.workflowCommit = 'f'.repeat(40); })), /workflow commit/],
    ['results from another run', () => gate(p, mutate(rs => { rs[0].run.runId = '1'; })), /not this run/],
    ['a different verifier', () => gate(p, mutate(rs => { rs[1].verifierSha256 = '0'.repeat(64); })), /different verifier/],
    ['a changed rollback baseline', () => gate(p, mutate(rs => { const r = shardWith(rs, x => x.runtime); r.rollbackBaseline = p.baselines[0].ref; })), /newest required baseline/],
    ['a mislabeled baseline version', () => gate(p, mutate(rs => { const r = shardWith(rs, x => x.baselines.length > 0); r.baselines[0].reportedVersion = '9.9.9'; })), /manifest says/],
    ['runtime assertions in an upgrade-only shard', () => gate(p, mutate(rs => { const r = shardWith(rs, x => !x.runtime); r.checks.push({ scenario: 'new-install', baseline: null, name: 'new install: records kept', ok: true, detail: '' }); })), /upgrade-only shard/],
    ['corrupted evidence', () => aggregateResults({ plan: p, inventory, results: [{ file: 'x.results.json', error: 'unreadable (Unexpected token)' }, ...entries(perfectResults(p)).slice(1)], expected }), /unreadable/],
    ['a missing expected identity', () => gate(p, perfectResults(p), { ...expected, imageId: '' }), /Expected imageId/],
    ['an unplanned shard', () => gate(p, mutate(rs => { rs.push({ ...structuredClone(rs[0]), shard: 'w99' }); })), /was not planned/],
  ])('refuses %s', (_what, run, message) => {
    const r = run();
    expect(r.ok).toBe(false);
    expect(r.problems.join('\n')).toMatch(message);
  });

  it('rebuilds the inventory from complete results and refuses partial ones', () => {
    const p1 = plan(4);
    const rs = perfectResults(p1);
    const rebuilt = inventoryFromResults(rs);
    expect(rebuilt.baseline).toEqual(inventory.baseline);
    expect(rebuilt.rotationRollback).toEqual(inventory.rotationRollback);
    rs[0].completed = false;
    expect(() => inventoryFromResults(rs)).toThrow(/complete, passing/);
  });

  // Prompt 1.12: the disaster recovery scenario is required release evidence. Its assertions sit in the runtime
  // inventory next to every earlier one, and a run that stops part-way (as the first 1.12 run did) can never pass.
  it('requires the complete disaster recovery scenario and keeps every earlier runtime assertion', () => {
    for (const name of [
      'disaster recovery: combined backup created on the live server',
      'disaster recovery: restore as a user without access fails closed',
      'disaster recovery: refused restore wrote nothing',
      'disaster recovery: staged restore into new storage',
      'disaster recovery: restore refuses to overwrite an existing database',
      'disaster recovery: pending changes replay once',
      'disaster recovery: server refuses to start after an unfinished restore',
      'disaster recovery: rerunning the interrupted restore finishes it',
      'disaster recovery: test copy has its own server identity',
    ]) expect(inventory.runtime).toContain(name);
    expect(inventory.runtime.filter((n: string) => n.startsWith('disaster recovery: previous release') || n.startsWith('disaster recovery: upgraded again')).length).toBeGreaterThan(0);
    // The 73 runtime assertions from before Prompt 1.12, plus one more owner-setup-code check: the recovery scenario
    // seeds its own fresh server, which must require the setup code too.
    expect(inventory.runtime.filter((n: string) => !n.startsWith('disaster recovery')).length).toBe(74);
    expect(inventory.runtime.filter((n: string) => n === inventory.setupCodeCheck)).toHaveLength(2);
    expect(inventory.runtime.filter((n: string) => n.startsWith('disaster recovery'))).toHaveLength(53);
    expect(inventory.rotationRollback).toHaveLength(15);
    expect(inventory.baseline).toHaveLength(77);

    const p = plan(8);
    const runtimeShard = (rs: Result[]) => rs.find(r => r.runtime)!;
    const stopped = perfectResults(p);
    const shard = runtimeShard(stopped);
    const cut = shard.checks.findIndex((c: Check) => c.name === 'disaster recovery: staged restore into new storage');
    shard.checks = shard.checks.slice(0, cut);
    shard.completed = false;
    shard.error = 'Recovery tool restore exited 1';
    const r = gate(p, stopped);
    expect(r.ok).toBe(false);
    expect(r.problems.join(' | ')).toMatch(/did not complete/);
    expect(r.problems.join(' | ')).toMatch(/missing assertion "disaster recovery: rerunning the interrupted restore finishes it"/);
  });
});

describe('Prompt 1.10G release preflight', () => {
  it('passes on the repository as committed', () => {
    expect(checkRepository(ROOT).problems).toEqual([]);
  });

  const copy = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planaday-preflight-'));
    for (const p of ['release', '.github/workflows', 'package.json', 'package-lock.json', 'desktop/package.json', 'desktop/package-lock.json',
      'src/core/releaseInfo.ts', 'src/data/changelog.ts', 'CHANGELOG.md', 'scripts/configure-android.mjs', 'scripts/verify-server-image.mjs',
      'docs/deployment/dockge.compose.yml', 'Dockerfile']) {
      fs.cpSync(path.join(ROOT, p), path.join(dir, p), { recursive: true });
    }
    return dir;
  };
  const edit = (dir: string, p: string, fn: (s: string) => string) => fs.writeFileSync(path.join(dir, p), fn(fs.readFileSync(path.join(dir, p), 'utf8')));

  it.each([
    ['a workflow that hard-codes an old target SDK (the 5.0.28 failure)', (d: string) => edit(d, '.github/workflows/build-apps.yml', s => s.replace('grep -Fx "targetSdkVersion:\'$TARGET_SDK\'"', 'grep -Fx "targetSdkVersion:\'36\'"')), /hard-codes targetSdkVersion:'36'/],
    ['a desktop version that differs', (d: string) => edit(d, 'desktop/package.json', s => s.replace(/"version": "[^"]+"/, '"version": "0.0.1"')), /desktop\/package.json has version 0\.0\.1/],
    ['an unpinned action', (d: string) => edit(d, '.github/workflows/verify-dockge-update.yml', s => s.replace(/actions\/checkout@[0-9a-f]{40}/, 'actions/checkout@v4')), /pin actions/],
    ['an unpinned base image', (d: string) => edit(d, 'Dockerfile', s => s.replace(/@sha256:[0-9a-f]{64} AS builder/, ' AS builder')), /not pinned by digest/],
    ['a target SDK above the compile SDK', (d: string) => edit(d, 'release/release-config.json', s => s.replace('"targetSdk": 37', '"targetSdk": 38')), /cannot exceed compileSdk/],
    ['a missing Local Network permission for target SDK 37', (d: string) => edit(d, 'release/release-config.json', s => s.replace('"android.permission.ACCESS_LOCAL_NETWORK",', '')), /ACCESS_LOCAL_NETWORK/],
    ['an invalid channel input', (d: string) => edit(d, 'release/channel/inputs/5.0.29.json', s => s.replace('"version": "5.0.29"', '"version": "5.0.28"')), /inputs\/5\.0\.29\.json/],
    ['a baseline manifest with a mutable reference', (d: string) => edit(d, 'release/docker-baselines.json', s => s.replace(/"digest": "sha256:[0-9a-f]{64}"/, '"digest": "5.0.2"')), /immutable sha256 digest/],
    ['an Android script with its own SDK constant', (d: string) => edit(d, 'scripts/configure-android.mjs', s => `${s}\nconst targetSdk = 36;\n`), /configure-android\.mjs must take its SDK levels/],
    // Prompt 2.4.1A3: the required Linux job must keep the features check and the controlled mutations.
    ['a Linux job without the features check (Prompt 2.4.1A3)', (d: string) => edit(d, '.github/workflows/build-apps.yml', s => s.replace('run: npm run features -- check', 'run: echo skipped')), /must run npm run features -- check/],
    ['a Linux job without the controlled mutations (Prompt 2.4.1A3)', (d: string) => edit(d, '.github/workflows/build-apps.yml', s => s.replace('run: npm run features -- mutate --jobs 4', '# run: npm run features -- mutate --jobs 4')), /must run npm run features -- mutate/],
    ['the mutations moved out of the Linux job (Prompt 2.4.1A3)', (d: string) => edit(d, '.github/workflows/build-apps.yml', s => s.replace(/\n {6}- name: Kill every controlled mutant[^\n]*\n {8}run: npm run features -- mutate --jobs 4\r?\n/, '\n').replace(/\n {2}capability-gate:\r?\n/, '\n  extra-mutations:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm run features -- mutate --jobs 4\n  capability-gate:\n')), /must run npm run features -- mutate/],
    ['a Windows job that no longer runs the complete suite (Prompt 2.4.1A3)', (d: string) => edit(d, '.github/workflows/build-apps.yml', s => s.replace(/\n {10}node scripts\/ci\/run-test-suite\.mjs\r?\n {10}if \(\$LASTEXITCODE/, '\n          npx vitest run tests/choreEngine.test.ts\n          if ($LASTEXITCODE')), /windows-tests job of build-apps\.yml must run the complete suite/],
  ])('refuses %s', (_what, mutate, message) => {
    const dir = copy();
    try {
      mutate(dir);
      expect(checkRepository(dir).problems.join('\n')).toMatch(message);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('treats an existing image tag as published and an unreadable registry as a failure', async () => {
    const fake = (status: number, digest: string | null) => async (url: string) =>
      url.includes('/token') ? new Response(JSON.stringify({ token: 't' })) : new Response(null, { status, headers: digest ? { 'docker-content-digest': digest } : {} });
    expect(await registryDigest('ghcr.io/iceessence/planaday', '5.0.29', fake(200, 'sha256:abc'))).toBe('sha256:abc');
    expect(await registryDigest('ghcr.io/iceessence/planaday', '5.0.99', fake(404, null))).toBeNull();
    await expect(registryDigest('ghcr.io/iceessence/planaday', '5.0.99', fake(500, null))).rejects.toThrow(/HTTP 500/);
  });
});

describe('Prompt 1.10G APK policy and owner boundaries', () => {
  const badging = [
    "package: name='com.dayplana.planner' versionCode='5141' versionName='5.0.29' platformBuildVersionName='17' platformBuildVersionCode='37' compileSdkVersion='37' compileSdkVersionCodename='17'",
    "sdkVersion:'23'", "targetSdkVersion:'37'",
    "uses-permission: name='android.permission.INTERNET'",
    "uses-permission: name='android.permission.ACCESS_LOCAL_NETWORK'",
    "uses-permission: name='android.permission.REQUEST_INSTALL_PACKAGES'", '',
  ].join('\n');
  it('accepts an APK that matches the configuration', () => {
    expect(apkPolicyProblems(badging, config.android)).toEqual([]);
  });
  it.each([
    ['another target SDK', badging.replace("targetSdkVersion:'37'", "targetSdkVersion:'36'"), /target SDK is 36/],
    ['another compile SDK', badging.replace("compileSdkVersion='37'", "compileSdkVersion='36'"), /compile SDK is 36/],
    ['another minimum SDK', badging.replace("sdkVersion:'23'", "sdkVersion:'26'"), /minimum SDK is 26/],
    ['a missing required permission', badging.replace("uses-permission: name='android.permission.ACCESS_LOCAL_NETWORK'\n", ''), /does not declare android\.permission\.ACCESS_LOCAL_NETWORK/],
    ['a forbidden permission', `${badging}uses-permission: name='android.permission.INSTALL_PACKAGES'\n`, /requests android\.permission\.INSTALL_PACKAGES/],
    ['another package', badging.replace('com.dayplana.planner', 'com.example.other'), /package is com\.example\.other/],
  ])('refuses an APK with %s', (_what, text, message) => {
    expect(apkPolicyProblems(text, config.android).join('\n')).toMatch(message);
  });
  it('accepts the minimum SDK in both aapt2 forms, in the policy and in the native workflow check', () => {
    // aapt2 from Build Tools 37 prints minSdkVersion:'23'; older tools print sdkVersion:'23'. The first native run of
    // 1.10G failed because the workflow pattern only matched a lowercase "minsdkVersion".
    const modern = badging.replace("sdkVersion:'23'", "minSdkVersion:'23'");
    expect(apkPolicyProblems(modern, config.android)).toEqual([]);
    const workflow = fs.readFileSync(path.join(ROOT, '.github/workflows/build-apps.yml'), 'utf8');
    const ere = /grep -Ex "([^"]*\$MIN_SDK[^"]*)"/.exec(workflow)?.[1];
    expect(ere).toBeDefined();
    const line = new RegExp(`^${ere!.replace('$MIN_SDK', String(config.android.minSdk))}$`);
    expect(line.test(`minSdkVersion:'${config.android.minSdk}'`)).toBe(true);
    expect(line.test(`sdkVersion:'${config.android.minSdk}'`)).toBe(true);
    expect(line.test(`minSdkVersion:'${config.android.minSdk + 1}'`)).toBe(false);
  });

  // Owner policy of Prompt 1.12: the controller promotes every fully verified release to the verified channel, always
  // through the workflow, always as a dry run first; the workflow still defaults to a dry run when started by hand.
  it('promotes through the workflow with a dry run first and checks the release before anything is dispatched', () => {
    const promote = fs.readFileSync(path.join(ROOT, '.github/workflows/promote-verified.yml'), 'utf8');
    expect(promote).toMatch(/dry_run:\r?\n\s+description: [^\r\n]+\r?\n\s+required: false\r?\n\s+default: true/);
    const controller = fs.readFileSync(path.join(ROOT, 'scripts/release/release.mjs'), 'utf8');
    expect(controller).toMatch(/const PROMOTE_WORKFLOW = 'promote-verified\.yml'/);
    expect(controller).toMatch(/for \(const dry of dryRunOnly \? \[true\] : \[true, false\]\)/);
    const body = controller.slice(controller.indexOf('export async function promote('), controller.indexOf('async function main()'));
    expect(body.indexOf('verifyPublication({ tag })')).toBeGreaterThan(0);
    expect(body.indexOf('verifyPublication({ tag })')).toBeLessThan(body.indexOf("'workflow', 'run'"));
    expect(body).toMatch(/physicalDeviceTesting/);
    expect(body).not.toMatch(/docker|:latest/i);
    const docker = fs.readFileSync(path.join(ROOT, '.github/workflows/docker-publish.yml'), 'utf8');
    expect(docker).not.toMatch(/:latest|:verified/);
    expect(docker).toMatch(/Publishing needs native_run/);
  });

  it('accepts hyphenated supplement prompt IDs such as 2.4-F1 in acceptance records', async () => {
    // @ts-expect-error untyped release script
    const { validateAcceptance } = await import('../scripts/release/acceptance.mjs');
    const source = 'a'.repeat(40);
    const valid = {
      schema: 1,
      version: '5.1.6',
      sourceCommit: source,
      prompt: '2.4-F1',
      native: { run: 12345 },
      docker: { run: 67890 },
      checks: {
        android: { status: 'passed', evidence: 'ok' },
        windows: { status: 'passed', evidence: 'ok' },
        integrations: { status: 'not-applicable', evidence: 'none' },
      },
    };
    expect(() => validateAcceptance(valid, { version: '5.1.6', source, native: '12345', docker: '67890' })).not.toThrow();
    expect(() => validateAcceptance({ ...valid, prompt: '2.4-' }, { version: '5.1.6', source, native: '12345', docker: '67890' })).toThrow(/authorized prompt/);
  });

  it('accepts the protection assignment IDs 2.4.1A1 to 2.4.1A11 and still rejects malformed ones (Prompt 2.4.1A1)', async () => {
    // @ts-expect-error untyped release script
    const { validateAcceptance } = await import('../scripts/release/acceptance.mjs');
    const source = 'b'.repeat(40);
    const identity = { version: '5.1.8', source, native: '12345', docker: '67890' };
    const record = (prompt: string) => ({
      schema: 1, version: '5.1.8', sourceCommit: source, prompt, native: { run: 12345 }, docker: { run: 67890 },
      checks: {
        android: { status: 'passed', evidence: 'ok' },
        windows: { status: 'passed', evidence: 'ok' },
        integrations: { status: 'not-applicable', evidence: 'none' },
      },
    });
    // GOV-2026-12-07: a maintenance assignment of a protection assignment, such as 2.4.1A1-M1, is a valid ID too.
    for (const prompt of ['2.4.1A1', '2.4.1A11', '1.10G', '2.4-F1', '2.4.1A1-M1']) expect(() => validateAcceptance(record(prompt), identity)).not.toThrow();
    for (const prompt of ['2.4.1A111', '2.4.1a1', '2.4.1A1 ', 'A1', '2.4.1-A', '2.4.1A1-M', '2.4.1A1-m1', '2.4.1A1-M123', '2.4.1A1-M1-M1']) {
      expect(() => validateAcceptance(record(prompt), identity)).toThrow(/authorized prompt/);
    }
  });
});
