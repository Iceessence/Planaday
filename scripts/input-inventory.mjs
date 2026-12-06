#!/usr/bin/env node
// Prompt 2.2 (S25.06): prints the editable-field inventory of every .tsx file under src/.
//   node scripts/input-inventory.mjs            Markdown table of files with editable fields, then totals
//   node scripts/input-inventory.mjs --json     the same as JSON
//   node scripts/input-inventory.mjs --open     only files that still have a raw number field, a keystroke
//                                               coercion or a keystroke write (the open migration work)
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanRepository, totals } from './lib/inputInventory.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rows = scanRepository(root);
const args = new Set(process.argv.slice(2));

const editable = row => Object.entries(row.counts).some(([key, value]) => value > 0 && key !== 'antiPattern');
const open = row => row.counts.number + row.counts.antiPattern + row.counts.keystrokeWrite > 0;
const shown = rows.filter(args.has('--open') ? open : editable);

if (args.has('--json')) {
  console.log(JSON.stringify({ files: shown, totals: totals(rows), scannedFiles: rows.length }, null, 2));
} else {
  const cols = ['shared', 'buffered', 'text', 'textarea', 'select', 'number', 'picker', 'toggle', 'range', 'file', 'antiPattern', 'keystrokeWrite'];
  console.log(`| File | ${cols.join(' | ')} |`);
  console.log(`| --- | ${cols.map(() => '---:').join(' | ')} |`);
  for (const row of shown) console.log(`| \`${row.file}\` | ${cols.map(col => row.counts[col]).join(' | ')} |`);
  const sum = totals(rows);
  console.log(`| **Total (${rows.length} files scanned, ${rows.filter(editable).length} with fields)** | ${cols.map(col => `**${sum[col]}**`).join(' | ')} |`);
  if (args.has('--open')) {
    for (const row of shown) {
      const parts = [];
      if (row.findings.number.length) parts.push(`number L${row.findings.number.join(',')}`);
      if (row.findings.antiPattern.length) parts.push(`coercion L${row.findings.antiPattern.join(',')}`);
      if (row.findings.keystrokeWrite.length) parts.push(`keystroke-write L${row.findings.keystrokeWrite.join(',')}`);
      console.log(`${row.file}: ${parts.join('; ')}`);
    }
  }
}
