// Prompt 2.4.1A3 (D-A3-001): CI runs the complete suite in two parts, the wall-clock scale budgets alone after the rest.
// These checks keep the two parts equal to the complete suite and keep every budget where it was.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain ESM module without types
import { TIMING_BUDGET_FILES, suiteParts } from '../scripts/ci/run-test-suite.mjs';

const ROOT = path.resolve(__dirname, '..');
const read = (file: string) => fs.readFileSync(path.join(ROOT, file), 'utf8');

describe('Prompt 2.4.1A3 CI suite in two parts (D-A3-001)', () => {
  it('lists only existing test files that measure a wall-clock budget, each once', () => {
    expect(TIMING_BUDGET_FILES.length).toBeGreaterThan(0);
    expect(new Set(TIMING_BUDGET_FILES).size).toBe(TIMING_BUDGET_FILES.length);
    for (const file of TIMING_BUDGET_FILES as string[]) {
      expect(file).toMatch(/^tests\/[\w.-]+\.test\.tsx?$/);
      const source = read(file);
      expect(source).toMatch(/performance\.now\(\)/);
      expect(source).toMatch(/toBeLessThan\(/);
    }
  });

  it('part 1 excludes exactly the budget files and part 2 runs exactly them, one file at a time', () => {
    const [main, budgets] = suiteParts() as { args: string[] }[];
    expect(main.args[0]).toBe('run');
    const excluded = main.args.filter((_, i) => main.args[i - 1] === '--exclude');
    expect(excluded).toEqual(TIMING_BUDGET_FILES);
    expect(main.args.filter(a => a.startsWith('-') && a !== '--exclude')).toEqual([]);
    expect(budgets.args).toEqual(['run', ...TIMING_BUDGET_FILES, '--no-file-parallelism']);
  });

  it('keeps the budgets in the suite: npm test and the Vitest include still cover every budget file', () => {
    expect(JSON.parse(read('package.json')).scripts.test).toBe('vitest run');
    expect(read('vite.config.ts')).toContain("include: ['tests/**/*.test.{ts,tsx}']");
  });

  it('both CI test jobs run the complete suite through the two-part runner', () => {
    const workflow = read('.github/workflows/build-apps.yml').replace(/\r\n/g, '\n');
    for (const job of ['linux-tests', 'windows-tests']) {
      const body = new RegExp(`^  ${job}:\\n([\\s\\S]*?)(?=^  [a-z][\\w-]*:\\n)`, 'm').exec(workflow)?.[1] ?? '';
      expect(body, job).toMatch(/^\s+node scripts\/ci\/run-test-suite\.mjs$/m);
    }
  });
});
