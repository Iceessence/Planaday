// Prompt 1.10G. Plans and checks the sharded Docker server verification.
//
//   plan       Read release/docker-baselines.json, pick the baselines for a candidate, balance them over N workers by
//              measured duration and write the plan (the workflow matrix). The newest required baseline is fixed as
//              the rotation-rollback image for whichever shard runs the runtime scenario.
//   aggregate  Fail closed unless every planned shard reported, on the expected candidate, commit, run and verifier,
//              with exactly the expected assertions (release/verification/docker-assertions.json) and no failure.
//   inventory  Rebuild the assertion inventory from a complete set of results (after a deliberate verifier change).
//
// Pure functions are exported for the release-gate tests (tests/releaseEngineering110g.test.ts).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const ROOT = path.resolve(import.meta.dirname, '../..');
export const MANIFEST_PATH = 'release/docker-baselines.json';
export const INVENTORY_PATH = 'release/verification/docker-assertions.json';
export const VERIFIER_PATH = 'scripts/verify-server-image.mjs';
export const COMPOSE_PATH = 'docs/deployment/dockge.compose.yml';
const DIGEST = /^sha256:[0-9a-f]{64}$/;
const VERSION = /^\d+\.\d+\.\d+$/;
const SCENARIOS = ['upgrade', 'rollback', 're-upgrade', 'cold-restore', 'snapshot-restore'];
const RUNTIME_SCENARIOS = new Set(['new-install', 'isolation', 'lifecycle', 'credential-rotation', 'rotation-rollback', 'disaster-recovery', 'disaster-recovery-rollback']);
const UPGRADE_SCENARIOS = new Set(SCENARIOS);

export const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
export const compareVersions = (a, b) => {
  const [x, y] = [a, b].map(v => v.split('.').map(Number));
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
};

/** Problems with the baseline manifest; empty when valid. */
export function validateManifest(doc) {
  const problems = [];
  if (doc?.schema !== 1) problems.push('Manifest schema must be 1.');
  if (typeof doc?.repository !== 'string' || !/^ghcr\.io\/[a-z0-9._/-]+$/.test(doc.repository)) problems.push('Manifest repository is invalid.');
  if (!Array.isArray(doc?.baselines) || doc.baselines.length === 0) return [...problems, 'Manifest lists no baselines.'];
  const seen = new Set();
  let previous = null;
  for (const [i, b] of doc.baselines.entries()) {
    const where = `baselines[${i}] (${b?.version ?? '?'})`;
    if (!VERSION.test(b?.version ?? '')) problems.push(`${where}: version must be X.Y.Z.`);
    if (!DIGEST.test(b?.digest ?? '')) problems.push(`${where}: digest must be an immutable sha256 digest, never a tag.`);
    if (seen.has(b?.digest)) problems.push(`${where}: digest listed twice.`);
    seen.add(b?.digest);
    if (!['release', 'superseded-candidate'].includes(b?.classification)) problems.push(`${where}: classification must be release or superseded-candidate.`);
    if (typeof b?.setupCodeRequired !== 'boolean') problems.push(`${where}: setupCodeRequired must be true or false.`);
    if (JSON.stringify(b?.scenarios) !== JSON.stringify(SCENARIOS)) problems.push(`${where}: scenarios must be ${SCENARIOS.join(', ')}.`);
    if (!(b?.measuredSeconds > 0)) problems.push(`${where}: measuredSeconds must be positive.`);
    if (previous && VERSION.test(b?.version ?? '') && compareVersions(b.version, previous) < 0) problems.push(`${where}: baselines must stay in version order (append new releases).`);
    if (VERSION.test(b?.version ?? '')) previous = b.version;
  }
  for (const [i, e] of (doc.excluded ?? []).entries()) {
    if (!DIGEST.test(e?.digest ?? '') || !e?.reason) problems.push(`excluded[${i}] needs a digest and a reason.`);
    if (seen.has(e?.digest)) problems.push(`excluded[${i}] is also a required baseline.`);
  }
  if (!(doc.runtimeScenarioSeconds > 0)) problems.push('runtimeScenarioSeconds must be positive.');
  return problems;
}

