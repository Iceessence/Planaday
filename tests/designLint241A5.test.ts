// Prompt 2.4.1A5 (Checkpoint AF, rule tokens.raw-color): new raw colour values are refused; the ledger only shrinks.

import path from 'node:path';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain ESM module without types
import { countColors, exceptionProblems, ledgerGrowth, scan, violations } from '../scripts/design/design-lint.mjs';

const ROOT = path.resolve(__dirname, '..');
const read = (file: string) => JSON.parse(readFileSync(path.join(ROOT, file), 'utf8'));

describe('design token lint (2.4.1A5 Checkpoint AF)', () => {
  it('counts colour literals and ignores comments, entities and anchors', () => {
    expect(countColors('.a { color: #fff; background: rgba(0, 0, 0, .2); border-color: hsl(10 20% 30%); }', 'css')).toBe(3);
    expect(countColors('/* #fff was here */ .a { color: var(--dp-text); }', 'css')).toBe(0);
    expect(countColors('<a href="#top">Top</a> // #123456\nconst x = "&#123;";', 'tsx')).toBe(0);
    expect(countColors('<div style={{ color: "#a1b2c3" }} />', 'tsx')).toBe(1);
  });

  it('the source stays within its ledger, and the exceptions are justified', () => {
    const exceptions = read('release/design/exceptions.json');
    expect(exceptionProblems(exceptions)).toEqual([]);
    expect(violations(scan(ROOT, exceptions), read('release/design/token-ledger.json'))).toEqual([]);
  });

  it('negative control: a new raw colour in a file and a new file with one are refused', () => {
    const ledger = { files: { 'src/styles/music.css': 4 } };
    expect(violations({ 'src/styles/music.css': 5, 'src/modules/new/NewView.tsx': 1 }, ledger)).toEqual([
      { file: 'src/styles/music.css', count: 5, allowed: 4 },
      { file: 'src/modules/new/NewView.tsx', count: 1, allowed: 0 },
    ]);
  });

  it('negative control: a ledger that grows against the Verified release, and an exception without a reason', () => {
    expect(ledgerGrowth({ files: { 'a.css': 2 } }, { files: { 'a.css': 3, 'b.css': 1 } })).toEqual([
      'a.css: the ledger allows 3 raw colours, more than the Verified release’s 2',
      'b.css: the ledger allows 1 raw colours, more than the Verified release’s 0',
    ]);
    expect(exceptionProblems({ files: [{ file: 'src/x.css', surface: 'chart', reason: 'because' }] })).toEqual(['exception src/x.css: a file, its surface and a reason are required']);
  });
});
