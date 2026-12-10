// Prompt 2.4.1A5 (Checkpoint AF, rule tokens.raw-color): colours come from the theme tokens.
//
// Counts hex, rgb(), rgba(), hsl() and hsla() colour literals in every stylesheet and component (src/**/*.css and
// src/**/*.tsx), outside the token sources and declared exceptions (release/design/exceptions.json). A file may never
// have more than its count in the ledger (release/design/token-ledger.json), and a file the ledger does not list starts
// at zero, so new code uses tokens. Counts may fall; `--record` rewrites the ledger after they do, and the ledger itself
// may only shrink against the Verified release (`--against <ref>`, run by CI).
//
//   node scripts/design/design-lint.mjs [--record] [--against <git ref>]

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const COLOR_LITERAL = /#[0-9a-fA-F]{8}\b|#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{4}\b|#[0-9a-fA-F]{3}\b|\b(?:rgba?|hsla?)\(/g;

/** Removes comments so a colour mentioned in a comment does not count. */
export function stripComments(text, kind) {
  if (kind === 'css') return text.replace(/\/\*[\s\S]*?\*\//g, '');
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1');
}

/** The number of raw colour literals in a source text. An HTML entity (&#123;) or an id-like `#abc` in a URL is not one. */
export function countColors(text, kind) {
  const source = stripComments(text, kind).replace(/&#x?[0-9a-fA-F]+;/g, '').replace(/(href|to|path)=["'`]#[^"'`]*["'`]/g, '');
  return (source.match(COLOR_LITERAL) ?? []).length;
}

export function scan(root, exceptions) {
  const skip = new Set(exceptions.files.map(entry => entry.file));
  const counts = {};
  const walk = dir => {
    for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const rel = `${dir}/${entry.name}`;
      if (entry.isDirectory()) { walk(rel); continue; }
      const kind = rel.endsWith('.css') ? 'css' : rel.endsWith('.tsx') ? 'tsx' : null;
      if (!kind || skip.has(rel)) continue;
      const count = countColors(fs.readFileSync(path.join(root, rel), 'utf8'), kind);
      if (count) counts[rel] = count;
    }
  };
  walk('src');
  return Object.fromEntries(Object.keys(counts).sort().map(file => [file, counts[file]]));
}

/** Files whose count exceeds the ledger (a file missing from the ledger is allowed none). */
export function violations(counts, ledger) {
  return Object.entries(counts).filter(([file, count]) => count > (ledger.files[file] ?? 0)).map(([file, count]) => ({ file, count, allowed: ledger.files[file] ?? 0 }));
}

/** Ledger entries that grew against the trusted ledger, and exceptions added without a reason and a surface. */
export function ledgerGrowth(trusted, candidate) {
  const problems = [];
  for (const [file, count] of Object.entries(candidate.files)) {
    const before = trusted.files[file] ?? 0;
    if (count > before) problems.push(`${file}: the ledger allows ${count} raw colours, more than the Verified release’s ${before}`);
  }
  return problems;
}

export function exceptionProblems(exceptions) {
  return exceptions.files.filter(entry => !entry.file || !entry.surface || String(entry.reason ?? '').trim().length < 20).map(entry => `exception ${entry.file ?? '(no file)'}: a file, its surface and a reason are required`);
}

const isMain = Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const argv = process.argv.slice(2);
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const read = file => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
  const exceptions = read('release/design/exceptions.json');
  const counts = scan(root, exceptions);
  const problems = exceptionProblems(exceptions);
  if (argv.includes('--establish')) {
    // Only once: the ledger does not exist yet (Prompt 2.4.1A5 establishes it from the source as it is).
    const ledgerFile = path.join(root, 'release/design/token-ledger.json');
    if (fs.existsSync(ledgerFile)) { console.log('FAIL the ledger exists; use --record, which only lowers counts.'); process.exit(1); }
    fs.writeFileSync(ledgerFile, `${JSON.stringify({ format: 1, about: 'Raw colour literals each file may still contain (scripts/design/design-lint.mjs). Counts only fall; a file not listed may contain none.', establishedIn: JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version, files: counts }, null, 1)}\n`);
    console.log(`Established the ledger: ${Object.keys(counts).length} files, ${Object.values(counts).reduce((a, b) => a + b, 0)} raw colours.`);
    process.exit(0);
  }
  if (argv.includes('--record')) {
    const ledgerFile = path.join(root, 'release/design/token-ledger.json');
    const ledger = JSON.parse(fs.readFileSync(ledgerFile, 'utf8'));
    const grown = violations(counts, ledger);
    if (grown.length) { for (const v of grown) console.log(`FAIL ${v.file}: ${v.count} raw colours, ${v.allowed} allowed`); console.log('--record only lowers counts; use tokens instead.'); process.exit(1); }
    ledger.files = counts;
    fs.writeFileSync(ledgerFile, `${JSON.stringify(ledger, null, 1)}\n`);
    console.log(`Recorded ${Object.keys(counts).length} files, ${Object.values(counts).reduce((a, b) => a + b, 0)} raw colours.`);
    process.exit(0);
  }
  const ledger = read('release/design/token-ledger.json');
  const found = violations(counts, ledger);
  for (const v of found) problems.push(`${v.file}: ${v.count} raw colour literals, ${v.allowed} allowed (use the theme tokens in src/styles/tokens.css)`);
  const against = argv.indexOf('--against') >= 0 ? argv[argv.indexOf('--against') + 1] : null;
  if (against) {
    let trusted = null;
    try { trusted = JSON.parse(execFileSync('git', ['show', `${against}:release/design/token-ledger.json`], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })); } catch { trusted = null; }
    if (trusted) problems.push(...ledgerGrowth(trusted, ledger));
    else console.log(`note: ${against} has no token ledger; this release establishes it.`);
  }
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const lowered = Object.entries(ledger.files).filter(([file, allowed]) => (counts[file] ?? 0) < allowed).length;
  for (const problem of problems) console.log(`FAIL ${problem}`);
  console.log(`Design token lint: ${Object.keys(counts).length} files with ${total} raw colours (ledger ${Object.values(ledger.files).reduce((a, b) => a + b, 0)}), ${exceptions.files.length} exceptions${lowered ? `, ${lowered} files below their ledger count (run --record to lower it)` : ''}: ${problems.length ? 'FAIL' : 'PASS'}`);
  process.exit(problems.length ? 1 : 0);
}