/** Problems with the assertion inventory; empty when valid. */
export function validateInventory(inv) {
  const problems = [];
  if (inv?.schema !== 1) problems.push('Inventory schema must be 1.');
  for (const key of ['candidateChecks', 'runtime', 'rotationRollback', 'baseline']) {
    if (!Array.isArray(inv?.[key]) || inv[key].length === 0 || inv[key].some(n => typeof n !== 'string' || !n)) problems.push(`Inventory ${key} must be a list of names.`);
  }
  if (typeof inv?.setupCodeCheck !== 'string') problems.push('Inventory setupCodeCheck is missing.');
  if (Array.isArray(inv?.baseline) && !inv.baseline.every(n => n.includes('{from}') || !/\d+\.\d+\.\d+/.test(n))) problems.push('Inventory baseline names must use {from} for the version.');
  return problems;
}

/** Longest-processing-time balancing: each item goes to the currently lightest shard. Deterministic. */
export function balance(items, workers) {
  const count = Math.max(1, Math.min(workers, items.length));
  const shards = Array.from({ length: count }, (_, i) => ({ id: `w${String(i + 1).padStart(2, '0')}`, runtime: false, baselines: [], estimatedSeconds: 0 }));
  const sorted = [...items].sort((a, b) => b.seconds - a.seconds || a.order - b.order);
  for (const item of sorted) {
    const target = shards.reduce((best, s) => (s.estimatedSeconds < best.estimatedSeconds ? s : best), shards[0]);
    if (item.runtime) target.runtime = true;
    else target.baselines.push(item);
    target.estimatedSeconds += item.seconds;
  }
  for (const s of shards) s.baselines.sort((a, b) => a.order - b.order);
  return shards;
}

/** Build the verification plan for one candidate. */
export function planVerification({ manifest, inventory, candidateVersion, candidateDigest = null, workers, policy }) {
  const problems = [...validateManifest(manifest), ...validateInventory(inventory)];
  if (!VERSION.test(candidateVersion ?? '')) problems.push('Candidate version must be X.Y.Z.');
  if (!(Number.isInteger(workers) && workers >= 1 && workers <= 64)) problems.push('Workers must be a whole number from 1 to 64.');
  if (problems.length) throw new Error(problems.join('\n'));
  const selected = manifest.baselines
    .map((b, order) => ({ ...b, order, ref: `${manifest.repository}@${b.digest}` }))
    .filter(b => b.digest !== candidateDigest);
  const newer = selected.filter(b => compareVersions(b.version, candidateVersion) > 0);
  if (newer.length) throw new Error(`Baselines newer than the candidate ${candidateVersion}: ${newer.map(b => b.version).join(', ')}. A candidate must be at least as new as every baseline.`);
  if (!selected.length) throw new Error('No baselines remain for this candidate.');
  // Newest required baseline: highest version, the later entry on a tie. Fixed here so sharding cannot change it.
  const rollback = selected.reduce((best, b) => (compareVersions(b.version, best.version) >= 0 ? b : best), selected[0]);
  const items = [{ runtime: true, seconds: manifest.runtimeScenarioSeconds, order: -1 },
    ...selected.map(b => ({ ref: b.ref, digest: b.digest, version: b.version, setupCodeRequired: b.setupCodeRequired, seconds: b.measuredSeconds, order: b.order }))];
  const shards = balance(items, workers).map(s => ({
    id: s.id, runtime: s.runtime, rollbackBaseline: s.runtime ? rollback.ref : null,
    baselines: s.baselines.map(b => b.ref), estimatedSeconds: Math.round(s.estimatedSeconds),
  }));
  return {
    schema: 1, candidateVersion, candidateDigest, workers, policy,
    rollbackBaseline: rollback.ref,
    baselines: selected.map(b => ({ ref: b.ref, digest: b.digest, version: b.version, classification: b.classification, setupCodeRequired: b.setupCodeRequired })),
    shards,
  };
}

const counts = names => names.reduce((m, n) => m.set(n, (m.get(n) ?? 0) + 1), new Map());
function compareMultiset(label, actualNames, expectedNames, problems) {
  const a = counts(actualNames), e = counts(expectedNames);
  for (const [name, n] of e) {
    const got = a.get(name) ?? 0;
    if (got < n) problems.push(`${label}: missing assertion "${name}"${n > 1 ? ` (${got} of ${n})` : ''}.`);
  }
  for (const [name, n] of a) {
    const want = e.get(name) ?? 0;
    if (n > want) problems.push(`${label}: ${want ? 'duplicated' : 'unexpected'} assertion "${name}" (${n}${want ? ` of ${want}` : ''}).`);
  }
}

