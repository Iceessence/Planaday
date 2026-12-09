// Prompt 2.4.1A3: runs the complete Vitest suite in CI in two parts, so that wall-clock budgets measure the code under
// test instead of the load other test files put on a shared runner. The 5.1.11 candidate failed its Windows job when
// the 10,000-chore budget (6 s) measured 6.13 s while unrelated jsdom files ran beside it; the same case took 2.2–7.5 s
// in the eleven runs before it (see DEFECT_INVENTORY.md, D-A3-001).
//
//   Part 1: every test file except the scale budgets below, in parallel (the usual `vitest run`).
//   Part 2: the scale budgets, one file at a time, after part 1.
//
// Together the two parts are exactly the complete suite of `npm test`. Every budget, assertion and timeout is
// unchanged. A listed file that no longer exists fails the run, so a renamed budget cannot drop out silently (it would
// run in part 1 instead, and part 2 would refuse to start).
//
//   node scripts/ci/run-test-suite.mjs            both parts; exits non-zero if either fails
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '../..');

/** Test files whose assertions are wall-clock budgets over large generated data. */
export const TIMING_BUDGET_FILES = [
  'tests/chorePerformance.test.ts',
  'tests/performance-benchmarks.test.ts',
  'tests/musicArtistCreditsPrompt19.test.ts',
  'tests/musicExpandedAnalytics.test.ts',
  'tests/musicRepairsAndAnalytics.test.ts',
  'tests/musicRoleWeightedCredit110b.test.ts',
];

/** The two Vitest invocations, as argument lists after `vitest`. */
export function suiteParts(files = TIMING_BUDGET_FILES) {
  return [
    { name: 'the suite without the scale budgets, in parallel', args: ['run', ...files.flatMap(f => ['--exclude', f])] },
    { name: 'the scale budgets, one file at a time', args: ['run', ...files, '--no-file-parallelism'] },
  ];
}

function main() {
  const missing = TIMING_BUDGET_FILES.filter(f => !fs.existsSync(path.join(ROOT, f)));
  if (missing.length) {
    console.error(`Scale budget files not found: ${missing.join(', ')}. Update TIMING_BUDGET_FILES in scripts/ci/run-test-suite.mjs.`);
    process.exit(1);
  }
  const vitest = path.join(ROOT, 'node_modules', 'vitest', 'vitest.mjs');
  let failed = false;
  for (const part of suiteParts()) {
    console.log(`\n== Vitest: ${part.name}\n`);
    const result = spawnSync(process.execPath, [vitest, ...part.args], { cwd: ROOT, stdio: 'inherit' });
    if (result.status !== 0) {
      failed = true;
      console.error(`\nVitest failed: ${part.name} (exit ${result.status ?? result.signal}).`);
    }
  }
  process.exit(failed ? 1 : 0);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) main();
