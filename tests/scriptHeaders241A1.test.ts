// Prompt 2.4.1A1: the Windows CI runner checks files out with CRLF line endings, and Vitest cannot import a module whose
// first line is a shebang ending in CRLF ("SyntaxError: Invalid or unexpected token"). A script module that a test
// imports therefore must not start with a shebang; run such scripts as `node scripts/...`. This keeps the suite
// identical on Linux and Windows checkouts.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

function testFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return scriptsSkip(entry.name) ? [] : testFiles(full);
    return /\.test\.tsx?$/.test(entry.name) ? [full] : [];
  });
}
function scriptsSkip(name: string): boolean {
  return name === 'node_modules' || name.startsWith('.');
}

describe('script headers', () => {
  it('no script module imported by a test starts with a shebang line', () => {
    const imported = new Set<string>();
    for (const file of testFiles('tests')) {
      const source = fs.readFileSync(file, 'utf8');
      for (const match of source.matchAll(/(?:from\s+|import\(\s*)['"]([^'"]*\/scripts\/[^'"]+)['"]/g)) {
        imported.add(path.relative('.', path.resolve(path.dirname(file), match[1])).replace(/\\/g, '/'));
      }
    }
    expect(imported.has('scripts/policy/requirements-report.mjs')).toBe(true);
    expect(imported.size).toBeGreaterThan(10);
    const withShebang = [...imported].filter((file) => fs.existsSync(file) && fs.readFileSync(file, 'utf8').startsWith('#!'));
    expect(withShebang).toEqual([]);
  });
});