export const baselineExpectation = (inventory, baseline) => [
  ...(baseline.setupCodeRequired ? [inventory.setupCodeCheck] : []),
  ...inventory.baseline.map(n => n.replaceAll('{from}', baseline.version)),
];

/**
 * Check every shard's results against the plan. `expected` holds the identities this run must show:
 * { imageId, version, sourceCommit, workflowCommit, runId }. Returns { ok, problems, summary }.
 */
export function aggregateResults({ plan, inventory, results, expected }) {
  const problems = [];
  const bad = msg => problems.push(msg);
  if (plan?.schema !== 1 || !Array.isArray(plan?.shards) || !plan.shards.length) return { ok: false, problems: ['The plan is missing or invalid.'], summary: null };
  for (const p of validateInventory(inventory)) bad(p);
  for (const key of ['imageId', 'version', 'sourceCommit', 'workflowCommit', 'runId']) if (!expected?.[key]) bad(`Expected ${key} is not set; refusing to aggregate without it.`);
  const byShard = new Map();
  for (const entry of results) {
    if (entry.error) { bad(`${entry.file}: ${entry.error}`); continue; }
    const r = entry.json;
    if (r?.schema !== 1 || typeof r?.shard !== 'string') { bad(`${entry.file}: not a verifier result.`); continue; }
    if (byShard.has(r.shard)) { bad(`Shard ${r.shard} reported more than once.`); continue; }
    byShard.set(r.shard, r);
  }
  const planned = new Map(plan.shards.map(s => [s.id, s]));
  for (const id of byShard.keys()) if (!planned.has(id)) bad(`Shard ${id} was not planned.`);
  const baselineInfo = new Map(plan.baselines.map(b => [b.ref, b]));
  const covered = new Map();
  let assertions = 0, identity = 0, passed = 0, failed = 0;
  const timing = [];
  for (const [id, shard] of planned) {
    const r = byShard.get(id);
    if (!r) { bad(`Shard ${id} produced no results (failed, cancelled or never started).`); continue; }
    const where = `Shard ${id}`;
    if (r.completed !== true) bad(`${where} did not complete${r.error ? `: ${r.error}` : ''}.`);
    if (r.verifierSha256 !== plan.policy?.verifierSha256) bad(`${where} ran a different verifier.`);
    if (r.candidate?.imageId !== expected?.imageId) bad(`${where} tested image ${r.candidate?.imageId ?? 'unknown'}, not the candidate ${expected?.imageId}.`);
    if (r.candidate?.version !== expected?.version || r.expectedVersion !== expected?.version) bad(`${where} tested version ${r.candidate?.version ?? 'unknown'}, not ${expected?.version}.`);
    if (r.candidate?.platform !== 'linux/amd64') bad(`${where} tested platform ${r.candidate?.platform ?? 'unknown'}.`);
    if (r.run?.sourceCommit !== expected?.sourceCommit) bad(`${where} names source commit ${r.run?.sourceCommit ?? 'none'}, not ${expected?.sourceCommit}.`);
    if (r.candidate?.revision !== expected?.sourceCommit) bad(`${where}: the image revision label is ${r.candidate?.revision ?? 'missing'}, not ${expected?.sourceCommit}.`);
    if (r.run?.workflowCommit !== expected?.workflowCommit) bad(`${where} ran from workflow commit ${r.run?.workflowCommit ?? 'none'}, not ${expected?.workflowCommit}.`);
    if (String(r.run?.runId) !== String(expected?.runId)) bad(`${where} came from run ${r.run?.runId ?? 'none'}, not this run.`);
    if (Boolean(r.runtime) !== shard.runtime) bad(`${where} ${shard.runtime ? 'skipped' : 'added'} the runtime scenario.`);
    if (shard.runtime && r.rollbackBaseline !== plan.rollbackBaseline) bad(`${where} rolled back to ${r.rollbackBaseline ?? 'nothing'}, not the newest required baseline ${plan.rollbackBaseline}.`);
    const refs = (r.baselines ?? []).map(b => b.ref);
    compareMultiset(`${where} baselines`, refs, shard.baselines, problems);
    const checks = Array.isArray(r.checks) ? r.checks : [];
    if (!Array.isArray(r.checks)) bad(`${where} has no assertion list.`);
    for (const c of checks) {
      if (c?.ok === true) passed++;
      else { failed++; bad(`${where}: FAILED "${c?.name}"${c?.baseline ? ` (${baselineInfo.get(c.baseline)?.version ?? c.baseline})` : ''}.`); }
      if (c?.skipped) bad(`${where}: unexpected skip "${c?.name}".`);
    }
    const ofScenario = test => checks.filter(c => test(c)).map(c => c.name);
    compareMultiset(`${where} candidate identity`, ofScenario(c => c.scenario === 'candidate-identity'), inventory.candidateChecks, problems);
    identity += inventory.candidateChecks.length;
    const runtimeNames = ofScenario(c => RUNTIME_SCENARIOS.has(c.scenario));
    if (shard.runtime) {
      compareMultiset(`${where} runtime scenario`, runtimeNames, [...inventory.runtime, ...inventory.rotationRollback], problems);
      assertions += inventory.runtime.length + inventory.rotationRollback.length;
      const rb = checks.filter(c => c.scenario === 'rotation-rollback');
      if (rb.some(c => c.baseline !== plan.rollbackBaseline)) bad(`${where}: rotation rollback ran against a different image.`);
      if (checks.some(c => c.scenario === 'disaster-recovery-rollback' && c.baseline !== plan.rollbackBaseline)) bad(`${where}: disaster recovery rollback ran against a different image.`);
    } else if (runtimeNames.length) bad(`${where}: runtime assertions in an upgrade-only shard.`);
    const unknownScenario = checks.filter(c => c.scenario !== 'candidate-identity' && !RUNTIME_SCENARIOS.has(c.scenario) && !UPGRADE_SCENARIOS.has(c.scenario));
    if (unknownScenario.length) bad(`${where}: assertions with unknown scenarios (${[...new Set(unknownScenario.map(c => c.scenario))].join(', ')}).`);
    for (const ref of shard.baselines) {
      const info = baselineInfo.get(ref);
      if (!info) { bad(`${where}: planned baseline ${ref} is not in the plan's baseline list.`); continue; }
      const entry = (r.baselines ?? []).find(b => b.ref === ref);
      if (entry && entry.reportedVersion !== info.version) bad(`${where}: ${ref} reported version ${entry.reportedVersion ?? 'none'}, but the manifest says ${info.version}.`);
      const names = checks.filter(c => c.baseline === ref && UPGRADE_SCENARIOS.has(c.scenario)).map(c => c.name);
      compareMultiset(`${where} baseline ${info.version}`, names, baselineExpectation(inventory, info), problems);
      for (const scenario of SCENARIOS) if (!checks.some(c => c.baseline === ref && c.scenario === scenario)) bad(`${where} baseline ${info.version}: scenario ${scenario} has no assertions.`);
      assertions += baselineExpectation(inventory, info).length;
      covered.set(ref, (covered.get(ref) ?? 0) + 1);
      if (entry?.seconds) timing.push({ version: info.version, seconds: entry.seconds });
    }
    const strays = checks.filter(c => UPGRADE_SCENARIOS.has(c.scenario) && !shard.baselines.includes(c.baseline));
    if (strays.length) bad(`${where}: ${strays.length} upgrade assertion(s) for baselines this shard was not assigned.`);
    timing.push({ shard: id, seconds: r.seconds ?? null });
  }
  for (const b of plan.baselines) {
    const n = covered.get(b.ref) ?? 0;
    if (n !== 1) bad(`Baseline ${b.version} (${b.digest.slice(7, 19)}) was verified ${n} times; exactly once is required.`);
  }
  if (!plan.shards.some(s => s.runtime)) bad('No shard runs the new-install, lifecycle and rotation scenario.');
  const executed = passed + failed;
  const summary = {
    schema: 1, ok: problems.length === 0,
    candidate: { imageId: expected?.imageId ?? null, archiveSha256: expected?.archiveSha256 ?? null, version: expected?.version ?? null, sourceCommit: expected?.sourceCommit ?? null },
    workflowCommit: expected?.workflowCommit ?? null, runId: expected?.runId ?? null,
    policy: plan.policy ?? null, shards: plan.shards.length, baselines: plan.baselines.length,
    rollbackBaseline: plan.rollbackBaseline,
    distinctAssertions: assertions, candidateIdentityChecks: identity, expectedExecuted: assertions + identity,
    executed, passed, failed, problems: problems.length, timing,
  };
  if (executed !== assertions + identity && !problems.some(p => p.includes('missing') || p.includes('unexpected') || p.includes('duplicated'))) {
    problems.push(`Executed ${executed} assertions; the plan requires ${assertions + identity}.`);
    summary.ok = false;
  }
  return { ok: problems.length === 0, problems, summary };
}

