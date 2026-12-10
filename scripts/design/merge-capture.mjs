// Prompt 2.4.1A5 (Checkpoint AH): merges the captures of the design audit's CI shards into release/visual.
//
//   node node_modules/tsx/dist/cli.mjs scripts/design/merge-capture.mjs --from <dir> [--from <dir> ...] --run <CI run id>
//
// Each shard uploads references/<config>.json for its own configurations, an index-*.json naming the commit, browser
// and platform it rendered with, and discrepancies-*.json with the ratchet findings it saw. This script:
//   - requires every configuration of the visual policy exactly once, from one commit and one rendering environment;
//   - writes release/visual/references/<config>.json and references/index.json (with the CI run, for evidence);
//   - writes release/visual/discrepancies.json: each known discrepancy keeps the batch it already has, or is assigned
//     the redesign batch of its view (src/core/registry/redesignCoverage.ts batchForView).
// It never decides whether a change is acceptable. The visual gate (scripts/design/visual-gate.mjs) then requires a
// change record for every reference that differs from the Verified release's, and refuses a ledger that grows without
// a known-discrepancy record. Review the diff before committing.

import { existsSync, readFileSync, readdirSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { batchForView } from '../../src/core/registry/redesignCoverage.ts';
import { VISUAL_DIR, configFile } from './visual-gate.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

/** The redesign batch a known discrepancy belongs to: its view's batch; a Settings stage belongs to Settings. */
export function batchFor(view) {
  try { return batchForView(view.startsWith('@') ? 'settings' : view); } catch { return null; }
}

/**
 * Merges shard captures. `shards` is a list of { references: {name: file}, indexes: [index], ledgers: [[entry]] }.
 * Returns { files, index, ledger, problems }.
 */
export function mergeCaptures({ shards, policy, previousLedger, run }) {
  const problems = [];
  const files = {};
  for (const shard of shards) {
    for (const [name, file] of Object.entries(shard.references)) {
      if (files[name]) problems.push(`references/${name} was captured by more than one shard`);
      files[name] = file;
    }
  }
  for (const config of policy.configs) if (!files[configFile(config)]) problems.push(`no shard captured ${config}`);
  const indexes = shards.flatMap(shard => shard.indexes);
  const same = (pick, what) => {
    const values = [...new Set(indexes.map(index => JSON.stringify(pick(index))))];
    if (values.length !== 1) problems.push(`the shards differ in ${what}: ${values.join(' / ')}`);
    return values.length ? JSON.parse(values[0]) : null;
  };
  const environment = same(index => index.environment, 'rendering environment');
  const commit = same(index => index.commit, 'commit');
  const fingerprint = same(index => index.fingerprint, 'fingerprint grid');
  const index = {
    format: 1, environment, commit, run: run ?? null,
    capturedAt: indexes.map(i => i.capturedAt).sort().at(-1) ?? null,
    configs: policy.configs.filter(config => files[configFile(config)]), fingerprint,
  };
  const before = new Map((previousLedger?.entries ?? []).map(entry => [`${entry.rule}|${entry.view}|${entry.selector}`, entry]));
  const merged = new Map();
  for (const entry of shards.flatMap(shard => shard.ledgers.flat())) {
    const key = `${entry.rule}|${entry.view}|${entry.selector}`;
    const target = merged.get(key) ?? { rule: entry.rule, view: entry.view, selector: entry.selector, configs: {}, batch: before.get(key)?.batch ?? batchFor(entry.view), example: entry.example ?? '' };
    Object.assign(target.configs, entry.configs);
    merged.set(key, target);
  }
  const ledger = [...merged.values()]
    .map(entry => ({ ...entry, configs: Object.fromEntries(Object.entries(entry.configs).sort(([a], [b]) => a.localeCompare(b))) }))
    .sort((a, b) => a.view.localeCompare(b.view) || a.rule.localeCompare(b.rule) || a.selector.localeCompare(b.selector));
  for (const entry of ledger) if (!entry.batch) problems.push(`the known discrepancy ${entry.rule}|${entry.view}|${entry.selector} has no redesign batch`);
  return { files, index, ledger, problems };
}

const isMain = Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const argv = process.argv.slice(2);
  const from = argv.flatMap((arg, i) => (arg === '--from' ? [argv[i + 1]] : []));
  const run = argv.includes('--run') ? argv[argv.indexOf('--run') + 1] : null;
  if (!from.length) { console.error('Give the downloaded shard captures with --from <dir>.'); process.exit(2); }
  const read = file => JSON.parse(readFileSync(file, 'utf8'));
  const shards = from.map(dir => {
    const all = walk(path.resolve(dir));
    const references = {}; const indexes = []; const ledgers = [];
    for (const file of all) {
      const name = path.basename(file);
      if (/^discrepancies-.*\.json$/.test(name)) ledgers.push(read(file).entries ?? []);
      else if (/^index-.*\.json$/.test(name)) indexes.push(read(file));
      else if (path.basename(path.dirname(file)) === 'references' && name.endsWith('.json')) references[name] = read(file);
    }
    return { references, indexes, ledgers };
  });
  const visual = path.join(ROOT, VISUAL_DIR);
  const policy = read(path.join(visual, 'policy.json'));
  const previousLedger = existsSync(path.join(visual, 'discrepancies.json')) ? read(path.join(visual, 'discrepancies.json')) : null;
  const result = mergeCaptures({ shards, policy, previousLedger, run });
  if (result.problems.length) {
    for (const problem of result.problems) console.error(`  ${problem}`);
    process.exit(1);
  }
  mkdirSync(path.join(visual, 'references'), { recursive: true });
  for (const [name, file] of Object.entries(result.files)) writeFileSync(path.join(visual, 'references', name), `${JSON.stringify(file)}\n`);
  writeFileSync(path.join(visual, 'references', 'index.json'), `${JSON.stringify(result.index, null, 1)}\n`);
  writeFileSync(path.join(visual, 'discrepancies.json'), `${JSON.stringify({ format: 1, entries: result.ledger }, null, 1)}\n`);
  console.log(`Merged ${Object.keys(result.files).length} configurations and ${result.ledger.length} known discrepancies from ${result.index.environment?.browser} on ${result.index.environment?.platform} (commit ${String(result.index.commit).slice(0, 12)}). Review the diff, then run npm run design:gate -- --worktree.`);
}