/** Rebuild the inventory from a complete set of results (deliberate verifier changes only; review the diff). */
export function inventoryFromResults(results) {
  const all = results.flatMap(r => r.checks.map(c => ({ ...c, shard: r.shard })));
  const runtimeShard = results.find(r => r.runtime);
  if (!runtimeShard || results.some(r => !r.completed || r.checks.some(c => !c.ok))) throw new Error('Use a complete, passing result set.');
  const candidateChecks = runtimeShard.checks.filter(c => c.scenario === 'candidate-identity').map(c => c.name);
  const runtime = runtimeShard.checks.filter(c => RUNTIME_SCENARIOS.has(c.scenario) && c.scenario !== 'rotation-rollback').map(c => c.name);
  const rotationRollback = runtimeShard.checks.filter(c => c.scenario === 'rotation-rollback').map(c => c.name);
  const setupCodeCheck = 'new install: requires owner setup code';
  const templates = new Map();
  for (const r of results) for (const b of r.baselines) {
    const esc = b.reportedVersion.replace(/\./g, '\\.');
    const names = all.filter(c => c.baseline === b.ref && UPGRADE_SCENARIOS.has(c.scenario)).map(c => c.name)
      .filter(n => n !== setupCodeCheck).map(n => n.replace(new RegExp(`(?<![\\d.])${esc}(?![\\d])`, 'g'), '{from}'));
    templates.set(JSON.stringify(names), names);
  }
  if (templates.size !== 1) throw new Error(`Baselines disagree on their assertions (${templates.size} variants); inspect the results.`);
  return { schema: 1, setupCodeCheck, candidateChecks, runtime, rotationRollback, baseline: [...templates.values()][0] };
}

export function policyFor(root = ROOT) {
  const read = p => fs.readFileSync(path.join(root, p));
  const files = { verifier: VERIFIER_PATH, manifest: MANIFEST_PATH, inventory: INVENTORY_PATH, compose: COMPOSE_PATH };
  const hashes = Object.fromEntries(Object.entries(files).map(([k, p]) => [`${k}Sha256`, sha256(read(p))]));
  return { ...hashes, policySha256: sha256(JSON.stringify(hashes)) };
}

export function markdownSummary(result) {
  const s = result.summary;
  const lines = [`### Docker verification gate: ${result.ok ? 'passed' : 'FAILED'}`, ''];
  if (s) {
    lines.push(`| Item | Value |`, `| --- | --- |`,
      `| Candidate | \`${s.candidate.version}\` image \`${String(s.candidate.imageId).slice(0, 19)}\` from \`${String(s.candidate.sourceCommit).slice(0, 12)}\` |`,
      `| Shards | ${s.shards} |`, `| Historical baselines | ${s.baselines} (rollback baseline \`${String(s.rollbackBaseline).split('@')[1]?.slice(0, 19)}\`) |`,
      `| Distinct assertions | ${s.distinctAssertions} required |`, `| Candidate identity checks | ${s.candidateIdentityChecks} (repeated on every worker) |`,
      `| Executed | ${s.executed} (${s.passed} passed, ${s.failed} failed) |`, `| Policy | \`${String(s.policy?.policySha256).slice(0, 16)}\` |`);
    const shards = s.timing.filter(t => t.shard).map(t => `${t.shard} ${t.seconds ?? '?'} s`).join(', ');
    if (shards) lines.push(`| Shard time | ${shards} |`);
  }
  if (result.problems.length) lines.push('', '**Problems**', '', ...result.problems.slice(0, 60).map(p => `- ${p}`));
  return `${lines.join('\n')}\n`;
}

function readJson(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }
function readResults(dir) {
  const files = [];
  const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (e.name.endsWith('.results.json')) files.push(p); } };
  if (fs.existsSync(dir)) walk(dir);
  return files.sort().map(file => { try { return { file: path.relative(dir, file), json: readJson(file) }; } catch (e) { return { file: path.relative(dir, file), error: `unreadable (${e.message})` }; } });
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  const opts = {};
  for (let i = 0; i < rest.length; i++) {
    if (!rest[i].startsWith('--')) throw new Error(`Unexpected argument ${rest[i]}.`);
    const key = rest[i].slice(2);
    opts[key] = rest[i + 1] !== undefined && !rest[i + 1].startsWith('--') ? rest[++i] : true;
  }
  const root = opts.root ? path.resolve(opts.root) : ROOT;
  if (command === 'plan') {
    const manifest = readJson(path.join(root, MANIFEST_PATH));
    const inventory = readJson(path.join(root, INVENTORY_PATH));
    const plan = planVerification({ manifest, inventory, candidateVersion: opts['candidate-version'], candidateDigest: typeof opts['candidate-digest'] === 'string' && opts['candidate-digest'] ? opts['candidate-digest'] : null,
      workers: Number(opts.workers), policy: policyFor(root) });
    fs.writeFileSync(opts.out, `${JSON.stringify(plan, null, 1)}\n`);
    const matrix = { include: plan.shards.map(s => ({ shard: s.id, runtime: s.runtime, baselines: s.baselines.join(' '), rollback: s.rollbackBaseline ?? '', estimate: s.estimatedSeconds })) };
    if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `matrix=${JSON.stringify(matrix)}\nshards=${plan.shards.length}\nbaselines=${plan.baselines.length}\npolicy=${plan.policy.policySha256}\n`);
    console.log(`Planned ${plan.baselines.length} baselines over ${plan.shards.length} shard(s); rollback baseline ${plan.rollbackBaseline}.`);
    for (const s of plan.shards) console.log(`  ${s.id}${s.runtime ? ' +runtime' : ''}: ${s.baselines.length} baseline(s), ~${s.estimatedSeconds} s`);
  } else if (command === 'aggregate') {
    const plan = readJson(opts.plan);
    const inventory = readJson(path.join(root, INVENTORY_PATH));
    const current = policyFor(root);
    const result = aggregateResults({ plan, inventory, results: readResults(opts.results), expected: {
      imageId: opts['image-id'], version: opts.version, sourceCommit: opts.source, workflowCommit: opts['workflow-commit'], runId: opts['run-id'],
      archiveSha256: opts['archive-sha256'] && opts['archive-sha256'] !== 'none' ? opts['archive-sha256'] : null } });
    if (plan.policy?.policySha256 !== current.policySha256) {
      result.problems.push('The verification policy changed between planning and aggregation.');
      result.ok = false;
    }
    if (result.summary) result.summary.ok = result.ok;
    if (opts.out) fs.writeFileSync(opts.out, `${JSON.stringify({ ...result.summary, problemList: result.problems }, null, 1)}\n`);
    const md = markdownSummary(result);
    if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
    console.log(md);
    if (!result.ok) process.exit(1);
  } else if (command === 'inventory') {
    const results = readResults(opts.results).map(e => { if (e.error) throw new Error(`${e.file}: ${e.error}`); return e.json; });
    const inv = inventoryFromResults(results);
    const target = path.join(root, INVENTORY_PATH);
    const before = fs.existsSync(target) ? readJson(target) : null;
    const merged = { ...(before ?? {}), ...inv, description: before?.description, source: opts.source ?? before?.source };
    fs.writeFileSync(opts.out ?? target, `${JSON.stringify(merged, null, 1)}\n`);
    console.log(`Inventory: ${inv.candidateChecks.length} identity, ${inv.runtime.length} runtime, ${inv.rotationRollback.length} rotation rollback, ${inv.baseline.length} per baseline (+1 setup code where required).`);
  } else {
    console.error('Usage: docker-verification.mjs plan|aggregate|inventory [options]');
    process.exit(2);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  main().catch(error => { console.error(error.message); process.exit(1); });
}
